import { useEffect, useRef, useState } from "react";
import { rectCorners } from "@spatialco/engine";
import type { Vec2 } from "@spatialco/engine";
import type { PlanDocument } from "../model/document";
import { isRaised } from "../model/collision";
import type { Command } from "../model/document";
import { dimensions, placeLabels, submit } from "./dimensions";
import type { Dimension, PlacedLabel } from "./dimensions";
import { doorSymbol, itemShapes, windowSegment } from "./scene";
import type { Selection } from "./selection";
import { fitView, pan, screenToWorld, worldToScreen, zoomAt } from "./transform";
import type { Size, View } from "./transform";

interface Props {
  doc: PlanDocument;
  selection?: Selection;
  /** Walls to draw as "about to change". */
  highlight?: number[];
  onSelect?: (selection: Selection) => void;
  /** Called while something is dragged, with where the drag started and is now (room mm), then once when let go. */
  onDrag?: (pick: NonNullable<Selection>, from: Vec2, to: Vec2) => void;
  onDrop?: () => void;
  initialSize?: Size;
  /** The one measurement to show beside the pointer while something is dragged. */
  dragText?: string;
  /** Show every measurement on the drawing. Click one to change it. */
  details?: boolean;
  /** A measurement was changed on the drawing. */
  onChange?: (command: Command) => void;
  /** Walls that will move with the length being typed, so they can be highlighted. */
  onEditingWall?: (wall: number | null) => void;
}

interface Drag {
  start: Vec2;
  last: Vec2;
  moved: boolean;
  pick: Selection;
  /** The view when the drag began, so that every position is read the same way. */
  view: View;
}

const readPick = (target: EventTarget): Selection => {
  const value = target instanceof Element ? target.closest("[data-pick]")?.getAttribute("data-pick") : null;
  if (!value) return null;
  const [type, ...rest] = value.split(":");
  const id = rest.join(":");
  return type === "wall" ? { type, index: Number(id) } : { type: type as "door" | "window" | "obstacle", id };
};

/** Top-down drawing of the room. Click to select, drag a wall, door, window or obstacle to move it, drag empty space to move the view. */
export function PlanView({ doc, selection = null, highlight = [], onSelect, onDrag, onDrop, initialSize, dragText = "", details = false, onChange, onEditingWall }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size | null>(initialSize ?? null);
  const [chosen, setView] = useState<View | null>(null); // null = not yet fixed: fit the room
  const drag = useRef<Drag | null>(null);
  /** The label being typed into, by key. */
  const [editing, setEditing] = useState<string | null>(null);
  const [pointer, setPointer] = useState<Vec2>({ x: 0, y: 0 });
  const view = chosen ?? (size ? fitView(doc.room.outline, size) : null);
  const latest = useRef(view);
  latest.current = view;

  const local = (e: { clientX: number; clientY: number }): Vec2 => {
    const box = host.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    // Added by hand because React's wheel listener is passive and cannot stop the page from scrolling.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      setEditing(null); // the box would be left behind by the zoom
      if (latest.current) setView(zoomAt(latest.current, local(e), Math.exp(-e.deltaY * 0.0015)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { observer.disconnect(); el.removeEventListener("wheel", wheel); };
  }, []);

  const labels = details && view ? placeLabels(dimensions(doc), (p) => worldToScreen(view, p), selection) : [];
  const open = labels.find((l) => l.dimension.key === editing);
  const closeEditor = () => { setEditing(null); onEditingWall?.(null); };
  const openEditor = (d: Dimension) => {
    onSelect?.(d.target);
    setEditing(d.key);
    onEditingWall?.(d.target.type === "wall" ? d.target.index : null);
  };

  const finish = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) onSelect?.(d.pick);
    else if (d.pick) onDrop?.();
  };

  return (
    <div
      ref={host}
      className="plan"
      onPointerDown={(e) => {
        if (!view || e.button !== 0) return;
        // Clicks on a measurement or its box are for typing, not for dragging the room.
        if (e.target instanceof Element && e.target.closest("[data-dim], .editor")) return;
        setView(view); // hold the view still from here on: editing the room must not re-centre it
        const p = local(e);
        drag.current = { start: p, last: p, moved: false, pick: readPick(e.target), view };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const p = local(e);
        setPointer(p);
        if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < 4) return; // a click with a shaky hand
        if (!d.moved && d.pick) onSelect?.(d.pick);
        d.moved = true;
        if (d.pick) onDrag?.(d.pick, screenToWorld(d.view, d.start), screenToWorld(d.view, p));
        else if (view) setView(pan(view, p.x - d.last.x, p.y - d.last.y));
        d.last = p;
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
    >
      {size && view && <Drawing doc={doc} view={view} size={size} selection={selection} highlight={highlight} labels={labels} onLabel={openEditor} />}
      {details && open && <LabelEditor key={open.dimension.key} label={open} onChange={onChange} onClose={closeEditor} />}
      {dragText && <output className="drag-label" style={{ left: pointer.x + 14, top: pointer.y + 14 }}>{dragText}</output>}
      <button className="fit" onPointerDown={(e) => e.stopPropagation()} onClick={() => setView(null)}>Fit</button>
    </div>
  );
}

