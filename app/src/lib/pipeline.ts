import "server-only";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import Papa from "papaparse";
import { PARTICIPANT_COLUMNS, UPLOAD_FIELD_COLUMNS, type UploadFieldColumn } from "./contract";
import { logError, logInfo } from "./log";
import { applySavedOverrides, type RecordEdit, type RemovedRecord } from "./records";
import { validateCandidates, validateParticipants, type CandidateRow, type Issue, type ParticipantRow } from "./validate";

// Runs the repo's own Python steps (ingest/ then dedup/) on raw roster files, so the
// cleaning rules live in one place. Uploaded files only touch a temp folder that is
// deleted afterwards.

const run = promisify(execFile);

/** File types ingest/ can read (see ingest/readers.py). */
export const ROSTER_EXTENSIONS = [".xlsx", ".xlsm", ".csv", ".tsv", ".docx"] as const;
export const MAX_ROSTER_FILES = 100;

export type RosterFile = { name: string; data: Uint8Array };
export type LeftOutRow = { file: string; row: string; reason: string };

export type PipelineOptions = {
  files: RosterFile[];
  existing: ParticipantRow[];
  /** Earlier files to take out, e.g. older versions of a file being uploaded. */
  removeFiles?: string[];
  /** School year for files that don't say, e.g. "2025-26". */
  schoolYear?: string | null;
  /** Full school alias table for ingest (repo table + aliases added in the app). */
  aliasCsv?: string | null;
  /** Event name / sport name / school district typed on the Upload page: stored on every new record. */
  uploadFields?: Partial<Record<UploadFieldColumn, string | null>>;
  /** Edits and deletions made on the Records page, re-applied to records from files uploaded again. */
  overrides?: { edits: RecordEdit[]; removed: RemovedRecord[] };
};

export type PipelineResult = {
  participants: ParticipantRow[];
  candidates: CandidateRow[];
  /** Rows the new files produced. */
  newRowCount: number;
  /** Rows already in the app that came from an uploaded or removed file name. */
  replacedRowCount: number;
  keptRowCount: number;
  /** ingest's per-file summary, as it prints it. */
  ingestLog: string;
  /** The "Needs attention" list from ingest's cleaning report. */
  attention: string[];
  /** Rows ingest left out (no name, repeated header, ...), from its report. */
  leftOut: LeftOutRow[];
  /** Rows the app couldn't store (should be rare: ingest writes the contract format). */
  skipped: Issue[];
  /** Uploaded files ingest couldn't read, with the reason. */
  notImported: string[];
  /** New rows that got a reviewer's earlier edit / were left out because a reviewer deleted them before. */
  reappliedEdits: number;
  reappliedDeletions: number;
  /** Upload fields left blank this time but kept from the earlier upload of the same file name. */
  keptUploadFields: KeptUploadField[];
};

export type KeptUploadField = { file: string; field: UploadFieldColumn; value: string };

export function repoRoot(): string {
  const root = process.env.PIPELINE_ROOT ?? path.resolve(process.cwd(), "..");
  if (!existsSync(/*turbopackIgnore: true*/ path.join(root, "ingest")) || !existsSync(/*turbopackIgnore: true*/ path.join(root, "dedup"))) {
    throw new Error(`Can't find the ingest/ and dedup/ folders in ${root}. Set PIPELINE_ROOT in .env.local.`);
  }
  return root;
}

export function repoAliasPath(): string {
  return path.join(repoRoot(), "ingest", "reference", "school_aliases.csv");
}

function pythonBin(root: string): string {
  if (process.env.PIPELINE_PYTHON) return process.env.PIPELINE_PYTHON;
  for (const p of [path.join(root, ".venv", "Scripts", "python.exe"), path.join(root, ".venv", "bin", "python")]) {
    if (existsSync(/*turbopackIgnore: true*/ p)) return p;
  }
  return "python";
}

