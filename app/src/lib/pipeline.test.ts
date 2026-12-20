import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyChanges, fingerprintOf } from "./records";
import type { ParticipantRow } from "./validate";
import {
  applyKeptUploadFields,
  earlierUploadFields,
  fileOf,
  isSchoolYear,
  olderVersions,
  parseAttention,
  parseLeftOut,
  parseRawRoles,
  parseUnmappedSchools,
  pythonFailureMessage,
  rescore,
  runPipeline,
  safeFileName,
  stampUploadFields,
  versionKey,
  type RosterFile,
} from "./pipeline";

describe("safeFileName", () => {
  it("keeps readable roster files", () => {
    expect(safeFileName("Brockton SDG.xlsx")).toBe("Brockton SDG.xlsx");
    expect(safeFileName("roster.CSV")).toBe("roster.CSV");
  });
  it("strips folders so files can't escape the temp folder", () => {
    expect(safeFileName("../../evil.csv")).toBe("evil.csv");
    expect(safeFileName("C:\\x\\y\\Roster.docx")).toBe("Roster.docx");
  });
  it("refuses unreadable or odd names", () => {
    expect(safeFileName("old.xls")).toBeNull();
    expect(safeFileName("scan.pdf")).toBeNull();
    expect(safeFileName(".hidden.csv")).toBeNull();
    expect(safeFileName("..")).toBeNull();
    expect(safeFileName('a"b.csv')).toBeNull();
  });
});

it("fileOf drops the tab or table name", () => {
  expect(fileOf("Brockton SDG.xlsx#Elem")).toBe("Brockton SDG.xlsx");
  expect(fileOf("plain.csv")).toBe("plain.csv");
});

it("isSchoolYear", () => {
  expect(isSchoolYear("2025-26")).toBe(true);
  expect(isSchoolYear("1999-00")).toBe(true);
  expect(isSchoolYear("2025-27")).toBe(false);
  expect(isSchoolYear("2025/26")).toBe(false);
});

describe("spotting new versions of a file", () => {
  it("ignores version words but not years", () => {
    expect(versionKey("Brockton SDG v2.xlsx")).toBe(versionKey("Brockton SDG.xlsx"));
    expect(versionKey("Brockton SDG (1).xlsx")).toBe(versionKey("Brockton SDG.xlsx"));
    expect(versionKey("Brockton SDG - updated FINAL.xlsx")).toBe(versionKey("brockton_sdg.xlsx"));
    expect(versionKey("Games 2025.xlsx")).not.toBe(versionKey("Games 2026.xlsx"));
  });
  it("pairs each new file with older files already in the app", () => {
    expect(olderVersions(["Brockton SDG v2.xlsx", "Other.csv"], ["Brockton SDG.xlsx", "Bellingham.xlsx"])).toEqual({
      "Brockton SDG v2.xlsx": ["Brockton SDG.xlsx"],
    });
    // Same name is a plain replace, not a "new version".
    expect(olderVersions(["Brockton SDG.xlsx"], ["Brockton SDG.xlsx"])).toEqual({});
  });
});

it("parseLeftOut reads the report's Rows left out table", () => {
  const report = "## Rows left out\n\nThese rows...\n\n| File | Row | Reason |\n|---|---|---|\n| `a.xlsx#S1` | 22 | Only one name. |\n| `b.csv` | 5 | No name. |\n\n## Next\n| x | y | z |";
  expect(parseLeftOut(report)).toEqual([
    { file: "a.xlsx#S1", row: "22", reason: "Only one name." },
    { file: "b.csv", row: "5", reason: "No name." },
  ]);
  expect(parseLeftOut("# nothing")).toEqual([]);
});

it("parseUnmappedSchools maps each file/tab to its unknown school values", () => {
  const report =
    "## School values to add to the alias table\n\nThese...\n\n| Raw value | Rows | Files |\n|---|---|---|\n" +
    "| BICO | 48 | `B.docx#table 1`, `B.docx#text` |\n| KMA | 2 | `Bell.xlsx#Bellingham` |\n\n## Rows left out";
  const m = parseUnmappedSchools(report);
  expect(m.get("B.docx#text")).toEqual(["BICO"]);
  expect(m.get("Bell.xlsx#Bellingham")).toEqual(["KMA"]);
});

it("parseAttention reads the report's Needs attention list", () => {
  const report = "# R\n\n## Needs attention\n\n- **3 row(s) were left out.** See *Rows left out*.\n- 5 row(s) flagged `grade_unrecognized`: x\n\nTo see...\n\n## Files\n- not this";
  expect(parseAttention(report)).toEqual(["3 row(s) were left out.", "5 row(s) flagged grade_unrecognized: x"]);
});

// Runs the real Python steps; needs the repo's .venv (see the root README).
const ROOT = join(__dirname, "../../..");
const ROSTERS = join(ROOT, "samples/synthetic/rosters");
const hasPython = existsSync(join(ROOT, ".venv"));

