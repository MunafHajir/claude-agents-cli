import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { CheckpointId, StatsEntry } from "./stats.ts";
import type { Article, SavedArticle } from "./writer.ts";

export interface Feedback {
  givenAt: string;
  /** 1 to 5: how much the draft sounded like the author. */
  score: number;
  comment: string;
}

/** What the tool remembers about one article, to learn from later. */
export interface ArticleRecord {
  id: string;
  createdAt: string;
  draft: Article;
  /** Changes the author asked for while writing. */
  requests: string[];
  files: SavedArticle;
  /** YYYY-MM-DD */
  publishedOn?: string;
  /** What was published, when it differs from the draft. */
  final?: string;
  feedback?: Feedback;
  stats?: Partial<Record<CheckpointId, StatsEntry>>;
}

export class ArticleStore {
  private readonly dir: string;

  constructor(root: string) {
    this.dir = join(root, "articles");
  }

  static idFor(files: SavedArticle): string {
    return basename(files.markdown, ".md");
  }

  async save(record: ArticleRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeJson(join(this.dir, `${record.id}.json`), record);
  }

  /** Newest first. Unreadable files are skipped. */
  async all(): Promise<ArticleRecord[]> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    const records = await Promise.all(
      names
        .filter((name) => name.endsWith(".json"))
        .map((name) => readJson<ArticleRecord>(join(this.dir, name)).catch(() => undefined)),
    );
    return records
      .filter((record) => record !== undefined)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async awaitingFeedback(): Promise<ArticleRecord[]> {
    return (await this.all()).filter((record) => !record.feedback);
  }

  /** Oldest first, to show whether drafts are getting closer to the author. */
  async scores(): Promise<number[]> {
    return (await this.all())
      .filter((record) => record.feedback)
      .reverse()
      .map((record) => record.feedback!.score);
  }
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

/** Replaces the file in one step, so stopping midway cannot corrupt it. */
export async function writeJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}
