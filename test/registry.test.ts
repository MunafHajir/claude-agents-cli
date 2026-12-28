import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadAgents, parseAgent } from "../src/registry.ts";

const valid = {
  name: "demo",
  title: "Demo",
  description: "Does a demo",
  inputs: [{ id: "idea", label: "Your idea", type: "text", required: true }],
};
const parse = (value: unknown) => parseAgent(JSON.stringify(value), "demo", "/x/demo");

test("reads a valid agent", () => {
  assert.deepEqual(parse(valid), { ...valid, dir: "/x/demo" });
});

test("rejects invalid agents with the field at fault", () => {
  assert.throws(() => parse({ ...valid, name: "other" }), /folder name/);
  assert.throws(() => parse({ ...valid, title: " " }), /"title"/);
  assert.throws(() => parse({ ...valid, inputs: undefined }), /"inputs"/);
  assert.throws(() => parse({ ...valid, inputs: [null] }), /inputs\[0\]\.id/);
  assert.throws(() => parse({ ...valid, inputs: [{ ...valid.inputs[0], type: "x" }] }), /type/);
  assert.throws(() => parse({ ...valid, inputs: [valid.inputs[0], valid.inputs[0]] }), /repeats/);
  assert.throws(() => parse(null), /JSON object/);
});

test("one broken folder does not hide the others", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "agents-"));
  t.after(() => rm(root, { recursive: true }));
  await Promise.all(["demo", "broken", "empty"].map((d) => mkdir(join(root, d))));
  await writeFile(join(root, "demo", "agent.json"), JSON.stringify(valid));
  await writeFile(join(root, "broken", "agent.json"), "{");
  await writeFile(join(root, "README.md"), "not an agent");

  const { agents, problems } = await loadAgents(root);
  assert.deepEqual(agents.map((a) => a.name), ["demo"]);
  assert.equal(problems.length, 2);
});

test("every agent shipped in this repo is valid", async () => {
  const { problems } = await loadAgents(fileURLToPath(new URL("../agents", import.meta.url)));
  assert.deepEqual(problems, []);
});
