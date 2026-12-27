import assert from "node:assert/strict";
import { test } from "node:test";
import { checkClaude, type Run } from "../src/doctor.ts";

const fake = (auth: unknown): Run => async (args) =>
  ({
  code: 0,
  stdout: args[0] === "--version" ? "9.9.9 (Claude Code)\n" : JSON.stringify(auth),
});
const levels = async (run: Run, env = {}) => (await checkClaude(run, env)).map((c) => c.level);

test("passes with a Claude plan login", async () => {
  assert.deepEqual(await levels(fake({ loggedIn: true, authMethod: "claude.ai" })), ["ok", "ok"]);
});

test("fails when Claude Code is missing", async () => {
  const run: Run = async () => {
    throw Object.assign(new Error("spawn"), { code: "ENOENT" });
  };
  const checks = await checkClaude(run, {});
  assert.equal(checks.length, 1);
  assert.equal(checks[0]?.level, "fail");
  assert.match(checks[0]!.message, /not installed/);
});

test("fails when Claude Code cannot start", async () => {
  const checks = await checkClaude(async () => ({ code: 1, stdout: "" }), {});
  assert.deepEqual(checks.map((c) => c.level), ["fail"]);
  assert.match(checks[0]!.message, /did not start/);
});

test("fails when logged out, even though the status command exits non-zero", async () => {
  const run: Run = async (args) =>
    args[0] === "--version" ? { code: 0, stdout: "9.9.9" } : { code: 1, stdout: '{"loggedIn":false}' };
  assert.deepEqual(await levels(run), ["ok", "fail"]);
});

test("warns, without blocking, when the login state is unreadable", async () => {
  assert.deepEqual(await levels(fake({})), ["ok", "warn"]);
});

test("warns about API key billing and logins that cannot use Chrome", async () => {
  const run = fake({ loggedIn: true, authMethod: "api_key" });
  assert.deepEqual(await levels(run, { ANTHROPIC_API_KEY: "test" }), ["ok", "ok", "warn", "warn"]);
});

test("never shows account details", async () => {
  const run = fake({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.com" });
  assert.doesNotMatch(JSON.stringify(await checkClaude(run, {})), /example\.com/);
});
