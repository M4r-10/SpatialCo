export type Selection =
  | { type: "wall"; index: number }
  | { type: "door" | "window" | "obstacle"; id: string }
  | null;
