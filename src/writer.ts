import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Marked } from "marked";
import type { Ask } from "./claude.ts";
import { wrap } from "./prompt-text.ts";

const MAX_QUESTIONS = 3;
const MAX_VOICE_SAMPLES = 3;
const MAX_VOICE_SAMPLE_CHARS = 8_000;

export interface Answer {
  label: string;
  value: string;
}

export interface Voice {
  profile: string;
  samples: string[];
  /** Earlier articles the author edited and rated highly. */
  published: string[];
}

export interface Brief {
  /** The agent's write.md. */
  instructions: string;
  answers: Answer[];
  voice?: Voice;
  /** Rules learned from the author's feedback. */
  lessons?: string[];
  /** Suggestions from Medium stats the author chose to use. */
  insights?: string[];
}

export interface Article {
  title: string;
  subtitle: string;
  topics: string[];
  body: string;
}

const QUESTIONS_SCHEMA = {
  type: "object",
  properties: { questions: { type: "array", items: { type: "string" } } },
  required: ["questions"],
  additionalProperties: false,
};

const ARTICLE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    subtitle: { type: "string" },
    topics: { type: "array", items: { type: "string" } },
    body: { type: "string" },
  },
  required: ["title", "subtitle", "topics", "body"],
  additionalProperties: false,
};

function describe(answers: Answer[]): string {
  return answers.map(({ label, value }) => `### ${label}\n\n${value}`).join("\n\n");
}

export async function findQuestions(brief: Brief, ask: Ask): Promise<string[]> {
  const { questions } = await ask<{ questions: string[] }>(
    `An author wants an article. The writer will follow these instructions:

${brief.instructions}

# What the author gave

${describe(brief.answers)}

# Your task

Do not write the article. List the questions whose answers would improve it most: a missing real example, an unclear opinion, or a claim that needs a source. Ask at most ${MAX_QUESTIONS}, each short and answerable in a sentence or two. Return an empty list if there is enough to write well.`,
    QUESTIONS_SCHEMA,
  );
  return questions.map((q) => q.trim()).filter(Boolean).slice(0, MAX_QUESTIONS);
}

/**
 * Longer pieces show more of the author's voice in an article. At most one is
 * a published article, unless there is too little of the author's own writing.
 */
export function pickSamples(samples: string[], published: string[] = []): string[] {
  const longest = (texts: string[]) => [...texts].sort((a, b) => b.length - a.length);
  const own = longest(samples);
  const edited = longest(published);
  const ownCount = Math.max(MAX_VOICE_SAMPLES - edited.length, MAX_VOICE_SAMPLES - 1);
  return [...own.slice(0, ownCount), ...edited]
    .slice(0, MAX_VOICE_SAMPLES)
    .map((sample) => sample.slice(0, MAX_VOICE_SAMPLE_CHARS));
}

export function articlePrompt(brief: Brief, revision?: { previous: Article; feedback: string }): string {
  const parts = [brief.instructions];
  if (brief.voice) {
    parts.push(`# The author's voice

Match this voice. Where it conflicts with the style advice above, the voice wins. The rules about facts and format still apply.

${brief.voice.profile}

These are pieces the author wrote. Learn the rhythm and word choice from them. Do not reuse their sentences, facts or stories.

${pickSamples(brief.voice.samples, brief.voice.published).map((s) => wrap("sample", s)).join("\n\n")}`);
  }
  if (brief.insights?.length) {
    parts.push(`# What has worked on Medium

The author chose these from their stats. Use them for the title, opening, topics, length and structure, where they suit this article. The author's voice, lessons and requested length come first.

${brief.insights.map((insight) => `- ${insight}`).join("\n")}`);
  }
  if (brief.lessons?.length) {
    parts.push(`# Lessons from earlier articles

The author approved these after reading earlier drafts. Where they conflict with the voice or style advice above, follow the lessons. The rules about facts and format still apply.

${brief.lessons.map((lesson) => `- ${lesson}`).join("\n")}`);
  }
  parts.push(`# What the author gave\n\n${describe(brief.answers)}`);
  if (revision) {
    parts.push(`# Your last version

${JSON.stringify(revision.previous)}

# What the author wants changed

${revision.feedback}

Return the whole article with that change made. Leave everything else as it was.`);
  } else {
    parts.push("# Your task\n\nWrite the article.");
  }
  return parts.join("\n\n");
}

export async function writeArticle(
  brief: Brief,
  ask: Ask,
  revision?: { previous: Article; feedback: string },
): Promise<Article> {
  const article = await ask<Article>(articlePrompt(brief, revision), ARTICLE_SCHEMA);
  if (!article.title.trim() || !article.body.trim()) throw new Error("Claude returned an empty article.");
  return { ...article, topics: article.topics.slice(0, 5) };
}

export function findTodos(article: Article): string[] {
  return `${article.title}\n${article.subtitle}\n${article.body}`.match(/\[TODO\b[^\]]*\]/gi) ?? [];
}

export function toMarkdown({ title, subtitle, topics, body }: Article): string {
  // JSON strings and lists are valid YAML, so any character is safe here.
  const meta = `title: ${JSON.stringify(title)}\nsubtitle: ${JSON.stringify(subtitle)}\ntopics: ${JSON.stringify(topics)}`;
  return `---\n${meta}\n---\n\n${body.trim()}\n`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Raw HTML is shown as text, so an article can never run a script when opened.
const marked = new Marked({
  renderer: { html: ({ text }) => escapeHtml(text) },
  walkTokens(token) {
    if ((token.type === "link" || token.type === "image") && !/^(https?:|mailto:|#)/i.test(token.href)) {
      token.href = "#";
    }
  },
});

/** A page to open, copy and paste into Medium, which does not read Markdown. */
export function toHtml({ title, subtitle, body }: Article): string {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body>
<h1>${escapeHtml(title)}</h1>
<h2>${escapeHtml(subtitle)}</h2>
${marked.parse(body, { async: false })}</body>
</html>
`;
}

export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, 60)
    .replace(/^-+|-+$/g, "");
  return slug || "article";
}

export interface SavedArticle {
  markdown: string;
  html: string;
}

/** Saves to new files. Pass the earlier result to update those files instead. */
export async function saveArticle(dir: string, article: Article, saved?: SavedArticle): Promise<SavedArticle> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  let target = saved;
  for (let n = 1; !target; n++) {
    const base = join(dir, `${slugify(article.title)}${n > 1 ? `-${n}` : ""}`);
    try {
      await writeFile(`${base}.md`, "", { flag: "wx", mode: 0o600 });
      target = { markdown: `${base}.md`, html: `${base}.html` };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  await writeFile(target.markdown, toMarkdown(article));
  await writeFile(target.html, toHtml(article), { mode: 0o600 });
  return target;
}
