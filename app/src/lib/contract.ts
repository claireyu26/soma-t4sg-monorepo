// Shared file contract (repo README, "Data contract"). Keep in sync with contract/
// once the PM commits it. Changes need agreement from all three SWEs.

export const PARTICIPANT_COLUMNS = [
  "record_id", "first_name", "last_name", "full_name_raw", "name_key",
  "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
  "school_name", "school_raw", "county", "student_id", "event",
  "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
] as const;

/**
 * Fields typed once on the Upload page and stored on every record from that upload (like
 * School year). They aren't in ingest's participants_clean.csv: the app adds them after
 * cleaning. A participants_clean.csv uploaded under "Advanced" may include them.
 * They're exported after person_id (see EXPORT_COLUMNS in export.ts).
 */
export const UPLOAD_FIELD_COLUMNS = ["event_name", "sport_name", "school_district"] as const;
export type UploadFieldColumn = (typeof UPLOAD_FIELD_COLUMNS)[number];
export const UPLOAD_FIELD_LABELS: Record<UploadFieldColumn, string> = {
  event_name: "Event name",
  sport_name: "Sport name",
  school_district: "School district",
};
export const MAX_UPLOAD_FIELD_LENGTH = 200;

export const MATCH_COLUMNS =["record_a", "record_b", "score", "reasons"] as const;

export const DECISION_COLUMNS = [
  "record_a", "record_b", "decision", "reviewed_by", "reviewed_at",
] as const;

export const GENDERS = ["Male", "Female", "Other", "Unknown"] as const;
export const ROLES = ["Athlete", "Unified Partner", "Unknown"] as const;
export const DECISIONS = ["same", "different", "undo"] as const;

/**
 * Every flag the cleaning step (ingest/flags.py) can add. Others are allowed but get a warning.
 * A test checks this list against ingest/flags.py, so add new flags there first, then here.
 */
export const KNOWN_FLAGS = [
  "name_reordered", "name_split_guess", "name_nickname_in_parens", "name_chars_removed",
  "school_from_file", "school_sheet_mismatch", "school_missing", "school_unmapped",
  "dob_2digit_year", "dob_day_month_swapped", "dob_unparsed", "dob_implausible",
  "dob_estimated_from_grade", "dob_missing", "dob_1031_assumed_placeholder",
  "grade_12plus", "grade_unrecognized", "gender_other",
  "role_ambiguous", "role_unrecognized", "role_from_file",
  "parsed_from_text", "school_year_missing", "school_year_unrecognized",
] as const;

export type Gender = (typeof GENDERS)[number];
export type Role = (typeof ROLES)[number];
export type Decision = (typeof DECISIONS)[number];

export type Participant = Record<(typeof PARTICIPANT_COLUMNS)[number], string>;

export type MatchCandidate = {
  record_a: string;
  record_b: string;
  score: number; // whole number 1-10
  reasons: string;
};

export type DecisionRow = {
  record_a: string;
  record_b: string;
  decision: Decision;
  reviewed_by: string;
  reviewed_at: string; // ISO 8601
};

/** Pairs are unordered; store and compare them with record_a < record_b. */
export function pairKey(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

/** Upload size cap for both files together. Keep below serverActions.bodySizeLimit in next.config.ts. */
export const MAX_UPLOAD_BYTES = 9 * 1024 * 1024;

/** Size cap for all raw roster files in one upload. Keep below serverActions.bodySizeLimit in next.config.ts. */
export const MAX_ROSTER_BYTES = 50 * 1024 * 1024;

/** Score bands from Guidelines: 9-10 likely same, 5-8 review, 1-4 hidden by default. */
export const SCORE_BANDS = {
  high: { min: 9, max: 10 },
  review: { min: 5, max: 8 },
  low: { min: 1, max: 4 },
} as const;
