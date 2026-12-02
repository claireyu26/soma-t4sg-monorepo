// Shared file contract (repo README, "Data contract"). Keep in sync with contract/
// once the PM commits it. Changes need agreement from all three SWEs.

export const PARTICIPANT_COLUMNS = [
  "record_id", "first_name", "last_name", "full_name_raw", "name_key",
  "dob", "dob_is_estimated", "dob_raw", "grade", "gender", "role",
  "school_name", "school_raw", "county", "student_id", "event",
  "school_year", "source_file", "source_row", "cleaning_flags", "person_id",
] as const;

export const MATCH_COLUMNS = ["record_a", "record_b", "score", "reasons"] as const;

export const DECISION_COLUMNS = [
  "record_a", "record_b", "decision", "reviewed_by", "reviewed_at",
] as const;

export const GENDERS = ["Male", "Female", "Other", "Unknown"] as const;
export const ROLES = ["Athlete", "Unified Partner", "Unknown"] as const;
export const DECISIONS = ["same", "different", "undo"] as const;

/** Flags named in the Guidelines cleaning rules. Others are allowed but get a warning. */
export const KNOWN_FLAGS = [
  "name_reordered", "name_split_guess", "school_from_file", "school_missing",
  "school_unmapped", "dob_implausible", "grade_12plus", "role_ambiguous",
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

/** Score bands from Guidelines: 9-10 likely same, 5-8 review, 1-4 hidden by default. */
export const SCORE_BANDS = {
  high: { min: 9, max: 10 },
  review: { min: 5, max: 8 },
  low: { min: 1, max: 4 },
} as const;
