import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DECISION_COLUMNS, type Decision } from "./contract";
import { parseCsv, toCsv } from "./csv";
import { annotateLog, type DecisionEvent } from "./decisions";

const SAMPLES = join(__dirname, "../../../samples/synthetic/app");

const ev = (a: string, b: string, decision: Decision): DecisionEvent => ({ record_a: a, record_b: b, decision });

describe("annotateLog", () => {
  it("labels decisions_example.csv", () => {
    const { header, rows } = parseCsv(readFileSync(join(SAMPLES, "decisions_example.csv"), "utf-8"));
    const events = rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r.values[i]]))) as unknown as DecisionEvent[];
    const log = annotateLog(events);
    expect(log.map((e) => e.status)).toEqual([
      "active", // H1 same
      "active", // M12 different
      "undone", // M1 same ...
      "undo", //   ... undone
      "undone", // M3 different ...
      "undo", //   ... undone
      "active", // M3 same
      "active", // H4 same
    ]);
    expect(log[3].undoes).toBe(2);
    expect(log[5].undoes).toBe(4);
  });

  it("marks a decision replaced while a later one is on top, and active again after undo", () => {
    const replaced = annotateLog([ev("a", "b", "same"), ev("a", "b", "different")]);
    expect(replaced.map((e) => e.status)).toEqual(["replaced", "active"]);

    const restored = annotateLog([ev("a", "b", "same"), ev("a", "b", "different"), ev("a", "b", "undo")]);
    expect(restored.map((e) => e.status)).toEqual(["active", "undone", "undo"]);
  });

  it("flags an undo with nothing to undo", () => {
    expect(annotateLog([ev("a", "b", "undo")])[0].status).toBe("noop-undo");
  });

  it("keeps pairs independent and unordered", () => {
    const log = annotateLog([ev("a", "b", "same"), ev("c", "d", "same"), ev("b", "a", "undo")]);
    expect(log.map((e) => e.status)).toEqual(["undone", "active", "undo"]);
  });
});

describe("toCsv", () => {
  it("writes the contract columns and reads back the same values", () => {
    const rows = [
      { record_a: "rec_1", record_b: "rec_2", decision: "same", reviewed_by: "mia@example.org", reviewed_at: "2025-11-24T14:02:11.000Z" },
      { record_a: "rec_3", record_b: "rec_4", decision: "undo", reviewed_by: "a, b", reviewed_at: "2025-11-24T14:03:00.000Z" },
    ];
    const parsed = parseCsv(toCsv(DECISION_COLUMNS, rows));
    expect(parsed.header).toEqual([...DECISION_COLUMNS]);
    expect(parsed.rows.map((r) => r.values)).toEqual(rows.map((r) => DECISION_COLUMNS.map((c) => r[c])));
  });

  it("escapes values Excel would treat as formulas", () => {
    const csv = toCsv(["x"] as const, [{ x: "=1+1" }]);
    expect(csv.split("\r\n")[1]).toBe(`"'=1+1"`); // prefixed with ' (and quoted), so Excel shows text
  });
});