describe.skipIf(!hasPython)("runPipeline on the synthetic rosters", () => {
  const load = (names: string[]): RosterFile[] =>
    names.map((name) => ({ name, data: new Uint8Array(readFileSync(join(ROSTERS, name))) }));
  const all = readdirSync(ROSTERS);

  it("cleans many files at once, then adds and replaces on a later upload", async () => {
    const [first, ...rest] = all;
    const one = await runPipeline({ files: load([first]), existing: [] });
    expect(one.newRowCount).toBeGreaterThan(0);
    expect(one.participants.every((p) => fileOf(p.source_file) === first)).toBe(true);

    // Later upload: everything, including the first file again. Its rows are replaced, not doubled.
    const everything = await runPipeline({ files: load([first, ...rest]), existing: one.participants });
    expect(everything.replacedRowCount).toBe(one.participants.length);
    expect(everything.keptRowCount).toBe(0);
    expect(everything.participants.length).toBe(everything.newRowCount);
    expect(new Set(everything.participants.map((p) => p.record_id)).size).toBe(everything.participants.length);
    expect(everything.candidates.length).toBeGreaterThan(0);
    expect(everything.skipped).toEqual([]);

    // Adding one more file keeps what's there and re-scores across everything.
    const others = everything.participants.filter((p) => fileOf(p.source_file) !== first);
    const added = await runPipeline({ files: load([first]), existing: others });
    expect(added.keptRowCount).toBe(others.length);
    expect(added.participants.length).toBe(everything.participants.length);
    expect(added.candidates.length).toBe(everything.candidates.length);

    // Removing a file (no new files) keeps everything else and re-scores.
    const removed = await runPipeline({ files: [], existing: everything.participants, removeFiles: [first] });
    expect(removed.participants).toEqual(others);
    const re = await rescore(others);
    expect(re.candidates).toEqual(removed.candidates);
  }, 180_000);

  it("uses the school year option and lists rows left out", async () => {
    const r = await runPipeline({ files: load(all), existing: [], schoolYear: "2024-25" });
    expect(r.participants.some((p) => p.cleaning_flags?.includes("school_year_missing"))).toBe(false);
    expect(r.leftOut.length).toBeGreaterThan(0);
    expect(r.leftOut[0]).toEqual({ file: expect.any(String), row: expect.stringMatching(/^\d+$/), reason: expect.any(String) });
  }, 120_000);

  it("puts file-level unknown schools on the rows, so they can be matched", async () => {
    const r = await runPipeline({ files: load(all), existing: [] });
    const fromFile = r.participants.filter((p) => p.cleaning_flags?.includes("school_from_file") && p.cleaning_flags.includes("school_unmapped"));
    expect(fromFile.length).toBeGreaterThan(0);
    expect(fromFile.every((p) => p.school_raw)).toBe(true);
  }, 120_000);

  it("uses extra school aliases given to it", async () => {
    const base = await runPipeline({ files: load(all), existing: [] });
    const raw = base.participants.find((p) => p.cleaning_flags?.includes("school_unmapped"))?.school_raw;
    expect(raw).toBeTruthy();
    const repoCsv = readFileSync(join(ROOT, "ingest/reference/school_aliases.csv"), "utf-8");
    const aliasCsv = `${repoCsv.trimEnd()}\n"${raw}",Test Official School,Testcounty,,\n`;
    const r = await runPipeline({ files: load(all), existing: [], aliasCsv });
    const hit = r.participants.filter((p) => p.school_raw === raw);
    expect(hit.length).toBeGreaterThan(0);
    expect(hit.every((p) => p.school_name === "Test Official School" && p.county === "Testcounty")).toBe(true);
  }, 120_000);

  it("imports the readable files when one file in the batch is broken", async () => {
    // Regression: ingest exits 2 for "some files failed", which used to fail the whole upload.
    const broken: RosterFile = { name: "Broken roster.xlsx", data: new TextEncoder().encode("not really excel") };
    const r = await runPipeline({ files: [...load([all[0]]), broken], existing: [] });
    expect(r.newRowCount).toBeGreaterThan(0);
    expect(r.notImported).toEqual([expect.stringContaining("Broken roster.xlsx")]);
  }, 120_000);

  it("stores the upload fields and the role as written on every new record", async () => {
    const r = await runPipeline({
      files: load(all),
      existing: [],
      uploadFields: { event_name: "Fall Games", sport_name: "Bowling", school_district: "Brockton" },
    });
    expect(r.participants.every((p) => p.event_name === "Fall Games" && p.sport_name === "Bowling" && p.school_district === "Brockton")).toBe(true);
    expect(r.participants.some((p) => p.role_raw)).toBe(true);
    // Kept rows keep their own values when another file is added without fields.
    const [first, ...rest] = all;
    const again = await runPipeline({ files: load([first]), existing: r.participants.filter((p) => fileOf(p.source_file) !== first) });
    expect(again.participants.filter((p) => fileOf(p.source_file) !== first).every((p) => p.event_name === "Fall Games")).toBe(true);
    expect(again.participants.filter((p) => fileOf(p.source_file) === first).every((p) => !p.event_name)).toBe(true);
    expect(rest.length).toBeGreaterThan(0);
  }, 180_000);

  it("re-applies Records-page edits and deletions when a file is uploaded again", async () => {
    const first = await runPipeline({ files: load([all[0]]), existing: [] });
    const [a, b] = first.participants;
    const again = await runPipeline({
      files: load([all[0]]),
      existing: first.participants,
      overrides: {
        edits: [{ record_id: a.record_id, fingerprint: fingerprintOf(a), changes: { role: "Athlete", grade: "9" } }],
        removed: [
          { record_id: b.record_id, fingerprint: fingerprintOf(b) },
          // A deletion for a different student who once had this ID is ignored.
          { record_id: a.record_id, fingerprint: "someone else|2000-01-01" },
        ],
      },
    });
    expect(again.reappliedEdits).toBe(1);
    expect(again.reappliedDeletions).toBe(1);
    expect(again.participants.find((p) => p.record_id === b.record_id)).toBeUndefined();
    expect(again.participants.find((p) => p.record_id === a.record_id)).toEqual(applyChanges({ ...a }, { role: "Athlete", grade: "9" }));
  }, 120_000);
});

