// The second sample set (samples/synthetic/app/run2/) is the pipeline's next run:
// same record IDs, new rosters, some records gone, some pairs rescored.
// These tests check what a re-upload in the middle of reviewing should do.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import type { Decision } from "./contract";
import { pairId, replayDecisions, stateOf, type DecisionEvent } from "./decisions";
import { groupPeople } from "./export";
import { buildQueue, parseFilter, type QueueRecord } from "./queue";
import { checkDataset } from "./validate";

const SAMPLES = join(__dirname, "../../../samples/synthetic/app");
const read = (name: string) => readFileSync(join(SAMPLES, name), "utf-8");
const csvObjects = (name: string) => {
  const { header, rows } = parseCsv(read(name));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r.values[i]])));
};

const run1 = checkDataset(read("participants_clean.csv"), read("match_candidates.csv"));
const run2 = checkDataset(read("run2/participants_clean.csv"), read("run2/match_candidates.csv"));
const run2Ids = new Set(run2.participants.map((p) => p.record_id));
const key2 = csvObjects("run2/answer_key.csv");
const decisionsExample = replayDecisions(csvObjects("decisions_example.csv") as unknown as DecisionEvent[]);
const ev = (a: string, b: string, d: Decision): DecisionEvent => ({ record_a: a, record_b: b, decision: d });

describe("second sample set", () => {
  it("is contract-valid", () => {
    expect(run2.issues).toEqual([]);
    expect(run2.participants).toHaveLength(196);
    expect(run2.candidates).toHaveLength(51);
  });

  it("keeps the record IDs of records that are still there", () => {
    const run1ById = new Map(run1.participants.map((p) => [p.record_id, p]));
    const kept = run2.participants.filter((p) => run1ById.has(p.record_id));
    expect(kept).toHaveLength(163); // 168 minus 5 removed
    for (const p of kept) expect(p.name_key).toBe(run1ById.get(p.record_id)!.name_key);
  });

  it("drops exactly the records in removed_records.csv", () => {
    const removed = csvObjects("run2/removed_records.csv").map((r) => r.record_id);
    expect(removed).toHaveLength(5);
    for (const id of removed) expect(run2Ids.has(id)).toBe(false);
  });

  it("leaves one past decision pointing at a record that's gone (the upload warning case)", () => {
    // Same calculation as the Upload page's warning.
    const orphaned = [...decisionsExample.keys()].filter((id) => {
      const [a, b] = id.split("\u0000");
      return !run2Ids.has(a) || !run2Ids.has(b);
    });
    expect(orphaned).toHaveLength(1); // the twins pair (M12): Ava Lopez isn't in run2
  });

  it("keeps decisions from before the re-upload out of the queue and adds the new pairs", () => {
    const records = new Map<string, QueueRecord>(run2.participants.map((p) => [p.record_id, p]));
    const queue = buildQueue(run2.candidates, records, decisionsExample, parseFilter({ score: "1-10" }));
    const decidedStillPresent = run2.candidates.filter(
      (c) => stateOf(decisionsExample, c.record_a, c.record_b) !== "pending",
    );
    expect(decidedStillPresent).toHaveLength(3); // 4 decided pairs in the example, minus the removed one
    expect(queue).toHaveLength(51 - 3);
    const newPairs = key2.filter((r) => r.scenario.startsWith("R2_"));
    expect(newPairs).toHaveLength(11);
    for (const r of newPairs) expect(queue.some((p) => p.id === pairId(r.record_a, r.record_b))).toBe(true);
  });

  it("uses the new scores after the dedup retune", () => {
    const score = (scenario: string) => Number(key2.find((r) => r.scenario === scenario)!.score);
    expect(score("M1_nickname")).toBe(9);
    expect(score("M16_same_name_dob_far_apart")).toBe(4);
  });

  it("groups match expected_person_groups.csv when every pair is decided correctly", () => {
    const active = replayDecisions(key2.map((r) => ev(r.record_a, r.record_b, r.expected_decision as Decision)));
    const { multi } = groupPeople([...run2Ids], active);
    const expected = new Map<string, string[]>();
    for (const r of csvObjects("run2/expected_person_groups.csv")) {
      expected.set(r.expected_group, [...(expected.get(r.expected_group) ?? []), r.record_id]);
    }
    const asSets = (gs: Iterable<string[]>) => [...gs].map((g) => [...g].sort().join(",")).sort();
    expect(asSets(multi.values())).toEqual(asSets(expected.values()));
  });

  it("Grace Kim's group grows to 4 records and keeps the person_id from the first run", () => {
    const decide = (rows: Record<string, string>[]) =>
      replayDecisions(rows.map((r) => ev(r.record_a, r.record_b, r.expected_decision as Decision)));
    const key1 = csvObjects("answer_key.csv");
    const before = groupPeople(run1.participants.map((p) => p.record_id), decide(key1));
    const after = groupPeople([...run2Ids], decide(key2));

    const grace = run2.participants.filter((p) => p.first_name === "Grace" && p.last_name === "Kim");
    expect(grace).toHaveLength(4);
    const ids = new Set(grace.map((g) => after.personOf.get(g.record_id)));
    expect(ids.size).toBe(1);
    const oldRecord = grace.find((g) => before.personOf.has(g.record_id))!;
    expect([...ids][0]).toBe(before.personOf.get(oldRecord.record_id));
  });
});
