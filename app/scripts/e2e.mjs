// End-to-end tests in one command:  npm run test:e2e  (extra args go to Playwright)
//
// 1. Starts the LOCAL Supabase (Docker) if it isn't running, and refuses to go on unless it
//    really is local (127.0.0.1 / localhost). Production is never touched.
// 2. Resets it: every migration in supabase/migrations/ is applied again from scratch.
// 3. Builds the app against it into .next-e2e/ (your normal .next/ build is left alone) and
//    checks the build contains no other Supabase project.
// 4. Runs Playwright, which serves that build with `next start` (production mode).

import { execSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";
// The Supabase CLI, pinned. Not a dependency: its install downloads a binary, which the
// production Docker build doesn't need.
const SUPABASE = "npx --yes supabase@3.7.0";
const SKIP = "realtime,storage-api,imgproxy,studio,edge-runtime,logflare,vector,mailpit,postgres-meta,supavisor";

function sh(cmd, opts = {}) {
  return execSync(cmd, { cwd: app, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"], ...opts });
}
function step(msg) {
  console.log(`\n▶ ${msg}`);
}
function lastJson(out) {
  const start = out.indexOf("{");
  const end = out.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(`No JSON in output:\n${out}`);
  return JSON.parse(out.slice(start, end + 1));
}
function status() {
  let out;
  try {
    out = sh(`${SUPABASE} status -o json`);
  } catch (e) {
    // Exits non-zero when the services we skip are stopped, but still prints the JSON.
    out = `${e.stdout ?? ""}`;
  }
  try {
    const s = lastJson(out);
    return s.API_URL ? s : null;
  } catch {
    return null;
  }
}

step("Local Supabase");
try {
  sh(isWin ? "docker info" : "docker info", { stdio: "ignore" });
} catch {
  console.error("Docker isn't running. Start Docker Desktop, then run this again.");
  process.exit(1);
}
let s = status();
if (!s?.API_URL) {
  console.log("Starting it (first time downloads a few GB of images)…");
  sh(`${SUPABASE} start -x ${SKIP}`, { stdio: "inherit" });
  s = status();
}
const url = new URL(s.API_URL);
if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
  console.error(`Refusing to run: Supabase at ${s.API_URL} isn't local.`);
  process.exit(1);
}
console.log(`Using ${s.API_URL}`);

step("Resetting the test database (re-applies every migration)");
sh(`${SUPABASE} db reset --yes`, { stdio: "inherit" });

// The reset restarts containers; read the keys again once they're all back.
for (let i = 0; i < 30; i++) {
  const again = status();
  if (again?.API_URL === s.API_URL && (again.SERVICE_ROLE_KEY || again.SECRET_KEY) && again.PUBLISHABLE_KEY) {
    s = again;
    break;
  }
  execSync(isWin ? "ping -n 3 127.0.0.1 >NUL" : "sleep 2");
}
s.SERVICE_ROLE_KEY ||= s.SECRET_KEY;
if (!s.SERVICE_ROLE_KEY || !s.PUBLISHABLE_KEY) {
  console.error("The local Supabase didn't report its keys. Run `npx supabase@3.7.0 status` to check it, then try again.");
  process.exit(1);
}

const env = {
  ...process.env,
  // process.env wins over .env.local, so the build and server use the local database.
  NEXT_PUBLIC_SUPABASE_URL: s.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY,
  E2E_SUPABASE_URL: s.API_URL,
  E2E_SUPABASE_SERVICE_KEY: s.SERVICE_ROLE_KEY,
  E2E_SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY,
  NEXT_DIST_DIR: ".next-e2e",
  NEXT_TELEMETRY_DISABLED: "1",
};

if (!process.argv.includes("--no-build")) {
  step("Production build against the local database (.next-e2e/)");
  const b = spawnSync("npx next build", { cwd: app, env, stdio: "inherit", shell: true });
  if (b.status !== 0) process.exit(b.status ?? 1);
}

// Belt and braces: the built browser code must not mention any other Supabase project.
const prodUrl = existsSync(path.join(app, ".env.local"))
  ? /NEXT_PUBLIC_SUPABASE_URL=(\S+)/.exec(readFileSync(path.join(app, ".env.local"), "utf-8"))?.[1]
  : undefined;
if (prodUrl && !prodUrl.includes("127.0.0.1") && !prodUrl.includes("localhost")) {
  const host = new URL(prodUrl).hostname;
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith(".js") ? [p] : [];
    });
  const hit = walk(path.join(app, ".next-e2e", "static")).find((f) => readFileSync(f, "utf-8").includes(host));
  if (hit) {
    console.error(`Refusing to run: the e2e build points at ${host} (found in ${hit}).`);
    process.exit(1);
  }
}

step("Playwright");
const args = process.argv.slice(2).filter((a) => a !== "--no-build");
const r = spawnSync(`npx playwright test ${args.join(" ")}`, { cwd: app, env, stdio: "inherit", shell: true });
process.exit(r.status ?? 1);