describe("upload helpers", () => {
  it("stampUploadFields fills only the fields given", () => {
    const rows = [{ record_id: "r1", event_name: "Old" }] as never[];
    expect(stampUploadFields(rows, { sport_name: "Bowling", event_name: "" })).toEqual([{ record_id: "r1", event_name: "Old", sport_name: "Bowling" }]);
    expect(stampUploadFields(rows, undefined)).toBe(rows);
  });
  it("parseRawRoles reads ingest's raw-values file", () => {
    const csv = "\uFEFFrecord_id,source_file,source_row,grade_raw,gender_raw,role_raw\nrec_1,a.csv,2,,,Teacher\nrec_2,a.csv,3,,,\n";
    expect([...parseRawRoles(csv)]).toEqual([["rec_1", "Teacher"]]);
  });
});

describe("pythonFailureMessage", () => {
  it("explains timeouts, memory kills and a missing Python", () => {
    expect(pythonFailureMessage("ingest", "py", { killed: true, signal: "SIGTERM" })).toMatch(/longer than 5 minutes/);
    expect(pythonFailureMessage("dedup", "py", { killed: true, signal: "SIGTERM" })).toMatch(/duplicates took longer.*Nothing was changed/);
    expect(pythonFailureMessage("ingest", "py", { signal: "SIGKILL" })).toMatch(/ran out of memory/);
    expect(pythonFailureMessage("ingest", "py", { code: "ENOENT" })).toMatch(/Python wasn't found/);
  });
  it("shows the end of stderr, never the temp-folder command line", () => {
    expect(pythonFailureMessage("dedup", "py", { code: 1, stderr: "Traceback\n  ...\nValueError: bad config" })).toBe(
      "The dedup step failed: Traceback   ... ValueError: bad config.",
    );
    expect(pythonFailureMessage("ingest", "py", { code: 3, message: "Command failed: py -m ingest C:\\Temp\\x" })).toBe(
      "The ingest step failed (exit code 3).",
    );
  });
});


describe("earlierUploadFields / applyKeptUploadFields", () => {
  const row = (id: string, file: string, f: Partial<ParticipantRow> = {}) =>
    ({ record_id: id, source_file: file, event_name: null, sport_name: null, school_district: null, ...f }) as ParticipantRow;

  it("keeps fields left blank on re-upload: each record its own earlier value, new records the file's usual one", () => {
    const existing = [
      row("a", "r.csv", { event_name: "Winter Games", sport_name: null }), // edited on the Records page
      row("b", "r.csv", { event_name: "Fall Games", sport_name: "Bowling" }),
      row("c", "r.csv", { event_name: "Fall Games", sport_name: "Bowling" }),
      row("d", "other.csv", { school_district: "Brockton" }),
    ];
    const kept = earlierUploadFields(["r.csv", "new.csv"], existing, {});
    expect(kept).toEqual([
      { file: "r.csv", field: "event_name", value: "Fall Games" },
      { file: "r.csv", field: "sport_name", value: "Bowling" },
    ]);
    // Typed values win; only blank fields are filled.
    expect(earlierUploadFields(["r.csv"], existing, { event_name: "Spring", sport_name: "Golf" })).toEqual([]);
    const rows = [row("a", "r.csv"), row("b", "r.csv#Sheet1"), row("n", "r.csv"), row("m", "new.csv"), row("x", "r.csv", { event_name: "Own" })];
    const out = applyKeptUploadFields(rows, kept, existing, {});
    expect(out.map((r) => [r.event_name, r.sport_name])).toEqual([
      ["Winter Games", null],
      ["Fall Games", "Bowling"],
      ["Fall Games", "Bowling"],
      [null, null],
      ["Own", "Bowling"],
    ]);
    // A typed field isn't touched, even when blank on a row.
    expect(applyKeptUploadFields([row("b", "r.csv")], kept, existing, { event_name: "Spring" })[0].event_name).toBeNull();
  });
});
