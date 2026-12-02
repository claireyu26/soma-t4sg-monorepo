import { readFileSync } from "node:fs";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import type { Decision } from "./contract";
import { replayDecisions, type DecisionEvent } from "./decisions";
import { EXPORT_COLUMNS, buildExportRows, findConflicts, groupPeople, summarizeExport, toPersonId } from "./export";
import { checkDataset } from "./validate";
import { buildExportWorkbook } from "./xlsx";

const SAMPLES = join(__dirname, "../../../samples/synthetic/app");
const read = (name: string) => readFileSync(join(SAMPLES, name), "utf-8");
const csvObjects = (name: string) => {
  const { header, rows } = parseCsv(read(name));
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r.values[i]])));
};

const data = checkDataset(read("participants_clean.csv"), read("match_candidates.csv"));
const ids = data.participants.map((p) => p.record_id);
const answerKey = csvObjects("answer_key.csv");
const ev = (a: string, b: string, decision: Decision): DecisionEvent => ({ record_a: a, record_b: b, decision });

// Decide every pair the way the answer key says.
const allCorrect = replayDecisions(
  answerKey.map((r) => ev(r.record_a, r.record_b, r.expected_decision as Decision)),
);

describe("groupPeople", () => {
  it("matches expected_person_groups.csv when every pair is decided correctly", () => {
    const { multi } = groupPeople(ids, allCorrect);
    const expected = new Map<string, string[]>();
    for (const r of csvObjects("expected_person_groups.csv")) {
      expected.set(r.expected_group, [...(expected.get(r.expected_group) ?? []), r.record_id]);
    }
    const asSets = (groups: Iterable<string[]>) => [...groups].map((g) => [...g].sort().join(",")).sort();
    expect(asSets(multi.values())).toEqual(asSets(expected.values()));
    expect(multi.size).toBe(23);
  });

  it("links an open chain (A=B, B=C, no A-C pair) into one person", () => {
    const open = answerKey.filter((r) => r.scenario.startsWith("H4_chain_open"));
    const active = replayDecisions(open.map((r) => ev(r.record_a, r.record_b, "same")));
    const { personOf, multi } = groupPeople(ids, active);
    const members = new Set(open.flatMap((r) => [r.record_a, r.record_b]));
    expect(members.size).toBe(3);
    expect(new Set([...members].map((m) => personOf.get(m))).size).toBe(1);
    expect(multi.size).toBe(1);
  });

  it("names each group after its smallest record_id, and every record gets a person_id", () => {
    const { personOf, multi } = groupPeople(ids, allCorrect);
    expect(personOf.size).toBe(ids.length);
    for (const [person, members] of multi) expect(person).toBe(toPersonId(members[0]));
    expect(personOf.get("rec_000003")).toBe("per_000003"); // a pool record with no pairs
  });

  it("ignores 'different' decisions and undone 'same' decisions", () => {
    const [a, b] = ids;
    expect(groupPeople(ids, replayDecisions([ev(a, b, "different")])).multi.size).toBe(0);
    expect(groupPeople(ids, replayDecisions([ev(a, b, "same"), ev(a, b, "undo")])).multi.size).toBe(0);
  });

  it("ignores decisions about records that aren't in the current data", () => {
    const active = replayDecisions([ev(ids[0], "rec_999999", "same")]);
    const { personOf, multi } = groupPeople(ids, active);
    expect(multi.size).toBe(0);
    expect(personOf.has("rec_999999")).toBe(false);
  });
});

describe("toPersonId", () => {
  it("derives from the record_id", () => {
    expect(toPersonId("rec_000123")).toBe("per_000123");
    expect(toPersonId("ABC-9")).toBe("per_ABC-9");
  });
});

describe("findConflicts", () => {
  it("reports a 'different' pair that a chain of 'same' decisions joined", () => {
    const [a, b, c] = ids;
    const active = replayDecisions([ev(a, b, "same"), ev(b, c, "same"), ev(a, c, "different")]);
    const { personOf } = groupPeople(ids, active);
    expect(findConflicts(active, personOf)).toEqual([{ person_id: toPersonId(a), record_a: a, record_b: c }]);
  });

  it("finds none in the correct answers", () => {
    const { personOf } = groupPeople(ids, allCorrect);
    expect(findConflicts(allCorrect, personOf)).toEqual([]);
  });
});

describe("summarizeExport", () => {
  it("counts people", () => {
    const groups = groupPeople(ids, allCorrect);
    const merged = [...groups.multi.values()].reduce((n, g) => n + g.length, 0); // 49 records
    expect(summarizeExport(ids.length, groups)).toEqual({
      records: 168,
      people: 168 - merged + 23,
      multiRecordPeople: 23,
      largestGroup: 3,
    });
  });
});

describe("buildExportWorkbook", () => {
  it("writes every record with its person_id, real dates and booleans", async () => {
    const { personOf } = groupPeople(ids, allCorrect);
    const rows = buildExportRows(data.participants, personOf);
    const buffer = await buildExportWorkbook(rows, {
      exportedBy: "test@example.org",
      exportedAt: new Date("2025-11-28T12:00:00Z"),
      people: 142,
      pendingPairs: 0,
      conflicts: 0,
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Participants")!;
    expect(ws.rowCount).toBe(169);
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([...EXPORT_COLUMNS]);

    const col = (name: string) => EXPORT_COLUMNS.indexOf(name as (typeof EXPORT_COLUMNS)[number]) + 1;
    const first = ws.getRow(2);
    const source = rows[0];
    expect(first.getCell(col("record_id")).value).toBe(source.record_id);
    expect(first.getCell(col("person_id")).value).toBe(personOf.get(source.record_id));
    expect(typeof first.getCell(col("dob_is_estimated")).value).toBe("boolean");
    expect(typeof first.getCell(col("source_row")).value).toBe("number");

    const withDob = rows.findIndex((r) => r.dob);
    const dobCell = ws.getRow(withDob + 2).getCell(col("dob")).value as Date;
    expect(dobCell).toBeInstanceOf(Date);
    expect(dobCell.toISOString().slice(0, 10)).toBe(rows[withDob].dob);

    expect(wb.getWorksheet("Export info")).toBeDefined();
  });
});
