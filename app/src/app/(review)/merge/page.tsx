import Link from "next/link";
import { requireReviewer } from "@/lib/auth";
import { computeExport } from "@/lib/export-server";
import { MERGE_RULES } from "@/lib/merge";
import { createClient } from "@/lib/supabase/server";
import { ConflictPicker, RuleForm, type ConflictView } from "./merge-forms";

const SHOW_LIMIT = 200; // people shown at once

export default async function MergePage(props: PageProps<"/merge">) {
  await requireReviewer();
  const params = await props.searchParams;
  const showAll = (Array.isArray(params.show) ? params.show[0] : params.show) === "all";

  const supabase = await createClient();
  const { participants, valueConflicts, mergeSettings, mergeSummary } = await computeExport(supabase);
  const byId = new Map(participants.map((p) => [p.record_id, p]));
  const files = [...new Set(participants.map((p) => p.source_file.split("#")[0]))].sort();

  // By default, people with a field not yet picked by hand: all their fields, so a pick
  // doesn't vanish from under the reviewer the moment it's made.
  const open = new Set(valueConflicts.filter((c) => !c.manual).map((c) => c.person_id));
  const visible = showAll ? valueConflicts : valueConflicts.filter((c) => open.has(c.person_id));
  // One card per person, fields in order.
  const people = new Map<string, ConflictView[]>();
  for (const c of visible) {
    const list = people.get(c.person_id) ?? [];
    list.push({
      group_key: c.group_key,
      field: c.field,
      label: c.label,
      auto: c.auto,
      manual: c.manual,
      options: c.options.map((o) => ({
        ...o,
        school_name: byId.get(o.record_id)?.school_name ?? null,
      })),
    });
    people.set(c.person_id, list);
  }
  const shown = [...people.entries()].slice(0, SHOW_LIMIT);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Merge conflicts</h1>
        <p className="mt-1 max-w-3xl text-sm text-neutral-600 dark:text-neutral-400">
          Records marked &ldquo;Same person&rdquo; share a <code>person_id</code>, but each keeps the values its roster gave, so
          one person can be &ldquo;Athlete&rdquo; on one row and &ldquo;Unified Partner&rdquo; on another. This page lists every
          name, date of birth, gender, role and student ID that disagrees within a person, and lets you choose which value
          all their rows get in the export. School, grade, year and event aren&apos;t listed: they can differ between a
          student&apos;s rosters.
        </p>
      </div>

      <section className="flex flex-col gap-3 rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
        <h2 className="font-medium">Default rule</h2>
        <RuleForm settings={mergeSettings} files={files} />
        <p className="text-neutral-600 dark:text-neutral-400">
          Applies to every conflict you haven&apos;t picked by hand. A real date of birth always wins over one estimated from
          grade. Blank and &ldquo;Unknown&rdquo; values never count as a disagreement and are never chosen.
        </p>
      </section>

      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <Stat label="Fields that disagree" value={mergeSummary.conflicts} />
        <Stat label="People affected" value={mergeSummary.people} />
        <Stat label="Picked by hand" value={mergeSummary.manual} />
        <Stat label="Each record keeps its own value" value={mergeSummary.unresolved} />
      </dl>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Link
          href="/merge"
          className={`rounded-full border px-3 py-1 ${!showAll ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`}
        >
          Not picked by hand ({mergeSummary.conflicts - mergeSummary.manual})
        </Link>
        <Link
          href="/merge?show=all"
          className={`rounded-full border px-3 py-1 ${showAll ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 dark:border-neutral-700"}`}
        >
          All ({mergeSummary.conflicts})
        </Link>
        <Link href="/export" className="ml-auto underline">
          Go to Export
        </Link>
      </div>

      {valueConflicts.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          No conflicts: every merged person&apos;s records agree on name, date of birth, gender, role and student ID.
        </p>
      ) : shown.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          Every conflict has a value picked by hand. <Link href="/merge?show=all" className="underline">Show all</Link>
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {people.size > SHOW_LIMIT && (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Showing the first {SHOW_LIMIT} of {people.size} people. Pick values (or set a rule) and the list gets shorter.
            </p>
          )}
          {shown.map(([personId, conflicts]) => (
            <section key={personId} className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
              <h2 className="font-medium">
                <span className="font-mono text-xs">{personId}</span> ·{" "}
                {conflicts[0].group_key
                  .split(",")
                  .map((id) => byId.get(id))
                  .filter(Boolean)
                  .map((r) => `${r!.first_name} ${r!.last_name}`)
                  .filter((n, i, all) => all.indexOf(n) === i)
                  .join(" / ")}{" "}
                <span className="font-normal text-neutral-500">({conflicts[0].group_key.split(",").length} records)</span>
              </h2>
              <div className="mt-3 flex flex-col gap-4">
                {conflicts.map((c) => (
                  <ConflictPicker key={c.field} conflict={c} ruleLabel={MERGE_RULES[mergeSettings.rule].label} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <dt className="text-neutral-600 dark:text-neutral-400">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
