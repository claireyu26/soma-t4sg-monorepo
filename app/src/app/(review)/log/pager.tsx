import Link from "next/link";
import { pageList } from "@/lib/pagination";

const base = "inline-flex min-w-9 items-center justify-center rounded-md px-2.5 py-1 text-sm";
const linkClass = `${base} border border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900`;
const currentClass = `${base} border border-neutral-900 bg-neutral-900 font-medium text-white dark:border-white dark:bg-white dark:text-neutral-900`;
const disabledClass = `${base} border border-neutral-200 text-neutral-400 dark:border-neutral-800 dark:text-neutral-600`;

/** Numbered pages: ‹ Newer · 1 … 4 5 6 … 20 · Older ›  (page 1 = newest). */
export function Pager({
  page,
  pageCount,
  href,
  prevLabel = "‹ Newer",
  nextLabel = "Older ›",
}: {
  page: number;
  pageCount: number;
  href: (page: number) => string;
  prevLabel?: string;
  nextLabel?: string;
}) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center gap-1.5">
      {page > 1 ? (
        <Link href={href(page - 1)} className={linkClass}>
          {prevLabel}
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          {prevLabel}
        </span>
      )}
      {pageList(page, pageCount).map((p, i) =>
        p === "gap" ? (
          <span key={`gap-${i}`} className="px-1 text-neutral-500">
            …
          </span>
        ) : p === page ? (
          <span key={p} className={currentClass} aria-current="page">
            {p}
          </span>
        ) : (
          <Link key={p} href={href(p)} className={linkClass} aria-label={`Page ${p}`}>
            {p}
          </Link>
        ),
      )}
      {page < pageCount ? (
        <Link href={href(page + 1)} className={linkClass}>
          {nextLabel}
        </Link>
      ) : (
        <span className={disabledClass} aria-disabled="true">
          {nextLabel}
        </span>
      )}
    </nav>
  );
}
