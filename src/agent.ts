import { Agent, Session, type ApproveFn } from "@openharness/core";
import type { LanguageModel, ToolSet } from "ai";
import { coverageTool, planTool } from "./criteria.js";
import { bashTool, hostBash, type RunCommand } from "./bash.js";
import { createContainerTools } from "./container-tools.js";
import { checkInstructions, verificationTool } from "./verification.js";
import { profile, settings, type Profile } from "./profile.js";
import { toolOutput } from "./tool-output.js";
import { createWorkspaceTools, searchTool } from "./workspace.js";

export function stepLimit(value = process.env.HARNESS_MAX_STEPS ?? "500") {
  const limit = Number(value);
  if (!Number.isSafeInteger(limit) || limit < 1)
    throw new Error("Expected a positive integer for max steps.");
  return limit;
}

const instructions = `You are a coding assistant. Inspect relevant code before changing it.
Prefer small exact edits. Line numbers in readFile results are not part of the file.
Only delete files when explicitly asked. If a change is denied, respect that choice.
Check tool results before claiming success. Keep replies concise and summarize what changed.`;

function session(
  model: LanguageModel,
  tools: ToolSet,
  approve: ApproveFn,
  maxSteps: number,
  context: string,
) {
  const agent = new Agent({
    name: "local",
    model,
    tools,
    maxSteps,
    approve,
    systemPrompt: instructions + "\n" + context,
    // Never load project instructions from the launch directory into another workspace.
    instructions: false,
  });
  return new Session({ agent });
}

export function createSession(
  directory: string,
  model: LanguageModel,
  confirm: ApproveFn,
  maxSteps = stepLimit(),
  variant = profile(),
) {
  const run = hostBash(directory);
  const { tools, prompt } = settings[variant];
  const extras = profileInstructions(variant);
  return session(
    model,
    {
      ...(tools !== "bash" && createWorkspaceTools(directory)),
      ...(tools === "project" && { search: searchTool(directory) }),
      bash: bashTool(run, variant === "bounded" ? "bounded" : undefined, variant === "adaptive"),
      ...criteriaTools(variant, run),
      ...(prompt === "verify" && { verify: verificationTool(run) }),
    },
    (call) => ["readFile", "listFiles", "search", "plan"].includes(call.toolName) || confirm(call),
    maxSteps,
    "Work in the selected project. Use Bash for commands and run relevant tests to verify changes." +
      (extras ? "\n" + extras : ""),
  );
}

// The original QuickJS grader auto-approves workspace changes. It must never
// receive a host shell, even if the interactive toolset grows.
export function createFixtureSession(
  directory: string,
  model: LanguageModel,
  maxSteps = stepLimit(),
  mode = toolOutput(),
) {
  return session(
    model,
    createWorkspaceTools(directory, mode),
    () => true,
    maxSteps,
    "Use relative paths. List files to orient yourself. Only file tools are available in this fixture.",
  );
}

// Keep the instructions identical between focused and direct. Only the
// number of available tools changes between these two profiles.
const focusedInstructions = `Source shown in the request is already inspected. Read only missing or changed details.
Act directly without narrating steps. Batch related operations. Keep the implementation small.
Test the requested behavior including edge cases, fix failures, then report the outcome in one sentence.`;

const contractInstructions = [
  "Silently map each requirement to a check. Preserve working behavior.",
  "For constrained inputs, accept only the specified grammar. Validate the entire input before converting values.",
  "Batch work. Run assertions covering normal, boundary, malformed and interacting cases where applicable.",
  "Check the final artifacts against every explicit constraint. Report changes and test outcome in one sentence.",
].join(" ");

const matrixInstructions =
  "Translate the request into a small table of input and expected output pairs before implementing. " +
  "Cover the initial state, partial inputs, transitions and final state. Combine different supported forms with each other. " +
  "Check how the public API handles these cases, including inherited behavior and exact errors. " +
  "Use a comparable standard library API as a reference when appropriate. " +
  "Run assertions using the predicted outputs on the saved patch, then the relevant tests. Keep the response brief.";

