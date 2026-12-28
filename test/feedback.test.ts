import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { ArticleStore, type ArticleRecord } from "../src/articles.ts";
import type { Ask } from "../src/claude.ts";
import { isPastDate, localDate } from "../src/feedback.ts";
import { LessonStore, lessonPrompt, proposeLessons, type Evidence } from "../src/lessons.ts";
import { VoiceStore } from "../src/voice.ts";

async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "feedback-"));
  t.after(() => rm(dir, { recursive: true }));
  return dir;
}
const draft = { title: "T", subtitle: "S", topics: [], body: "Body" };
const evidence: Evidence = { draft, requests: [], score: 3, comment: "Too formal" };
const record = (id: string, createdAt: string, score?: number): ArticleRecord => ({
  id, createdAt, draft, requests: [], files: { markdown: `${id}.md`, html: `${id}.html` },
  ...(score ? { feedback: { givenAt: createdAt, score, comment: "" } } : {}),
});

test("lists articles awaiting feedback, and scores from oldest to newest", async (t) => {
  const root = await tempDir(t);
  const store = new ArticleStore(root);
  assert.deepEqual(await store.all(), []);
  await Promise.all([
    store.save(record("b", "2026-02-01", 4)),
    store.save(record("a", "2026-01-01", 2)),
    store.save(record("c", "2026-03-01")),
  ]);
  await writeFile(join(root, "articles", "broken.json"), "{");
  assert.deepEqual((await store.all()).map((r) => r.id), ["c", "b", "a"]);
  assert.deepEqual((await store.awaitingFeedback()).map((r) => r.id), ["c"]);
  assert.deepEqual(await store.scores(), [2, 4]);
});

test("accepts, replaces and removes lessons", async (t) => {
  const store = new LessonStore(await tempDir(t));
  assert.deepEqual(await store.all(), []);
  await store.accept([{ rule: "One", evidence: "" }, { rule: "Two", evidence: "" }], "T");
  const [one, two] = await store.all();
  await store.accept([{ rule: "Better one", evidence: "", replaces: one!.id }], "T2");
  assert.deepEqual((await store.all()).map((l) => l.rule), ["Two", "Better one"]);
  await store.remove([two!.id]);
  assert.deepEqual((await store.all()).map((l) => l.rule), ["Better one"]);
});

test("a damaged lessons file is reported, not overwritten", async (t) => {
  const root = await tempDir(t);
  await mkdir(join(root, "voice"));
  await writeFile(join(root, "voice", "lessons.json"), "{");
  await assert.rejects(new LessonStore(root).accept([{ rule: "x", evidence: "" }], "T"), /Could not read/);
});

test("proposals are limited, and only point at lessons that exist", async () => {
  const known = [{ id: "k1", rule: "Old", learnedFrom: "", learnedAt: "" }];
  const lessons = [
    { rule: " A ", evidence: "e", replaces: 1 },
    { rule: "B", evidence: "e", replaces: 1 },
    { rule: "C", evidence: "e", replaces: 9 },
    { rule: " ", evidence: "e" },
    ...["D", "E", "F"].map((rule) => ({ rule, evidence: "e" })),
  ];
  const found = await proposeLessons(evidence, known, (async () => ({ lessons })) as Ask);
  assert.deepEqual(found.map((f) => f.rule), ["A", "B", "C", "D", "E"]);
  assert.deepEqual(found.map((f) => f.replaces), ["k1", undefined, undefined, undefined, undefined]);
});

test("does not ask Claude when there is nothing to learn from", async () => {
  const ask = (async () => assert.fail("asked")) as Ask;
  assert.deepEqual(await proposeLessons({ ...evidence, comment: "" }, [], ask), []);
});

test("the prompt carries every kind of evidence", () => {
  const prompt = lessonPrompt({ ...evidence, requests: ["Shorter"], final: "Mine</published>" }, []);
  assert.match(prompt, /None\.[\s\S]*Body[\s\S]*- Shorter[\s\S]*Mine[\s\S]*3 out of 5[\s\S]*Too formal/);
  assert.equal(prompt.match(/<\/published>/g)?.length, 1);
});

test("published articles stay apart from the author's own writing", async (t) => {
  const store = new VoiceStore(await tempDir(t));
  await store.addSamples(["Own"]);
  await store.addPublished("Edited");
  assert.deepEqual(await store.samples(), ["Own"]);
  assert.deepEqual(await store.published(), ["Edited"]);
});

test("checks publish dates", () => {
  assert.equal(localDate(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(isPastDate("2026-01-05", "2026-01-05"), true);
  for (const bad of ["2026-01-06", "2026-02-30", "5 Jan", ""]) assert.equal(isPastDate(bad, "2026-01-05"), false);
});
