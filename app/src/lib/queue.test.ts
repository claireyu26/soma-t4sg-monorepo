import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import type { Decision } from "./contract";
import { pairId, replayDecisions, stateOf, type DecisionEvent } from "./decisions";
import { BLANK_SCHOOL, buildQueue, parseFilter, pendingHighPairs, type QueueRecord } from "./queue";
import { checkDataset } from "./validate";

const SAMPLES = join(__dirname, "../../../samples/synthetic/app");
const read = (name: string) => readFileSync(join(SAMPLES, name), "utf-8");

const data = checkDataset(read("participants_clean.csv"), read("match_candidates.csv"));
const records = new Map<string, QueueRecord>(data.participants.map((p) => [p.record_id, p]));

function readCsvObjects(name: string): Record<string, string>[] {
  const { header, rows } = parseCsv(read(name));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r.values[i]])));
}

const ev = (a: string, b: string, decision: Decision): DecisionEvent => ({ record_a: a, record_b: b, decision });

describe("replayDecisions", () => {
  it("matches the expected states for decisions_example.csv", () => {
    const events = readCsvObjects("decisions_example.csv") as unknown as DecisionEvent[];
    const active = replayDecisions(events);
    const scenario = new Map(
      readCsvObjects("answer_key.csv").map((r) => [r.scenario, [r.record_a, r.record_b] as const]),
    );
    const state = (s: string) => stateOf(active, ...scenario.get(s)!);

    expect(state("H1_exact_repeat_last_first_format")).toBe("same");
    expect(state("M12_twins_different_names")).toBe("different");
    expect(state("M1_nickname")).toBe("pending");
    expect(state("M3_dob_day_month_swapped")).toBe("same");
    expect(state("H4_chain_open_ab")).toBe("same");
    expect(active.size).toBe(4);
  });

  it("undo goes back one step at a time", () => {
    const active = replayDecisions([ev("a", "b", "same"), ev("a", "b", "different"), ev("a", "b", "undo")]);
    expect(stateOf(active, "a", "b")).toBe("same");
  });

  it("ignores an undo with nothing to undo", () => {
    const active = replayDecisions([ev("a", "b", "undo"), ev("a", "b", "same")]);
    expect(stateOf(active, "a", "b")).toBe("same");
  });

  it("treats pairs as unordered", () => {
    const active = replayDecisions([ev("b", "a", "different")]);
    expect(stateOf(active, "a", "b")).toBe("different");
    expect(pairId("b", "a")).toBe(pairId("a", "b"));
  });

  it("keeps who decided and when", () => {
    const active = replayDecisions([
      { record_a: "a", record_b: "b", decision: "same", reviewed_by: "mia@example.org", reviewed_at: "t1" },
    ]);
    expect(active.get(pairId("a", "b"))).toEqual({ state: "same", reviewed_by: "mia@example.org", reviewed_at: "t1" });
  });
});

describe("buildQueue", () => {
  const none = replayDecisions([]);

  it("hides 1-4 by default and sorts by score, highest first", () => {
    const q = buildQueue(data.candidates, records, none, parseFilter({}));
    expect(q).toHaveLength(30); // 10 high + 20 review
    expect(q.every((p) => p.score >= 5)).toBe(true);
    expect(q.map((p) => p.score)).toEqual([...q.map((p) => p.score)].sort((x, y) => y - x));
  });

  it("shows every pair with the 'All scores' filter", () => {
    expect(buildQueue(data.candidates, records, none, parseFilter({ score: "1-10" }))).toHaveLength(41);
  });

  it("falls back to the default for an unknown score filter", () => {
    expect(parseFilter({ score: "nonsense" }).score).toBe("5-10");
  });

  it("never shows decided pairs, so 'different' pairs stay gone", () => {
    const [first, second] = data.candidates;
    const active = replayDecisions([
      ev(first.record_a, first.record_b, "different"),
      ev(second.record_a, second.record_b, "same"),
    ]);
    const q = buildQueue(data.candidates, records, active, parseFilter({ score: "1-10" }));
    expect(q).toHaveLength(39);
    expect(q.find((p) => p.id === pairId(first.record_a, first.record_b))).toBeUndefined();
  });

  it("brings a pair back after its decision is undone", () => {
    const [first] = data.candidates;
    const active = replayDecisions([
      ev(first.record_a, first.record_b, "different"),
      ev(first.record_a, first.record_b, "undo"),
    ]);
    expect(buildQueue(data.candidates, records, active, parseFilter({ score: "1-10" }))).toHaveLength(41);
  });

  it("filters by school (either record matches)", () => {
    const q = buildQueue(data.candidates, records, none, parseFilter({ score: "1-10", school: "Northfield High School" }));
    expect(q.length).toBeGreaterThan(0);
    expect(q.every((p) => p.a.school_name === "Northfield High School" || p.b.school_name === "Northfield High School")).toBe(true);
    // The feeder-school pair (Northfield Middle -> Northfield High) is included.
    expect(q.some((p) => p.a.school_name === "Northfield Middle School" || p.b.school_name === "Northfield Middle School")).toBe(true);
  });

  it("filters pairs where a school is blank", () => {
    const q = buildQueue(data.candidates, records, none, parseFilter({ score: "1-10", school: BLANK_SCHOOL }));
    expect(q.length).toBeGreaterThan(0);
    expect(q.every((p) => !p.a.school_name || !p.b.school_name)).toBe(true);
  });
});

describe("pendingHighPairs", () => {
  it("returns only pending 9-10 pairs", () => {
    const high = pendingHighPairs(data.candidates, records, replayDecisions([]), "");
    expect(high).toHaveLength(10);
    const [first] = high;
    const active = replayDecisions([ev(first.record_a, first.record_b, "same")]);
    expect(pendingHighPairs(data.candidates, records, active, "")).toHaveLength(9);
  });
});
