import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { Ask } from "./claude.ts";
import { wrap } from "./prompt-text.ts";

const TEXT_FILES = new Set([".md", ".markdown", ".txt"]);
const MAX_SAMPLE_CHARS = 20_000;
const MAX_TOTAL_CHARS = 120_000;

/** Private data lives in the home folder, outside the public repo. */
export function dataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_AGENTS_HOME ? resolve(env.CLAUDE_AGENTS_HOME) : join(homedir(), ".claude-agents-cli");
}

export interface Profile {
  /** Two or three lines the user can check at a glance. */
  summary: string;
  /** Full Markdown guide used when writing. */
  guide: string;
}

export class VoiceStore {
  readonly samplesDir: string;
  readonly profilePath: string;
  private readonly publishedDir: string;
  private readonly dir: string;
  private readonly skippedPath: string;

  constructor(root: string = dataDir()) {
    this.dir = join(root, "voice");
    this.samplesDir = join(this.dir, "samples");
    this.publishedDir = join(this.dir, "published");
    this.profilePath = join(this.dir, "profile.md");
    this.skippedPath = join(this.dir, "setup-skipped");
  }

  /** Saves new samples and returns how many were not already there. */
  async addSamples(texts: string[]): Promise<number> {
    return this.add(this.samplesDir, texts);
  }

  /**
   * Articles drafted by Claude and edited by the author. Kept apart from the
   * author's own writing, so they can never crowd it out.
   */
  async addPublished(text: string): Promise<void> {
    await this.add(this.publishedDir, [text]);
  }

  async published(): Promise<string[]> {
    return (await exists(this.publishedDir)) ? readTexts(this.publishedDir) : [];
  }

  private async add(dir: string, texts: string[]): Promise<number> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    let added = 0;
    for (const text of texts.map((t) => t.trim()).filter(Boolean)) {
      const name = createHash("sha256").update(text).digest("hex").slice(0, 16);
      try {
        await writeFile(join(dir, `${name}.md`), text, { flag: "wx", mode: 0o600 });
        added++;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    return added;
  }

  async samples(): Promise<string[]> {
    return (await exists(this.samplesDir)) ? readTexts(this.samplesDir) : [];
  }

  async profile(): Promise<string | undefined> {
    return (await exists(this.profilePath)) ? readFile(this.profilePath, "utf8") : undefined;
  }

  async saveProfile(profile: Profile): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const text = `# Voice profile\n\n${profile.summary.trim()}\n\n${profile.guide.trim()}\n`;
    await writeFile(this.profilePath, text, { mode: 0o600 });
  }

  /** True until the user has made a profile or said no to one. */
  async shouldOffer(): Promise<boolean> {
    return !(await exists(this.profilePath)) && !(await exists(this.skippedPath));
  }

  async skip(): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(this.skippedPath, "");
  }
}

async function exists(path: string): Promise<boolean> {
  return stat(path).then(() => true, () => false);
}

/** Reads one text file, or every text file in a folder and its subfolders. */
export async function readTexts(path: string): Promise<string[]> {
  const info = await stat(path);
  let files = [path];
  if (info.isDirectory()) {
    const entries = await readdir(path, { recursive: true, withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && TEXT_FILES.has(extname(e.name).toLowerCase()))
      .map((e) => join(e.parentPath, e.name))
      .filter((file) => !file.slice(path.length).split(/[\\/]/).includes("node_modules"))
      .sort();
  } else if (!TEXT_FILES.has(extname(path).toLowerCase())) {
    throw new Error("Only .md, .markdown and .txt files are supported.");
  }
  const texts = await Promise.all(files.map((file) => readFile(file, "utf8")));
  return texts.filter((text) => text.trim() !== "");
}

export async function readLink(link: string, fetcher: typeof fetch = fetch): Promise<string> {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    throw new Error("That is not a valid link.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only web links are supported.");
  if (/(^|\.)linkedin\.com$/i.test(url.hostname)) {
    throw new Error("LinkedIn posts usually need a login to read. Paste the text instead.");
  }

  const response = await fetcher(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    throw new Error(`The site refused the request (${response.status}). Paste the text instead.`);
  }
  return extractArticle(await response.text());
}

export function extractArticle(html: string): string {
  const { document } = parseHTML(html);
  const article = document.documentElement ? new Readability(document as any).parse() : null;
  // Built from blocks because textContent joins neighbouring paragraphs.
  const content = parseHTML(`<html><body>${article?.content ?? ""}</body></html>`).document;
  const blocks = [...content.querySelectorAll("p, h1, h2, h3, h4, li, blockquote, pre")]
    .filter((el) => !el.querySelector("p, li"))
    .map((el) => (el.textContent ?? "").trim())
    .filter(Boolean);
  const text = blocks.join("\n\n");
  if (countWords(text) < 30) throw new Error("No article text was found there. Paste the text instead.");
  return article?.title ? `${article.title}\n\n${text}` : text;
}

export function countWords(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

const PROFILE_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    guide: { type: "string" },
  },
  required: ["summary", "guide"],
  additionalProperties: false,
};

export interface Revision {
  previous: Profile;
  feedback: string;
}

export async function buildProfile(samples: string[], ask: Ask, revision?: Revision): Promise<Profile> {
  if (samples.length === 0) throw new Error("Add at least one sample first.");
  return ask<Profile>(profilePrompt(samples, revision), PROFILE_SCHEMA);
}

export function profilePrompt(samples: string[], revision?: Revision): string {
  let left = MAX_TOTAL_CHARS;
  const blocks: string[] = [];
  for (const sample of samples) {
    const text = sample.slice(0, Math.min(MAX_SAMPLE_CHARS, left));
    if (!text) break;
    left -= text.length;
    blocks.push(wrap("sample", text));
  }

  const parts = [
    `Below are pieces written by one person. Describe how they write, so another writer could match their voice.

Return two fields:

- "summary": two or three short sentences, addressed to the author as "you", that they can check at a glance.
- "guide": Markdown with these sections: "## How it sounds", "## Sentences and structure", "## Words and phrases", "## Openings and endings", "## Avoid", "## By format".

Rules:
- Describe only what the samples show. If there is too little to judge something, say so.
- Be specific and countable where you can: sentence length, paragraph length, punctuation, emoji, contractions, use of "I" and "you", language or regional spelling.
- Quote short phrases the author really uses as examples.
- Include habits an editor might call imperfect, such as fragments. They are part of the voice.
- Under "By format", note how articles differ from short social posts, only if both are present.
- Describe style, not subject matter. Leave out private facts such as names, employers and contact details.`,
    blocks.join("\n\n"),
  ];
  if (revision) {
    parts.push(`You already wrote this profile:

${JSON.stringify(revision.previous)}

The author asked for this change. Apply it, even where it differs from the samples, and keep the rest:

${revision.feedback}`);
  }
  return parts.join("\n\n");
}
