import Link from "next/link";
import { ROLES } from "@/lib/contract";
import { requireReviewer } from "@/lib/auth";
import { latestUploadId, loadParticipants, loadRecordOverrides } from "@/lib/dataset";
import { clampPage } from "@/lib/pagination";
import { filterRecords, isOtherRole, OTHER_ROLE, parseRecordFilter, type RecordFilter } from "@/lib/records";
import { createClient } from "@/lib/supabase/server";
import { Pager } from "../log/pager";
import { DeletedRecords, type DeletedRow } from "./deleted-records";
import { RecordsTable, type RecordRow } from "./records-table";

const PAGE_SIZE = 50;

const selectClass =
  "rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";

function hrefFor(f: RecordFilter, page = 1): string {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.role) p.set("role", f.role);
  if (f.school) p.set("school", f.school);
  if (f.file) p.set("file", f.file);
  if (f.edited) p.set("edited", "1");
  if (page > 1) p.set("page", String(page));
  const qs = p.toString();
  return qs ? `/records?${qs}` : "/records";
}

export default async function RecordsPage(props: PageProps<"/records">) {
  await requireReviewer();
  const params = await props.searchParams;
  const filter = parseRecordFilter(params);
  const requestedPage = Number.parseInt((Array.isArray(params.page) ? params.page[0] : params.page) ?? "", 10);

  const supabase = await createClient();
  const [basedOn, all, overrides] = await Promise.all([latestUploadId(supabase), loadParticipants(supabase), loadRecordOverrides(supabase)]);

  const allIds = new Set(all.map((r) => r.record_id));
  const editedIds = new Set(overrides.edits.map((e) => e.record_id).filter((id) => allIds.has(id)));
  const matches = filterRecords(all, filter, editedIds).sort(
    (a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name) || a.record_id.localeCompare(b.record_id),
  );
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = clampPage(requestedPage, pageCount);
  const pageRows = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const schools = [...new Set(all.map((r) => r.school_name).filter((s): s is string => Boolean(s)))].sort();
  const files = [...new Set(all.map((r) => r.source_file.split("#")[0]))].sort();
  const otherCount = all.filter(isOtherRole).length;

  // Only what the table shows; name_key and person_id are internal.
  const rows: RecordRow[] = pageRows.map((r) => ({
    record_id: r.record_id,
    first_name: r.first_name,
    last_name: r.last_name,
    full_name_raw: r.full_name_raw,
    dob: r.dob,
    dob_is_estimated: r.dob_is_estimated,
    grade: r.grade,
    gender: r.gender,
    role: r.role,
    role_raw: r.role_raw ?? null,
    school_name: r.school_name,
    school_raw: r.school_raw,
    county: r.county,
    student_id: r.student_id,
    event: r.event,
    school_year: r.school_year,
    event_name: r.event_name ?? null,
    sport_name: r.sport_name ?? null,
    school_district: r.school_district ?? null,
    source_file: r.source_file,
    source_row: r.source_row,
    cleaning_flags: r.cleaning_flags,
    edited: editedIds.has(r.record_id),
  }));
  const deleted: DeletedRow[] = overrides.removed.map((d) => ({
    record_id: d.record_id,
    name: `${d.row_data.first_name ?? ""} ${d.row_data.last_name ?? ""}`.trim(),
    role: d.row_data.role_raw || d.row_data.role,
    school: d.row_data.school_name ?? d.row_data.school_raw ?? "",
    source: `${d.row_data.source_file}, row ${d.row_data.source_row}`,
    deleted_by: d.changed_by,
    deleted_at: d.changed_at,
  }));

  const quick = (label: string, f: Partial<RecordFilter>, count?: number) => {
    const target = { q: "", role: "", school: "", file: "", edited: false, ...f };
    const active = JSON.stringify(target) === JSON.stringify(filter);
    return (
      <Link
        href={hrefFor(target)}
        aria-current={active ? "page" : undefined}
        className={`rounded-full border px-3 py-1 ${active ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900" : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"}`}
      >
        {label}
        {count !== undefined ? ` (${count})` : ""}
      </Link>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Records</h1>
        <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
          Every record in the app. Search and filter, fix a record&apos;s details, or delete records that shouldn&apos;t be
          exported (for example a teacher listed on a roster). Changes go into the next export, and stay when the same roster
          file is uploaded again. Deleted records can be restored.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-sm">
        {quick("All records", {}, all.length)}
        {quick("Not athlete or partner (e.g. Teacher, blank role)", { role: OTHER_ROLE }, otherCount)}
        {quick("Edited", { edited: true }, editedIds.size)}
      </div>

      {/* A plain GET form: filters live in the URL, so a filtered view can be bookmarked or shared. */}
      <form action="/records" className="flex flex-wrap items-end gap-3 text-sm">
        <label className="flex flex-col gap-1">
          Search
          <input
            name="q"
            defaultValue={filter.q}
            placeholder="Name, student ID, record ID, role as written"
            className="w-72 rounded-md border border-neutral-300 px-2 py-1.5 dark:border-neutral-700 dark:bg-neutral-900"
          />
        </label>
        <label className="flex flex-col gap-1">
          Role
          <select name="role" defaultValue={filter.role} className={selectClass}>
            <option value="">All roles</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
            <option value={OTHER_ROLE}>Not athlete or partner</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          School
          <select name="school" defaultValue={filter.school} className={`${selectClass} max-w-64`}>
            <option value="">All schools</option>
            <option value="__blank__">(school blank)</option>
            {schools.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          File
          <select name="file" defaultValue={filter.file} className={`${selectClass} max-w-64`}>
            <option value="">All files</option>
            {files.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        {filter.edited && <input type="hidden" name="edited" value="1" />}
        <button className="rounded-md bg-neutral-900 px-4 py-1.5 font-medium text-white dark:bg-white dark:text-neutral-900">Filter</button>
        <Link href="/records" className="py-1.5 underline">
          Clear
        </Link>
      </form>

      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        {matches.length === all.length ? `${all.length} records` : `${matches.length} of ${all.length} records match`}
        {pageCount > 1 ? `, page ${page} of ${pageCount}` : ""}.
      </p>

      {all.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
          No records yet. <Link href="/upload" className="underline">Upload rosters</Link> first.
        </p>
      ) : (
        <RecordsTable key={`${page}-${hrefFor(filter)}`} rows={rows} basedOnUploadId={basedOn} />
      )}

      <Pager page={page} pageCount={pageCount} href={(p) => hrefFor(filter, p)} prevLabel="‹ Previous" nextLabel="Next ›" />

      <DeletedRecords rows={deleted} basedOnUploadId={basedOn} />
    </div>
  );
}
