// Runs every check, in order, stopping at the first failure:
//   Python tests (ingest + dedup), unit tests, typecheck, lint, then the browser tests
//   (production build against a local Supabase in Docker; see scripts/e2e.mjs).
// Usage: npm run test:all            (from app/)
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Upper-case drive letter: vitest loads twice and every suite fails ("reading 'config'")
// when started from c:\... (as VS Code's terminal does on Windows) instead of C:\...
const upperDrive = (p) => p.replace(/^[a-z]:/, (d) => d.toUpperCase());
const app = upperDrive(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const root = path.resolve(app, "..");
const venvPython = [
  path.join(root, ".venv", "Scripts", "python.exe"),
  path.join(root, ".venv", "bin", "python"),
].find((p) => existsSync(p));
const python = process.env.PIPELINE_PYTHON || venvPython || "python3";

const steps = [
  ["Python tests (ingest, dedup)", python, ["-m", "pytest", "-q", "ingest/tests", "dedup/tests"], root],
  ["Unit tests (vitest)", "npx", ["vitest", "run"], app],
  ["Typecheck", "npx", ["tsc", "--noEmit"], app],
  ["Lint", "npx", ["eslint", "."], app],
  ["Browser tests (Playwright)", "node", ["scripts/e2e.mjs", ...process.argv.slice(2)], app],
];

for (const [name, cmd, args, cwd] of steps) {
  console.log(`\n=== ${name} ===`);
  const started = Date.now();
  // One command string (Windows needs a shell to find npx); quote args that contain spaces.
  const line = [cmd, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
  const r = spawnSync(line, { cwd, stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`\nFAILED: ${name} (exit ${r.status ?? r.signal}).`);
    process.exit(r.status || 1);
  }
  console.log(`--- ${name}: passed in ${Math.round((Date.now() - started) / 1000)}s`);
}
console.log("\nAll checks passed.");
