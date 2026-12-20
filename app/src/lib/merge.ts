// Which value to keep when records of one person disagree. Pure functions.
//
// Records marked "same person" share a person_id, but the export keeps one row per record
// (one per roster appearance), each with the values its roster gave. So one person can be
// "Athlete" on one row and "Unified Partner" on another. Here reviewers decide, per field,
// whether each row keeps its own value (the default, and how the export always worked) or
// every row of that person gets one chosen value: picked by a rule, or by hand.
//
// Only fields that describe the person can conflict. School, grade, school year and event
// describe one participation and legitimately differ between a student's records.

import type { ParticipantRow } from "./validate";

export const MERGE_RULES = {
  keep_each: {
    label: "Keep each record's own value (no change)",
    help: "The export shows each record exactly as its roster had it. Pick values by hand where you want them the same.",
  },
  most_recent_upload: {
    label: "Prefer the most recently uploaded file",
    help: "Use the value from the record whose roster file was uploaded last.",
  },
  most_recent_school_year: {
    label: "Prefer the most recent school year",
    help: "Use the value from the record with the latest school year (ties: the most recently uploaded).",
  },
  prefer_file: {
    label: "Prefer a chosen source file",
    help: "Use the value from the chosen file when the person has a record from it; otherwise the most recently uploaded.",
  },
} as const;
export type MergeRule = keyof typeof MERGE_RULES;
export const isMergeRule = (v: unknown): v is MergeRule => typeof v === "string" && v in MERGE_RULES;

export type MergeSettings = { rule: MergeRule; preferred_file: string | null };
export const DEFAULT_MERGE_SETTINGS: MergeSettings = { rule: "keep_each", preferred_file: null };

type Col = keyof ParticipantRow;
export const MERGE_FIELDS = [
  { key: "name", label: "Name", columns: ["first_name", "last_name"] as Col[] },
  { key: "dob", label: "Date of birth", columns: ["dob", "dob_is_estimated"] as Col[] },
  { key: "gender", label: "Gender", columns: ["gender"] as Col[] },
  { key: "role", label: "Role", columns: ["role"] as Col[] },
  { key: "student_id", label: "Student ID", columns: ["student_id"] as Col[] },
] as const;
export type MergeFieldKey = (typeof MERGE_FIELDS)[number]["key"];
export const isMergeField = (v: unknown): v is MergeFieldKey => MERGE_FIELDS.some((f) => f.key === v);

/** A reviewer's pick: in this person's group, use this record's value for this field. */
export type MergeChoice = { group_key: string; field: MergeFieldKey; record_id: string };

export type MergeOption = {
  record_id: string;
  value: string;
  source_file: string;
  school_year: string | null;
  uploaded_at: string | null;
  estimated: boolean;
};

export type ValueConflict = {
  person_id: string;
  group_key: string;
  field: MergeFieldKey;
  label: string;
  /** One per record that has a value (blank / "Unknown" values never conflict). */
  options: MergeOption[];
  /** What the rule picks (null = each record keeps its own). */
  auto: string | null;
  /** A reviewer's pick, if any (and still valid). */
  manual: string | null;
  /** manual ?? auto: the record whose value every record in the group gets. */
  chosen: string | null;
};

/** The person's record_ids, sorted: identifies the group a choice was made for. A changed group needs choosing again. */
export function groupKey(recordIds: string[]): string {
  return [...recordIds].sort().join(",");
}

/** The value shown and compared for a field ("" = blank, never conflicts). */
export function fieldValue(r: ParticipantRow, field: MergeFieldKey): string {
  switch (field) {
    case "name":
      return `${r.first_name} ${r.last_name}`.trim();
    case "dob":
      return r.dob ?? "";
    case "gender":
      return r.gender === "Unknown" ? "" : r.gender;
    case "role":
      return r.role === "Unknown" ? "" : r.role;
    case "student_id":
      return r.student_id ?? "";
  }
}

const norm = (s: string) => s.trim().toLocaleLowerCase("en-US").replace(/\s+/g, " ");
const fileOf = (sourceFile: string) => sourceFile.split("#")[0];

/** Newest first: by upload time, then school year, then record_id (so results never depend on order). */
function byRecentUpload(a: MergeOption, b: MergeOption): number {
  return (b.uploaded_at ?? "").localeCompare(a.uploaded_at ?? "") || (b.school_year ?? "").localeCompare(a.school_year ?? "") || a.record_id.localeCompare(b.record_id);
}
function byRecentYear(a: MergeOption, b: MergeOption): number {
  return (b.school_year ?? "").localeCompare(a.school_year ?? "") || byRecentUpload(a, b);
}

