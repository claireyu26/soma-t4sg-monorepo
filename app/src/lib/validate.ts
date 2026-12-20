// Contract validation for uploaded files. Pure functions with no UI or database code,
// so the browser (instant feedback) and the server (before saving) run the same checks.

import { parseCsv } from "./csv";
import {
  GENDERS,
  KNOWN_FLAGS,
  MATCH_COLUMNS,
  PARTICIPANT_COLUMNS,
  ROLES,
  SCORE_BANDS,
  UPLOAD_FIELD_COLUMNS,
  pairKey,
  type Gender,
  type Role,
} from "./contract";

export type FileKind = "participants" | "match_candidates";

export type Issue = {
  level: "error" | "warning";
  file: FileKind;
  /** Line number in the file (header = 1). */
  row?: number;
  column?: string;
  message: string;
};

/** A participant row ready for the database (blank optional values become null). */
export type ParticipantRow = {
  record_id: string;
  first_name: string;
  last_name: string;
  full_name_raw: string;
  name_key: string;
  dob: string | null;
  dob_is_estimated: boolean;
  dob_raw: string | null;
  grade: string | null;
  gender: Gender;
  role: Role;
  school_name: string | null;
  school_raw: string | null;
  county: string | null;
  student_id: string | null;
  event: string | null;
  school_year: string | null;
  source_file: string;
  source_row: number;
  cleaning_flags: string | null;
  person_id: string | null;
  /** Upload-level fields (UPLOAD_FIELD_COLUMNS), typed on the Upload page. */
  event_name?: string | null;
  sport_name?: string | null;
  school_district?: string | null;
  /** The role exactly as the roster wrote it ("Teacher"), from ingest's raw-values file. App only, not exported. */
  role_raw?: string | null;
  /** When this record's file was uploaded (kept across later saves). Set by the database. */
  uploaded_at?: string | null;
};

export type CandidateRow = { record_a: string; record_b: string; score: number; reasons: string };

export type DatasetSummary = {
  participantCount: number;
  candidateCount: number;
  scoreBands: { high: number; review: number; low: number };
  schoolCount: number;
  rowsWithoutSchool: number;
  estimatedDobCount: number;
  flagCounts: Record<string, number>;
};

export type DatasetCheck = {
  ok: boolean; // no errors (warnings are fine)
  issues: Issue[];
  ignoredColumns: Record<FileKind, string[]>;
  participants: ParticipantRow[];
  candidates: CandidateRow[];
  summary: DatasetSummary;
};

// Columns whose values may be blank. Everything else in the contract is required.
const OPTIONAL_VALUES = new Set([
  "dob", "dob_raw", "grade", "school_name", "school_raw", "county", "student_id",
  "event", "school_year", "cleaning_flags", "person_id", ...UPLOAD_FIELD_COLUMNS,
]);
// Columns that may be missing from the file entirely (dedup fills person_id later; the
// upload fields are added by the app).
const OPTIONAL_COLUMNS = new Set<string>(["person_id", ...UPLOAD_FIELD_COLUMNS]);
const PARTICIPANT_FILE_COLUMNS = [...PARTICIPANT_COLUMNS, ...UPLOAD_FIELD_COLUMNS];

type Table = {
  rows: { line: number; get: (col: string) => string }[];
  ignored: string[];
};

function readTable(
  text: string,
  file: FileKind,
  expected: readonly string[],
  issues: Issue[],
): Table | null {
  const parsed = parseCsv(text);

  if (parsed.header.length === 0 || parsed.header.every((h) => h === "")) {
    issues.push({ level: "error", file, message: "The file is empty." });
    return null;
  }
  if (parsed.looksMisencoded) {
    issues.push({
      level: "warning",
      file,
      message:
        "This file doesn't look like UTF-8, so accented letters may be garbled. In Excel, use Save As → \"CSV UTF-8\".",
    });
  }

  const index = new Map<string, number>();
  parsed.header.forEach((h, i) => {
    if (index.has(h)) {
      issues.push({ level: "error", file, column: h, message: `Column "${h}" appears more than once.` });
    } else {
      index.set(h, i);
    }
  });

  const missing = expected.filter((c) => !index.has(c) && !OPTIONAL_COLUMNS.has(c));
  for (const c of missing) {
    issues.push({ level: "error", file, column: c, message: `Required column "${c}" is missing.` });
  }
  if (missing.length > 0) return null;

  for (const p of parsed.problems) {
    issues.push({ level: "error", file, row: p.line, message: p.message });
  }

  const expectedSet = new Set(expected);
  return {
    ignored: parsed.header.filter((h) => h !== "" && !expectedSet.has(h)),
    rows: parsed.rows.map((r) => ({
      line: r.line,
      get: (col: string) => {
        const i = index.get(col);
        return i === undefined ? "" : (r.values[i] ?? "").trim();
      },
    })),
  };
}

