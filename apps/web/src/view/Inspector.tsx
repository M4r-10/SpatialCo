import { useState } from "react";
import { leafRadius, parseInches, wallFrame } from "@spatialco/engine";
import type { Door, Obstacle, RoomGeometry, Window } from "@spatialco/engine";
import { freeSpot, isRaised, refusal } from "../model/collision";
import type { Command, PlanDocument } from "../model/document";
import { splitWall } from "../model/walls";
import { showLength } from "./dimensions";
import type { Selection } from "./selection";

const MM = 25.4;
const toMm = (inches: number): number => inches * MM;
export { showLength };

/** A length typed the way a tape shows it. Only a changed text is applied, so looking at a value never rounds it. */
function LengthField({ label, value, onCommit }: { label: string; value: number; onCommit: (mm: number) => void }) {
  const shown = showLength(value);
  const [text, setText] = useState(shown);
  const [error, setError] = useState("");
  const commit = () => {
    if (text.trim() === shown) { setError(""); return; }
    try {
      const mm = toMm(parseInches(text));
      setError("");
      setText(shown); // an accepted value arrives as a new field; a refused one falls back to what is true
      onCommit(mm);
    } catch {
      setError('Type a length like 42 5/8 or 3\' 6"');
    }
  };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setText(shown); setError(""); } }}
      />
      {error && <small role="alert">{error}</small>}
    </label>
  );
}

/** The first of `base`, `base-2`, `base-3`... not already used by a door, window or obstacle. */
export function freeId(room: RoomGeometry, base: string): string {
  const used = new Set([...(room.doors ?? []), ...(room.windows ?? []), ...room.obstacles].map((x) => x.id));
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  return id;
}

export function newDoor(room: RoomGeometry, wall: number): Door {
  const len = wallFrame(room.outline, wall)!.len;
  return { id: freeId(room, "door"), wall, offset: len / 2, width: Math.min(toMm(32), len), height: toMm(80), hinge: "right", swing: "in", entrance: true };
}

export function newWindow(room: RoomGeometry, wall: number): Window {
  const len = wallFrame(room.outline, wall)!.len;
  return { id: freeId(room, "window"), wall, offset: len / 2, width: Math.min(toMm(36), len), sill: toMm(36), top: toMm(80) };
}

/** A floor-standing obstacle, 24 x 12 x 24 inches, in the free spot nearest the middle of the room, or null if none fits. */
export function newObstacle(doc: PlanDocument): Obstacle | null {
  const obstacle: Obstacle = {
    id: freeId(doc.room, "obstacle"), rotDeg: 0, rect: { cx: 0, cy: 0, w: toMm(24), d: toMm(12) }, z0: 0, z1: toMm(24), pos: { x: 0, y: 0 },
  };
  const pos = freeSpot(doc, obstacle);
  return pos && { ...obstacle, pos };
}

interface Props {
  doc: PlanDocument;
  selection: Selection;
  dispatch: (cmd: Command) => void;
  onSelect: (selection: Selection) => void;
  onRefused: (reason: string) => void;
  /** Whether measurements are written on the drawing. */
  details?: boolean;
  onToggleDetails?: () => void;
}

/** What is selected, if it still exists. */
function selected({ doc, selection }: Props) {
  const { room } = doc;
  if (selection?.type === "wall" && room.outline[selection.index]) return { type: "wall" as const, index: selection.index };
  if (selection?.type === "door") { const door = room.doors?.find((d) => d.id === selection.id); if (door) return { type: "door" as const, door }; }
  if (selection?.type === "window") { const win = room.windows?.find((w) => w.id === selection.id); if (win) return { type: "window" as const, win }; }
  if (selection?.type === "obstacle") {
    const obstacle = room.obstacles.find((o) => o.id === selection.id);
    if (obstacle) return { type: "obstacle" as const, obstacle };
  }
  return null;
}

const NAMES = { wall: "Wall", door: "Door", window: "Window", obstacle: "Obstacle" };

const remove = ({ dispatch, onSelect }: Props, id: string) => () => { dispatch({ type: "removeFixture", id }); onSelect(null); };

const putDoor = ({ dispatch }: Props, door: Door) => (change: Partial<Door>) => dispatch({ type: "putDoor", door: { ...door, ...change } });

const runSplit = ({ doc, dispatch, onRefused }: Props, wall: number) => (distance: number) => {
  const edit = splitWall(doc, wall, distance);
  if (edit.ok) dispatch({ type: "splitWall", wall, distance }); else onRefused(edit.reason);
};

function addObstacle({ doc, dispatch, onSelect, onRefused }: Props): void {
  const obstacle = newObstacle(doc);
  if (!obstacle) return onRefused("There is no free space for an obstacle.");
  dispatch({ type: "putObstacle", obstacle });
  onSelect({ type: "obstacle", id: obstacle.id });
}

/** The side panel: actions, plus the few numbers a flat drawing can't show (heights, and an obstacle's position). */
export function Inspector(props: Props) {
  return (
    <>
      <section className="actions">
        <button onClick={() => addObstacle(props)}>Add obstacle</button>
        <button aria-pressed={!!props.details} onClick={props.onToggleDetails}>{props.details ? "Hide details" : "Show details"}</button>
      </section>
      <SelectionPanel {...props} />
    </>
  );
}

