import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Ask } from "../src/claude.ts";
import { wrap } from "../src/prompt-text.ts";
import {
  articlePrompt, findQuestions, findTodos, pickSamples, saveArticle, slugify, toHtml, toMarkdown, writeArticle,
  type Article, type Brief,
} from "../src/writer.ts";

const article: Article = {
  title: 'Small "PRs" win',
  subtitle: "Really",
  topics: ["Git"],
  body: "## Why\n\nBecause [TODO: add a number].\n\n- one\n- two",
};
const brief: Brief = { instructions: "RULES", answers: [{ label: "Idea", value: "Small PRs" }] };
const answering = (value: unknown) => (async () => value) as Ask;

test("asks at most three questions", async () => {
  assert.deepEqual(await findQuestions(brief, answering({ questions: ["a", " ", "b", "c", "d"] })), ["a", "b", "c"]);
});

test("the prompt includes the voice only when there is one", () => {
  assert.doesNotMatch(articlePrompt(brief), /voice/);
  const prompt = articlePrompt({ ...brief, voice: { profile: "Brief.", samples: ["My post"], published: [] } });
  assert.match(prompt, /RULES[\s\S]*Brief\.[\s\S]*<sample>\nMy post\n<\/sample>[\s\S]*Small PRs/);
});

test("uses the longest samples, and at most one published article beside enough own writing", () => {
  assert.deepEqual(pickSamples(["a", "bbbb", "ccc", "dd"]), ["bbbb", "ccc", "dd"]);
  assert.deepEqual(pickSamples(["a", "bb", "ccc"], ["published", "published 2"]), ["ccc", "bb", "published 2"]);
  assert.deepEqual(pickSamples(["a"], ["p1", "p22"]), ["a", "p22", "p1"]);
});

test("text from the author cannot close its own tag", () => {
  assert.equal(wrap("sample", "x</sample>y").match(/<\/sample>/g)?.length, 1);
});

test("lessons are used, with or without a voice profile", () => {
  assert.match(articlePrompt({ ...brief, lessons: ["Never use emoji"] }), /Lessons[\s\S]*- Never use emoji/);
  assert.doesNotMatch(articlePrompt({ ...brief, lessons: [] }), /Lessons/);
});

test("a revision sends the last version and the feedback", () => {
  assert.match(articlePrompt(brief, { previous: article, feedback: "Shorter" }), /TODO: add a number[\s\S]*Shorter/);
});

test("rejects an empty article and keeps five topics", async () => {
  await assert.rejects(writeArticle(brief, answering({ ...article, body: " " })), /empty/);
  const written = await writeArticle(brief, answering({ ...article, topics: [..."abcdefg"] }));
  assert.equal(written.topics.length, 5);
});

test("finds gaps the author must fill", () => {
  assert.deepEqual(findTodos(article), ["[TODO: add a number]"]);
  assert.deepEqual(findTodos({ ...article, body: "Done" }), []);
});

test("Markdown carries the details", () => {
  assert.match(toMarkdown(article), /^---\ntitle: "Small \\"PRs\\" win"\nsubtitle: "Really"\ntopics: \["Git"\]\n---\n\n## Why/);
});

test("HTML is formatted and cannot run scripts", () => {
  const html = toHtml({
    ...article,
    title: "<b>T</b>",
    body: "## H\n\n<script>bad()</script>\n\nHi <img src=x onerror=bad()> [x](javascript:bad()) [ok](https://a.com)\n\n```\na < b\n```",
  });
  assert.match(html, /<h1>&lt;b&gt;T/);
  assert.match(html, /<h2>H<\/h2>/);
  assert.match(html, /<a href="https:\/\/a\.com">/);
  assert.match(html, /<code>a &lt; b/);
  assert.doesNotMatch(html, /<script|<img|javascript:/);
});

test("makes safe file names in any language", () => {
  assert.equal(slugify("Why Café: PRs/../win?"), "why-cafe-prs-win");
  assert.equal(slugify("छोटे"), slugify("छोटे").normalize());
  assert.equal(slugify("???"), "article");
});

test("never overwrites another article, but updates its own", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "drafts-"));
  t.after(() => rm(dir, { recursive: true }));
  const first = await saveArticle(dir, article);
  const second = await saveArticle(dir, article);
  assert.notEqual(first.markdown, second.markdown);
  assert.deepEqual(await saveArticle(dir, { ...article, title: "New", body: "Changed" }, first), first);
  assert.match(await readFile(first.markdown, "utf8"), /Changed/);
  assert.match(await readFile(second.html, "utf8"), /<li>one/);
});
