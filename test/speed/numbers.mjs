// The arithmetic and the tables of the speed measurements.

/** Milliseconds on the one clock every process of this Mac shares, so stamps taken in two of them can be compared. */
export const now = () => performance.timeOrigin + performance.now();

/** The smallest value that at least the share `q` of all values do not exceed. */
export const quantile = (values, q) => values.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(q * values.length) - 1)];
export const median = (values) => quantile(values, 0.5);
export const sum = (values) => values.reduce((a, b) => a + b, 0);

/** How much of the time between two moments the spans cover, however they overlap. */
export function covered(spans, from, to) {
  let total = 0, reached = from;
  for (const [start, end] of spans.toSorted((a, b) => a[0] - b[0])) {
    const next = Math.min(end, to);
    total += Math.max(0, next - Math.max(start, reached));
    reached = Math.max(reached, next);
  }
  return total;
}

const shown = (v) => v === undefined ? "–" : typeof v !== "number" ? String(v) : v.toFixed(v < 10 ? 1 : 0);
/** Prints rows of plain objects as a table, a column for each key. */
export function table(title, rows) {
  const heads = Object.keys(rows[0]);
  const lines = [heads, ...rows.map((row) => heads.map((head) => shown(row[head])))];
  const widths = heads.map((_, i) => Math.max(...lines.map((line) => line[i].length)));
  console.log(`\n${title}`);
  for (const line of lines) {
    console.log("  " + line.map((cell, i) => i ? cell.padStart(widths[i]) : cell.padEnd(widths[i])).join("  "));
  }
}