/** What can be done with the thing that is selected. */
function SelectionPanel(props: Props) {
  const { doc, dispatch, onSelect } = props;
  const what = selected(props);
  if (!what) {
    return (
      <section>
        <p>Click something to change it, or drag it to move it. To add a door or window, click a wall first.</p>
        <p className="note">An obstacle is anything you can't move that stands on the floor: a radiator, column or built-in cabinet.</p>
      </section>
    );
  }
  return (
    <section>
      <h2>{NAMES[what.type]}</h2>
      {what.type === "wall" && (
        <>
          <button onClick={() => runSplit(props, what.index)(wallFrame(doc.room.outline, what.index)!.len / 2)}>Split in half</button>
          <button onClick={() => { const door = newDoor(doc.room, what.index); dispatch({ type: "putDoor", door }); onSelect({ type: "door", id: door.id }); }}>Add door</button>
          <button onClick={() => { const window = newWindow(doc.room, what.index); dispatch({ type: "putWindow", window }); onSelect({ type: "window", id: window.id }); }}>Add window</button>
          <LengthField key={`split:${what.index}:${wallFrame(doc.room.outline, what.index)!.len}`} label="Split this far from the dot" value={wallFrame(doc.room.outline, what.index)!.len / 2} onCommit={runSplit(props, what.index)} />
          <p className="note">Drag the wall to push or pull it. After splitting, drag one part to make a step or alcove.</p>
        </>
      )}
      {what.type === "door" && (
        <>
          <label className="field">
            <span>Hinge side</span>
            {/* In the engine, "left" is toward the far end of the wall. */}
            <select value={what.door.hinge} onChange={(e) => putDoor(props, what.door)({ hinge: e.target.value as Door["hinge"] })}>
              <option value="right">Nearer the dot</option>
              <option value="left">Farther from the dot</option>
            </select>
          </label>
          <label className="field">
            <span>Opens</span>
            <select value={what.door.swing} onChange={(e) => putDoor(props, what.door)({ swing: e.target.value as Door["swing"] })}>
              <option value="in">Into the room</option>
              <option value="out">Out of the room</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={what.door.entrance} onChange={(e) => putDoor(props, what.door)({ entrance: e.target.checked })} /> This is an entrance</label>
          <DoorSizes {...props} door={what.door} />
          <button onClick={remove(props, what.door.id)}>Delete door</button>
        </>
      )}
      {what.type === "window" && (
        <>
          <WindowSizes {...props} win={what.win} />
          <button onClick={remove(props, what.win.id)}>Delete window</button>
        </>
      )}
      {what.type === "obstacle" && (
        <>
          <ObstacleSizes {...props} obstacle={what.obstacle} />
          <button onClick={remove(props, what.obstacle.id)}>Delete obstacle</button>
        </>
      )}
    </section>
  );
}

function DoorSizes(props: Props & { door: Door }) {
  const { door } = props;
  const put = putDoor(props, door);
  return (
    <>
      <LengthField key={`l:${leafRadius(door)}`} label="Door slab width" value={leafRadius(door)} onCommit={(v) => put({ leafWidth: v })} />
      <LengthField key={`h:${door.height}`} label="Height" value={door.height} onCommit={(height) => put({ height })} />
    </>
  );
}

function WindowSizes({ win, dispatch }: Props & { win: Window }) {
  const put = (change: Partial<Window>) => dispatch({ type: "putWindow", window: { ...win, ...change } });
  return (
    <>
      <LengthField key={`s:${win.sill}`} label="Floor to sill" value={win.sill} onCommit={(sill) => put({ sill })} />
      <LengthField key={`t:${win.top}`} label="Floor to top" value={win.top} onCommit={(top) => put({ top })} />
    </>
  );
}

function AngleField({ value, onCommit }: { value: number; onCommit: (degrees: number) => void }) {
  const shown = String(Math.round(value * 100) / 100);
  const [text, setText] = useState(shown);
  const commit = () => {
    const degrees = Number(text);
    setText(shown); // an accepted value arrives as a new field
    if (text.trim() !== "" && text.trim() !== shown && Number.isFinite(degrees)) onCommit(((degrees % 360) + 360) % 360);
  };
  return (
    <label className="field">
      <span>Rotation (degrees, counter-clockwise)</span>
      <input value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </label>
  );
}

function ObstacleSizes({ doc, obstacle: o, dispatch, onRefused }: Props & { obstacle: Obstacle }) {
  if (isRaised(o)) return <p className="note">This is raised off the floor, so it will be edited in the 3D planner.</p>;
  // A typed value that would make it overlap something is refused, with the reason.
  const put = (change: Partial<Obstacle>) => {
    const next = { ...o, ...change };
    const why = !(next.z1 > 0) ? "Sizes must be above zero." : refusal(doc, next);
    if (why) onRefused(why); else dispatch({ type: "putObstacle", obstacle: next });
  };
  // The key includes the whole obstacle so that a refused value snaps back to the real one.
  const key = JSON.stringify(o);
  return (
    <>
      <LengthField key={`h:${key}`} label="How tall" value={o.z1} onCommit={(z1) => put({ z1 })} />
      <LengthField key={`x:${key}`} label="X" value={o.pos.x} onCommit={(x) => put({ pos: { x, y: o.pos.y } })} />
      <LengthField key={`y:${key}`} label="Y" value={o.pos.y} onCommit={(y) => put({ pos: { x: o.pos.x, y } })} />
      <AngleField key={`r:${key}`} value={o.rotDeg} onCommit={(rotDeg) => put({ rotDeg })} />
      <p className="note">X and Y are the position of its centre in the room's own coordinates (X to the right, Y up). Moving a wall doesn't change them.</p>
    </>
  );
}
