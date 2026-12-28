import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as p from "@clack/prompts";
import { ArticleStore } from "./articles.ts";
import { askClaude } from "./claude.ts";
import { LessonStore } from "./lessons.ts";
import type { Agent, AgentInput } from "./registry.ts";
import { InsightStore } from "./stats.ts";
import { countWords, readTexts, VoiceStore } from "./voice.ts";
import { expandPath } from "./voice-setup.ts";
import {
  findQuestions, findTodos, saveArticle, writeArticle,
  type Answer, type Article, type Brief, type SavedArticle,
} from "./writer.ts";

/** Runs a writing agent from first question to approved article. Returns an exit code. */
export async function runAgent(agent: Agent, root: string): Promise<number> {
  const instructions = await readFile(join(agent.dir, "write.md"), "utf8");
  const answers = await collectAnswers(agent.inputs);
  if (!answers) return cancelled();

  const brief: Brief = { instructions, answers };
  const store = new VoiceStore(root);
  const lessons = await new LessonStore(root).all();
  if (lessons.length > 0) brief.lessons = lessons.map((lesson) => lesson.rule);
  const insights = await new InsightStore(root).all();
  if (insights.length > 0) brief.insights = insights;
  const profile = await store.profile();
  if (profile) brief.voice = { profile, samples: await store.samples(), published: await store.published() };
  else p.log.info("No voice profile yet, so this will use a neutral voice. Run `agents voice` to add one.");

  // Questions only improve the article, so a failure here does not stop it.
  const questions = await wait("Checking for gaps", "Checked for gaps", () => findQuestions(brief, askClaude));
  for (const question of questions ?? []) {
    const reply = await p.text({ message: question, placeholder: "Press Enter to skip" });
    if (p.isCancel(reply)) return cancelled();
    answers.push({ label: question, value: reply?.trim() || "(The author skipped this. Do not guess the answer.)" });
  }

  let article: Article | undefined;
  let saved: SavedArticle | undefined;
  let feedback: string | undefined;
  const articles = new ArticleStore(root);
  const requests: string[] = [];
  const createdAt = new Date().toISOString();
  while (true) {
    if (!article || feedback) {
      const revision = article && feedback ? { previous: article, feedback } : undefined;
      const next = await wait("Writing", "Article written", () => writeArticle(brief, askClaude, revision));
      if (next) {
        article = next;
        saved = await saveArticle(join(root, "drafts"), article, saved);
        if (revision) requests.push(revision.feedback);
        await articles.save({ id: ArticleStore.idFor(saved), createdAt, draft: article, requests, files: saved });
      } else {
        const retry = await p.confirm({ message: "Try again?" });
        if (p.isCancel(retry) || !retry) {
          if (saved) p.log.info(`Your last version is saved: ${saved.markdown}`);
          return 1;
        }
        continue;
      }
      feedback = undefined;
    }

    const todos = findTodos(article);
    p.note(
      `${article.title}\n${article.subtitle}\n\n${countWords(article.body)} words. Topics: ${article.topics.join(", ")}`,
      "Your article",
    );
    if (todos.length > 0) p.log.warn(`Fill these in before you publish:\n${todos.join("\n")}`);
    p.log.info(`Saved: ${saved!.markdown}`);

    const action = await p.select({
      message: "What next?",
      options: [
        { value: "read", label: "Read it here" },
        { value: "change", label: "Request changes" },
        { value: "approve", label: "Approve it" },
      ],
    });
    if (p.isCancel(action)) return cancelled("Stopped. The article is saved.");
    if (action === "read") p.log.message(article.body);
    if (action === "change") {
      const reply = await p.text({
        message: "What should change?",
        validate: (value) => (value?.trim() ? undefined : "Say what to change."),
      });
      if (!p.isCancel(reply)) feedback = reply;
    }
    if (action === "approve") {
      p.outro(`To publish, open this file, copy everything, and paste it into a new Medium story:\n   ${saved!.html}\n\nAfter publishing, come back and choose "Give feedback on an article", so the next one sounds more like you.`);
      return 0;
    }
  }
}

function cancelled(message = "Cancelled."): number {
  p.cancel(message);
  return 0;
}

/** Shows progress while work runs. Reports a failure and returns undefined. */
async function wait<T>(busy: string, done: string, work: () => Promise<T>): Promise<T | undefined> {
  const spinner = p.spinner({ indicator: "timer" });
  spinner.start(busy);
  try {
    const result = await work();
    spinner.stop(done);
    return result;
  } catch (error) {
    spinner.error(`${busy} failed`);
    p.log.error((error as Error).message);
    return undefined;
  }
}

/** Returns undefined if the user cancelled. */
async function collectAnswers(inputs: AgentInput[]): Promise<Answer[] | undefined> {
  const answers: Answer[] = [];
  for (const input of inputs) {
    const value = input.type === "content" ? await askContent(input) : await askText(input);
    if (value === undefined) return undefined;
    if (value) answers.push({ label: input.label, value });
  }
  return answers;
}

async function askText(input: AgentInput): Promise<string | undefined> {
  const options: p.TextOptions = {
    message: input.label,
    validate: (value) => (input.required && !input.default && !value?.trim() ? "This one is needed." : undefined),
  };
  if (input.default) {
    options.placeholder = input.default;
    options.defaultValue = input.default;
  }
  const value = await p.text(options);
  return p.isCancel(value) ? undefined : (value ?? "").trim();
}

async function askContent(input: AgentInput): Promise<string | undefined> {
  while (true) {
    const how = await p.select({
      message: input.label,
      options: [
        { value: "type", label: "Type or paste it" },
        { value: "file", label: "Use a file", hint: ".md or .txt" },
        ...(input.required ? [] : [{ value: "skip", label: "Skip" }]),
      ],
    });
    if (p.isCancel(how)) return undefined;
    if (how === "skip") return "";

    const reply =
      how === "type"
        ? await p.multiline({ message: "Write it here, then press Tab and Enter", showSubmit: true })
        : await p.text({ message: "Path" });
    if (p.isCancel(reply) || !reply?.trim()) continue;
    if (how === "type") return reply.trim();
    try {
      const text = (await readTexts(expandPath(reply))).join("\n\n").trim();
      if (text) {
        p.log.success(`Read ${countWords(text)} words`);
        return text;
      }
      p.log.warn("There is no text there.");
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      p.log.error(missing ? "Nothing exists at that path." : (error as Error).message);
    }
  }
}