function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

const list = (values: readonly string[]) => values.join(" / ");

export function validateParticipants(text: string) {
  const issues: Issue[] = [];
  const rows: ParticipantRow[] = [];
  const table = readTable(text, "participants", PARTICIPANT_FILE_COLUMNS, issues);
  if (!table) return { rows, issues, ignored: [] as string[], recordIds: null };

  const seen = new Map<string, number>();
  const unknownFlags = new Map<string, { count: number; first: number }>();
  const err = (row: number, column: string, message: string) =>
    issues.push({ level: "error", file: "participants", row, column, message });

  for (const { line, get } of table.rows) {
    let rowOk = true;
    const fail = (column: string, message: string) => {
      err(line, column, message);
      rowOk = false;
    };

    for (const col of PARTICIPANT_COLUMNS) {
      if (!OPTIONAL_VALUES.has(col) && get(col) === "") fail(col, "Value is required but blank.");
    }

    const recordId = get("record_id");
    if (recordId !== "") {
      const firstLine = seen.get(recordId);
      if (firstLine !== undefined) {
        fail("record_id", `Duplicate record_id "${recordId}" (first used on row ${firstLine}).`);
      } else {
        seen.set(recordId, line);
      }
    }

    const dob = get("dob");
    if (dob !== "" && !isIsoDate(dob)) {
      fail("dob", `"${dob}" is not a date in YYYY-MM-DD format.`);
    }

    const estRaw = get("dob_is_estimated").toLowerCase();
    if (estRaw !== "" && estRaw !== "true" && estRaw !== "false") {
      fail("dob_is_estimated", `Must be true or false (got "${get("dob_is_estimated")}").`);
    }

    const gender = get("gender");
    if (gender !== "" && !(GENDERS as readonly string[]).includes(gender)) {
      fail("gender", `"${gender}" is not one of ${list(GENDERS)}.`);
    }

    const role = get("role");
    if (role !== "" && !(ROLES as readonly string[]).includes(role)) {
      fail("role", `"${role}" is not one of ${list(ROLES)}.`);
    }

    const sourceRow = get("source_row");
    if (sourceRow !== "" && !/^[1-9]\d*$/.test(sourceRow)) {
      fail("source_row", `Must be a positive whole number (got "${sourceRow}").`);
    }

    const flags = get("cleaning_flags")
      .split(";")
      .map((f) => f.trim())
      .filter(Boolean);
    for (const f of flags) {
      if (!(KNOWN_FLAGS as readonly string[]).includes(f)) {
        const u = unknownFlags.get(f) ?? { count: 0, first: line };
        u.count++;
        unknownFlags.set(f, u);
      }
    }

    if (!rowOk) continue;
    const opt = (col: string) => get(col) || null;
    rows.push({
      record_id: recordId,
      first_name: get("first_name"),
      last_name: get("last_name"),
      full_name_raw: get("full_name_raw"),
      name_key: get("name_key"),
      dob: opt("dob"),
      dob_is_estimated: estRaw === "true",
      dob_raw: opt("dob_raw"),
      grade: opt("grade"),
      gender: gender as Gender,
      role: role as Role,
      school_name: opt("school_name"),
      school_raw: opt("school_raw"),
      county: opt("county"),
      student_id: opt("student_id"),
      event: opt("event"),
      school_year: opt("school_year"),
      source_file: get("source_file"),
      source_row: Number(sourceRow),
      cleaning_flags: flags.length ? flags.join(";") : null,
      person_id: opt("person_id"),
      event_name: opt("event_name"),
      sport_name: opt("sport_name"),
      school_district: opt("school_district"),
    });
  }

  for (const [flag, { count, first }] of unknownFlags) {
    issues.push({
      level: "warning",
      file: "participants",
      column: "cleaning_flags",
      row: first,
      message: `Unrecognized cleaning flag "${flag}" on ${count} row${count === 1 ? "" : "s"}. It will be kept as-is.`,
    });
  }

  return { rows, issues, ignored: table.ignored, recordIds: new Set(seen.keys()) };
}

