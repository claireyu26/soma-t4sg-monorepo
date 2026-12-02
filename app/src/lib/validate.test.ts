import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWN_FLAGS } from "./contract";
import { checkDataset, validateCandidates, validateParticipants, type Issue } from "./validate";

// Synthetic samples (fake people) shared with the rest of the repo.
const SAMPLES = join(__dirname, "../../../samples/synthetic/app");
// Git on Windows (core.autocrlf) checks the samples out with CRLF; tests that edit lines
// split on "\n", so read them with LF everywhere. CRLF handling has its own test below.
const read = (name: string) => readFileSync(join(SAMPLES, name), "utf-8").replace(/\r\n/g, "\n");

const participants = read("participants_clean.csv");
const candidates = read("match_candidates.csv");
const errors = (issues: Issue[]) => issues.filter((i) => i.level === "error");

describe("valid sample files", () => {
  const result = checkDataset(participants, candidates);

  it("pass with no errors or warnings", () => {
    expect(result.issues).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("read every row", () => {
    expect(result.participants).toHaveLength(168);
    expect(result.candidates).toHaveLength(41);
  });

  it("summarize score bands and data quality", () => {
    expect(result.summary.scoreBands).toEqual({ high: 10, review: 20, low: 11 });
    expect(result.summary.schoolCount).toBe(10);
    expect(result.summary.flagCounts.school_unmapped).toBe(4);
  });

  it("convert values for the database", () => {
    const row = result.participants.find((p) => p.dob_is_estimated);
    expect(row?.dob).toMatch(/-10-31$/);
    expect(typeof result.participants[0].source_row).toBe("number");
    expect(result.participants.every((p) => p.person_id === null)).toBe(true);
    expect(result.candidates.every((c) => c.record_a < c.record_b)).toBe(true);
  });
});

describe("invalid sample files", () => {
  it("missing column", () => {
    const r = validateParticipants(read("invalid/participants_missing_column.csv"));
    expect(errors(r.issues)).toEqual([
      expect.objectContaining({ column: "name_key", message: expect.stringContaining("missing") }),
    ]);
  });

  it("bad values: role, dob, dob_is_estimated, gender", () => {
    const r = validateParticipants(read("invalid/participants_bad_values.csv"));
    const found = errors(r.issues).map((i) => [i.row, i.column]);
    expect(found).toEqual([
      [2, "role"],
      [3, "dob"],
      [4, "dob_is_estimated"],
      [5, "gender"],
    ]);
    expect(r.rows).toHaveLength(8); // the 4 bad rows are left out
  });

  it("duplicate record_id", () => {
    const r = validateParticipants(read("invalid/participants_duplicate_record_id.csv"));
    expect(errors(r.issues)).toEqual([
      expect.objectContaining({ row: 13, column: "record_id", message: expect.stringContaining("row 2") }),
    ]);
  });

  it("bad scores: 11, 7.5, 0, blank", () => {
    const r = checkDataset(participants, read("invalid/match_candidates_bad_score.csv"));
    expect(errors(r.issues).map((i) => [i.row, i.column])).toEqual([
      [2, "score"],
      [3, "score"],
      [4, "score"],
      [5, "score"],
    ]);
    expect(r.ok).toBe(false);
  });

  it("unknown record", () => {
    const r = checkDataset(participants, read("invalid/match_candidates_unknown_record.csv"));
    expect(errors(r.issues)).toEqual([
      expect.objectContaining({ column: "record_b", message: expect.stringContaining("rec_999999") }),
    ]);
  });

  it("self pair", () => {
    const r = checkDataset(participants, read("invalid/match_candidates_self_pair.csv"));
    expect(errors(r.issues)).toEqual([
      expect.objectContaining({ message: expect.stringContaining("itself") }),
    ]);
  });
});

describe("format tolerance", () => {
  const ids = new Set(["rec_1", "rec_2", "rec_3"]);

  it("ignores columns that aren't in the contract and reports them", () => {
    const withExtra = participants
      .split("\n")
      .map((line, i) => (line === "" ? line : `${line},${i === 0 ? "shirt_size" : "M"}`))
      .join("\n");
    const r = checkDataset(withExtra, candidates);
    expect(r.ok).toBe(true);
    expect(r.ignoredColumns.participants).toEqual(["shirt_size"]);
    expect(r.participants).toHaveLength(168);
  });

  it("accepts a file without the person_id column", () => {
    const lines = participants.trimEnd().split("\n");
    const without = lines.map((l) => l.slice(0, l.lastIndexOf(","))).join("\n");
    const r = validateParticipants(without);
    expect(errors(r.issues)).toEqual([]);
    expect(r.rows).toHaveLength(168);
  });

  it("handles BOM, CRLF, header case/spacing, blank lines and quoted commas", () => {
    const text =
      "﻿Record_A , record_b,score,REASONS\r\n" +
      'rec_2,rec_1,7,"Same name, same school"\r\n' +
      "\r\n" +
      "rec_1,rec_3,3,Same school\r\n";
    const r = validateCandidates(text, ids);
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual([
      { record_a: "rec_1", record_b: "rec_2", score: 7, reasons: "Same name, same school" },
      { record_a: "rec_1", record_b: "rec_3", score: 3, reasons: "Same school" },
    ]);
  });

  it("treats B-A as a duplicate of A-B", () => {
    const text = "record_a,record_b,score,reasons\nrec_1,rec_2,7,x\nrec_2,rec_1,7,x\n";
    const r = validateCandidates(text, ids);
    expect(errors(r.issues)).toEqual([
      expect.objectContaining({ row: 3, message: expect.stringContaining("row 2") }),
    ]);
  });

  it("reports rows with the wrong number of values", () => {
    const text = "record_a,record_b,score,reasons\nrec_1,rec_2,7\n";
    const r = validateCandidates(text, ids);
    expect(errors(r.issues)).toEqual([expect.objectContaining({ row: 2 })]);
  });

  it("rejects an empty file", () => {
    expect(errors(validateCandidates("", ids).issues)).toHaveLength(1);
  });

  it("warns on unknown cleaning flags but keeps the row", () => {
    const [header, first] = participants.split("\n");
    const cols = header.split(",");
    const values = first.split(",");
    values[cols.indexOf("cleaning_flags")] = "brand_new_flag";
    const r = validateParticipants(`${header}\n${values.join(",")}\n`);
    expect(errors(r.issues)).toEqual([]);
    expect(r.issues).toEqual([expect.objectContaining({ level: "warning", column: "cleaning_flags" })]);
    expect(r.rows[0].cleaning_flags).toBe("brand_new_flag");
  });

  it("flags text that isn't UTF-8", () => {
    const r = validateCandidates("record_a,record_b,score,reasons\nrec_1,rec_2,7,Pe�a\n", ids);
    expect(r.issues).toEqual([expect.objectContaining({ level: "warning" })]);
  });
});

it("knows every flag the cleaning step can add (ingest/flags.py)", () => {
  const py = readFileSync(join(__dirname, "../../../ingest/flags.py"), "utf-8");
  const ingestFlags = [...py.matchAll(/^\s{4}"([a-z0-9_]+)": \(/gm)].map((m) => m[1]);
  expect(ingestFlags.length).toBeGreaterThan(10);
  expect([...KNOWN_FLAGS].sort()).toEqual([...ingestFlags].sort());
});
