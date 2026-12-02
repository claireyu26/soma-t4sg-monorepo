"use client";

import { useState, useTransition } from "react";
import type { School, UnmappedSchool } from "@/lib/schools";
import { addSchoolAlias, removeSchoolAlias } from "./actions";

export function UnmappedList({
  unmapped,
  schools,
  basedOnUploadId,
  disabled,
}: {
  unmapped: UnmappedSchool[];
  schools: School[];
  basedOnUploadId: number | null;
  disabled: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
      <datalist id="official-schools">
        {schools.map((s) => (
          <option key={s.name} value={s.name} />
        ))}
      </datalist>
      <table className="w-full text-left text-sm">
        <thead className="border-b border-neutral-200 dark:border-neutral-800">
          <tr>
            <th className="px-3 py-2 font-medium">As written</th>
            <th className="px-3 py-2 font-medium">Records</th>
            <th className="px-3 py-2 font-medium">Official school</th>
            <th className="px-3 py-2 font-medium">County</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {unmapped.map((u) => (
            <UnmappedRow key={u.key} u={u} schools={schools} basedOnUploadId={basedOnUploadId} disabled={disabled} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UnmappedRow({
  u,
  schools,
  basedOnUploadId,
  disabled,
}: {
  u: UnmappedSchool;
  schools: School[];
  basedOnUploadId: number | null;
  disabled: boolean;
}) {
  const [name, setName] = useState("");
  const [county, setCounty] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const known = schools.find((s) => s.name.toLowerCase() === name.trim().toLowerCase());

  function save() {
    setMsg(null);
    start(async () => {
      const res = await addSchoolAlias(u.raw, name, known?.county ?? county, basedOnUploadId);
      if (!res.ok) setMsg(res.message);
    });
  }

  return (
    <tr className="border-b border-neutral-100 align-top last:border-0 dark:border-neutral-900">
      <td className="px-3 py-2">
        <div className="font-medium">{u.raw}</div>
        <div className="text-xs text-neutral-500" title={u.files.join("\n")}>
          {u.files.length === 1 ? u.files[0] : `${u.files.length} files`}
        </div>
        {msg && <div className="mt-1 text-xs text-red-700 dark:text-red-300">{msg}</div>}
      </td>
      <td className="px-3 py-2 tabular-nums">{u.rows}</td>
      <td className="px-3 py-2">
        <input
          list="official-schools"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Pick or type a school"
          disabled={disabled || pending}
          className="w-72 rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"
        />
        {name.trim() && !known && <div className="mt-1 text-xs text-neutral-500">New school: add its county too.</div>}
      </td>
      <td className="px-3 py-2">
        <input
          value={known ? (known.county ?? "") : county}
          onChange={(e) => setCounty(e.target.value)}
          readOnly={Boolean(known)}
          placeholder="County"
          disabled={disabled || pending}
          className="w-32 rounded-md border border-neutral-300 px-2 py-1 read-only:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900"
        />
      </td>
      <td className="px-3 py-2">
        <button
          type="button"
          onClick={save}
          disabled={disabled || pending || !name.trim()}
          className="rounded-md bg-neutral-900 px-3 py-1 font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
        >
          {pending ? "Saving…" : "Match"}
        </button>
      </td>
    </tr>
  );
}

export function AddedAliases({
  aliases,
}: {
  aliases: { raw_key: string; raw_value: string; school_name: string; county: string | null; added_by: string; added_at: string }[];
}) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  function remove(rawKey: string, raw: string) {
    if (!window.confirm(`Forget that "${raw}" means this school? Records already filled in keep it until their file is uploaded again.`)) return;
    start(async () => {
      const res = await removeSchoolAlias(rawKey);
      setMsg(res.ok ? null : res.message);
    });
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 text-sm dark:border-neutral-800">
      {msg && <p className="p-2 text-red-700 dark:text-red-300">{msg}</p>}
      <table className="w-full text-left">
        <thead className="border-b border-neutral-200 dark:border-neutral-800">
          <tr>
            <th className="px-3 py-2 font-medium">As written</th>
            <th className="px-3 py-2 font-medium">Means</th>
            <th className="px-3 py-2 font-medium">County</th>
            <th className="px-3 py-2 font-medium">Added by</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>
        <tbody>
          {aliases.map((a) => (
            <tr key={a.raw_key} className="border-b border-neutral-100 last:border-0 dark:border-neutral-900">
              <td className="px-3 py-2">{a.raw_value}</td>
              <td className="px-3 py-2">{a.school_name}</td>
              <td className="px-3 py-2">{a.county ?? "—"}</td>
              <td className="px-3 py-2 text-neutral-500">
                {a.added_by}, {new Date(a.added_at).toLocaleDateString("en-US")}
              </td>
              <td className="px-3 py-2 text-right">
                <button type="button" disabled={pending} onClick={() => remove(a.raw_key, a.raw_value)} className="text-neutral-600 underline disabled:opacity-50 dark:text-neutral-400">
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
