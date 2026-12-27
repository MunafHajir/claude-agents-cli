import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface AgentInput {
  id: string;
  label: string;
  /** "text" is typed as is; "content" may be typed or given as a file path. */
  type: "text" | "content";
  required: boolean;
  default?: string;
}

export interface Agent {
  name: string;
  title: string;
  description: string;
  inputs: AgentInput[];
  dir: string;
}

export interface Registry {
  agents: Agent[];
  /** One message per folder whose agent.json is missing or invalid. */
  problems: string[];
}

function text(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`"${field}" must be a non-empty string`);
  }
  return value;
}

export function parseAgent(json: string, folder: string, dir: string): Agent {
  const raw = JSON.parse(json);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("must contain a JSON object");
  }
  const name = text(raw.name, "name");
  if (name !== folder) throw new Error(`"name" must match the folder name "${folder}"`);
  if (!Array.isArray(raw.inputs)) throw new Error('"inputs" must be a list');

  const seen = new Set<string>();
  const inputs = raw.inputs.map((item: any, i: number): AgentInput => {
    const at = `inputs[${i}]`;
    const id = text(item?.id, `${at}.id`);
    if (seen.has(id)) throw new Error(`"${at}.id" repeats "${id}"`);
    seen.add(id);
    if (item.type !== "text" && item.type !== "content") {
      throw new Error(`"${at}.type" must be "text" or "content"`);
    }
    const input: AgentInput = {
      id,
      label: text(item.label, `${at}.label`),
      type: item.type,
      required: item.required === true,
    };
    if (item.default !== undefined) input.default = text(item.default, `${at}.default`);
    return input;
  });

  return {
    name,
    title: text(raw.title, "title"),
    description: text(raw.description, "description"),
    inputs,
    dir,
  };
}

/** Every folder in agentsDir is an agent. A broken one is reported, not fatal. */
export async function loadAgents(agentsDir: string): Promise<Registry> {
  const registry: Registry = { agents: [], problems: [] };
  const entries = await readdir(agentsDir, { withFileTypes: true });
  for (const entry of entries.filter((e) => e.isDirectory() && !e.name.startsWith("."))) {
    const dir = join(agentsDir, entry.name);
    try {
      const json = await readFile(join(dir, "agent.json"), "utf8");
      registry.agents.push(parseAgent(json, entry.name, dir));
    } catch (error) {
      registry.problems.push(`${entry.name}/agent.json: ${(error as Error).message}`);
    }
  }
  registry.agents.sort((a, b) => a.title.localeCompare(b.title));
  return registry;
}
