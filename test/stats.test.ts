import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ArticleRecord } from "../src/articles.ts";
import type { Ask } from "../src/claude.ts";
import { comparable, dueCheckpoint, findPatterns, InsightStore, patternsPrompt, percent, publishedVersion } from "../src/stats.ts";
import { parseCount } from "../src/stats-screen.ts";
import { articlePrompt } from "../src/writer.ts";

const entry = { takenOn: "2026-01-08", presentations: 1000, views: 100, reads: 40, claps: 9, responses: 1 };
const record = (extra: Partial<ArticleRecord> = {}): ArticleRecord => ({
  id: "a", createdAt: "", requests: [], files: { markdown: "", html: "" }, publishedOn: "2026-01-01",
  draft: { title: "Draft title", subtitle: "", topics: ["Git"], body: "One two" }, ...extra,
});

test("asks for stats only in the 7 and 30 day windows, once each", () => {
  const due = (today: string, extra = {}) => dueCheckpoint(record(extra), today)?.id;
  assert.equal(due("2026-01-07"), undefined);
  assert.equal(due("2026-01-08"), "day7");
  assert.equal(due("2026-01-14"), "day7");
  assert.equal(due("2026-01-15"), undefined);
  assert.equal(due("2026-01-31"), "day30");
  assert.equal(due("2026-02-15"), undefined);
  assert.equal(due("2026-01-08", { stats: { day7: entry } }), undefined);
  assert.equal(due("2026-01-08", { publishedOn: undefined }), undefined);
});

test("compares five or more articles at the same age, preferring 30 days", () => {
  const day7 = record({ stats: { day7: entry } });
  const both = record({ stats: { day7: entry, day30: entry } });
  assert.equal(comparable([day7, day7, day7, day7, record({ stats: { day30: entry } })]), undefined);
  assert.equal(comparable([day7, both, both, both, both])?.checkpoint, "day7");
  assert.equal(comparable(Array(5).fill(both))?.checkpoint, "day30");
});

test("reads numbers the way Medium shows them", () => {
  for (const [text, value] of [["0", 0], ["1250", 1250], ["1,250", 1250], ["1.2K", 1200], [" 3k ", 3000], ["1.5M", 1_500_000]] as const) {
    assert.equal(parseCount(text), value, text);
  }
  for (const bad of ["", "abc", "-1", "1.5", "1,2", "40%"]) assert.equal(parseCount(bad), undefined, bad);
});

test("uses the published title and text when they differ from the draft", () => {
  assert.deepEqual(publishedVersion(record()), { title: "Draft title", text: "One two" });
  assert.deepEqual(publishedVersion(record({ final: "# New title\n\nText" })), { title: "New title", text: "Text" });
  assert.equal(publishedVersion(record({ final: "x".repeat(200) })).title, "Draft title");
});

test("the pattern prompt has rates, and handles zero", () => {
  assert.match(patternsPrompt([record({ stats: { day7: entry } })], "day7"), /"viewsPerPresentation": "10%"[\s\S]*"readsPerView": "40%"/);
  assert.equal(percent(0, 0), "-");
});

test("limits suggestions, and stores only the chosen ones", async (t) => {
  const suggestions = ["a", " ", "b", "c", "d", "e"].map((suggestion) => ({ suggestion, evidence: "" }));
  const found = await findPatterns([record({ stats: { day7: entry } })], "day7", (async () => ({ suggestions })) as Ask);
  assert.deepEqual(found.map((f) => f.suggestion), ["a", "b", "c", "d"]);

  const root = await mkdtemp(join(tmpdir(), "stats-"));
  t.after(() => rm(root, { recursive: true }));
  const store = new InsightStore(root);
  assert.deepEqual(await store.all(), []);
  await store.replace(["a"]);
  assert.deepEqual(await store.all(), ["a"]);
});

test("stats guide the article, after the author's voice", () => {
  const prompt = articlePrompt({ instructions: "R", answers: [], insights: ["Shorter titles"], lessons: ["No emoji"] });
  assert.match(prompt, /worked on Medium[\s\S]*voice, lessons and requested length come first[\s\S]*- Shorter titles[\s\S]*- No emoji/);
});
