import { describe, expect, it } from "vitest";
import { actionErrorMessage } from "./client-errors";
import { EXPORT_COLUMNS } from "./export";
import { applyMergeChoices, findValueConflicts, groupKey, pickByRule, summarizeConflicts, type MergeOption } from "./merge";
import { applyChanges, applySavedOverrides, cleanChanges, filterRecords, fingerprintOf, isOtherRole, OTHER_ROLE, parseRecordFilter } from "./records";
import { PARTICIPANT_COLUMNS } from "./contract";
import { validateParticipants, type ParticipantRow } from "./validate";

const row = (over: Partial<ParticipantRow> = {}): ParticipantRow => ({
  record_id: "rec_1",
  first_name: "Jane",
  last_name: "Doe",
  full_name_raw: "Jane Doe",
  name_key: "jane doe",
  dob: "2010-01-02",
  dob_is_estimated: false,
  dob_raw: "1/2/2010",
  grade: "9",
  gender: "Female",
  role: "Athlete",
  school_name: "Brockton High School",
  school_raw: "BHS",
  county: "Plymouth",
  student_id: null,
  event: null,
  school_year: "2025-26",
  source_file: "a.xlsx",
  source_row: 2,
  cleaning_flags: null,
  person_id: null,
  ...over,
});

describe("cleanChanges", () => {
  it("keeps only fields that changed, tidied", () => {
    const r = cleanChanges(row(), { first_name: "Jane", last_name: "  Doe-Smith ", grade: "9", sport_name: "Bowling" });
    expect(r).toEqual({ ok: true, changes: { last_name: "Doe-Smith", sport_name: "Bowling" } });
  });
  it("refuses bad values", () => {
    expect(cleanChanges(row(), { role: "Teacher" }).ok).toBe(false);
    expect(cleanChanges(row(), { gender: "F" }).ok).toBe(false);
    expect(cleanChanges(row(), { dob: "2010-02-30" }).ok).toBe(false);
    expect(cleanChanges(row(), { first_name: " " }).ok).toBe(false);
  });
  it("doesn't block on an unchanged value the cleaning couldn't read", () => {
    expect(cleanChanges(row({ school_year: "Fall-ish" }), { school_year: "Fall-ish", grade: "10" })).toEqual({ ok: true, changes: { grade: "10" } });
  });
  it("blank optional values become null", () => {
    expect(cleanChanges(row(), { grade: "" })).toEqual({ ok: true, changes: { grade: null } });
  });
});

describe("applyChanges", () => {
  it("drops flags that described the old value, and a typed DOB isn't an estimate", () => {
    const r = applyChanges(row({ role: "Unknown", dob_is_estimated: true, cleaning_flags: "role_unrecognized;dob_estimated_from_grade;grade_12plus" }), {
      role: "Athlete",
      dob: "2010-05-05",
    });
    expect(r.role).toBe("Athlete");
    expect(r.dob_is_estimated).toBe(false);
    expect(r.cleaning_flags).toBe("grade_12plus");
    expect(r.name_key).toBe("jane doe"); // never changed, so review decisions survive a name fix
  });
});

describe("applySavedOverrides", () => {
  it("only touches records whose ID and fingerprint both match", () => {
    const a = row();
    const b = row({ record_id: "rec_2", name_key: "sam roe", first_name: "Sam", last_name: "Roe" });
    const out = applySavedOverrides(
      [a, b],
      [
        { record_id: "rec_1", fingerprint: fingerprintOf(a), changes: { role: "Unified Partner" } },
        { record_id: "rec_2", fingerprint: "someone else|", changes: { role: "Unified Partner" } },
      ],
      [{ record_id: "rec_2", fingerprint: "another student|2001-01-01" }],
    );
    expect(out.edited).toBe(1);
    expect(out.removed).toBe(0);
    expect(out.rows.map((r) => r.role)).toEqual(["Unified Partner", "Athlete"]);
    expect(applySavedOverrides([a, b], [], [{ record_id: "rec_2", fingerprint: fingerprintOf(b) }]).rows).toEqual([a]);
  });
});

describe("filtering records", () => {
  const teacher = row({ record_id: "rec_t", first_name: "Pat", last_name: "Lee", full_name_raw: "Pat Lee", role:"Unknown", role_raw: "Teacher", cleaning_flags: "role_unrecognized" });
  const rows = [row(), row({ record_id: "rec_p", role: "Unified Partner", school_name: null }), teacher];
  const f = (params: Record<string, string>) => filterRecords(rows, parseRecordFilter(params)).map((r) => r.record_id);

  it("quick filter finds people who aren't athletes or partners", () => {
    expect(isOtherRole(teacher)).toBe(true);
    expect(isOtherRole(row({ role: "Unified Partner", cleaning_flags: "role_ambiguous" }))).toBe(true);
    expect(f({ role: OTHER_ROLE })).toEqual(["rec_t"]);
  });
  it("searches names and the role as written, and filters by school", () => {
    expect(f({ q: "teacher" })).toEqual(["rec_t"]);
    expect(f({ q: "jane doe" })).toEqual(["rec_1", "rec_p"]);
    expect(f({ school: "__blank__" })).toEqual(["rec_p"]);
    expect(f({ role: "Athlete", school: "Brockton High School" })).toEqual(["rec_1"]);
    expect(f({ role: "nonsense" })).toEqual(["rec_1", "rec_p", "rec_t"]);
  });
});

