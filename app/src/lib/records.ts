// Viewing, editing and deleting individual records (the Records page). Pure functions.
//
// Edits and deletions are saved twice: on the record itself (so the export changes now),
// and in a small log table (record_edits / removed_records) so they still apply when the
// same roster file is uploaded again. They're tied to the record_id *and* the fingerprint
// (name_key + DOB) of the record as ingest cleaned it, so a record ID that a re-upload
// gives to a different student is never edited or deleted by mistake.

import { GENDERS, MAX_UPLOAD_FIELD_LENGTH, ROLES, UPLOAD_FIELD_COLUMNS, UPLOAD_FIELD_LABELS } from "./contract";
import { fingerprint } from "./decisions";
import type { ParticipantRow } from "./validate";

export const EDITABLE_FIELDS = [
  "first_name", "last_name", "dob", "grade", "gender", "role", "school_name", "county",
  "student_id", "event", "school_year", ...UPLOAD_FIELD_COLUMNS,
] as const;
export type EditableField = (typeof EDITABLE_FIELDS)[number];
export type RecordChanges = Partial<Record<EditableField, string | null>>;

export const FIELD_LABELS: Record<EditableField, string> = {
  first_name: "First name",
  last_name: "Last name",
  dob: "Date of birth",
  grade: "Grade",
  gender: "Gender",
  role: "Role",
  school_name: "School",
  county: "County",
  student_id: "Student ID",
  event: "Event (from roster)",
  school_year: "School year",
  ...UPLOAD_FIELD_LABELS,
};

const REQUIRED: ReadonlySet<EditableField> = new Set(["first_name", "last_name", "gender", "role"]);

/** Cleaning flags that stop being true once a reviewer sets the field by hand. */
const FLAGS_CLEARED_BY: Partial<Record<EditableField, string[]>> = {
  first_name: ["name_reordered", "name_split_guess", "name_nickname_in_parens", "name_chars_removed"],
  last_name: ["name_reordered", "name_split_guess", "name_nickname_in_parens", "name_chars_removed"],
  dob: [
    "dob_2digit_year", "dob_day_month_swapped", "dob_unparsed", "dob_implausible",
    "dob_estimated_from_grade", "dob_missing", "dob_1031_assumed_placeholder",
  ],
  grade: ["grade_12plus", "grade_unrecognized"],
  gender: ["gender_other"],
  role: ["role_ambiguous", "role_unrecognized", "role_from_file"],
  school_name: ["school_unmapped", "school_missing", "school_from_file", "school_sheet_mismatch"],
  school_year: ["school_year_missing", "school_year_unrecognized"],
};

export type RecordEdit = { record_id: string; fingerprint: string; changes: RecordChanges };
export type RemovedRecord = { record_id: string; fingerprint: string };

export function fingerprintOf(r: Pick<ParticipantRow, "name_key" | "dob">): string {
  return fingerprint(r.name_key, r.dob);
}

function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Checks and tidies the changes a reviewer submitted for one record. Only fields that
 * actually differ from the record are returned, so a value the cleaning couldn't read
 * (e.g. an unrecognized school year) doesn't block editing another field.
 */
export function cleanChanges(
  record: ParticipantRow,
  submitted: Record<string, unknown>,
): { ok: true; changes: RecordChanges } | { ok: false; message: string } {
  const changes: RecordChanges = {};
  for (const field of EDITABLE_FIELDS) {
    if (!(field in submitted)) continue;
    const raw = submitted[field];
    if (raw !== null && typeof raw !== "string") return { ok: false, message: `${FIELD_LABELS[field]}: not text.` };
    const value = (raw ?? "").replace(/\s+/g, " ").trim();
    const current = (record[field] ?? "") as string;
    if (value === current) continue;

    const label = FIELD_LABELS[field];
    if (REQUIRED.has(field) && !value) return { ok: false, message: `${label} can't be blank.` };
    if (value.length > MAX_UPLOAD_FIELD_LENGTH) return { ok: false, message: `${label} is too long.` };
    if (field === "dob" && value && !isIsoDate(value)) return { ok: false, message: `Date of birth must be a real date (YYYY-MM-DD).` };
    if (field === "gender" && !(GENDERS as readonly string[]).includes(value)) {
      return { ok: false, message: `Gender must be one of ${GENDERS.join(", ")}.` };
    }
    if (field === "role" && !(ROLES as readonly string[]).includes(value)) {
      return { ok: false, message: `Role must be one of ${ROLES.join(", ")}. To leave someone out (e.g. a teacher), delete the record instead.` };
    }
    changes[field] = value || null;
  }
  return { ok: true, changes };
}

