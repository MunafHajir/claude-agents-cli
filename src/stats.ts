import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { readJson, writeJson, type ArticleRecord } from "./articles.ts";
import type { Ask } from "./claude.ts";
import { wrap } from "./prompt-text.ts";
import { countWords } from "./voice.ts";

export const METRICS = ["presentations", "views", "reads", "claps", "responses"] as const;
export type Metrics = Record<(typeof METRICS)[number], number>;

export interface StatsEntry extends Metrics {
  takenOn: string;
}

/** Articles are only compared at the same age, because numbers keep growing. */
export const CHECKPOINTS = [
  { id: "day7", label: "7-day", from: 7, to: 13 },
  { id: "day30", label: "30-day", from: 30, to: 44 },
] as const;
export type CheckpointId = (typeof CHECKPOINTS)[number]["id"];

export const MIN_ARTICLES = 5;

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The checkpoint this article is due for today, if its numbers are not in yet. */
export function dueCheckpoint(record: ArticleRecord, today: string): (typeof CHECKPOINTS)[number] | undefined {
  if (!record.publishedOn) return undefined;
  const age = daysBetween(record.publishedOn, today);
  return CHECKPOINTS.find(({ id, from, to }) => age >= from && age <= to && !record.stats?.[id]);
}

/** The latest checkpoint with enough articles to compare, if any. */
export function comparable(records: ArticleRecord[]): { checkpoint: CheckpointId; records: ArticleRecord[] } | undefined {
  for (const { id } of [...CHECKPOINTS].reverse()) {
    const withStats = records.filter((record) => record.stats?.[id]);
    if (withStats.length >= MIN_ARTICLES) return { checkpoint: id, records: withStats };
  }
  return undefined;
}

export function percent(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "-";
}

/** The title and text readers saw. A pasted article starts with its title. */
export function publishedVersion({ draft, final }: ArticleRecord): { title: string; text: string } {
  if (!final) return { title: draft.title, text: draft.body };
  const [first = "", ...rest] = final.trim().split("\n");
  return first.length <= 150 && rest.length > 0
    ? { title: first.replace(/^#+\s*/, "").trim(), text: rest.join("\n").trim() }
    : { title: draft.title, text: final };
}

export interface Suggestion {
  suggestion: string;
  evidence: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    suggestions: {
      type: "array",
      items: {
        type: "object",
        properties: { suggestion: { type: "string" }, evidence: { type: "string" } },
        required: ["suggestion", "evidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["suggestions"],
  additionalProperties: false,
};

export async function findPatterns(records: ArticleRecord[], checkpoint: CheckpointId, ask: Ask): Promise<Suggestion[]> {
  const { suggestions } = await ask<{ suggestions: Suggestion[] }>(patternsPrompt(records, checkpoint), SCHEMA);
  return suggestions.filter((s) => s.suggestion.trim()).slice(0, 4);
}

export function patternsPrompt(records: ArticleRecord[], checkpoint: CheckpointId): string {
  const rows = records.map((record) => {
    const { takenOn: _, ...numbers } = record.stats![checkpoint]!;
    const { title, text } = publishedVersion(record);
    return {
      title,
      topics: record.draft.topics,
      words: countWords(text),
      opening: text.slice(0, 300),
      ...numbers,
      viewsPerPresentation: percent(numbers.views, numbers.presentations),
      readsPerView: percent(numbers.reads, numbers.views),
    };
  });
  return `These are one author's Medium articles, with their numbers at the same age after publishing. Suggest what to try in future articles.

- Presentations are how often Medium showed the article. Views per presentation mostly reflects the title and subtitle. Reads per view mostly reflects the opening, length and whether the article kept its promise.

Rules:
- Return at most 4 suggestions, strongest first. Return none if the numbers show no clear pattern. That is a normal result with this few articles.
- Suggest only things about titles, openings, topics, length or structure. Never suggest changing the author's tone or voice.
- Do not suggest clickbait.
- Medium's own promotion and the subject strongly affect presentations and views. Do not credit the writing for a difference they could explain, and do not build a suggestion on one unusual article.
- "suggestion": one short instruction to the writer.
- "evidence": one short sentence to the author with the actual numbers and how many articles they come from.

${wrap("articles", JSON.stringify(rows, null, 1))}`;
}

/** Suggestions from stats the author chose to use. */
export class InsightStore {
  private readonly root: string;
  private readonly path: string;

  constructor(root: string) {
    this.root = root;
    this.path = join(root, "insights.json");
  }

  async all(): Promise<string[]> {
    try {
      return await readJson<string[]>(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`Could not read ${this.path}. Fix or delete that file.`);
    }
  }

  async replace(insights: string[]): Promise<void> {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await writeJson(this.path, insights);
  }
}