/** Keeps only the file's own name (no folders), so it can't be written outside the temp folder. */
export function safeFileName(name: string): string | null {
  const base = name.split(/[\\/]/).pop()?.trim() ?? "";
  if (!base || base === "." || base === ".." || base.startsWith(".")) return null;
  if (/[\u0000-\u001f<>:"|?*]/.test(base)) return null;
  const ext = path.extname(base).toLowerCase();
  return (ROSTER_EXTENSIONS as readonly string[]).includes(ext) ? base : null;
}

/** The uploaded file a participant row came from ("Roster.xlsx#Sheet1" -> "Roster.xlsx"). */
export function fileOf(sourceFile: string): string {
  return sourceFile.split("#")[0];
}

/** "2025-26" style, with the second year following the first. */
export function isSchoolYear(s: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(s);
  return Boolean(m && (Number(m[1]) + 1) % 100 === Number(m[2]));
}

/**
 * A name with version words taken out, to spot a new version of a file already in the
 * app: "Brockton SDG v2.xlsx", "Brockton SDG (1).xlsx" and "Brockton SDG - updated.xlsx"
 * all look like "Brockton SDG.xlsx". Years and other numbers are kept, so
 * "Games 2025.xlsx" and "Games 2026.xlsx" stay different.
 */
export function versionKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, "")
    .replace(/\((\d+)\)/g, " ")
    .replace(/\b(v|ver|version)\s*\d+\b/g, " ")
    .replace(/\b(copy|final|updated|update|revised|new|latest|corrected)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Fills the upload fields (event name, sport, district) on rows from this upload. Blank fields are left alone. */
export function stampUploadFields(rows: ParticipantRow[], fields: PipelineOptions["uploadFields"]): ParticipantRow[] {
  const set = UPLOAD_FIELD_COLUMNS.filter((c) => fields?.[c]);
  if (set.length === 0) return rows;
  return rows.map((r) => ({ ...r, ...Object.fromEntries(set.map((c) => [c, fields![c]])) }));
}

/**
 * Upload fields (event name, sport, district) a re-uploaded file had last time. Used when the
 * field is left blank on the re-upload, so fixing a roster and uploading it again doesn't wipe
 * them. The value is the one most of the file's earlier rows had (a record edited on the
 * Records page doesn't stop the rest keeping theirs); blank if most had none.
 */
export function earlierUploadFields(
  fileNames: string[],
  existing: ParticipantRow[],
  fields: PipelineOptions["uploadFields"],
): KeptUploadField[] {
  const out: KeptUploadField[] = [];
  for (const file of fileNames) {
    const old = existing.filter((r) => fileOf(r.source_file) === file);
    if (old.length === 0) continue;
    for (const c of UPLOAD_FIELD_COLUMNS) {
      if (fields?.[c]) continue;
      const counts = new Map<string, number>();
      for (const r of old) counts.set(r[c] ?? "", (counts.get(r[c] ?? "") ?? 0) + 1);
      const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      if (top[0]) out.push({ file, field: c, value: top[0] });
    }
  }
  return out;
}

/**
 * Fills upload fields left blank on this upload: a record that was in the app before keeps
 * its own earlier value; a record new to the file gets the file's usual value (`kept`).
 */
export function applyKeptUploadFields(
  rows: ParticipantRow[],
  kept: KeptUploadField[],
  existing: ParticipantRow[],
  fields: PipelineOptions["uploadFields"],
): ParticipantRow[] {
  const blank = UPLOAD_FIELD_COLUMNS.filter((c) => !fields?.[c]);
  if (blank.length === 0 || existing.length === 0) return rows;
  const before = new Map(existing.map((r) => [r.record_id, r]));
  return rows.map((r) => {
    const prev = before.get(r.record_id);
    const sameFile = prev && fileOf(prev.source_file) === fileOf(r.source_file);
    const patch: Partial<ParticipantRow> = {};
    for (const c of blank) {
      if (r[c]) continue;
      const value = sameFile ? prev[c] : kept.find((k) => k.file === fileOf(r.source_file) && k.field === c)?.value;
      if (value) patch[c] = value;
    }
    return Object.keys(patch).length ? { ...r, ...patch } : r;
  });
}

/** record_id -> role as written on the roster, from ingest's participants_raw_values.csv. */
export function parseRawRoles(csv: string): Map<string, string> {
  const { data } = Papa.parse<Record<string, string>>(csv.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true });
  const out = new Map<string, string>();
  for (const r of data) {
    const role = (r.role_raw ?? "").trim();
    if (r.record_id && role) out.set(r.record_id, role.slice(0, 200));
  }
  return out;
}

/** For each new file, an existing file it looks like an older version of (different name, same versionKey). */
export function olderVersions(newNames: string[], existingNames: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const newSet = new Set(newNames);
  for (const n of newNames) {
    const k = versionKey(n);
    const matches = existingNames.filter((e) => e !== n && !newSet.has(e) && versionKey(e) === k);
    if (k && matches.length) out[n] = matches;
  }
  return out;
}

function toContractCsv(rows: ParticipantRow[]): string {
  // No formula escaping here: this file is only read by dedup, and escaping would change values.
  return Papa.unparse(
    {
      fields: [...PARTICIPANT_COLUMNS],
      data: rows.map((r) => PARTICIPANT_COLUMNS.map((c) => (r[c] === null || r[c] === undefined ? "" : String(r[c])))),
    },
    { newline: "\n" },
  );
}

function section(report: string, title: string): string {
  const start = report.indexOf(`## ${title}`);
  if (start < 0) return "";
  const rest = report.slice(start + title.length + 3);
  const end = rest.search(/\n## /);
  return end < 0 ? rest : rest.slice(0, end);
}

const clean = (s: string) => s.trim().replace(/^`|`$/g, "");

export function parseAttention(report: string): string[] {
  return section(report, "Needs attention")
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2).replace(/\*\*/g, "").replace(/`/g, "").replace(/ See \*[^*]+\*\.?/g, ""));
}

export function parseLeftOut(report: string): LeftOutRow[] {
  return section(report, "Rows left out")
    .split("\n")
    .filter((l) => l.startsWith("|") && !/^\|\s*-/.test(l) && !/^\|\s*File\s*\|/.test(l))
    .map((l) => l.split("|").slice(1, -1).map(clean))
    .filter((c) => c.length >= 3)
    .map(([file, row, ...reason]) => ({ file, row, reason: reason.join(" | ") }));
}

/** From the report's "School values to add" table: each file/tab -> unmapped school values used there. */
export function parseUnmappedSchools(report: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const rows = section(report, "School values to add to the alias table")
    .split("\n")
    .filter((l) => l.startsWith("|") && !/^\|\s*-/.test(l) && !/^\|\s*Raw value\s*\|/.test(l))
    .map((l) => l.split("|").slice(1, -1).map((c) => c.trim()));
  for (const [raw, , files] of rows) {
    if (!raw || !files) continue;
    for (const f of files.split(/`,\s*`/).map(clean)) out.set(f, [...(out.get(f) ?? []), clean(raw)]);
  }
  return out;
}

/**
 * Rows whose school came from the file (a "School Name:" box or the format config) keep
 * school_raw blank, so the unknown value isn't on the row. Put it there, so the Schools
 * page can list and fix those rows too. Only when the table used exactly one such value.
 */
export function fillFileSchools(rows: ParticipantRow[], unmapped: Map<string, string[]>): ParticipantRow[] {
  return rows.map((r) => {
    if (r.school_raw) return r;
    const flags = (r.cleaning_flags ?? "").split(";");
    if (!flags.includes("school_from_file") || !flags.includes("school_unmapped")) return r;
    const values = unmapped.get(r.source_file) ?? [];
    return values.length === 1 ? { ...r, school_raw: values[0] } : r;
  });
}

const PYTHON_TIMEOUT_MS = 5 * 60_000;

/** ingest's exit code when some files couldn't be read but the rest were (ingest/cli.py). */
export const INGEST_SOME_FILES_FAILED = 2;

/**
 * Turns a failed Python run into a message for the user. Exported for tests.
 * stderr is ours (Python tracebacks, setup errors), not row data, so its last lines are safe to show.
 */
export function pythonFailureMessage(step: string, bin: string, err: {
  code?: number | string | null;
  signal?: string | null;
  killed?: boolean;
  stderr?: string;
  message?: string;
}): string {
  if (err.code === "ENOENT") return `Python wasn't found (${bin}). Set PIPELINE_PYTHON in .env.local.`;
  if (err.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") {
    return `The ${step} step wrote more output than expected. Try fewer files at a time.`;
  }
  if (err.killed && err.signal === "SIGTERM") {
    if (step === "dedup") {
      // Dedup compares every record in the app, so smaller uploads don't help.
      return `Checking for duplicates took longer than ${PYTHON_TIMEOUT_MS / 60_000} minutes and was stopped. Nothing was changed. The app may hold more records than the duplicate check can handle: tell the app maintainers.`;
    }
    return `The ${step} step took longer than ${PYTHON_TIMEOUT_MS / 60_000} minutes and was stopped. Try fewer or smaller files at a time.`;
  }
  // SIGKILL from outside (not our timeout) almost always means the server ran out of memory.
  if (err.signal === "SIGKILL" || err.code === 137) {
    return `The server ran out of memory during the ${step} step. Try fewer or smaller files at a time (very large Excel files use a lot of memory).`;
  }
  const lastLines = (err.stderr ?? "").trim().split("\n").slice(-3).join(" ").trim();
  // Without stderr, err.message is "Command failed: <python path> -m ingest <temp folder> ...":
  // nothing useful for the user, so don't show it.
  return `The ${step} step failed${lastLines ? `: ${lastLines}` : ` (exit code ${err.code ?? err.signal ?? "unknown"})`}.`;
}

async function python(bin: string, root: string, args: string[]): Promise<string> {
  const step = args[1];
  const started = Date.now();
  try {
    const { stdout, stderr } = await run(bin, args, {
      cwd: root,
      timeout: PYTHON_TIMEOUT_MS,
      maxBuffer: 20 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
      windowsHide: true,
    });
    if (stderr.trim()) logInfo("pipeline.python.stderr", { step, stderr: stderr.slice(-4000) });
    return stdout;
  } catch (e) {
    const err = e as { code?: number | string; signal?: string; killed?: boolean; stdout?: string; stderr?: string; message?: string };
    // ingest exits 2 when some files couldn't be read but others were: not a failure. The
    // unreadable files are listed in its output ("NOT IMPORTED ...").
    if (step === "ingest" && err.code === INGEST_SOME_FILES_FAILED && err.stdout) {
      if (err.stderr?.trim()) logInfo("pipeline.python.stderr", { step, stderr: err.stderr.slice(-4000) });
      return err.stdout;
    }
    logError("pipeline.python", e, {
      step,
      code: err.code,
      signal: err.signal,
      killed: err.killed,
      ms: Date.now() - started,
      stderr: err.stderr?.slice(-4000),
    });
    throw new Error(pythonFailureMessage(step, bin, err));
  }
}

/** Scores duplicate pairs across the given rows with dedup/. */
async function score(bin: string, root: string, work: string, rows: ParticipantRow[]) {
  if (rows.length < 2) return { candidates: [] as CandidateRow[], issues: [] as Issue[] };
  const allPath = path.join(work, "participants_all.csv");
  const outDir = path.join(work, "dedup");
  await writeFile(allPath, toContractCsv(rows), "utf-8");
  await python(bin, root, ["-m", "dedup", allPath, "--out", outDir]);
  const pairs = await readFile(path.join(outDir, "match_candidates.csv"), "utf-8");
  const checked = validateCandidates(pairs, new Set(rows.map((r) => r.record_id)));
  return { candidates: checked.rows, issues: checked.issues.filter((i) => i.level === "error") };
}

async function withWorkDir<T>(fn: (work: string) => Promise<T>): Promise<T> {
  const work = await mkdtemp(path.join(tmpdir(), "soma-rosters-"));
  try {
    return await fn(work);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Re-scores duplicates for rows already cleaned (after removing a file or fixing schools). */
export async function rescore(rows: ParticipantRow[]): Promise<{ candidates: CandidateRow[]; skipped: Issue[] }> {
  const root = repoRoot();
  return withWorkDir(async (work) => {
    const { candidates, issues } = await score(pythonBin(root), root, work, rows);
    return { candidates, skipped: issues };
  });
}

/**
 * Cleans the new roster files, merges them with the rows already in the app (a file
 * with the same name, or one listed in removeFiles, replaces its earlier rows), and
 * scores duplicates across everything.
 */
export async function runPipeline(opts: PipelineOptions): Promise<PipelineResult> {
  const { files, existing } = opts;
  const root = repoRoot();
  const bin = pythonBin(root);
  return withWorkDir(async (work) => {
    let ingestLog = "";
    let report = "";
    let cleaned: { rows: ParticipantRow[]; issues: Issue[] } = { rows: [], issues: [] };
    const keptUploadFields = earlierUploadFields(files.map((f) => f.name), existing, opts.uploadFields);

    // 1. Clean the new files.
    if (files.length > 0) {
      const inDir = path.join(work, "rosters");
      const cleanDir = path.join(work, "clean");
      await mkdir(inDir);
      for (const f of files) await writeFile(path.join(inDir, f.name), f.data);

      const args = ["-m", "ingest", inDir, "--out", cleanDir];
      if (opts.schoolYear) args.push("--school-year", opts.schoolYear);
      // The district also lets ingest read district-only abbreviations (BHS in Brockton).
      // A district kept from the files' earlier upload counts too, when they all had the same one.
      const keptDistricts = new Set(keptUploadFields.filter((k) => k.field === "school_district").map((k) => k.value));
      const district = opts.uploadFields?.school_district || (keptDistricts.size === 1 ? [...keptDistricts][0] : "");
      if (district) args.push("--district", district);
      if (opts.aliasCsv) {
        const aliasPath = path.join(work, "school_aliases.csv");
        await writeFile(aliasPath, opts.aliasCsv, "utf-8");
        args.push("--aliases", aliasPath);
      }
      ingestLog = await python(bin, root, args);
      const cleanPath = path.join(cleanDir, "participants_clean.csv");
      report = await readFile(path.join(cleanDir, "cleaning_report.md"), "utf-8").catch(() => "");
      if (existsSync(/*turbopackIgnore: true*/ cleanPath)) {
        const v = validateParticipants(await readFile(cleanPath, "utf-8"));
        const rawRoles = parseRawRoles(await readFile(path.join(cleanDir, "participants_raw_values.csv"), "utf-8").catch(() => ""));
        const rows = fillFileSchools(v.rows, parseUnmappedSchools(report)).map((r) => ({ ...r, role_raw: rawRoles.get(r.record_id) ?? null }));
        cleaned = { rows: applyKeptUploadFields(stampUploadFields(rows, opts.uploadFields), keptUploadFields, existing, opts.uploadFields), issues: v.issues };
      }
    }
    const reapplied = applySavedOverrides(cleaned.rows, opts.overrides?.edits ?? [], opts.overrides?.removed ?? []);
    cleaned = { ...cleaned, rows: reapplied.rows };
    const skipped = cleaned.issues.filter((i) => i.level === "error");

    // 2. Merge: uploaded and removed file names replace earlier rows.
    const drop = new Set([...files.map((f) => f.name), ...(opts.removeFiles ?? [])]);
    const kept = existing.filter((r) => !drop.has(fileOf(r.source_file)));
    const newIds = new Set(cleaned.rows.map((r) => r.record_id));
    const merged = [...kept.filter((r) => !newIds.has(r.record_id)), ...cleaned.rows];

    // 3. Score duplicates across everything.
    const scored = await score(bin, root, work, merged);
    skipped.push(...scored.issues);

    return {
      participants: merged,
      candidates: scored.candidates,
      newRowCount: cleaned.rows.length,
      replacedRowCount: existing.length - kept.length,
      keptRowCount: merged.length - cleaned.rows.length,
      // Drop the "Wrote: <temp paths>" tail: it means nothing to reviewers.
      ingestLog: ingestLog.split(/\r?\nWrote:/)[0].trim(),
      attention: parseAttention(report),
      leftOut: parseLeftOut(report),
      skipped,
      notImported: ingestLog
        .split("\n")
        .filter((l) => l.trim().startsWith("NOT IMPORTED"))
        .map((l) => l.trim().replace(/^NOT IMPORTED\s+/, "")),
      reappliedEdits: reapplied.edited,
      reappliedDeletions: reapplied.removed,
      keptUploadFields: keptUploadFields.filter((k) => cleaned.rows.some((r) => fileOf(r.source_file) === k.file)),
    };
  });
}
