"use client";

import { usePathname, useRouter } from "next/navigation";
import { BLANK_SCHOOL, DEFAULT_SCORE_FILTER, SCORE_FILTERS, type QueueFilter } from "@/lib/queue";

const selectClass =
  "rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";

export function QueueFilters({
  filter,
  schools,
  hasBlankSchool,
}: {
  filter: QueueFilter;
  schools: string[];
  hasBlankSchool: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();

  function update(next: Partial<QueueFilter>) {
    const merged = { ...filter, ...next };
    const params = new URLSearchParams();
    if (merged.score !== DEFAULT_SCORE_FILTER) params.set("score", merged.score);
    if (merged.school) params.set("school", merged.school);
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  return (
    <div className="flex flex-wrap gap-3 text-sm">
      <label className="flex items-center gap-2">
        Score
        <select
          value={filter.score}
          onChange={(e) => update({ score: e.target.value as QueueFilter["score"] })}
          className={selectClass}
        >
          {Object.entries(SCORE_FILTERS).map(([value, f]) => (
            <option key={value} value={value}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        School
        <select value={filter.school} onChange={(e) => update({ school: e.target.value })} className={selectClass}>
          <option value="">All schools</option>
          {hasBlankSchool && <option value={BLANK_SCHOOL}>(school blank)</option>}
          {schools.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
