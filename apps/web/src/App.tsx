import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createPlanStore } from "./model/store";
import { roomProblems } from "./model/problems";
import { applyCommand } from "./model/document";
import type { Command } from "./model/document";
import { startingPlan } from "./sample";
import { dragCommand, dragLabel } from "./view/drag";
import { Inspector } from "./view/Inspector";
import { PlanView } from "./view/PlanView";
import type { Selection } from "./view/selection";
import "./app.css";

const isTyping = (target: EventTarget | null): boolean => target instanceof HTMLElement && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName);

export function App() {
  const [store] = useState(() => createPlanStore(startingPlan()));
  const { doc, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const [selection, setSelection] = useState<Selection>(null);
  const [details, setDetails] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [highlight, setHighlight] = useState<number[]>([]);
  const [message, setMessage] = useState("");
  /** The command a drag in progress would make: shown as a preview and recorded as one step when let go. */
  const [pending, setPending] = useState<Command | null>(null);

  const preview = useMemo(() => (pending ? applyCommand(doc, pending) : null), [doc, pending]);
  const problems = useMemo(() => roomProblems(doc), [doc]);

  const dispatch = (cmd: Command) => { setMessage(""); store.dispatch(cmd); };
  const select = (next: Selection) => { setSelection(next); setHighlight([]); setMessage(""); };
  // Wall numbers can change when history moves, so a selected wall is let go.
  const history = (step: "undo" | "redo") => { store[step](); setSelection((s) => (s?.type === "wall" ? null : s)); setMessage(""); };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return; // text fields keep their own undo and delete
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); history(e.shiftKey ? "redo" : "undo"); }
      else if ((e.key === "Delete" || e.key === "Backspace") && selection && selection.type !== "wall") {
        e.preventDefault();
        dispatch({ type: "removeFixture", id: selection.id });
        select(null);
      } else if (e.key === "Escape") select(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <main className="app">
      <header>
        <h1>{doc.name}</h1>
        <button className="panel-toggle" aria-pressed={panelOpen} aria-controls="side-panel" onClick={() => setPanelOpen((open) => !open)}>
          Edit{!panelOpen && problems.length > 0 ? ` (${problems.length} to check)` : ""}
        </button>
        <button onClick={() => history("undo")} disabled={!canUndo}>Undo</button>
        <button onClick={() => history("redo")} disabled={!canRedo}>Redo</button>
        <span className="hint">Scroll to zoom, drag to move</span>
        {doc.notices?.map((n) => <p key={n} className="notice">{n}</p>)}
      </header>
      <div className="workspace">
        <PlanView
          doc={preview ?? doc}
          selection={selection}
          highlight={highlight}
          details={details}
          onChange={dispatch}
          // A new wall length keeps the dotted corner and moves the next two walls.
          onEditingWall={(wall) => setHighlight(wall === null ? [] : [(wall + 1) % doc.room.outline.length, (wall + 2) % doc.room.outline.length])}
          dragText={pending ? dragLabel(doc, pending) : ""}
          onSelect={select}
          onDrag={(pick, from, to) => {
            const { command, refused } = dragCommand(doc, pick, from, to, pending);
            // A refused position keeps showing the last good one, with the reason.
            if (command) setPending(command);
            setMessage(refused ?? "");
          }}
          onDrop={() => {
            if (pending) {
              store.dispatch(pending);
              // Removing or adding a step renumbers walls.
              if (store.getState().doc.room.outline.length !== doc.room.outline.length) setSelection(null);
            }
            setPending(null);
          }}
        />
        {!panelOpen && message && <p className="refused floating" role="alert">{message}</p>}
        {/* Hidden rather than removed, so a half-typed value and the chosen tab survive closing it. */}
        <aside id="side-panel" hidden={!panelOpen}>
          {message && <p className="refused" role="alert">{message}</p>}
          <Inspector doc={doc} selection={selection} dispatch={dispatch} onSelect={select} onRefused={setMessage} details={details} onToggleDetails={() => { setDetails((on) => !on); setHighlight([]); }} />
          {problems.length > 0 && (
            <section className="problems">
              <h2>Needs attention</h2>
              <ul>
                {problems.map((p) => {
                  const kind = doc.room.doors?.some((d) => d.id === p.target) ? "door"
                    : doc.room.windows?.some((w) => w.id === p.target) ? "window"
                    : doc.room.obstacles.some((o) => o.id === p.target) ? "obstacle" : null;
                  return <li key={p.id}>{kind ? <button className="link" onClick={() => select({ type: kind, id: p.target! })}>{p.text}</button> : p.text}</li>;
                })}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </main>
  );
}
