// Turns the append-only decision log into the current state of each pair.
// Pure functions: used by the queue, the log page, the export, and tests.

import { pairKey, type Decision } from "./contract";

export type PairState = "pending" | "same" | "different";

export type DecisionEvent = {
  id?: number;
  record_a: string;
  record_b: string;
  decision: Decision;
  reviewed_by?: string;
  reviewed_at?: string;
  /** Fingerprints of the two records when the decision was made (null for old rows). */
  fingerprint_a?: string | null;
  fingerprint_b?: string | null;
  /** The pair's score when the decision was made. */
  score?: number | null;
};

/**
 * Identifies the student behind a record ID: name_key + date of birth.
 * Must match public.record_fingerprint() in supabase/migrations/0003_decision_fingerprints.sql.
 */
export function fingerprint(nameKey: string, dob: string | null | undefined): string {
  return `${nameKey}|${dob ?? ""}`;
}

/**
 * True if a decision still applies to the current data: each record either has the
 * same fingerprint as when the decision was made, or can't be checked (the record
 * isn't in the current data, or the decision predates fingerprints).
 * False means the record ID now belongs to a different student.
 */
export function appliesTo(e: DecisionEvent, current: Map<string, string>): boolean {
  const matches = (stored: string | null | undefined, id: string) => {
    const now = current.get(id);
    return !stored || now === undefined || stored === now;
  };
  return matches(e.fingerprint_a, e.record_a) && matches(e.fingerprint_b, e.record_b);
}

export type PastDecision = { record_a: string; record_b: string; fingerprint_a?: string | null; fingerprint_b?: string | null };

/**
 * How past decisions relate to a new upload (shown on the Upload page):
 * - orphaned: pairs whose records aren't all in the new file
 * - changed:  pairs whose record IDs are in the new file but belong to different students
 */
export function compareDecisionsToData(past: PastDecision[], current: Map<string, string>) {
  const orphaned = new Set<string>();
  const changed = new Set<string>();
  for (const d of past) {
    const id = pairId(d.record_a, d.record_b);
    if (!current.has(d.record_a) || !current.has(d.record_b)) orphaned.add(id);
    else if (!appliesTo(d as DecisionEvent, current)) changed.add(id);
  }
  return { orphaned: orphaned.size, changed: changed.size };
}

export type ActiveDecision = {
  state: "same" | "different";
  reviewed_by?: string;
  reviewed_at?: string;
};

/** Stable string ID for an unordered pair. */
export function pairId(a: string, b: string): string {
  const [x, y] = pairKey(a, b);
  return `${x}\u0000${y}`;
}

/**
 * Replays decisions in log order (oldest first). Each pair keeps a stack:
 * "same"/"different" push, "undo" pops the most recent one still active.
 * So `different, undo, same` ends as "same", and `same, undo` ends as pending.
 * An undo with nothing to undo is ignored.
 */
export function replayDecisions(events: DecisionEvent[]): Map<string, ActiveDecision> {
  const stacks = new Map<string, ActiveDecision[]>();
  for (const e of events) {
    const id = pairId(e.record_a, e.record_b);
    const stack = stacks.get(id) ?? [];
    if (e.decision === "undo") stack.pop();
    else stack.push({ state: e.decision, reviewed_by: e.reviewed_by, reviewed_at: e.reviewed_at });
    stacks.set(id, stack);
  }
  const active = new Map<string, ActiveDecision>();
  for (const [id, stack] of stacks) {
    if (stack.length > 0) active.set(id, stack[stack.length - 1]);
  }
  return active;
}

/**
 * What each log row means today:
 * - active:    this decision is the pair's current state
 * - replaced:  a later decision on the same pair is in effect on top of it
 *              (it becomes active again if that later one is undone)
 * - undone:    a later "undo" reversed it
 * - undo:      an undo row that reversed `undoes` (index into the same array)
 * - noop-undo: an undo with nothing left to reverse
 * - stale:     made about different students who had these record IDs before; ignored
 */
export type LogStatus = "active" | "replaced" | "undone" | "undo" | "noop-undo" | "stale";

export type AnnotatedEvent = DecisionEvent & { status: LogStatus; undoes?: number };

/**
 * Same replay as replayDecisions(), but labels every row. Input oldest first.
 * Rows for which `applies` returns false are labelled "stale" and skipped in the replay.
 */
export function annotateLog(
  events: DecisionEvent[],
  applies: (e: DecisionEvent) => boolean = () => true,
): AnnotatedEvent[] {
  const out: AnnotatedEvent[] = events.map((e) => ({
    ...e,
    status: e.decision === "undo" ? "undo" : "active",
  }));
  const stacks = new Map<string, number[]>();
  events.forEach((e, i) => {
    if (!applies(e)) {
      out[i].status = "stale";
      return;
    }
    const id = pairId(e.record_a, e.record_b);
    const stack = stacks.get(id) ?? [];
    stacks.set(id, stack);
    if (e.decision !== "undo") {
      stack.push(i);
      return;
    }
    const undone = stack.pop();
    if (undone === undefined) {
      out[i].status = "noop-undo";
    } else {
      out[undone].status = "undone";
      out[i].undoes = undone;
    }
  });
  for (const stack of stacks.values()) {
    stack.slice(0, -1).forEach((i) => (out[i].status = "replaced"));
  }
  return out;
}

export function stateOf(active: Map<string, ActiveDecision>, a: string, b: string): PairState {
  return active.get(pairId(a, b))?.state ?? "pending";
}
