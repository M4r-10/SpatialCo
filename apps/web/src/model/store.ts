import { applyCommand } from "./document";
import type { Command, PlanDocument } from "./document";

export interface PlanState {
  doc: PlanDocument;
  canUndo: boolean;
  canRedo: boolean;
}

export interface PlanStore {
  getState(): PlanState;
  dispatch(cmd: Command): void;
  undo(): void;
  redo(): void;
  /** Calls `listener` after every change. Returns a function that stops it. */
  subscribe(listener: () => void): () => void;
}

/**
 * Holds the plan and its undo history. Past versions are whole documents, which is cheap because unchanged parts are
 * shared. The state object only changes identity when something changed, as React's `useSyncExternalStore` needs.
 */
export function createPlanStore(initial: PlanDocument, limit = 200): PlanStore {
  let past: PlanDocument[] = [];
  let future: PlanDocument[] = [];
  let state: PlanState = { doc: initial, canUndo: false, canRedo: false };
  const listeners = new Set<() => void>();
  const set = (doc: PlanDocument): void => {
    state = { doc, canUndo: past.length > 0, canRedo: future.length > 0 };
    for (const l of listeners) l();
  };

  return {
    getState: () => state,
    dispatch(cmd) {
      const next = applyCommand(state.doc, cmd);
      if (next === state.doc) return;
      past = [...past, state.doc].slice(-limit);
      future = [];
      set(next);
    },
    undo() {
      const previous = past[past.length - 1];
      if (!previous) return;
      past = past.slice(0, -1);
      future = [state.doc, ...future];
      set(previous);
    },
    redo() {
      const [next, ...rest] = future;
      if (!next) return;
      future = rest;
      past = [...past, state.doc];
      set(next);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
