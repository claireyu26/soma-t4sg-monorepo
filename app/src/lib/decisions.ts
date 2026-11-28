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
};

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
 */
export type LogStatus = "active" | "replaced" | "undone" | "undo" | "noop-undo";

export type AnnotatedEvent = DecisionEvent & { status: LogStatus; undoes?: number };

/** Same replay as replayDecisions(), but labels every row. Input oldest first. */
export function annotateLog(events: DecisionEvent[]): AnnotatedEvent[] {
  const out: AnnotatedEvent[] = events.map((e) => ({
    ...e,
    status: e.decision === "undo" ? "undo" : "active",
  }));
  const stacks = new Map<string, number[]>();
  events.forEach((e, i) => {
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
