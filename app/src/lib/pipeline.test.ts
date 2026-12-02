import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fileOf,
  isSchoolYear,
  olderVersions,
  parseAttention,
  parseLeftOut,
  parseUnmappedSchools,
  rescore,
  runPipeline,
  safeFileName,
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
});
