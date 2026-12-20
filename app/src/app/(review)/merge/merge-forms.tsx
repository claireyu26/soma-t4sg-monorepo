"use client";

import { useOptimistic, useState, useTransition } from "react";
import { runAction } from "@/lib/client-errors";
import { MERGE_RULES, outranked, type MergeFieldKey, type MergeOption, type MergeRule, type MergeSettings } from "@/lib/merge";
import { saveMergeSettings, setMergeChoice } from "./actions";

const selectClass =
  "rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";

const dateFormat = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium" });

export function RuleForm({ settings, files }: { settings: MergeSettings; files: string[] }) {
  const [rule, setRule] = useState<MergeRule>(settings.rule);
  const [file, setFile] = useState(settings.preferred_file ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const changed = rule !== settings.rule || (rule === "prefer_file" && file !== (settings.preferred_file ?? ""));

  function save() {
    if (rule !== "keep_each" && settings.rule === "keep_each") {
      const ok = window.confirm(
        "This changes values in the export: every merged person with disagreeing values will get one value on all their rows. Continue?",
      );
      if (!ok) return;
    }
    setMessage(null);
    start(async () => {
      const res = await runAction("merge.saveSettings", () => saveMergeSettings(rule, rule === "prefer_file" ? file : null));
      setMessage(res.ok ? { ok: true, text: "Saved. The export uses this rule now." } : { ok: false, text: res.message });
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Default rule" value={rule} onChange={(e) => setRule(e.target.value as MergeRule)} className={selectClass}>
          {Object.entries(MERGE_RULES).map(([value, r]) => (
            <option key={value} value={value}>
              {r.label}
            </option>
          ))}
        </select>
        {rule === "prefer_file" && (
          <select aria-label="Preferred file" value={file} onChange={(e) => setFile(e.target.value)} className={`${selectClass} max-w-80`}>
            <option value="">Choose a file…</option>
            {files.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          onClick={save}
          disabled={!changed || pending || (rule === "prefer_file" && !file)}
          className="rounded-md bg-neutral-900 px-4 py-1.5 font-medium text-white disabled:opacity-40 dark:bg-white dark:text-neutral-900"
        >
          {pending ? "Saving…" : "Save rule"}
        </button>
        {message && (
          <span role={message.ok ? "status" : "alert"} className={message.ok ? "text-green-800 dark:text-green-300" : "text-red-700 dark:text-red-300"}>
            {message.text}
          </span>
        )}
      </div>
      <p className="text-neutral-600 dark:text-neutral-400">{MERGE_RULES[rule].help}</p>
    </div>
  );
}

export type ConflictView = {
  group_key: string;
  field: MergeFieldKey;
  label: string;
  auto: string | null;
  manual: string | null;
  options: (MergeOption & { school_name: string | null })[];
};

/** One field of one person: radio buttons for "use the rule" and each record's value. */
export function ConflictPicker({ conflict, ruleLabel }: { conflict: ConflictView; ruleLabel: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Shows the pick straight away; falls back to the saved value if saving fails.
  const [manual, setManual] = useOptimistic(conflict.manual);
  const name = `${conflict.group_key}-${conflict.field}`;
  const autoOption = conflict.options.find((o) => o.record_id === conflict.auto);

  function choose(recordId: string | null) {
    setError(null);
    start(async () => {
      setManual(recordId);
      const res = await runAction("merge.setChoice", () => setMergeChoice(conflict.group_key, conflict.field, recordId));
      if (!res.ok) setError(res.message);
    });
  }

  return (
    <fieldset disabled={pending} aria-busy={pending} className="flex flex-col gap-1">
      <legend className="mb-1 font-medium">{conflict.label}</legend>
      <label className="flex items-start gap-2">
        <input type="radio" name={name} className="mt-1" checked={manual === null} onChange={() => choose(null)} />
        <span>
          Use the default rule{" "}
          <span className="text-neutral-600 dark:text-neutral-400">
            ({ruleLabel}
            {autoOption ? `: “${autoOption.value}”` : ": each record keeps its own value"})
          </span>
        </span>
      </label>
      {conflict.options.map((o) => (
        <label key={o.record_id} className={`flex items-start gap-2 ${outranked(o, conflict.options) ? "opacity-60" : ""}`}>
          <input
            type="radio"
            name={name}
            className="mt-1"
            checked={manual === o.record_id}
            disabled={outranked(o, conflict.options)}
            onChange={() => choose(o.record_id)}
          />
          <span>
            <strong>{o.value}</strong>
            {o.estimated && (
              <span className="text-neutral-500">
                {outranked(o, conflict.options) ? " (estimated from grade; can't be used while another record has a real date of birth)" : " (estimated from grade)"}
              </span>
            )}
            <span className="text-neutral-600 dark:text-neutral-400">
              {" "}
              · {o.source_file}
              {o.school_year ? ` · ${o.school_year}` : ""}
              {o.school_name ? ` · ${o.school_name}` : ""}
              {o.uploaded_at ? ` · uploaded ${dateFormat.format(new Date(o.uploaded_at))}` : ""}
            </span>
          </span>
        </label>
      ))}
      {error && (
        <span role="alert" className="text-red-700 dark:text-red-300">
          {error}
        </span>
      )}
    </fieldset>
  );
}
