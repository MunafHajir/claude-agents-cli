import * as p from "@clack/prompts";
import { ArticleStore, type ArticleRecord } from "./articles.ts";
import { askClaude } from "./claude.ts";
import { LessonStore, proposeLessons, type Evidence } from "./lessons.ts";
import { countWords, readTexts, VoiceStore } from "./voice.ts";
import { expandPath } from "./voice-setup.ts";

/** A draft the author rated this high is close enough to teach their voice. */
const GOOD_SAMPLE_SCORE = 4;

export async function giveFeedback(root: string): Promise<void> {
  const articles = new ArticleStore(root);
  const waiting = await articles.awaitingFeedback();
  if (waiting.length === 0) return p.log.info("No articles are waiting for feedback.");

  const id = await p.select({
    message: "Which article?",
    options: waiting.map((a) => ({ value: a.id, label: a.draft.title, hint: a.createdAt.slice(0, 10) })),
  });
  if (p.isCancel(id)) return;
  const record = waiting.find((a) => a.id === id)!;

  const final = await askFinal();
  if (!final) return;
  const publishedOn = final.published ? await askDate() : "";
  if (publishedOn === undefined) return;

  const score = await p.select({
    message: "How much did the draft sound like you?",
    options: [
      { value: 5, label: "5 - Just like me" },
      { value: 4, label: "4 - Mostly me" },
      { value: 3, label: "3 - Half and half" },
      { value: 2, label: "2 - Not much" },
      { value: 1, label: "1 - Not me at all" },
    ],
  });
  if (p.isCancel(score)) return;
  const comment = await p.text({ message: "What felt wrong?", placeholder: "Press Enter to skip" });
  if (p.isCancel(comment)) return;

  const evidence: Evidence = { draft: record.draft, requests: record.requests, score, comment: comment?.trim() ?? "" };
  if (final.text) evidence.final = final.text;
  if (!(await learn(new LessonStore(root), evidence))) return;

  if (final.text && score >= GOOD_SAMPLE_SCORE) {
    await new VoiceStore(root).addPublished(final.text);
    p.log.success("Your final version was added to your writing samples.");
  }
  const done: ArticleRecord = {
    ...record,
    feedback: { givenAt: new Date().toISOString(), score, comment: evidence.comment },
  };
  if (publishedOn) done.publishedOn = publishedOn;
  if (final.text) done.final = final.text;
  await articles.save(done);
  p.log.success(`Feedback saved. "Sounds like me" so far: ${(await articles.scores()).join(", ")}`);
}

/** Returns false if the feedback should stay open, so the author can try again. */
async function learn(store: LessonStore, evidence: Evidence): Promise<boolean> {
  const known = await store.all();
  const spinner = p.spinner({ indicator: "timer" });
  spinner.start("Looking for lessons");
  let proposals;
  try {
    proposals = await proposeLessons(evidence, known, askClaude);
    spinner.stop("Looked for lessons");
  } catch (error) {
    spinner.error("Could not look for lessons");
    p.log.error(`${(error as Error).message}\nNothing was saved. Run \`agents feedback\` to try again.`);
    return false;
  }
  if (proposals.length === 0) {
    p.log.info("Nothing new to learn from this one.");
    return true;
  }

  for (const [i, { rule, evidence, replaces }] of proposals.entries()) {
    const old = known.find((lesson) => lesson.id === replaces);
    p.log.message(`${i + 1}. ${rule}\n   Why: ${evidence}${old ? `\n   Replaces: ${old.rule}` : ""}`);
  }
  const chosen = await p.multiselect({
    message: "Which should it remember? Space selects, Enter confirms.",
    options: proposals.map((proposal, i) => ({ value: i, label: `${i + 1}. ${proposal.rule}` })),
    initialValues: proposals.map((_, i) => i),
    required: false,
  });
  if (p.isCancel(chosen)) {
    p.log.warn("Nothing was saved.");
    return false;
  }
  await store.accept(chosen.map((i) => proposals[i]!), evidence.draft.title);
  if (chosen.length > 0) p.log.success(`Remembered ${chosen.length}. The next article will use them.`);
  return true;
}

async function askFinal(): Promise<{ published: boolean; text?: string } | undefined> {
  while (true) {
    const how = await p.select({
      message: "What did you publish?",
      options: [
        { value: "paste", label: "An edited version: paste it", hint: "teaches it the most" },
        { value: "file", label: "An edited version: use a file", hint: ".md or .txt" },
        { value: "same", label: "The draft, unchanged" },
        { value: "none", label: "I did not publish it" },
      ],
    });
    if (p.isCancel(how)) return undefined;
    if (how === "same") return { published: true };
    if (how === "none") return { published: false };

    const reply =
      how === "paste"
        ? await p.multiline({ message: "Paste the whole article, then press Tab and Enter", showSubmit: true })
        : await p.text({ message: "Path" });
    if (p.isCancel(reply) || !reply?.trim()) continue;
    try {
      const text = how === "paste" ? reply.trim() : (await readTexts(expandPath(reply))).join("\n\n").trim();
      if (!text) {
        p.log.warn("There is no text there.");
        continue;
      }
      p.log.success(`Read ${countWords(text)} words`);
      return { published: true, text };
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      p.log.error(missing ? "Nothing exists at that path." : (error as Error).message);
    }
  }
}

async function askDate(): Promise<string | undefined> {
  const today = localDate(new Date());
  const reply = await p.text({
    message: "When did you publish it? (YYYY-MM-DD)",
    placeholder: today,
    defaultValue: today,
    validate: (value) => (!value?.trim() || isPastDate(value.trim(), today) ? undefined : "Use a past date like " + today),
  });
  return p.isCancel(reply) ? undefined : reply.trim() || today;
}

export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isPastDate(value: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value) && value <= today;
}

export async function manageLessons(root: string): Promise<void> {
  const store = new LessonStore(root);
  const lessons = await store.all();
  if (lessons.length === 0) return p.log.info("No lessons yet. They come from `agents feedback`.");
  p.log.message(lessons.map((l, i) => `${i + 1}. ${l.rule}\n   From: ${l.learnedFrom}`).join("\n"));
  const ids = await p.multiselect({
    message: "Select any to forget, or press Enter to keep them all.",
    options: lessons.map((lesson, i) => ({ value: lesson.id, label: `${i + 1}. ${lesson.rule}` })),
    required: false,
  });
  if (p.isCancel(ids) || ids.length === 0) return;
  await store.remove(ids);
  p.log.success(`Forgot ${ids.length}.`);
}
