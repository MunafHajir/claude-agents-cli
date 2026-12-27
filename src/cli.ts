#!/usr/bin/env node
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import * as p from "@clack/prompts";
import { checkClaude, type Check } from "./doctor.ts";
import { loadAgents } from "./registry.ts";
import { runAgent } from "./run-agent.ts";
import { VoiceStore } from "./voice.ts";
import { offerVoiceSetup, voiceMenu } from "./voice-setup.ts";

const AGENTS_DIR = fileURLToPath(new URL("../agents", import.meta.url));

const HELP = `Usage: agents [command]

  agents          Choose an agent from the menu
  agents list     List the available agents
  agents voice    Create or update your voice profile
  agents doctor   Check that Claude Code is ready

Options:
  -h, --help      Show this help`;

function report(checks: Check[]): boolean {
  for (const { level, message } of checks) {
    if (level === "ok") p.log.success(message);
    else if (level === "warn") p.log.warn(message);
    else p.log.error(message);
  }
  return checks.every((check) => check.level !== "fail");
}

async function list(): Promise<number> {
  const { agents, problems } = await loadAgents(AGENTS_DIR);
  for (const agent of agents) console.log(`${agent.name}  ${agent.description}`);
  if (agents.length === 0) console.log("No agents yet.");
  for (const problem of problems) console.error(`Skipped ${problem}`);
  return problems.length > 0 ? 1 : 0;
}

/** Opens the interactive screen. Returns false if it cannot continue. */
async function start(): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.error("This needs an interactive terminal. See `agents --help`.");
    return false;
  }
  p.intro("claude-agents-cli");
  const spinner = p.spinner();
  spinner.start("Checking Claude Code");
  const checks = await checkClaude();
  spinner.stop("Checked Claude Code");
  return report(checks.filter((check) => check.level !== "ok"));
}

async function voice(): Promise<number> {
  if (!(await start())) return 1;
  await voiceMenu(new VoiceStore());
  p.outro("Done.");
  return 0;
}

async function menu(): Promise<number> {
  if (!(await start())) return 1;
  const store = new VoiceStore();
  await offerVoiceSetup(store);

  const { agents, problems } = await loadAgents(AGENTS_DIR);
  for (const problem of problems) p.log.warn(`Skipped ${problem}`);
  if (agents.length === 0) {
    p.outro("No agents yet.");
    return 0;
  }

  const name = await p.select({
    message: "Which agent?",
    options: agents.map((a) => ({ value: a.name, label: a.title, hint: a.description })),
  });
  if (p.isCancel(name)) {
    p.cancel("Cancelled.");
    return 0;
  }
  return runAgent(agents.find((agent) => agent.name === name)!, store);
}

async function main(): Promise<number> {
  let command: string | undefined;
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { help: { type: "boolean", short: "h" } },
    });
    if (values.help) {
      console.log(HELP);
      return 0;
    }
    if (positionals.length > 1) throw new Error("Too many arguments.");
    command = positionals[0];
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${HELP}`);
    return 2;
  }

  switch (command) {
    case undefined:
      return menu();
    case "list":
      return list();
    case "voice":
      return voice();
    case "doctor":
      return report(await checkClaude()) ? 0 : 1;
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

process.exitCode = await main();
