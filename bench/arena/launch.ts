import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import type { Profile } from "../../src/profile.js";
import { taskName } from "./tasks.js";
import { gateway, maxCalls, model, cap } from "./gateway.js";

export const agents = {
  local: "bench.harbor_agent:LocalHarness",
  pi: "bench.arena.installed:CachedPi@1.12.0",
  opencode: "bench.arena.installed:CachedOpenCode@1.19.6",
  mini: "bench.arena.installed:CachedMini@3.1.0",
  terminus: "terminus-2",
};
export type Arm = keyof typeof agents;

export async function launch(arm: Arm, task: string, dir: string, job: string, variant: Profile = "recover") {
  taskName(task);
  mkdirSync(dir, { recursive: true });
  const trace = join(dir, job + ".jsonl");
  const proxy = await gateway(
    call => appendFileSync(trace, JSON.stringify(call) + "\n"),
    { elastic: arm === "local" && variant === "elastic" },
  );
  const inside = arm !== "local" && arm !== "terminus";
  const base = proxy.url(inside);
  const [agent, version] = agents[arm].split("@");
  // OpenCode reserves the "openai" provider for the Responses API.
  const provider = arm === "local" ? "openrouter" : arm === "opencode" ? "arena" : "openai";
  const args = [
    "run", "--no-project", "--python", "3.13", "--with", "harbor==0.31.0",
    "harbor", "run", "-d", "terminal-bench@2.0", "-i", task,
    "-e", "docker", "-n", "1", "-k", "1", "--max-retries", "0",
    "-o", dir, "--job-name", job, "-a", agent!,
    ...(version ? ["--ak", "version=" + version] : []),
    "-m", provider + "/" + model,
  ];
  if (arm !== "local") {
    args.push("--base-url", base, "--api-key-name", "OPENAI_API_KEY",
      "--api-format", "openai_chat_completions");
  }
  if (arm === "pi" || arm === "terminus") args.push("--ak", "max_turns=" + maxCalls);
  if (arm === "pi") args.push("--ak", "max_output_tokens=" + cap, "--ak", "context_window=1048576");
  if (arm === "mini") args.push("--ak", "config_file=bench/arena/mini.yaml");
  // Snapshotting a disposable checkout can copy gigabytes into the overlay.
  if (arm === "opencode") args.push("--ak", 'opencode_config={"snapshot":false}');
  const log = join(dir, job + ".log");
  try {
    // Pass only a short-lived per-trial key, including to installed agents.
    const child = spawn("uv", args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
        LANG: "en_US.UTF-8", PYTHONDONTWRITEBYTECODE: "1", PYTHONPATH: process.cwd(),
        OPENAI_API_KEY: proxy.token, OPENROUTER_API_KEY: proxy.token,
        HARNESS_ARENA_TRACE: arm === "local" ? join(dir, job + ".events") : undefined,
        HARNESS_ARENA_URL: base, HARNESS_ARENA_TOKEN: proxy.token, HARNESS_PROVIDER: "openrouter", HARNESS_MODEL: model,
        HARNESS_MAX_STEPS: String(maxCalls), HARNESS_MAX_OUTPUT_TOKENS: String(cap),
        HARNESS_ROUTE: "inworld", HARNESS_PROFILE: variant, HARNESS_TOOL_OUTPUT: "standard",
      },
    });
    for (const stream of [child.stderr, child.stdout]) {
      stream.on("data", data => appendFileSync(log, String(data).replaceAll(proxy.token, "[trial]")));
    }
    const [code] = await once(child, "close");
    return code;
  } finally {
    proxy.close();
  }
}
