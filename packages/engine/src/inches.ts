/**
 * Reads a length the way a tape measure shows it and returns inches. Accepts a number (already inches) or text
 * such as `42 5/8`, `42-5/8`, `5/8`, `3/8"`, `107"`, `12.5`, `5' 6 1/4"`, `-1/2`. Throws on anything else, so a
 * typo in a measurement stops the run instead of silently becoming zero.
 */
export function parseInches(input: string | number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new Error(`Not a length: ${input}`);
    return input;
  }
  const original = input;
  let s = input.trim();
  const negative = s.startsWith("-");
  if (negative) s = s.slice(1).trim();
  let feet = 0;
  const f = s.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft\b)\s*(.*)$/i);
  if (f) { feet = parseFloat(f[1]!); s = f[2]!.trim(); }
  s = s.replace(/"/g, "").replace(/(\d)\s*in\b/gi, "$1").trim();
  let inches = 0;
  if (s === "" && !f) throw new Error(`Not a length: "${original}"`);
  if (s !== "") {
    // Either a whole or decimal number, a fraction, or a whole number then a fraction: "42", "12.5", "5/8", "42 5/8", "42-5/8".
    const decimal = s.match(/^(\d+(?:\.\d+)?)$/);
    const fraction = s.match(/^(\d+)\/(\d+)$/);
    const mixed = s.match(/^(\d+)(?:\s+|-)(\d+)\/(\d+)$/);
    const over = (n: string, d: string): number => {
      if (Number(d) === 0) throw new Error(`Not a length (zero denominator): "${original}"`);
      return Number(n) / Number(d);
    };
    if (decimal) inches = parseFloat(decimal[1]!);
    else if (fraction) inches = over(fraction[1]!, fraction[2]!);
    else if (mixed) inches = Number(mixed[1]) + over(mixed[2]!, mixed[3]!);
    else throw new Error(`Not a length: "${original}"`);
  }
  const total = feet * 12 + inches;
  return negative ? -total : total;
}

/** Shows inches the way you would read them: `42 5/8"`, rounded to the nearest 1/`denominator` (a power of two). */
export function formatInches(inches: number, denominator = 16): string {
  if (!Number.isFinite(inches)) return String(inches);
  const parts = Math.round(Math.abs(inches) * denominator);
  const whole = Math.floor(parts / denominator), rem = parts % denominator;
  let frac = "";
  if (rem !== 0) {
    let n = rem, d = denominator;
    while (n % 2 === 0) { n /= 2; d /= 2; }
    frac = `${n}/${d}`;
  }
  const body = whole === 0 && frac ? frac : frac ? `${whole} ${frac}` : String(whole);
  return `${inches < 0 && parts > 0 ? "-" : ""}${body}"`;
}
