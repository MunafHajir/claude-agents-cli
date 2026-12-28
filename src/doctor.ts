import { runClaude, type ClaudeResult } from "./claude.ts";

export interface Check {
  level: "ok" | "warn" | "fail";
  message: string;
}

export type Run = (args: string[]) => Promise<ClaudeResult>;

/**
 * Checks that Claude Code is ready. Only the login state and method are read
 * from its status; account details and credentials are never kept or shown.
 */
export async function checkClaude(
  run: Run = runClaude,
  env: NodeJS.ProcessEnv = process.env,
): Promise<Check[]> {
  const [version, auth] = await Promise.allSettled([
    run(["--version"]),
    run(["auth", "status", "--json"]),
  ]);

  if (version.status === "rejected" || version.value.code !== 0) {
    const missing =
      version.status === "rejected" && (version.reason as NodeJS.ErrnoException)?.code === "ENOENT";
    return [
      {
        level: "fail",
        message: missing
          ? "Claude Code is not installed. Get it from https://claude.com/claude-code"
          : "Claude Code did not start. Run `claude --version` to see why.",
      },
    ];
  }

  const checks: Check[] = [{ level: "ok", message: version.value.stdout.trim() }];
  const status = readAuth(auth);

  if (status === undefined) {
    checks.push({
      level: "warn",
      message: "Could not read your Claude login state. If an agent fails, run `claude` and use /login.",
    });
  } else if (!status.loggedIn) {
    checks.push({ level: "fail", message: "Claude Code is not logged in. Run `claude`, then /login." });
  } else {
    checks.push({ level: "ok", message: "Logged in to Claude Code" });
    if (status.method !== "claude.ai") {
      checks.push({
        level: "warn",
        message: "Browser steps need a paid Claude plan login (`claude`, then /login). Other steps will work.",
      });
    }
  }

  if (env.ANTHROPIC_API_KEY) {
    checks.push({
      level: "warn",
      message: "ANTHROPIC_API_KEY is set, so background steps bill that key, not your Claude plan.",
    });
  }
  return checks;
}

function readAuth(
  result: PromiseSettledResult<ClaudeResult>,
): { loggedIn: boolean; method: unknown } | undefined {
  if (result.status === "rejected") return undefined;
  try {
    // The exit code is ignored: it is non-zero when logged out, with JSON still printed.
    const data = JSON.parse(result.value.stdout);
    if (typeof data.loggedIn !== "boolean") return undefined;
    return { loggedIn: data.loggedIn, method: data.authMethod };
  } catch {
    return undefined;
  }
}
