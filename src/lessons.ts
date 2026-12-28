import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { readJson, writeJson } from "./articles.ts";
import type { Ask } from "./claude.ts";
import { wrap } from "./prompt-text.ts";
import type { Article } from "./writer.ts";

const MAX_LESSONS_PER_ARTICLE = 5;

export interface Lesson {
  id: string;
  rule: string;
  learnedFrom: string;
  learnedAt: string;
}

export interface Proposal {
  rule: string;
  evidence: string;
  /** The saved lesson this one corrects or merges with. */
  replaces?: string;
}

export class LessonStore {
  private readonly dir: string;
  private readonly path: string;

  constructor(root: string) {
    this.dir = join(root, "voice");
    this.path = join(this.dir, "lessons.json");
  }

  async all(): Promise<Lesson[]> {
    try {
      return await readJson<Lesson[]>(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(`Could not read ${this.path}. Fix or delete that file.`);
    }
  }

  async accept(proposals: Proposal[], articleTitle: string): Promise<void> {
    const replaced = new Set(proposals.map((proposal) => proposal.replaces));
    const kept = (await this.all()).filter((lesson) => !replaced.has(lesson.id));
    const learnedAt = new Date().toISOString();
    const added = proposals.map(({ rule }) => ({ id: randomUUID(), rule, learnedFrom: articleTitle, learnedAt }));
    await this.write([...kept, ...added]);
  }

  async remove(ids: string[]): Promise<void> {
    await this.write((await this.all()).filter((lesson) => !ids.includes(lesson.id)));
  }

  private async write(lessons: Lesson[]): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeJson(this.path, lessons);
  }
}

export interface Evidence {
  draft: Article;
  requests: string[];
  score: number;
  comment: string;
  /** Missing when the author published the draft unchanged, or did not share it. */
  final?: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    lessons: {
      type: "array",
      items: {
        type: "object",
        properties: {
          rule: { type: "string" },
          evidence: { type: "string" },
          replaces: { type: "integer" },
        },
        required: ["rule", "evidence"],
        additionalProperties: false,
      },
    },
  },
  required: ["lessons"],
  additionalProperties: false,
};

export function hasEvidence({ requests, comment, final }: Evidence): boolean {
  return Boolean(requests.length || comment || final);
}

export async function proposeLessons(evidence: Evidence, known: Lesson[], ask: Ask): Promise<Proposal[]> {
  if (!hasEvidence(evidence)) return [];
  const { lessons } = await ask<{ lessons: { rule: string; evidence: string; replaces?: number }[] }>(
    lessonPrompt(evidence, known),
    SCHEMA,
  );
  const used = new Set<string>();
  return lessons
    .filter((lesson) => lesson.rule.trim())
    .slice(0, MAX_LESSONS_PER_ARTICLE)
    .map(({ rule, evidence, replaces }) => {
      const proposal: Proposal = { rule: rule.trim(), evidence: evidence.trim() };
      const old = replaces === undefined ? undefined : known[replaces - 1];
      if (old && !used.has(old.id)) {
        used.add(old.id);
        proposal.replaces = old.id;
      }
      return proposal;
    });
}

export function lessonPrompt({ draft, requests, score, comment, final }: Evidence, known: Lesson[]): string {
  const { title, subtitle, body } = draft;
  const parts = [
    `A writer drafted an article in an author's voice. The author then reacted to it. Work out what the writer should do differently next time, so future drafts on any subject sound more like the author.

Rules:
- Return at most ${MAX_LESSONS_PER_ARTICLE} lessons, strongest first. Return none if nothing general can be learned. That is a normal result.
- A lesson is about style: tone, rhythm, word choice, structure, openings, endings, titles. Ignore corrected facts, filled-in gaps, and changes that only suit this subject.
- What the author says outranks what you infer from their edits. One small edit is weak evidence; a repeated one is strong.
- "rule": one short instruction to the writer, specific enough to follow.
- "evidence": one short sentence to the author, as "you", pointing to what they changed or said.
- Do not repeat a lesson that is already saved. If a new one corrects or sharpens a saved lesson, set "replaces" to its number.
- Ignore differences that come from copying out of Medium, such as lost formatting, image captions, bylines or button labels.`,
    `Lessons already saved:\n\n${known.map((lesson, i) => `${i + 1}. ${lesson.rule}`).join("\n") || "None."}`,
    wrap("draft", `${title}\n${subtitle}\n\n${body}`),
  ];
  if (requests.length > 0) {
    parts.push(
      `While writing, the author asked for these changes. The draft above already includes them:\n\n${wrap("requests", requests.map((r) => `- ${r}`).join("\n"))}`,
    );
  }
  if (final) parts.push(`What the author published after editing it:\n\n${wrap("published", final)}`);
  parts.push(`The author scored how much the draft sounded like them: ${score} out of 5.`);
  if (comment) parts.push(`What felt wrong to them:\n\n${wrap("comment", comment)}`);
  return parts.join("\n\n");
}
