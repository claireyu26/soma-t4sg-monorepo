// Serves the e2e build (`next start`, production mode) and copies everything the server
// prints to e2e/.output/server.log, so tests can check the server logs for errors.
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(app, "e2e", ".output");
mkdirSync(out, { recursive: true });
const log = createWriteStream(path.join(out, "server.log"), { flags: "w" });

const port = process.env.E2E_PORT ?? "3100";
// NO_COLOR next to Playwright's FORCE_COLOR makes Node print a warning on every start.
const env = { ...process.env };
delete env.NO_COLOR;
const child = spawn(`npx next start -p ${port}`, { cwd: app, env, shell: true });
for (const stream of [child.stdout, child.stderr]) {
  stream.on("data", (d) => {
    log.write(d);
    process.stdout.write(d);
  });
}
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
