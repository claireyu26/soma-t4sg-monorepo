import Link from "next/link";
import { requireReviewer } from "@/lib/auth";
import { computeExport } from "@/lib/export-server";
import { MERGE_RULES } from "@/lib/merge";
import { createClient } from "@/lib/supabase/server";

const PREVIEW_LIMIT = 100;

export default async function ExportPage() {
  await requireReviewer();
  const supabase = await createClient();
  const { participants, groups, conflicts, summary, pendingPairs, staleCount, mergeSettings, mergeSummary } = await computeExport(supabase);

  if (participants.length === 0) {
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Export</h1>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Nothing to export yet. <Link href="/upload" className="underline">Upload the files</Link> first.
        </p>
      </div>
    );
  }

  const byId = new Map(participants.map((p) => [p.record_id, p]));
  const describe = (id: string) => {
    const p = byId.get(id);
    return p ? `${p.first_name} ${p.last_name}` : id;
  };
  const preview = [...groups.multi.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, PREVIEW_LIMIT);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Export</h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Every record with a <code>person_id</code>. Records linked by &ldquo;Same person&rdquo; decisions share
            one, including through chains (A=B and B=C). Everyone else gets their own <code>person_id</code>.
          </p>
        </div>
        <div className="flex gap-3">
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download, not a page */}
          <a
            href="/export/download/xlsx"
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
          >
            Download .xlsx
          </a>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- file download, not a page */}
          <a
            href="/export/download/csv"
            className="rounded-md border border-neutral-300 px-4 py-2 text-sm font-medium dark:border-neutral-700"
          >
            Download .csv
          </a>
        </div>
      </div>

      <dl className="grid gap-4 sm:grid-cols-4">
        <Stat label="Records" value={summary.records} />
        <Stat label="People (unique person_id)" value={summary.people} />
        <Stat label="People with 2+ records" value={summary.multiRecordPeople} />
        <Stat label="Largest group" value={`${summary.largestGroup} records`} />
      </dl>

      {pendingPairs > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {pendingPairs} pair{pendingPairs === 1 ? " is" : "s are"} still pending review. The export only reflects
          decisions made so far. <Link href="/queue?score=1-10" className="underline">Go to the queue</Link>
        </p>
      )}

      {staleCount > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          {staleCount} log entr{staleCount === 1 ? "y is" : "ies are"} about different students who had the same record IDs
          in an earlier upload, so {staleCount === 1 ? "it isn't" : "they aren't"} used here.{" "}
          <Link href="/log" className="underline">See the decision log</Link>
        </p>
      )}

      {mergeSummary.conflicts > 0 && (
        <section
          className={`flex flex-col gap-1 rounded-lg border p-4 text-sm ${mergeSummary.unresolved > 0 ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100" : "border-neutral-200 dark:border-neutral-800"}`}
        >
          <h2 className="font-medium">
            Merged records with different values: {mergeSummary.conflicts} field{mergeSummary.conflicts === 1 ? "" : "s"} across{" "}
            {mergeSummary.people} {mergeSummary.people === 1 ? "person" : "people"}
          </h2>
          <p>
            Default rule: <strong>{MERGE_RULES[mergeSettings.rule].label}</strong>
            {mergeSettings.rule === "prefer_file" && mergeSettings.preferred_file ? ` (${mergeSettings.preferred_file})` : ""}.{" "}
            {mergeSummary.manual} picked by hand.{" "}
            {mergeSummary.unresolved > 0
              ? `In ${mergeSummary.unresolved}, each record keeps its own value, so one person's rows disagree in the export.`
              : "Every person gets one value on all their rows."}{" "}
            <Link href="/merge" className="font-medium underline">
              Review merge conflicts
            </Link>
          </p>
        </section>
      )}

      {conflicts.length > 0 && (
        <section className="flex flex-col gap-2 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100">
          <h2 className="font-medium">
            {conflicts.length} decision conflict{conflicts.length === 1 ? "" : "s"} to resolve
          </h2>
          <p>
            These pairs were marked <strong>different people</strong>, but a chain of &ldquo;same person&rdquo; decisions
            puts them in the same group. The export follows the &ldquo;same&rdquo; links. Undo one of the decisions in the{" "}
            <Link href="/log?show=active" className="underline">decision log</Link> to fix it.
          </p>
          <ul className="list-disc pl-6">
            {conflicts.map((c) => (
              <li key={`${c.record_a}-${c.record_b}`}>
                <span className="font-mono text-xs">{c.person_id}</span>: {describe(c.record_a)} ({c.record_a}) and{" "}
                {describe(c.record_b)} ({c.record_b}). Group:{" "}
                {groups.multi.get(c.person_id)?.map(describe).join(", ")}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-medium text-neutral-600 dark:text-neutral-400">
          People with more than one record
          {groups.multi.size > PREVIEW_LIMIT ? ` (first ${PREVIEW_LIMIT} of ${groups.multi.size})` : ""}
        </h2>
        {preview.length === 0 ? (
          <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
            No records linked yet. Every record will get its own person_id.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
            <table className="w-full min-w-[40rem] text-left text-sm">
              <thead className="bg-neutral-50 dark:bg-neutral-900">
                <tr>
                  <th className="px-3 py-2 font-medium">person_id</th>
                  <th className="px-3 py-2 font-medium">Records</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {preview.map(([person, ids]) => (
                  <tr key={person} className="align-top">
                    <td className="px-3 py-2 font-mono text-xs whitespace-nowrap">{person}</td>
                    <td className="px-3 py-2">
                      <ul className="flex flex-col gap-0.5">
                        {ids.map((id) => {
                          const p = byId.get(id)!;
                          return (
                            <li key={id}>
                              {p.first_name} {p.last_name}
                              <span className="text-neutral-500">
                                {" "}
                                · {p.dob ?? "no DOB"} · {p.school_name ?? "no school"} · {p.event ?? "no event"}{" "}
                                <span className="font-mono text-xs">({id})</span>
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <dt className="text-sm text-neutral-600 dark:text-neutral-400">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
