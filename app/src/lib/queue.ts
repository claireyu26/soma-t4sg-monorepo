// Builds the review queue from candidates, records and decisions. Pure functions.

import { SCORE_BANDS } from "./contract";
import { pairId, stateOf, type ActiveDecision } from "./decisions";
import type { CandidateRow, ParticipantRow } from "./validate";

/** What the reviewer sees for each record. name_key and person_id are internal. */
export type QueueRecord = Omit<ParticipantRow, "name_key" | "person_id">;

export type QueuePair = CandidateRow & { id: string; a: QueueRecord; b: QueueRecord };

export const SCORE_FILTERS = {
  "5-10": { min: 5, max: 10, label: "5-10 (likely + possible)" },
  "9-10": { min: 9, max: 10, label: "9-10 (likely same)" },
  "5-8": { min: 5, max: 8, label: "5-8 (possible)" },
  "1-4": { min: 1, max: 4, label: "1-4 (unlikely)" },
  "1-10": { min: 1, max: 10, label: "All scores" },
} as const;

export type ScoreFilter = keyof typeof SCORE_FILTERS;
export const DEFAULT_SCORE_FILTER: ScoreFilter = "5-10"; // 1-4 hidden by default (Guidelines)

/** School filter value meaning "either record has no school". "" means all schools. */
export const BLANK_SCHOOL = "__blank__";

export type QueueFilter = { score: ScoreFilter; school: string };

export function parseFilter(params: Record<string, string | string[] | undefined>): QueueFilter {
  const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const score = first(params.score);
  return {
    score: score in SCORE_FILTERS ? (score as ScoreFilter) : DEFAULT_SCORE_FILTER,
    school: first(params.school),
  };
}

function matchesSchool(pair: QueuePair, school: string): boolean {
  if (school === "") return true;
  if (school === BLANK_SCHOOL) return !pair.a.school_name || !pair.b.school_name;
  return pair.a.school_name === school || pair.b.school_name === school;
}

/**
 * Pending pairs that match the filter, highest score first.
 * Pairs with an active decision (same or different) never appear, so a pair
 * marked "different" stays gone unless that decision is undone.
 */
export function buildQueue(
  candidates: CandidateRow[],
  records: Map<string, QueueRecord>,
  active: Map<string, ActiveDecision>,
  filter: QueueFilter,
): QueuePair[] {
  const { min, max } = SCORE_FILTERS[filter.score];
  const out: QueuePair[] = [];
  for (const c of candidates) {
    if (c.score < min || c.score > max) continue;
    if (stateOf(active, c.record_a, c.record_b) !== "pending") continue;
    const a = records.get(c.record_a);
    const b = records.get(c.record_b);
    if (!a || !b) continue; // can't happen after upload validation; skip defensively
    const pair: QueuePair = { ...c, id: pairId(c.record_a, c.record_b), a, b };
    if (matchesSchool(pair, filter.school)) out.push(pair);
  }
  return out.sort(
    (x, y) => y.score - x.score || x.record_a.localeCompare(y.record_a) || x.record_b.localeCompare(y.record_b),
  );
}

/** Pending pairs scored 9-10 (for bulk confirm), within the school filter. */
export function pendingHighPairs(
  candidates: CandidateRow[],
  records: Map<string, QueueRecord>,
  active: Map<string, ActiveDecision>,
  school: string,
): QueuePair[] {
  const { min, max } = SCORE_BANDS.high;
  return buildQueue(candidates, records, active, { score: "1-10", school }).filter(
    (p) => p.score >= min && p.score <= max,
  );
}