/**
 * @param recordIds IDs from the participants file, or null if that file couldn't
 *   be read (then the "record exists" check is skipped).
 */
export function validateCandidates(text: string, recordIds: Set<string> | null) {
  const issues: Issue[] = [];
  const rows: CandidateRow[] = [];
  const table = readTable(text, "match_candidates", MATCH_COLUMNS, issues);
  if (!table) return { rows, issues, ignored: [] as string[] };

  const seen = new Map<string, number>();

  for (const { line, get } of table.rows) {
    let rowOk = true;
    const fail = (column: string, message: string) => {
      issues.push({ level: "error", file: "match_candidates", row: line, column, message });
      rowOk = false;
    };

    const a = get("record_a");
    const b = get("record_b");
    for (const [col, id] of [["record_a", a], ["record_b", b]] as const) {
      if (id === "") fail(col, "Value is required but blank.");
      else if (recordIds && !recordIds.has(id)) {
        fail(col, `"${id}" is not a record_id in the participants file.`);
      }
    }
    if (a !== "" && a === b) fail("record_b", "A record can't be paired with itself.");

    const scoreRaw = get("score");
    if (scoreRaw === "") fail("score", "Score is missing.");
    else if (!/^\d+$/.test(scoreRaw) || Number(scoreRaw) < 1 || Number(scoreRaw) > 10) {
      fail("score", `Score must be a whole number from 1 to 10 (got "${scoreRaw}").`);
    }

    const reasons = get("reasons");
    if (reasons === "") fail("reasons", "Reasons are required but blank.");

    if (a !== "" && b !== "" && a !== b) {
      const [x, y] = pairKey(a, b);
      const key = `${x}\u0000${y}`;
      const firstLine = seen.get(key);
      if (firstLine !== undefined) {
        fail("record_b", `This pair already appears on row ${firstLine}.`);
      } else {
        seen.set(key, line);
      }
    }

    if (rowOk) {
      const [x, y] = pairKey(a, b);
      rows.push({ record_a: x, record_b: y, score: Number(scoreRaw), reasons });
    }
  }

  return { rows, issues, ignored: table.ignored };
}

export function summarize(participants: ParticipantRow[], candidates: CandidateRow[]): DatasetSummary {
  const inBand = (s: number, band: { min: number; max: number }) => s >= band.min && s <= band.max;
  const flagCounts: Record<string, number> = {};
  for (const p of participants) {
    for (const f of p.cleaning_flags?.split(";") ?? []) flagCounts[f] = (flagCounts[f] ?? 0) + 1;
  }
  return {
    participantCount: participants.length,
    candidateCount: candidates.length,
    scoreBands: {
      high: candidates.filter((c) => inBand(c.score, SCORE_BANDS.high)).length,
      review: candidates.filter((c) => inBand(c.score, SCORE_BANDS.review)).length,
      low: candidates.filter((c) => inBand(c.score, SCORE_BANDS.low)).length,
    },
    schoolCount: new Set(participants.map((p) => p.school_name).filter(Boolean)).size,
    rowsWithoutSchool: participants.filter((p) => !p.school_name).length,
    estimatedDobCount: participants.filter((p) => p.dob_is_estimated).length,
    flagCounts,
  };
}

/** Validates both contract files together. */
export function checkDataset(participantsText: string, candidatesText: string): DatasetCheck {
  const p = validateParticipants(participantsText);
  const c = validateCandidates(candidatesText, p.recordIds);
  const issues = [...p.issues, ...c.issues];
  return {
    ok: !issues.some((i) => i.level === "error"),
    issues,
    ignoredColumns: { participants: p.ignored, match_candidates: c.ignored },
    participants: p.rows,
    candidates: c.rows,
    summary: summarize(p.rows, c.rows),
  };
}
