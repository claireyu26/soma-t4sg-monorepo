import { admin, assertLocal, REVIEWER } from "./helpers";

/** Checks we're on the local test database, and creates the reviewer the tests sign in as. */
export default async function globalSetup() {
  assertLocal();
  const db = admin();
  const { error } = await db.auth.admin.createUser({ email: REVIEWER.email, password: REVIEWER.password, email_confirm: true });
  if (error && !/already been registered|already exists/i.test(error.message)) throw error;
  const ins = await db.from("reviewers").upsert({ email: REVIEWER.email, display_name: "E2E Reviewer" });
  if (ins.error) throw ins.error;
}
