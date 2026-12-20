// Groups records into people and builds the final export. Pure functions.

import { PARTICIPANT_COLUMNS, UPLOAD_FIELD_COLUMNS } from "./contract";
import { pairId, type ActiveDecision } from "./decisions";
import type { ParticipantRow } from "./validate";

/**
 * Column order of final_export: the contract columns (ending in person_id), then the
 * upload fields typed on the Upload page (event_name, sport_name, school_district).
 * They go at the end so every column Tableau already uses keeps its position.
 * When Mia confirms the master workbook layout, reorder here; nothing else changes.
 */
export const EXPORT_COLUMNS = [...PARTICIPANT_COLUMNS, ...UPLOAD_FIELD_COLUMNS] as const;

/**
 * person_id for a group, from the group's smallest record_id: rec_000123 -> per_000123.
 * Because it comes from a record rather than a counter, a student's person_id stays the
 * same across exports unless their group gains a record with a smaller ID.
 */
export function toPersonId(recordId: string): string {
  const m = /^rec_(.+)$/.exec(recordId);
  return `per_${m ? m[1] : recordId}`;
}

export type PersonGroups = {
  /** record_id -> person_id, for every record. */
  personOf: Map<string, string>;
  /** person_id -> record_ids (sorted), only for people with 2 or more records. */
  multi: Map<string, string[]>;
};

/**
 * Links every pair currently marked "same" (union-find), so chains collapse into one
 * person: A=B and B=C puts A, B and C together even if A-C was never a candidate.
 * Decisions about records that aren't in `recordIds` (older uploads) are ignored.
 */
export function groupPeople(recordIds: string[], active: Map<string, ActiveDecision>): PersonGroups {
  const known = new Set(recordIds);
  const parent = new Map<string, string>(recordIds.map((id) => [id, id]));

  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    while (parent.get(x) !== root) {
      const next = parent.get(x)!;
      parent.set(x, root);
      x = next;
    }
    return root;
  };

  for (const [id, decision] of active) {
    if (decision.state !== "same") continue;
    const [a, b] = id.split("\u0000");
    if (!known.has(a) || !known.has(b)) continue;
    const ra = find(a);
    const rb = find(b);
    // Keep the smaller record_id as the root, so it names the group.
    if (ra === rb) continue;
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  }

  const personOf = new Map<string, string>();
  const members = new Map<string, string[]>();
  for (const id of recordIds) {
    const person = toPersonId(find(id));
    personOf.set(id, person);
    const list = members.get(person) ?? [];
    list.push(id);
    members.set(person, list);
  }

  const multi = new Map<string, string[]>();
  for (const [person, ids] of members) {
    if (ids.length > 1) multi.set(person, ids.sort());
  }
  return { personOf, multi };
}

export type Conflict = { person_id: string; record_a: string; record_b: string };

/**
 * Pairs marked "different" whose records still ended up in the same person through
 * a chain (e.g. A=B, B=C, but A≠C). The export follows the "same" links; these need
 * a reviewer to fix one of the decisions.
 */
export function findConflicts(active: Map<string, ActiveDecision>, personOf: Map<string, string>): Conflict[] {
  const out: Conflict[] = [];
  for (const [id, decision] of active) {
    if (decision.state !== "different") continue;
    const [a, b] = id.split("\u0000");
    const pa = personOf.get(a);
    if (pa && pa === personOf.get(b)) out.push({ person_id: pa, record_a: a, record_b: b });
  }
  return out.sort((x, y) => x.person_id.localeCompare(y.person_id) || pairId(x.record_a, x.record_b).localeCompare(pairId(y.record_a, y.record_b)));
}

/**
 * Every participant row with the computed person_id. Any person_id in the uploaded
 * file is replaced: the app's grouping is the source of truth.
 */
export function buildExportRows(participants: ParticipantRow[], personOf: Map<string, string>): ParticipantRow[] {
  return participants.map((p) => ({ ...p, person_id: personOf.get(p.record_id) ?? toPersonId(p.record_id) }));
}

export type ExportSummary = {
  records: number;
  people: number;
  multiRecordPeople: number;
  largestGroup: number;
};

export function summarizeExport(recordCount: number, groups: PersonGroups): ExportSummary {
  const merged = [...groups.multi.values()].reduce((n, ids) => n + ids.length, 0);
  return {
    records: recordCount,
    people: recordCount - merged + groups.multi.size,
    multiRecordPeople: groups.multi.size,
    largestGroup: Math.max(1, ...[...groups.multi.values()].map((ids) => ids.length)),
  };
}
