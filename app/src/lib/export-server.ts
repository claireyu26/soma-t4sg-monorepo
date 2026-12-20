import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadExportData, loadMergeChoices, loadMergeSettings } from "./data";
import { stateOf } from "./decisions";
import { buildExportRows, findConflicts, groupPeople, summarizeExport } from "./export";
import { applyMergeChoices, findValueConflicts, summarizeConflicts } from "./merge";

/** Loads the current data and computes person_ids, conflicts, merged values and counts. */
export async function computeExport(supabase: SupabaseClient) {
  const [{ participants, candidates, active, staleCount }, mergeSettings, mergeChoices] = await Promise.all([
    loadExportData(supabase),
    loadMergeSettings(supabase),
    loadMergeChoices(supabase),
  ]);
  const groups = groupPeople(
    participants.map((p) => p.record_id),
    active,
  );
  const byId = new Map(participants.map((p) => [p.record_id, p]));
  // Fields where a merged person's records disagree, and which value each keeps.
  const valueConflicts = findValueConflicts(groups.multi, byId, mergeSettings, mergeChoices);
  return {
    participants,
    staleCount,
    rows: applyMergeChoices(buildExportRows(participants, groups.personOf), valueConflicts),
    groups,
    conflicts: findConflicts(active, groups.personOf),
    valueConflicts,
    mergeSettings,
    mergeSummary: summarizeConflicts(valueConflicts),
    summary: summarizeExport(participants.length, groups),
    pendingPairs: candidates.filter((c) => stateOf(active, c.record_a, c.record_b) === "pending").length,
  };
}

export function exportFileName(ext: "xlsx" | "csv") {
  return `final_export_${new Date().toISOString().slice(0, 10)}.${ext}`;
}
