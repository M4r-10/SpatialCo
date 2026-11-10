/** Integer millimetres: the engine's only length unit. */
export type Mm = number;

const MM_PER_INCH = 25.4;

export function inchesToMm(inches: number): Mm {
  return Math.round(inches * MM_PER_INCH);
}

export function mmToInches(mm: Mm): number {
  return mm / MM_PER_INCH;
}

export function cmToMm(cm: number): Mm {
  return Math.round(cm * 10);
}
