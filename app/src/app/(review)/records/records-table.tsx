"use client";

import { Fragment, useState, useTransition } from "react";
import { runAction } from "@/lib/client-errors";
import { GENDERS, ROLES } from "@/lib/contract";
import { EDITABLE_FIELDS, FIELD_LABELS, type EditableField } from "@/lib/records";
import { deleteRecords, updateRecord, type RecordActionResult } from "./actions";

export type RecordRow = {
  record_id: string;
  first_name: string;
  last_name: string;
  full_name_raw: string;
  dob: string | null;
  dob_is_estimated: boolean;
  grade: string | null;
  gender: string;
  role: string;
  role_raw: string | null;
  school_name: string | null;
  school_raw: string | null;
  county: string | null;
  student_id: string | null;
  event: string | null;
  school_year: string | null;
  event_name: string | null;
  sport_name: string | null;
  school_district: string | null;
  source_file: string;
  source_row: number;
  cleaning_flags: string | null;
  edited: boolean;
};

const inputClass = "w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900";

export function RecordsTable({ rows, basedOnUploadId }: { rows: RecordRow[]; basedOnUploadId: number | null }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [message, setMessage] = useState<RecordActionResult | null>(null);
  const [pending, start] = useTransition();

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.record_id));

  function toggle(id: string, on: boolean) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function removeSelected() {
    const chosen = rows.filter((r) => selected.has(r.record_id));
    if (chosen.length === 0) return;
    const names = chosen.slice(0, 10).map((r) => `• ${r.first_name} ${r.last_name} (${r.role_raw || r.role})`);
    const more = chosen.length > 10 ? `\n…and ${chosen.length - 10} more` : "";
    const ok = window.confirm(
      `Delete ${chosen.length} record${chosen.length === 1 ? "" : "s"}? They won't be exported, and stay out if their file is uploaded again. ` +
        `You can restore them from "Deleted records".\n\n${names.join("\n")}${more}`,
    );
    if (!ok) return;
    setMessage(null);
    start(async () => {
      const res = await runAction("records.delete", () => deleteRecords([...selected], basedOnUploadId));
      setMessage(res);
      if (res.ok) setSelected(new Set());
    });
  }

  function save(id: string, values: Record<string, string>) {
    setMessage(null);
    start(async () => {
      const res = await runAction("records.update", () => updateRecord(id, values, basedOnUploadId));
      setMessage(res);
      if (res.ok) setEditing(null);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          onClick={removeSelected}
          disabled={selected.size === 0 || pending}
          className="rounded-md border border-red-400 px-3 py-1.5 font-medium text-red-700 disabled:opacity-40 dark:text-red-300"
        >
          {pending && selected.size > 0 ? "Deleting…" : `Delete selected (${selected.size})`}
        </button>
        {selected.size > 0 && (
          <button type="button" onClick={() => setSelected(new Set())} className="underline">
            Clear selection
          </button>
        )}
        {message && (
          <span role={message.ok ? "status" : "alert"} className={message.ok ? "text-green-800 dark:text-green-300" : "text-red-700 dark:text-red-300"}>
            {message.message}
          </span>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
        <table className="w-full min-w-[60rem] text-left text-sm">
          <thead className="bg-neutral-50 dark:bg-neutral-900">
            <tr>
              <th className="px-3 py-2">
                <input
                  type="checkbox"
                  aria-label="Select all on this page"
                  checked={allOnPage}
                  onChange={(e) => setSelected(e.target.checked ? new Set(rows.map((r) => r.record_id)) : new Set())}
                />
              </th>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">School</th>
              <th className="px-3 py-2 font-medium">Grade</th>
              <th className="px-3 py-2 font-medium">DOB</th>
              <th className="px-3 py-2 font-medium">Event / sport</th>
              <th className="px-3 py-2 font-medium">Source</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
            {rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-6 text-center text-neutral-600 dark:text-neutral-400">
                  No records match these filters.
                </td>
              </tr>
            )}
            {rows.map((r) => (
              <Fragment key={r.record_id}>
                <tr className={`align-top ${selected.has(r.record_id) ? "bg-red-50/60 dark:bg-red-950/30" : ""}`}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Select ${r.first_name} ${r.last_name}`}
                      checked={selected.has(r.record_id)}
                      onChange={(e) => toggle(r.record_id, e.target.checked)}
                    />
                  </td>
                  <td className="px-3 py-2">
                    {r.first_name} {r.last_name}
                    {r.edited && <span className="ml-2 rounded bg-blue-100 px-1.5 text-xs text-blue-900 dark:bg-blue-900 dark:text-blue-100">edited</span>}
                    {r.student_id && <div className="text-xs text-neutral-500">ID {r.student_id}</div>}
                  </td>
                  <td className="px-3 py-2">
                    <span className={r.role === "Unknown" ? "font-medium text-amber-800 dark:text-amber-300" : ""}>{r.role}</span>
                    {r.role_raw && r.role_raw.toLowerCase() !== r.role.toLowerCase() && (
                      <div className="text-xs text-neutral-500">roster said &ldquo;{r.role_raw}&rdquo;</div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {r.school_name ?? <span className="text-neutral-500">{r.school_raw ? `“${r.school_raw}” (not matched)` : "blank"}</span>}
                    {r.school_district && <div className="text-xs text-neutral-500">{r.school_district}</div>}
                  </td>
                  <td className="px-3 py-2">{r.grade ?? ""}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {r.dob ?? ""}
                    {r.dob_is_estimated && <span className="text-xs text-neutral-500"> (est.)</span>}
                  </td>
                  <td className="px-3 py-2">
                    {[r.event_name, r.sport_name].filter(Boolean).join(" · ") || r.event || ""}
                    {r.school_year && <div className="text-xs text-neutral-500">{r.school_year}</div>}
                  </td>
                  <td className="px-3 py-2 text-xs text-neutral-600 dark:text-neutral-400">
                    {r.source_file}, row {r.source_row}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setEditing(editing === r.record_id ? null : r.record_id)}
                      className="rounded-md border border-neutral-300 px-2 py-0.5 dark:border-neutral-700"
                    >
                      {editing === r.record_id ? "Close" : "Edit"}
                    </button>
                  </td>
                </tr>
                {editing === r.record_id && (
                  <tr>
                    <td colSpan={9} className="bg-neutral-50 px-3 py-3 dark:bg-neutral-900">
                      <EditForm row={r} busy={pending} onCancel={() => setEditing(null)} onSave={(v) => save(r.record_id, v)} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EditForm({
  row,
  busy,
  onCancel,
  onSave,
}: {
  row: RecordRow;
  busy: boolean;
  onCancel: () => void;
  onSave: (values: Record<string, string>) => void;
}) {
  const [values, setValues] = useState<Record<EditableField, string>>(
    () => Object.fromEntries(EDITABLE_FIELDS.map((f) => [f, (row[f] ?? "") as string])) as Record<EditableField, string>,
  );
  const set = (f: EditableField, v: string) => setValues((cur) => ({ ...cur, [f]: v }));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(values);
      }}
      className="flex flex-col gap-3 text-sm"
    >
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {EDITABLE_FIELDS.map((f) => (
          <label key={f} className="flex flex-col gap-1">
            <span className="text-neutral-600 dark:text-neutral-400">{FIELD_LABELS[f]}</span>
            {f === "gender" || f === "role" ? (
              <select value={values[f]} onChange={(e) => set(f, e.target.value)} className={inputClass}>
                {(f === "gender" ? GENDERS : ROLES).map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={f === "dob" ? "date" : "text"}
                value={values[f]}
                onChange={(e) => set(f, e.target.value)}
                className={inputClass}
              />
            )}
          </label>
        ))}
      </div>
      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        As written on the roster: &ldquo;{row.full_name_raw}&rdquo;{row.role_raw ? `, role “${row.role_raw}”` : ""}
        {row.school_raw ? `, school “${row.school_raw}”` : ""}. Record {row.record_id}.
        {row.cleaning_flags ? ` Cleaning flags: ${row.cleaning_flags.split(";").join(", ")}.` : ""} Changing the name, date of
        birth, school or student ID re-checks possible duplicates; changing the date of birth means past review decisions about
        this record need reviewing again.
      </p>
      <div className="flex gap-3">
        <button disabled={busy} className="rounded-md bg-neutral-900 px-4 py-1.5 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
          {busy ? "Saving…" : "Save changes"}
        </button>
        <button type="button" onClick={onCancel} className="underline">
          Cancel
        </button>
      </div>
    </form>
  );
}
