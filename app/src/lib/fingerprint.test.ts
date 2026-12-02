// The fingerprint safeguard: decisions only apply while the students behind their
// record IDs are the same ones the decision was made about.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import type { Decision } from "./contract";
import {
  annotateLog,
  appliesTo,
  compareDecisionsToData,
  fingerprint,
  replayDecisions,
  type DecisionEvent,
} from "./decisions";
import { groupPeople } from "./export";
import { buildQueue, parseFilter, type QueueRecord } from "./queue";
import { checkDataset, type ParticipantRow } from "./validate";

const SAMPLES = join(__dirname, "../../../samples/synthetic/app");
const read = (name: string) => readFileSync(join(SAMPLES, name), "utf-8");
const csvObjects = (name: string) => {
  const { header, rows } = parseCsv(read(name));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r.values[i]])));
};
const fingerprints = (rows: ParticipantRow[]) =>
  new Map(rows.map((p) => [p.record_id, fingerprint(p.name_key, p.dob)]));

const run1 = checkDataset(read("participants_clean.csv"), read("match_candidates.csv"));
const run2 = checkDataset(read("run2/participants_clean.csv"), read("run2/match_candidates.csv"));
const collision = checkDataset(read("collision/participants_clean.csv"), read("collision/match_candidates.csv"));

/** The sample log, stamped the way the database trigger would have stamped it on the first set. */
function stamped(rows: Record<string, string>[], data: ParticipantRow[]): DecisionEvent[] {
  const fp = fingerprints(data);
  return rows.map((r) => ({
    record_a: r.record_a,
    record_b: r.record_b,
    decision: r.decision as Decision,
    reviewed_by: r.reviewed_by,
    reviewed_at: r.reviewed_at,
    fingerprint_a: fp.get(r.record_a) ?? null,
    fingerprint_b: fp.get(r.record_b) ?? null,
  }));
}
const exampleLog = stamped(csvObjects("decisions_example.csv"), run1.participants);
// Every pair decided "same" per the first set's answer key, made on the first set.
const allSame = stamped(
  csvObjects("answer_key.csv")
    .filter((r) => r.expected_decision === "same")
    .map((r) => ({ ...r, decision: "same" })),
  run1.participants,
);

describe("fingerprint", () => {
  it("combines name_key and date of birth", () => {
    expect(fingerprint("jordan rivera", "2008-03-14")).toBe("jordan rivera|2008-03-14");
    expect(fingerprint("jordan rivera", null)).toBe("jordan rivera|");
  });
});

describe("appliesTo", () => {
  const current = new Map([
    ["a", "ann lee|2009-01-01"],
    ["b", "bo kim|2009-02-02"],
  ]);
  const e = (fa: string | null, fb: string | null): DecisionEvent => ({
    record_a: "a",
    record_b: "b",
    decision: "same",
    fingerprint_a: fa,
    fingerprint_b: fb,
  });

  it("applies when both records are the same students", () => {
    expect(appliesTo(e("ann lee|2009-01-01", "bo kim|2009-02-02"), current)).toBe(true);
  });
  it("doesn't apply when either record ID now belongs to someone else", () => {
    expect(appliesTo(e("zoe ray|2010-05-05", "bo kim|2009-02-02"), current)).toBe(false);
    expect(appliesTo(e("ann lee|2009-01-01", "bo kim|2011-02-02"), current)).toBe(false);
  });
  it("can't check (so applies) decisions without fingerprints or about missing records", () => {
    expect(appliesTo(e(null, null), current)).toBe(true);
    expect(appliesTo({ ...e("x|", "y|"), record_a: "gone", record_b: "also-gone" }, current)).toBe(true);
  });
});

describe("re-uploading data with stable IDs (run2)", () => {
  it("keeps every past decision that still has its records", () => {
    const impact = compareDecisionsToData(exampleLog, fingerprints(run2.participants));
    expect(impact).toEqual({ orphaned: 1, changed: 0 }); // only the removed Lopez twin
    expect(exampleLog.every((e) => appliesTo(e, fingerprints(run2.participants)))).toBe(true);
  });
});

describe("re-uploading data that reuses IDs for different students (collision)", () => {
  const current = fingerprints(collision.participants);

  it("is a contract-valid file with the same IDs as the first set", () => {
    expect(collision.issues).toEqual([]);
    expect(new Set(collision.participants.map((p) => p.record_id))).toEqual(
      new Set(run1.participants.map((p) => p.record_id)),
    );
  });

  it("warns that every decided pair now belongs to different students", () => {
    expect(compareDecisionsToData(exampleLog, current)).toEqual({ orphaned: 0, changed: 5 });
  });

  it("ignores those decisions, so the queue shows every pair as pending", () => {
    const applicable = exampleLog.filter((e) => appliesTo(e, current));
    expect(applicable).toHaveLength(0);
    const records = new Map<string, QueueRecord>(collision.participants.map((p) => [p.record_id, p]));
    const queue = buildQueue(collision.candidates, records, replayDecisions(applicable), parseFilter({ score: "1-10" }));
    expect(queue).toHaveLength(41);
  });

  it("would have merged unrelated students without the safeguard", () => {
    const ids = collision.participants.map((p) => p.record_id);
    const names = new Map(collision.participants.map((p) => [p.record_id, p.name_key]));

    const unsafe = groupPeople(ids, replayDecisions(allSame));
    const mixedNames = [...unsafe.multi.values()].filter((g) => new Set(g.map((id) => names.get(id))).size > 1);
    expect(mixedNames.length).toBeGreaterThan(0); // the danger the safeguard exists for

    const safe = groupPeople(ids, replayDecisions(allSame.filter((e) => appliesTo(e, current))));
    expect(safe.multi.size).toBe(0);
  });

  it("labels the old rows 'stale' in the log", () => {
    const log = annotateLog(exampleLog, (e) => appliesTo(e, current));
    expect(log.every((e) => e.status === "stale")).toBe(true);
  });
});

describe("annotateLog with stale rows", () => {
  it("keeps stale rows out of the replay of current ones", () => {
    const old: DecisionEvent = { record_a: "a", record_b: "b", decision: "same", fingerprint_a: "old|", fingerprint_b: "b|" };
    const now: DecisionEvent = { record_a: "a", record_b: "b", decision: "different", fingerprint_a: "a|", fingerprint_b: "b|" };
    const undo: DecisionEvent = { ...now, decision: "undo" };
    const current = new Map([["a", "a|"], ["b", "b|"]]);
    const log = annotateLog([old, now, undo], (e) => appliesTo(e, current));
    // The undo reverses "different", not the stale "same" underneath it.
    expect(log.map((e) => e.status)).toEqual(["stale", "undone", "undo"]);
    expect(log[2].undoes).toBe(1);
  });
});
