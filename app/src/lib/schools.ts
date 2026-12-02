// School aliases: the repo's table (ingest/reference/school_aliases.csv) plus aliases
// reviewers add in the app (public.school_aliases). Pure functions, plus a reader for the
// repo table.

import Papa from "papaparse";
import type { ParticipantRow } from "./validate";

export type Alias = { raw_value: string; school_name: string; county: string | null; district?: string | null };
export type School = { name: string; county: string | null };

/**
 * Same normalization as ingest's school_key (ingest/rules/schools.py): case, periods,
 * apostrophes, punctuation and spacing don't matter. 'B.H.S.' == 'bhs'.
 * Keep the two in step.
 */
export function schoolKey(text: string): string {
  let t = text.toLocaleLowerCase("en-US").replace(/&/g, " and ").replace(/\./g, "").replace(/'/g, "");
  t = t.replace(/[^\p{L}\p{N}\s]|_/gu, " ");
  return t.split(/\s+/).filter(Boolean).join(" ");
}

export function parseAliasCsv(text: string): Alias[] {
  const { data } = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  });
  return data
    .map((r) => ({
      raw_value: (r.raw_value ?? "").trim(),
      school_name: (r.school_name ?? "").trim(),
      county: (r.county ?? "").trim() || null,
      district: (r.district ?? "").trim() || null,
    }))
    .filter((r) => r.school_name);
}

/** Official schools (name + county) from both tables, for the "pick a school" list. */
export function officialSchools(aliases: Alias[]): School[] {
  const byName = new Map<string, School>();
  for (const a of aliases) {
    const cur = byName.get(a.school_name);
    if (!cur || (!cur.county && a.county)) byName.set(a.school_name, { name: a.school_name, county: a.county });
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Statewide keys the repo table already knows (raw values and official names, no district). */
export function knownKeys(aliases: Alias[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of aliases) {
    if (a.district) continue;
    for (const v of [a.raw_value, a.school_name]) if (v) out.set(schoolKey(v), a.school_name);
  }
  return out;
}

export type UnmappedSchool = { raw: string; key: string; rows: number; files: string[] };

/** School values in the current data that no alias covers, most rows first. */
export function unmappedSchools(rows: Pick<ParticipantRow, "school_raw" | "cleaning_flags" | "source_file">[]): UnmappedSchool[] {
  const byKey = new Map<string, UnmappedSchool & { fileSet: Set<string> }>();
  for (const r of rows) {
    if (!r.school_raw || !(r.cleaning_flags ?? "").split(";").includes("school_unmapped")) continue;
    const key = schoolKey(r.school_raw);
    if (!key) continue;
    const cur = byKey.get(key) ?? { raw: r.school_raw, key, rows: 0, files: [], fileSet: new Set<string>() };
    cur.rows++;
    cur.fileSet.add(r.source_file.split("#")[0]);
    byKey.set(key, cur);
  }
  return [...byKey.values()]
    .map(({ fileSet, ...u }) => ({ ...u, files: [...fileSet].sort() }))
    .sort((a, b) => b.rows - a.rows || a.raw.localeCompare(b.raw));
}

/**
 * Fills in school_name and county on rows whose raw school matches a new alias, and
 * removes their school_unmapped flag. Returns new row objects and how many changed.
 */
export function applyAlias(rows: ParticipantRow[], rawKey: string, school: School): { rows: ParticipantRow[]; changed: number } {
  let changed = 0;
  const out = rows.map((r) => {
    const flags = (r.cleaning_flags ?? "").split(";").filter(Boolean);
    if (!r.school_raw || !flags.includes("school_unmapped") || schoolKey(r.school_raw) !== rawKey) return r;
    changed++;
    const rest = flags.filter((f) => f !== "school_unmapped");
    return { ...r, school_name: school.name, county: school.county, cleaning_flags: rest.length ? rest.join(";") : null };
  });
  return { rows: out, changed };
}

/** The alias table ingest reads: the repo's rows, then app-added ones it doesn't already have. */
export function mergedAliasCsv(repoCsv: string, repo: Alias[], added: Alias[]): string {
  const known = knownKeys(repo);
  const extra = added.filter((a) => !known.has(schoolKey(a.raw_value)));
  if (extra.length === 0) return repoCsv;
  const parsed = Papa.parse<Record<string, string>>(repoCsv.replace(/^﻿/, ""), { header: true, skipEmptyLines: true });
  const fields = parsed.meta.fields ?? ["raw_value", "school_name", "county", "district", "notes"];
  const rows: Record<string, string>[] = [
    ...parsed.data,
    ...extra.map((a) => ({ raw_value: a.raw_value, school_name: a.school_name, county: a.county ?? "", district: "", notes: "Added in the review app" })),
  ];
  return Papa.unparse({ fields, data: rows.map((r) => fields.map((f) => r[f] ?? "")) }, { newline: "\n" });
}
