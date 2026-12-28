import { homedir } from "node:os";
import { resolve } from "node:path";
import * as p from "@clack/prompts";
import { askClaude } from "./claude.ts";
import { buildProfile, countWords, readLink, readTexts, VoiceStore, type Revision } from "./voice.ts";

const ENOUGH_SAMPLES = 3;

/** Shown once, before the agent menu, until the user makes a profile or skips. */
export async function offerVoiceSetup(store: VoiceStore): Promise<void> {
  if (!(await store.shouldOffer())) return;
  const yes = await p.confirm({
    message: "No voice profile found. Create one, so articles sound like you?",
  });
  if (p.isCancel(yes)) return;
  if (yes) {
    await createProfile(store);
  } else {
    await store.skip();
    p.log.info("Skipped. Run `agents voice` whenever you want one.");
  }
}

export async function voiceMenu(store: VoiceStore): Promise<void> {
  const profile = await store.profile();
  if (profile === undefined) return createProfile(store);

  const action = await p.select({
    message: "Your voice profile",
    options: [
      { value: "show", label: "Show it" },
      { value: "add", label: "Add writing and rebuild it" },
      { value: "rebuild", label: "Rebuild it from the writing already saved" },
    ],
  });
  if (p.isCancel(action)) return;
  if (action === "show") {
    p.log.message(profile);
    p.log.info(`Profile: ${store.profilePath}\nSamples: ${store.samplesDir}`);
  } else {
    await createProfile(store, action === "add");
  }
}

async function createProfile(store: VoiceStore, collect = true): Promise<void> {
  if (collect) {
    p.log.info(
      `Add 3-5 or more pieces you wrote yourself. AI-written ones would teach it an AI voice.\nThey are kept in ${store.samplesDir} and sent to Claude when a profile is built.`,
    );
    if (!(await collectSamples(store))) return;
  }

  let revision: Revision | undefined;
  while (true) {
    const samples = await store.samples();
    if (samples.length === 0) return p.log.warn("There is no writing saved yet.");
    if (samples.length < ENOUGH_SAMPLES) {
      p.log.warn(`Only ${samples.length} saved. The profile will be rough until you add more.`);
    }

    const spinner = p.spinner({ indicator: "timer" });
    spinner.start(`Reading ${samples.length} piece(s)`);
    let profile;
    try {
      profile = await buildProfile(samples, askClaude, revision);
      spinner.stop("Profile ready");
    } catch (error) {
      spinner.error("The profile could not be built");
      p.log.error(`${(error as Error).message}\nYour writing is saved. Run \`agents voice\` to try again.`);
      return;
    }

    p.note(profile.summary, "Your voice");
    const verdict = await p.select({
      message: "Does this sound like you?",
      options: [
        { value: "yes", label: "Yes, save it" },
        { value: "full", label: "Show the full guide first" },
        { value: "change", label: "Change something" },
        { value: "more", label: "Add more writing" },
      ],
    });
    if (p.isCancel(verdict)) return p.log.warn("Profile not saved. Your writing is still there.");

    let choice = verdict;
    if (choice === "full") {
      p.log.message(profile.guide);
      const save = await p.confirm({ message: "Save it?" });
      if (p.isCancel(save)) return p.log.warn("Profile not saved. Your writing is still there.");
      choice = save ? "yes" : "change";
    }
    if (choice === "yes") {
      await store.saveProfile(profile);
      p.log.success(`Saved to ${store.profilePath}`);
      return;
    }
    if (choice === "more") {
      if (!(await collectSamples(store))) return;
      revision = undefined;
      continue;
    }
    const feedback = await p.text({
      message: "What should change?",
      validate: (value) => (value?.trim() ? undefined : "Say what to change."),
    });
    if (p.isCancel(feedback)) return p.log.warn("Profile not saved. Your writing is still there.");
    revision = { previous: profile, feedback };
  }
}

/** Returns false if the user cancelled. */
async function collectSamples(store: VoiceStore): Promise<boolean> {
  while (true) {
    const saved = (await store.samples()).length;
    const source = await p.select({
      message: `Add your writing (${saved} saved)`,
      options: [
        { value: "files", label: "File or folder", hint: ".md or .txt" },
        { value: "paste", label: "Paste text", hint: "one post at a time, good for LinkedIn" },
        { value: "link", label: "Public blog link" },
        ...(saved > 0 ? [{ value: "done", label: "Done, build my profile" }] : []),
      ],
    });
    if (p.isCancel(source)) return false;
    if (source === "done") return true;

    const answer =
      source === "paste"
        ? await p.multiline({ message: "Paste it here, then press Tab and Enter", showSubmit: true })
        : await p.text({ message: source === "files" ? "Path" : "Link" });
    if (p.isCancel(answer)) continue;
    if (!answer?.trim()) continue;

    try {
      const texts =
        source === "paste"
          ? [answer]
          : source === "link"
            ? [await readLink(answer.trim())]
            : await readTexts(expandPath(answer));
      const added = await store.addSamples(texts);
      const words = texts.reduce((sum, text) => sum + countWords(text), 0);
      if (texts.length === 0) p.log.warn("No .md or .txt files with text were found there.");
      else p.log.success(`Added ${added} of ${texts.length} (${words} words)${added < texts.length ? "; the rest were already saved" : ""}`);
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === "ENOENT";
      p.log.error(missing ? "Nothing exists at that path." : (error as Error).message);
    }
  }
}

/** Accepts quotes, as added by Windows "Copy as path", and a leading ~. */
export function expandPath(input: string): string {
  const path = input.trim().replace(/^(["'])(.*)\1$/, "$2");
  return resolve(path.replace(/^~(?=$|[\\/])/, homedir()));
}