/** An estimated date of birth when another record has a real one: never used for the person. */
export function outranked(option: MergeOption, options: MergeOption[]): boolean {
  return option.estimated && options.some((o) => !o.estimated);
}

/** The record a rule picks among the options, or null for keep_each. */
export function pickByRule(options: MergeOption[], field: MergeFieldKey, settings: MergeSettings): string | null {
  if (settings.rule === "keep_each" || options.length === 0) return null;
  // A real date of birth always beats one estimated from grade.
  let pool = options;
  if (field === "dob" && pool.some((o) => !o.estimated)) pool = pool.filter((o) => !o.estimated);
  if (settings.rule === "prefer_file" && settings.preferred_file) {
    const fromFile = pool.filter((o) => fileOf(o.source_file) === settings.preferred_file);
    if (fromFile.length) pool = fromFile;
  }
  const sorted = [...pool].sort(settings.rule === "most_recent_school_year" ? byRecentYear : byRecentUpload);
  return sorted[0].record_id;
}

/**
 * Every field where a merged person's records disagree, with the rule's pick and any
 * reviewer pick. `groups` is person_id -> record_ids, for people with 2+ records.
 */
export function findValueConflicts(
  groups: Map<string, string[]>,
  byId: Map<string, ParticipantRow>,
  settings: MergeSettings,
  choices: MergeChoice[],
): ValueConflict[] {
  const manualBy = new Map(choices.map((c) => [`${c.group_key}\u0000${c.field}`, c.record_id]));
  const out: ValueConflict[] = [];
  for (const [person_id, ids] of groups) {
    const members = ids.map((id) => byId.get(id)).filter((r): r is ParticipantRow => Boolean(r));
    const key = groupKey(members.map((r) => r.record_id));
    for (const f of MERGE_FIELDS) {
      const options: MergeOption[] = members
        .map((r) => ({
          record_id: r.record_id,
          value: fieldValue(r, f.key),
          source_file: r.source_file,
          school_year: r.school_year,
          uploaded_at: r.uploaded_at ?? null,
          estimated: f.key === "dob" && r.dob_is_estimated,
        }))
        .filter((o) => o.value !== "");
      if (new Set(options.map((o) => norm(o.value))).size < 2) continue;
      const auto = pickByRule(options, f.key, settings);
      const picked = manualBy.get(`${key}\u0000${f.key}`) ?? null;
      // A pick is ignored if its record left the group, or is an estimated date of birth while a real one exists.
      const manual = picked && options.some((o) => o.record_id === picked && !outranked(o, options)) ? picked : null;
      out.push({ person_id, group_key: key, field: f.key, label: f.label, options, auto, manual, chosen: manual ?? auto });
    }
  }
  return out.sort((a, b) => a.person_id.localeCompare(b.person_id) || MERGE_FIELDS.findIndex((f) => f.key === a.field) - MERGE_FIELDS.findIndex((f) => f.key === b.field));
}

/** Export rows with each resolved conflict applied: every record of the person gets the chosen record's value. */
export function applyMergeChoices(rows: ParticipantRow[], conflicts: ValueConflict[]): ParticipantRow[] {
  const byId = new Map(rows.map((r) => [r.record_id, r]));
  const patch = new Map<string, Partial<ParticipantRow>>();
  for (const c of conflicts) {
    if (!c.chosen) continue;
    const source = byId.get(c.chosen);
    if (!source) continue;
    const columns = MERGE_FIELDS.find((f) => f.key === c.field)!.columns;
    const values = Object.fromEntries(columns.map((col) => [col, source[col]])) as Partial<ParticipantRow>;
    for (const id of c.group_key.split(",")) patch.set(id, { ...patch.get(id), ...values });
  }
  if (patch.size === 0) return rows;
  return rows.map((r) => (patch.has(r.record_id) ? { ...r, ...patch.get(r.record_id) } : r));
}

export type MergeSummary = { conflicts: number; people: number; resolved: number; manual: number; unresolved: number };

export function summarizeConflicts(conflicts: ValueConflict[]): MergeSummary {
  const resolved = conflicts.filter((c) => c.chosen).length;
  return {
    conflicts: conflicts.length,
    people: new Set(conflicts.map((c) => c.person_id)).size,
    resolved,
    manual: conflicts.filter((c) => c.manual).length,
    unresolved: conflicts.length - resolved,
  };
}
