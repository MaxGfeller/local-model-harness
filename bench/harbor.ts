import { execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp } from "node:fs/promises";
import { exportCoding } from "./coding.js";
import { exportProjects } from "./export-projects.js";
import { exportRepositories } from "./repos/export.js";
import { profile } from "../src/profile.js";
import { toolOutput } from "../src/tool-output.js";
import { stepLimit } from "../src/agent.js";
import { defaultModel, parseProvider, openRouterKey, outputLimit } from "../src/model.js";

export const datasets = new Map([
  ["projects", "projects"],
  ["coding", "coding"],
  ["terminal", "bench/tasks"],
  ["hard", "bench/hard"],
  ["repos", "repos"],
  ["terminal-bench", "terminal-bench@2.0"],
  ["swebench", "swebench-verified@1.0"],
  ["swebench-pro", "swebenchpro@1.0"],
  ["swebench-multilingual", "swebench_multilingual@1.0"],
  ["aider", "aider-polyglot@1.0"],
]);

interface Options {
  provider: string;
  workers?: string;
  profile?: string;
  model?: string;
  route?: string;
  task?: string[];
  "max-steps"?: string;
  "max-output-tokens"?: string;
  "tool-output"?: string;
  oracle?: boolean;
  compare?: string;
  resume?: string;
  timeout?: string;
}

interface LocalStudy {
  root: string;
  name: string;
  policy: string;
  source?: string;
}

export async function runHarbor(dataset: string, options: Options, samples: number, study?: LocalStudy) {
  if (study && ((dataset !== "projects" && dataset !== "bench/hard") || samples !== 1 || options.oracle || options.task)) {
    throw new Error("Paired reviews require one run of each local task.");
  }
  if (options.compare || options.resume || options.timeout) {
    throw new Error("Harbor uses native job reports and task timeouts. See bench/README.md.");
  }
  const provider = parseProvider(options.provider);
  // Catch a missing key before Harbor downloads images or schedules hundreds
  // of trials. The worker reads the key separately for inference.
  if (provider === "openrouter" && !options.oracle) openRouterKey();
  if (provider !== "openrouter" && options["max-output-tokens"] !== undefined)
    throw new Error("--max-output-tokens applies to OpenRouter only.");
  const name = options.model || defaultModel(provider);
  const route =
    provider === "openrouter" ? (options.route ?? (options.model ? "" : "inworld")) : "";
  const variant = profile(options.profile);
  const mode = toolOutput(options["tool-output"]);
  const maxSteps = stepLimit(options["max-steps"]);
  const revision = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const includesRepositories = dataset === "repos" || dataset === "coding";
  const local = includesRepositories || dataset === "bench/tasks" || dataset === "projects" || dataset === "bench/hard";
  if (includesRepositories) {
    await mkdir("bench-results", { recursive: true });
    const prepare = dataset === "coding" ? exportCoding : exportRepositories;
    dataset = await mkdtemp(dataset === "coding" ? "bench-results/coding-" : "bench-results/repositories-");
    await prepare(dataset, options.task);
  }
  if (dataset === "projects") {
    await mkdir("bench-results", { recursive: true });
    const parent = await mkdtemp("bench-results/export-");
    dataset = parent + "/projects";
    await exportProjects(dataset);
    if (study) await cp("bench/tasks", dataset, { recursive: true });
  }
  const args = [
    "run",
    "--no-project",
    "--python",
    "3.13",
    "--with",
    "harbor==0.31.0",
    "harbor",
    "run",
    local ? "-p" : "-d",
    dataset,
    "-e",
    "docker",
    "-n",
    study ? "4" : options.workers ?? "1",
    ...(study || includesRepositories ? ["--max-retries", "0"] : []),
    "-k",
    String(samples),
    "-o",
    study?.root ?? "bench-results/harbor",
    "--job-name",
    study?.name ?? revision + "-" + Date.now(),
    ...(options.oracle
      ? ["-a", "oracle"]
      : ["-a", "bench.harbor_agent:LocalHarness", "-m", provider + "/" + name]),
    ...(options.task ?? []).flatMap((task) => ["-i", task]),
  ];
  const child = spawn("uv", args, {
    stdio: "inherit",
    env: {
      ...process.env,
      HARNESS_LOCAL_STUDY: study?.policy,
      HARNESS_LOCAL_SOURCE: study?.source,
      HARNESS_LOCAL_TRACE: study || includesRepositories ? "1" : undefined,
      PYTHONPATH: process.cwd(),
      PYTHONDONTWRITEBYTECODE: "1",
      HARNESS_PROFILE: variant,
      HARNESS_TOOL_OUTPUT: mode,
      HARNESS_PROVIDER: provider,
      HARNESS_MODEL: name,
      HARNESS_ROUTE: route,
      HARNESS_MAX_STEPS: String(maxSteps),
      HARNESS_MAX_OUTPUT_TOKENS:
        provider === "openrouter" ? String(outputLimit(options["max-output-tokens"])) : undefined,
    },
  });
  await new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) => {
      process.exitCode = code ?? 2;
      resolve();
    });
  });
}
