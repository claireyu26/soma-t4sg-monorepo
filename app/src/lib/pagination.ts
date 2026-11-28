/**
 * Page numbers to show in a pager: always the first and last page, plus `around`
 * pages on each side of the current one, with "gap" where pages are skipped.
 * e.g. pageList(6, 20) -> [1, "gap", 5, 6, 7, "gap", 20]
 */
export function pageList(current: number, count: number, around = 1): (number | "gap")[] {
  if (count <= 1) return [1];
  const pages = new Set<number>([1, count]);
  for (let p = current - around; p <= current + around; p++) {
    if (p >= 1 && p <= count) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev === 2) out.push(prev + 1); // fill a single missing page
    else if (prev !== undefined && p - prev > 2) out.push("gap");
    out.push(p);
  });
  return out;
}

/** Clamps a requested page number (from the URL) to 1..count. */
export function clampPage(requested: number, count: number): number {
  if (!Number.isFinite(requested)) return 1;
  return Math.min(Math.max(1, Math.trunc(requested)), Math.max(1, count));
}
