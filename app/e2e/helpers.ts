import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test as base, type Locator, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import Papa from "papaparse";
import path from "node:path";

export const REVIEWER = { email: "e2e-reviewer@example.org", password: "e2e-test-password-123" };
export const APP = path.resolve(__dirname, "..");
export const ROOT = path.resolve(APP, "..");
export const SERVER_LOG = path.join(APP, "e2e", ".output", "server.log");

/** Stops the tests unless they point at a local Supabase (never production). */
export function assertLocal() {
  const url = process.env.E2E_SUPABASE_URL ?? "";
  const appUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  for (const u of [url, appUrl]) {
    if (!u || !["127.0.0.1", "localhost"].includes(new URL(u).hostname)) {
      throw new Error(`E2E tests only run against a local Supabase. Use \`npm run test:e2e\` (got "${u}").`);
    }
  }
}

/** Service-role client for the LOCAL test database: resetting and inspecting data only. */
export function admin(): SupabaseClient {
  assertLocal();
  return createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_SERVICE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** The reviewer, signed in like the app does (row level security applies). */
export async function userClient(): Promise<SupabaseClient> {
  assertLocal();
  const c = createClient(process.env.E2E_SUPABASE_URL!, process.env.E2E_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await c.auth.signInWithPassword(REVIEWER);
  if (error) throw error;
  return c;
}

const TABLES: [string, string][] = [
  ["decisions", "id"],
  ["match_candidates", "record_a"],
  ["participants", "record_id"],
  ["uploads", "id"],
  ["school_aliases", "raw_key"],
  ["record_edits", "record_id"],
  ["removed_records", "record_id"],
  ["merge_choices", "group_key"],
  ["merge_settings", "id"],
];

/** Empties every data table (keeps the reviewer). */
export async function resetData() {
  const db = admin();
  for (const [t, col] of TABLES) {
    const { error } = await db.from(t).delete().not(col, "is", null);
    if (error) throw new Error(`reset ${t}: ${error.message}`);
  }
}

/** Every participant row (paged: the API returns at most 1,000 rows per request). */
export async function participants(select = "*") {
  const out: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin().from("participants").select(select).order("record_id").range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as unknown as Record<string, unknown>[]));
    if (!data || data.length < 1000) return out;
  }
}

export async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(REVIEWER.email);
  await page.getByLabel("Password").fill(REVIEWER.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

export type UploadFile = { name: string; mimeType: string; buffer: Buffer };

export function sampleRoster(name: string): UploadFile {
  const buffer = readFileSync(path.join(ROOT, "samples", "synthetic", "rosters", name));
  const mimeType = name.endsWith(".csv") ? "text/csv" : "application/octet-stream";
  return { name, mimeType, buffer };
}

export function csvFile(name: string, text: string, encoding: BufferEncoding = "utf-8"): UploadFile {
  return { name, mimeType: "text/csv", buffer: Buffer.from(text, encoding) };
}

export const ROSTER_HEADER = ["First Name", "Last Name", "DOB", "Gender", "Role", "School"];

/** A roster CSV: header row, then one row per student. */
export function roster(rows: string[][], header = ROSTER_HEADER): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

/** The CSV export, as the browser downloads it (same cookies). */
export async function exportCsv(page: Page) {
  const res = await page.request.get("/export/download/csv");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/csv");
  const raw = await res.body();
  const text = raw.toString("utf-8");
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true });
  expect(parsed.errors, "CSV parse errors").toEqual([]);
  return { raw, text, header: parsed.meta.fields ?? [], rows: parsed.data };
}

/** Record IDs by "First Last". */
export async function idsByName(): Promise<Record<string, string>> {
  const rows = await participants("record_id, first_name, last_name");
  return Object.fromEntries(rows.map((r) => [`${r.first_name} ${r.last_name}`, r.record_id as string]));
}

export type UploadFields = { schoolYear?: string; eventName?: string; sportName?: string; district?: string };

/** Chooses files and fills the form on the Upload page. */
export async function chooseRosters(page: Page, files: UploadFile[], fields: UploadFields = {}) {
  if (!page.url().endsWith("/upload")) await page.goto("/upload");
  // Chosen files add to the list, so clear what an earlier step left there.
  const clear = page.getByRole("button", { name: "Clear all" });
  if (await clear.isVisible()) await clear.click();
  await page.locator("input[type=file][multiple][accept]").first().setInputFiles(files);
  await page.getByPlaceholder("e.g. 2025-26").fill(fields.schoolYear ?? "");
  await page.getByPlaceholder("e.g. Fall Unified Games").fill(fields.eventName ?? "");
  await page.getByPlaceholder("e.g. Bowling").fill(fields.sportName ?? "");
  await page.getByPlaceholder("e.g. Brockton").fill(fields.district ?? "");
}

/** Clean and preview, then save. Waits for the "Saved" message. */
export async function uploadAndSave(page: Page, files: UploadFile[], fields: UploadFields = {}) {
  await chooseRosters(page, files, fields);
  await page.getByRole("button", { name: "Clean and preview" }).click();
  await expect(page.getByText("Preview only, nothing is saved yet")).toBeVisible({ timeout: 120_000 });
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: /^(Save to the app|Add to the app)$/ }).click();
  await expect(page.getByText(/^Saved\. The app now has/)).toBeVisible({ timeout: 120_000 });
}

/** Clicks Clean and preview and returns the alert or status shown. */
export async function previewResult(page: Page) {
  await page.getByRole("button", { name: "Clean and preview" }).click();
  const done = page.getByText("Preview only, nothing is saved yet").or(page.locator("[role=alert]").first());
  await expect(done).toBeVisible({ timeout: 120_000 });
}

/** Server log text written after `from` (a byte offset from serverLogSize()). */
export function serverLogSize(): number {
  return existsSync(SERVER_LOG) ? readFileSync(SERVER_LOG).length : 0;
}
export function serverLogSince(from: number): string {
  return existsSync(SERVER_LOG) ? readFileSync(SERVER_LOG).subarray(from).toString("utf-8") : "";
}
/** Lines that look like errors or warnings (ignores our own "level":"info" lines). */
export function problemLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.includes('"level":"info"'))
    .filter((l) => /error|warn|⚠|fail|exception|unhandled/i.test(l));
}

/**
 * `page` that fails the test if the browser logs an error or warning, or a page error
 * happens. Tests that cause an error on purpose list it with allowConsole().
 */
export const test = base.extend({
  page: async ({ page }, provide) => {
    const problems: string[] = [];
    const allowed: RegExp[] = [];
    (page as Page & { __allow?: RegExp[] }).__allow = allowed;
    page.on("console", (m) => {
      if (m.type() === "error" || m.type() === "warning") problems.push(`console.${m.type()}: ${m.text()}`);
    });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    await provide(page);
    const unexpected = problems.filter((p) => !allowed.some((r) => r.test(p)));
    expect(unexpected, "browser console errors/warnings").toEqual([]);
  },
});

/** Allows console messages matching `pattern` in this test (for errors caused on purpose). */
export function allowConsole(page: Page, pattern: RegExp) {
  (page as Page & { __allow?: RegExp[] }).__allow?.push(pattern);
}

export { expect };

/** The input or select in `scope` whose <label> text is exactly `label` (fields sit inside their label). */
export function field(scope: Locator, label: string): Locator {
  return scope
    .locator("label")
    .filter({ has: scope.page().locator("span").getByText(label, { exact: true }) })
    .locator("input, select")
    .first();
}