describe("merge conflicts", () => {
  const a = row({ record_id: "rec_a", role: "Athlete", uploaded_at: "2025-01-01T00:00:00Z", school_year: "2025-26", source_file: "old.xlsx" });
  const b = row({ record_id: "rec_b", role: "Unified Partner", uploaded_at: "2025-06-01T00:00:00Z", school_year: "2024-25", source_file: "new.xlsx#Tab" });
  const c = row({ record_id: "rec_c", role: "Unknown", gender: "Unknown", uploaded_at: "2025-07-01T00:00:00Z", source_file: "x.csv" });
  const byId = new Map([a, b, c].map((r) => [r.record_id, r]));
  const groups = new Map([["per_a", ["rec_a", "rec_b", "rec_c"]]]);
  const key = groupKey(["rec_c", "rec_a", "rec_b"]);

  it("finds disagreeing person-level fields only; blank and Unknown never conflict", () => {
    const found = findValueConflicts(groups, byId, { rule: "keep_each", preferred_file: null }, []);
    expect(found.map((x) => x.field)).toEqual(["role"]);
    expect(found[0].options.map((o) => o.record_id)).toEqual(["rec_a", "rec_b"]);
    expect(found[0].chosen).toBeNull();
    // keep_each: the export is unchanged.
    const rows = [a, b, c];
    expect(applyMergeChoices(rows, found)).toBe(rows);
  });

  it("applies the default rule", () => {
    const pick = (rule: "most_recent_upload" | "most_recent_school_year" | "prefer_file", file: string | null = null) =>
      findValueConflicts(groups, byId, { rule, preferred_file: file }, [])[0].chosen;
    expect(pick("most_recent_upload")).toBe("rec_b");
    expect(pick("most_recent_school_year")).toBe("rec_a");
    expect(pick("prefer_file", "old.xlsx")).toBe("rec_a");
    expect(pick("prefer_file", "not-in-group.xlsx")).toBe("rec_b"); // falls back to most recent upload
  });

  it("a hand pick wins over the rule and is written to every record of the person", () => {
    const found = findValueConflicts(groups, byId, { rule: "most_recent_upload", preferred_file: null }, [{ group_key: key, field: "role", record_id: "rec_a" }]);
    expect(found[0].manual).toBe("rec_a");
    expect(applyMergeChoices([a, b, c], found).map((r) => r.role)).toEqual(["Athlete", "Athlete", "Athlete"]);
    expect(summarizeConflicts(found)).toEqual({ conflicts: 1, people: 1, resolved: 1, manual: 1, unresolved: 0 });
  });

  it("ignores a hand pick made for a different group of records", () => {
    const found = findValueConflicts(groups, byId, { rule: "keep_each", preferred_file: null }, [{ group_key: "rec_a,rec_b", field: "role", record_id: "rec_a" }]);
    expect(found[0].manual).toBeNull();
  });

  it("a real date of birth beats an estimated one", () => {
    const opts: MergeOption[] = [
      { record_id: "r1", value: "2010-01-01", source_file: "a", school_year: null, uploaded_at: "2025-01-01", estimated: false },
      { record_id: "r2", value: "2009-10-31", source_file: "b", school_year: null, uploaded_at: "2026-01-01", estimated: true },
    ];
    expect(pickByRule(opts, "dob", { rule: "most_recent_upload", preferred_file: null })).toBe("r1");
    expect(pickByRule(opts, "dob", { rule: "prefer_file", preferred_file: "b" })).toBe("r1");
  });

  it("ignores a hand pick of an estimated date of birth while another record has a real one", () => {
    const real = row({ record_id: "rec_r", dob: "2010-01-01", dob_is_estimated: false });
    const est = row({ record_id: "rec_e", dob: "2009-10-31", dob_is_estimated: true });
    const byId2 = new Map([real, est].map((r) => [r.record_id, r]));
    const g = new Map([["per_r", ["rec_r", "rec_e"]]]);
    const found = findValueConflicts(g, byId2, { rule: "keep_each", preferred_file: null }, [{ group_key: "rec_e,rec_r", field: "dob", record_id: "rec_e" }]);
    expect(found[0].manual).toBeNull();
    expect(applyMergeChoices([real, est], found).map((r) => r.dob)).toEqual(["2010-01-01", "2009-10-31"]);
  });
});

describe("upload fields in files and the export", () => {
  it("are exported after person_id, leaving every existing column where it was", () => {
    expect(EXPORT_COLUMNS.slice(0, PARTICIPANT_COLUMNS.length)).toEqual([...PARTICIPANT_COLUMNS]);
    expect(EXPORT_COLUMNS.slice(PARTICIPANT_COLUMNS.length)).toEqual(["event_name", "sport_name", "school_district"]);
  });
  it("are read from an uploaded participants_clean.csv when present, and optional", () => {
    const header = [...PARTICIPANT_COLUMNS, "sport_name"].join(",");
    const line = "rec_1,Jane,Doe,Jane Doe,jane doe,2010-01-02,false,,9,Female,Athlete,,,,,,2025-26,a.csv,2,,,Bowling";
    const v = validateParticipants(`${header}\n${line}\n`);
    expect(v.issues.filter((i) => i.level === "error")).toEqual([]);
    expect(v.ignored).toEqual([]);
    expect(v.rows[0].sport_name).toBe("Bowling");
    expect(v.rows[0].event_name).toBeNull();
  });
});

describe("actionErrorMessage", () => {
  it("explains a redeploy, a failed request and an oversized upload", () => {
    const stale = Object.assign(new Error('Server Action "abc" was not found on the server.'), { name: "UnrecognizedActionError" });
    expect(actionErrorMessage(stale, "ERR-1")).toMatch(/app was updated.*Reload.*ERR-1/);
    expect(actionErrorMessage(new TypeError("Failed to fetch"))).toMatch(/didn't reach the server.*choose it again/);
    expect(actionErrorMessage(new Error("Body exceeded 52mb limit"))).toMatch(/too large/);
    expect(actionErrorMessage(new Error("boom"))).toBe("Something went wrong: boom");
  });
});