/** The record with changes applied; flags that described the old value are dropped. */
export function applyChanges(record: ParticipantRow, changes: RecordChanges): ParticipantRow {
  const out: ParticipantRow = { ...record };
  const drop = new Set<string>();
  for (const [field, value] of Object.entries(changes) as [EditableField, string | null][]) {
    (out as Record<string, unknown>)[field] = value;
    for (const f of FLAGS_CLEARED_BY[field] ?? []) drop.add(f);
  }
  if ("dob" in changes) out.dob_is_estimated = false; // a reviewer typed it: it's not an estimate
  const flags = (record.cleaning_flags ?? "").split(";").filter((f) => f && !drop.has(f));
  out.cleaning_flags = flags.length ? flags.join(";") : null;
  return out;
}

/**
 * Re-applies saved edits and deletions to rows that just came out of the cleaning step
 * (a file uploaded again). Only rows whose record_id *and* fingerprint match are touched.
 */
export function applySavedOverrides(
  rows: ParticipantRow[],
  edits: RecordEdit[],
  removed: RemovedRecord[],
): { rows: ParticipantRow[]; edited: number; removed: number } {
  const editBy = new Map(edits.map((e) => [e.record_id, e]));
  const removedBy = new Map(removed.map((r) => [r.record_id, r.fingerprint]));
  let nEdited = 0;
  let nRemoved = 0;
  const out: ParticipantRow[] = [];
  for (const r of rows) {
    const fp = fingerprintOf(r);
    if (removedBy.get(r.record_id) === fp) {
      nRemoved++;
      continue;
    }
    const edit = editBy.get(r.record_id);
    if (edit && edit.fingerprint === fp) {
      out.push(applyChanges(r, edit.changes));
      nEdited++;
    } else {
      out.push(r);
    }
  }
  return { rows: out, edited: nEdited, removed: nRemoved };
}

// --------------------------------------------------------------------------
// Browsing and filtering
// --------------------------------------------------------------------------

/** Role filter: a role, "" for all, or OTHER_ROLE for anyone not marked Athlete / Unified Partner. */
export const OTHER_ROLE = "other";

export type RecordFilter = { q: string; role: string; school: string; file: string; edited: boolean };

export function parseRecordFilter(params: Record<string, string | string[] | undefined>): RecordFilter {
  const first = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").trim();
  const role = first(params.role);
  return {
    q: first(params.q).slice(0, 100),
    role: role === OTHER_ROLE || (ROLES as readonly string[]).includes(role) ? role : "",
    school: first(params.school).slice(0, 200),
    file: first(params.file).slice(0, 300),
    edited: first(params.edited) === "1",
  };
}

/**
 * True for records whose role isn't Athlete or Unified Partner: the roster said something
 * else ("Teacher", "Coach", "Aide"), left it blank, or was ambiguous ("Unified").
 */
export function isOtherRole(r: Pick<ParticipantRow, "role" | "cleaning_flags">): boolean {
  const flags = (r.cleaning_flags ?? "").split(";");
  return r.role === "Unknown" || flags.includes("role_unrecognized") || flags.includes("role_ambiguous");
}

const norm = (s: string | null | undefined) => (s ?? "").toLocaleLowerCase("en-US");

export function filterRecords<T extends ParticipantRow>(rows: T[], f: RecordFilter, editedIds: Set<string> = new Set()): T[] {
  const words = norm(f.q).split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.role === OTHER_ROLE ? !isOtherRole(r) : f.role && r.role !== f.role) return false;
    if (f.school === "__blank__" ? r.school_name : f.school && r.school_name !== f.school) return false;
    if (f.file && r.source_file.split("#")[0] !== f.file) return false;
    if (f.edited && !editedIds.has(r.record_id)) return false;
    if (words.length) {
      const hay = norm([r.first_name, r.last_name, r.full_name_raw, r.student_id, r.record_id, r.school_raw, r.role_raw].join(" "));
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}