function Drawing({ doc, view, size, selection, highlight, labels, onLabel }: { doc: PlanDocument; view: View; size: Size; selection: Selection; highlight: number[]; labels: PlacedLabel[]; onLabel: (d: Dimension) => void }) {
  const { room } = doc;
  const points = (poly: readonly Vec2[]) => poly.map((p) => { const s = worldToScreen(view, p); return `${s.x},${s.y}`; }).join(" ");
  const line = (a: Vec2, b: Vec2, className: string, key?: string) => {
    const s = worldToScreen(view, a), t = worldToScreen(view, b);
    return <line key={key} className={className} x1={s.x} y1={s.y} x2={t.x} y2={t.y} />;
  };
  const chosen = (type: "door" | "window" | "obstacle", id: string) => (selection?.type === type && selection.id === id ? " selected" : "");
  const wallEnds = (i: number): [Vec2, Vec2] => [room.outline[i]!, room.outline[(i + 1) % room.outline.length]!];
  const selectedWall = selection?.type === "wall" && room.outline[selection.index] ? selection.index : null;

  // The corner that distances and "hinge nearer the dot" are measured from: shown for a wall and for anything on one.
  const dotWall = selectedWall
    ?? (selection?.type === "door" ? room.doors?.find((d) => d.id === selection.id)?.wall
      : selection?.type === "window" ? room.windows?.find((w) => w.id === selection.id)?.wall : undefined);

  return (
    <svg width={size.width} height={size.height} role="img" aria-label={`Top view of ${doc.name}`}>
      <polygon className="floor" points={points(room.outline)} />
      {room.obstacles.map((o) => (
        isRaised(o)
          // Raised off the floor: shown for reference only, since a flat drawing can't edit heights.
          ? <polygon key={o.id} className="obstacle raised" points={points(rectCorners(o.rect, o.pos, o.rotDeg))} />
          : <polygon key={o.id} className={`obstacle${chosen("obstacle", o.id)}`} data-pick={`obstacle:${o.id}`} points={points(rectCorners(o.rect, o.pos, o.rotDeg))} />
      ))}
      {itemShapes(doc).map((item) => {
        const c = worldToScreen(view, item.centre);
        return (
          <g key={item.id} data-item={item.id}>
            <polygon className="item" points={points(item.corners)} />
            <text className="item-name" x={c.x} y={c.y}>{item.name}</text>
          </g>
        );
      })}
      {/* Drawn after the items so that furniture can never hide a wall. */}
      <polygon className="outline" points={points(room.outline)} />
      {room.outline.map((_, i) => {
        const [a, b] = wallEnds(i);
        const vertical = Math.abs(a.x - b.x) < Math.abs(a.y - b.y);
        const state = selectedWall === i ? " selected" : highlight.includes(i) ? " changing" : "";
        return (
          <g key={i} className={vertical ? "wall-hit vertical" : "wall-hit horizontal"} data-pick={`wall:${i}`}>
            {state && line(a, b, `wall${state}`)}
            {line(a, b, "grab")}
          </g>
        );
      })}
      {(room.windows ?? []).map((w) => {
        const seg = windowSegment(w, room.outline);
        return seg && (
          <g key={w.id} className={`fixture${chosen("window", w.id)}`} data-pick={`window:${w.id}`}>
            {line(seg[0], seg[1], "window")}{line(seg[0], seg[1], "window-glass")}{line(seg[0], seg[1], "grab")}
          </g>
        );
      })}
      {(room.doors ?? []).map((d) => {
        const symbol = doorSymbol(d, room.outline);
        if (!symbol) return null;
        return (
          <g key={d.id} className={`fixture${chosen("door", d.id)}`} data-door={d.id} data-pick={`door:${d.id}`}>
            {line(symbol.opening[0], symbol.opening[1], "opening")}
            {symbol.swing && <polygon className="swing" points={points(symbol.swing)} />}
            {symbol.leaf && line(symbol.leaf[0], symbol.leaf[1], "leaf")}
            {line(symbol.opening[0], symbol.opening[1], "grab")}
          </g>
        );
      })}
      {dotWall !== undefined && room.outline[dotWall] && (() => {
        const s = worldToScreen(view, wallEnds(dotWall)[0]);
        return <circle className="start-corner" cx={s.x} cy={s.y} r={6} />;
      })()}
      {labels.map((l) => (
        <text key={l.dimension.key} className={`dimension${l.faded ? " faded" : ""}`} data-dim={l.dimension.key} role="button" tabIndex={0}
          aria-label={`${l.dimension.name}: ${l.text}. Change`} textAnchor={l.anchor} x={l.x} y={l.y}
          onClick={() => onLabel(l.dimension)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onLabel(l.dimension); } }}>
          {l.text}
        </text>
      ))}
    </svg>
  );
}

/** A box over the clicked measurement. Enter applies, Escape or clicking elsewhere cancels. */
function LabelEditor({ label, onChange, onClose }: { label: PlacedLabel; onChange: ((command: Command) => void) | undefined; onClose: () => void }) {
  const [text, setText] = useState(label.text);
  const [error, setError] = useState("");
  const apply = () => {
    const change = submit(label.dimension, text);
    if ("refused" in change) return setError(change.refused as string);
    if ("command" in change) onChange?.(change.command as Command);
    onClose();
  };
  // Centred on the text, wherever its anchor was.
  const shift = label.anchor === "start" ? 36 : label.anchor === "end" ? -36 : 0;
  return (
    <div className="editor" style={{ left: label.x + shift, top: label.y }}>
      <input
        aria-label={label.dimension.name}
        value={text}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => { setText(e.target.value); setError(""); }}
        onBlur={onClose}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); apply(); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
        }}
      />
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
