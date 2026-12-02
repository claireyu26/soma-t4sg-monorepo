import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadExportData } from "./data";
import { stateOf } from "./decisions";
import { buildExportRows, findConflicts, groupPeople, summarizeExport } from "./export";

/** Loads the current data and computes person_ids, conflicts and counts. */
export async function computeExport(supabase: SupabaseClient) {
  const { participants, candidates, active, staleCount } = await loadExportData(supabase);
  const groups = groupPeople(
    participants.map((p) => p.record_id),
    active,
  );
  return {
    participants,
    staleCount,
    rows: buildExportRows(participants, groups.personOf),
    groups,
    conflicts: findConflicts(active, groups.personOf),
    summary: summarizeExport(participants.length, groups),
    pendingPairs: candidates.filter((c) => stateOf(active, c.record_a, c.record_b) === "pending").length,
  };
}

export function exportFileName(ext: "xlsx" | "csv") {
  return `final_export_${new Date().toISOString().slice(0, 10)}.${ext}`;
}
