import * as p from "@clack/prompts";
import { ArticleStore, type ArticleRecord } from "./articles.ts";
import { askClaude } from "./claude.ts";
import { localDate } from "./feedback.ts";
import {
  CHECKPOINTS, comparable, dueCheckpoint, findPatterns, InsightStore, METRICS, MIN_ARTICLES, percent, publishedVersion,
  type StatsEntry,
} from "./stats.ts";

export async function statsScreen(root: string): Promise<void> {
  const store = new ArticleStore(root);
  const today = localDate(new Date());
  const due = (await store.all()).filter((record) => dueCheckpoint(record, today));
  if (due.length > 0) p.log.info("Copy the numbers from each story's stats page on Medium.");
  for (const record of due) {
    if (!(await enterStats(store, record, today))) return;
  }

  const records = await store.all();
  const withStats = records.filter((record) => record.stats);
  if (withStats.length === 0) {
    return p.log.info("No stats yet. Come back 7 days after publishing an article and giving feedback on it.");
  }
  showStats(withStats);

  const ready = comparable(records);
  if (!ready) return p.log.info(`Suggestions start once ${MIN_ARTICLES} articles have numbers at the same age.`);
  const look = await p.confirm({ message: `Look for patterns across ${ready.records.length} articles?` });
  if (p.isCancel(look) || !look) return;
  await suggest(root, ready);
}

/** Returns false if the author stopped. Nothing is saved for a half-entered article. */
async function enterStats(store: ArticleStore, record: ArticleRecord, today: string): Promise<boolean> {
  const checkpoint = dueCheckpoint(record, today)!;
  const go = await p.select({
    message: `${publishedVersion(record).title} (${checkpoint.label} numbers)`,
    options: [
      { value: "enter", label: "Enter them now" },
      { value: "later", label: "Later" },
    ],
  });
  if (p.isCancel(go)) return false;
  if (go === "later") return true;

  const entry = { takenOn: today } as StatsEntry;
  for (const metric of METRICS) {
    const value = await p.text({
      message: metric[0]!.toUpperCase() + metric.slice(1),
      validate: (v) => (parseCount(v ?? "") === undefined ? "Enter a number, such as 1250 or 1.2K." : undefined),
    });
    if (p.isCancel(value)) return false;
    entry[metric] = parseCount(value)!;
  }
  await store.save({ ...record, stats: { ...record.stats, [checkpoint.id]: entry } });
  p.log.success("Saved.");
  return true;
}

/** Accepts numbers as Medium shows them: 1250, 1,250 or 1.2K. */
export function parseCount(input: string): number | undefined {
  const match = /^(\d+|\d{1,3}(?:,\d{3})+|\d+\.\d+(?=[km]))([km]?)$/i.exec(input.trim());
  if (!match) return undefined;
  const scale = { "": 1, k: 1_000, m: 1_000_000 }[match[2]!.toLowerCase()]!;
  return Math.round(Number(match[1]!.replaceAll(",", "")) * scale);
}

function showStats(records: ArticleRecord[]): void {
  const blocks = records.map((record) => {
    const lines = CHECKPOINTS.flatMap(({ id, label }) => {
      const s = record.stats?.[id];
      return s
        ? [`  ${label}: shown ${s.presentations}, views ${s.views} (${percent(s.views, s.presentations)}), reads ${s.reads} (${percent(s.reads, s.views)}), claps ${s.claps}, responses ${s.responses}`]
        : [];
    });
    return [publishedVersion(record).title, ...lines].join("\n");
  });
  p.log.message(blocks.join("\n\n"));
}

async function suggest(root: string, ready: NonNullable<ReturnType<typeof comparable>>): Promise<void> {
  const spinner = p.spinner({ indicator: "timer" });
  spinner.start("Looking for patterns");
  let suggestions;
  try {
    suggestions = await findPatterns(ready.records, ready.checkpoint, askClaude);
    spinner.stop("Looked for patterns");
  } catch (error) {
    spinner.error("Could not look for patterns");
    return p.log.error((error as Error).message);
  }
  const store = new InsightStore(root);
  const current = await store.all();
  if (suggestions.length === 0) return p.log.info("No clear pattern yet. Nothing was changed.");

  p.log.message(suggestions.map((s, i) => `${i + 1}. ${s.suggestion}\n   Why: ${s.evidence}`).join("\n\n"));
  if (current.length > 0) p.log.info(`In use now:\n${current.map((c) => `- ${c}`).join("\n")}`);
  // Nothing is preselected: with few articles, these are ideas to weigh, not findings.
  const chosen = await p.multiselect({
    message: `Which should future articles use?${current.length > 0 ? " These replace the ones in use now." : ""}`,
    options: [
      ...suggestions.map((s, i) => ({ value: s.suggestion, label: `${i + 1}. ${s.suggestion}` })),
      ...current.map((c) => ({ value: c, label: `Keep: ${c}` })),
    ],
    initialValues: current,
    required: false,
  });
  if (p.isCancel(chosen)) return p.log.warn("Nothing was changed.");
  await store.replace([...new Set(chosen)]);
  p.log.success(`Using ${new Set(chosen).size}.`);
}
