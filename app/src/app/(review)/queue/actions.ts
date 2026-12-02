"use server";

import { revalidatePath } from "next/cache";
import { requireReviewer } from "@/lib/auth";
import { pairKey } from "@/lib/contract";
import { loadPairEvents, loadReviewData } from "@/lib/data";
import { replayDecisions, stateOf } from "@/lib/decisions";
import { pendingHighPairs } from "@/lib/queue";
import { createClient } from "@/lib/supabase/server";

export type ActionResult = { ok: true; count?: number } | { ok: false; message: string };

const RELOAD = "Reload the page to see the latest queue.";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Normalizes untrusted input into a sorted pair, or returns an error message. */
function cleanPair(recordA: unknown, recordB: unknown): [string, string] | string {
  if (typeof recordA !== "string" || typeof recordB !== "string" || !recordA || !recordB) {
    return "Missing record IDs.";
  }
  if (recordA === recordB) return "A record can't be paired with itself.";
  return pairKey(recordA, recordB);
}

async function pairExists(supabase: Supabase, a: string, b: string) {
  const { count, error } = await supabase
    .from("match_candidates")
    .select("*", { count: "exact", head: true })
    .eq("record_a", a)
    .eq("record_b", b);
  if (error) throw new Error(`Could not read candidates: ${error.message}`);
  return (count ?? 0) > 0;
}

async function currentState(supabase: Supabase, a: string, b: string) {
  const events = await loadPairEvents(supabase, a, b);
  const active = replayDecisions(events);
  return {
    state: stateOf(active, a, b),
    by: active.values().next().value?.reviewed_by,
    eventCount: events.length,
  };
}

/** Marks a pending pair as the same person or different people. */
export async function recordDecision(
  recordA: string,
  recordB: string,
  decision: "same" | "different",
): Promise<ActionResult> {
  await requireReviewer();
  if (decision !== "same" && decision !== "different") return { ok: false, message: "Unknown decision." };
  const pair = cleanPair(recordA, recordB);
  if (typeof pair === "string") return { ok: false, message: pair };
  const [a, b] = pair;

  const supabase = await createClient();
  if (!(await pairExists(supabase, a, b))) {
    return { ok: false, message: `This pair isn't in the current data. ${RELOAD}` };
  }
  // Guards against two reviewers deciding the same pair at once.
  const current = await currentState(supabase, a, b);
  if (current.state !== "pending") {
    return { ok: false, message: `${current.by ?? "Someone"} already marked this pair "${current.state}". ${RELOAD}` };
  }

  // reviewed_by and reviewed_at are set by the database from the signed-in user.
  const { error } = await supabase.from("decisions").insert({ record_a: a, record_b: b, decision });
  if (error) {
    console.error("insert decision failed:", error.code, error.message);
    return { ok: false, message: "Could not save the decision. Try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Undoes the most recent active decision on a pair (logs an "undo" row).
 * `expectedEventCount` is how many log rows the reviewer saw for this pair; if
 * someone has changed the pair since, nothing is saved, so an undo never
 * reverses a decision the reviewer didn't see.
 */
export async function undoDecision(
  recordA: string,
  recordB: string,
  expectedEventCount?: number,
): Promise<ActionResult> {
  await requireReviewer();
  const pair = cleanPair(recordA, recordB);
  if (typeof pair === "string") return { ok: false, message: pair };
  const [a, b] = pair;

  const supabase = await createClient();
  const current = await currentState(supabase, a, b);
  if (expectedEventCount !== undefined && current.eventCount !== expectedEventCount) {
    return { ok: false, message: `Someone changed this pair since the page loaded. Nothing was undone. ${RELOAD}` };
  }
  if (current.state === "pending") {
    return { ok: false, message: `This pair has no decision to undo. ${RELOAD}` };
  }
  const { error } = await supabase.from("decisions").insert({ record_a: a, record_b: b, decision: "undo" });
  if (error) {
    console.error("insert undo failed:", error.code, error.message);
    return { ok: false, message: "Could not undo. Try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Marks every pending 9-10 pair (within the school filter) as the same person.
 * Each pair gets its own logged decision, so each can be undone individually.
 * `expectedCount` is what the reviewer saw; if the queue changed since, nothing is saved.
 */
export async function bulkConfirmHigh(school: string, expectedCount: number): Promise<ActionResult> {
  await requireReviewer();
  const supabase = await createClient();
  const data = await loadReviewData(supabase);
  const pairs = pendingHighPairs(data.candidates, data.records, data.active, typeof school === "string" ? school : "");

  if (pairs.length !== expectedCount) {
    return { ok: false, message: `The queue changed while you were looking. Nothing was saved. ${RELOAD}` };
  }
  if (pairs.length === 0) return { ok: true, count: 0 };

  const { error } = await supabase
    .from("decisions")
    .insert(pairs.map((p) => ({ record_a: p.record_a, record_b: p.record_b, decision: "same" })));
  if (error) {
    console.error("bulk confirm failed:", error.code, error.message);
    return { ok: false, message: "Could not save. Nothing was changed. Try again." };
  }
  revalidatePath("/", "layout");
  return { ok: true, count: pairs.length };
}