const prompts = {
  standard: "",
  adaptive:
    "For implementation tasks, inspect the relevant code and its callers. Before editing, predict concrete " +
    "outcomes for normal use, boundaries and interacting requirements. Make small complete changes, " +
    "preserve unrelated behavior and check the saved result against those predictions.",
  matrix: matrixInstructions,
  precision:
    "Read referenced specifications. Save large changes in small, complete parts. " +
    "Check assumptions at representation boundaries. Treat user-defined names as data, " +
    "including inherited property names. Distinguish byte offsets from character indices. " +
    "Test split input, exact ordering and transitive effects when applicable. " +
    "Run assertions against the saved implementation before finishing.",
  careful:
    "Check saved files against exact format and command requirements, including punctuation. " +
    "Keep temporary test artifacts outside the deliverables. For services and installed software, " +
    "verify the final state as a fresh client with the intended permissions after cleanup.",
  lean:
    "Prefer installed programs and standard libraries. If a dependency is missing, install the smallest " +
    "sufficient package, skip optional dependencies (apt-get --no-install-recommends) and verify it loads. " +
    "Use timeoutMs=300000 for lengthy installs and builds. Probe slow workloads on a small sample first.",
  consumer:
    "For services or installed software, verify the final state from a fresh client's perspective. " +
    "Exercise the requested workflow with the intended permissions and interface, including writes. " +
    "Recheck after cleanup. Report any untested part briefly.",
  crosscheck:
    "Test the most uncertain assumption with an independent calculation, example or invariant. " +
    "Check units, conventions and coverage against the input. If a check crashes or contradicts " +
    "the result, investigate before finishing. Only claim what completed checks establish.",
  literal:
    "For tasks specifying a file format, interface or allowed commands, preserve the exact spelling, " +
    "punctuation, order and delimiters requested, even where equivalent forms work. " +
    "Check the saved artifact against those requirements separately from testing its behavior.",
  incremental:
    "Use short responses. Implement one small part at a time. Save it with one tool call before planning the next. " +
    "Aim for fewer than 50 lines per call. Test the combined result and summarize in one sentence.",
  focused: focusedInstructions,
  contract: contractInstructions,
  verify: checkInstructions,
};

function criteriaTools(variant: Profile, run: RunCommand): ToolSet {
  if (variant === "checked") return { plan: planTool(), verify: coverageTool(run) };
  if (variant === "tracked") return { plan: planTool() };
  return {};
}

function profileInstructions(variant: Profile) {
  const prompt = prompts[settings[variant].prompt];
  if (variant === "adaptive") {
    return prompt + " Read referenced specifications. Preserve the exact meaning of user data across representations " +
      "(names, units, precision and ordering). Check interactions between explicit choices, defaults and inherited state. " +
      "Use short timeouts on small probes before running expensive checks.";
  }
  if (variant !== "tracked" && variant !== "checked") return prompt;
  const planning = " For multi-part requests, use plan before implementing to record the required outcomes. Skip it for simple tasks.";
  const checking = " After your final changes, use verify to run assertions for planned criteria, listing their numbers in covers.";
  return prompt + planning + (variant === "checked" ? checking : "");
}

function terminalInstructions(variant: Profile) {
  const { prompt, tools } = settings[variant];
  if (prompt === "contract" || prompt === "focused") {
    return "Complete the task in the isolated terminal environment.\n" + prompts[prompt];
  }
  if (tools !== "project") {
    const base = "You are in an isolated terminal environment. Use Bash to inspect, edit, build and test the project. Complete the task in the environment and verify the result.";
    const extras = profileInstructions(variant);
    return extras ? base + "\n" + extras : base;
  }
  return "You are in an isolated terminal environment. Use file tools to inspect and change code, Bash to build and test. Complete the task in the environment and verify the result." +
    (prompt === "verify" ? "\n" + checkInstructions : "");
}

/** Harbor executes every action remotely. Never register host file tools here. */
export function createTerminalSession(
  model: LanguageModel,
  execute: RunCommand,
  maxSteps = stepLimit(),
  variant = profile(),
) {
  const { tools, prompt } = settings[variant];
  return session(
    model,
    {
      ...(tools === "project" && createContainerTools(execute)),
      bash: bashTool(execute, variant === "bounded" ? "bounded" : undefined, variant === "adaptive"),
      ...criteriaTools(variant, execute),
      ...(prompt === "verify" && { verify: verificationTool(execute) }),
    },
    () => true,
    maxSteps,
    terminalInstructions(variant),
  );
}
