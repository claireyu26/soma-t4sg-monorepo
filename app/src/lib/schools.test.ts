import { describe, expect, it } from "vitest";
import { applyAlias, knownKeys, mergedAliasCsv, officialSchools, parseAliasCsv, schoolKey, unmappedSchools } from "./schools";
import type { ParticipantRow } from "./validate";

it("schoolKey matches ingest's school_key", () => {
  // Expected values from ingest/rules/schools.py school_key().
  expect(schoolKey("B.H.S.")).toBe("bhs");
  expect(schoolKey("  Bellingham  High School ")).toBe("bellingham high school");
  expect(schoolKey("St. Mary's / Lynn")).toBe("st marys lynn");
  expect(schoolKey("A&B_School")).toBe("a and b school");
});

const csv = "raw_value,school_name,county,district,notes\nBHS,Bellingham High School,Norfolk,Bellingham,x\nBMS,Bellingham Middle School,Norfolk,,\n";

describe("alias tables", () => {
  const repo = parseAliasCsv(csv);
  it("reads the repo table", () => {
    expect(repo).toHaveLength(2);
    expect(officialSchools(repo).map((s) => s.name)).toEqual(["Bellingham High School", "Bellingham Middle School"]);
  });
  it("knownKeys skips district-only rows", () => {
    const k = knownKeys(repo);
    expect(k.get("bms")).toBe("Bellingham Middle School");
    expect(k.has("bhs")).toBe(false);
  });
  it("mergedAliasCsv appends app aliases the repo doesn't have", () => {
    const out = mergedAliasCsv(csv, repo, [
      { raw_value: "Brock HS", school_name: "Brockton High School", county: "Plymouth" },
      { raw_value: "B.M.S.", school_name: "Somewhere Else", county: null }, // repo already knows BMS
    ]);
    const rows = parseAliasCsv(out);
    expect(rows).toHaveLength(3);
    expect(rows[2]).toMatchObject({ raw_value: "Brock HS", school_name: "Brockton High School", county: "Plymouth", district: null });
    expect(mergedAliasCsv(csv, repo, [])).toBe(csv);
  });
});

const row = (over: Partial<ParticipantRow>): ParticipantRow => ({
  record_id: "r", first_name: "A", last_name: "B", full_name_raw: "A B", name_key: "a b", dob: null,
  dob_is_estimated: false, dob_raw: null, grade: null, gender: "Unknown", role: "Unknown", school_name: null,
  school_raw: null, county: null, student_id: null, event: null, school_year: null, source_file: "f.csv",
  source_row: 2, cleaning_flags: null, person_id: null, ...over,
});

describe("unknown schools", () => {
  const rows = [
    row({ record_id: "1", school_raw: "Brock H.S.", cleaning_flags: "school_unmapped", source_file: "a.xlsx#S1" }),
    row({ record_id: "2", school_raw: "brock hs", cleaning_flags: "dob_missing;school_unmapped", source_file: "b.csv" }),
    row({ record_id: "3", school_raw: "Known", school_name: "Known School" }),
  ];
  it("groups unmapped values by key", () => {
    expect(unmappedSchools(rows)).toEqual([{ raw: "Brock H.S.", key: "brock hs", rows: 2, files: ["a.xlsx", "b.csv"] }]);
  });
  it("applyAlias fills school and county and drops the flag", () => {
    const { rows: out, changed } = applyAlias(rows, "brock hs", { name: "Brockton High School", county: "Plymouth" });
    expect(changed).toBe(2);
    expect(out[0]).toMatchObject({ school_name: "Brockton High School", county: "Plymouth", cleaning_flags: null });
    expect(out[1].cleaning_flags).toBe("dob_missing");
    expect(out[2]).toBe(rows[2]);
  });
});
