import { Agent, Session, type ApproveFn } from "@openharness/core";
import type { LanguageModel, ToolSet } from "ai";
import { bashTool, hostBash, type RunCommand } from "./bash.js";
import { createContainerTools } from "./container-tools.js";
import { checkInstructions, verificationTool } from "./verification.js";
import { profile, type Profile } from "./profile.js";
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
  const extras = variant === "contract" || variant === "contract-tools" ? contractInstructions :
    variant === "verify" ? checkInstructions :
    variant === "focused" || variant === "direct" ? focusedInstructions : "";
  return session(
    model,
    {
      ...(variant !== "direct" && variant !== "contract" && variant !== "review" && createWorkspaceTools(directory)),
      ...(hasProjectTools(variant) && { search: searchTool(directory) }),
      bash: bashTool(run),
      ...(variant === "verify" && { verify: verificationTool(run) }),
    },
    (call) => ["readFile", "listFiles", "search"].includes(call.toolName) || confirm(call),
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
export const focusedInstructions = `Source shown in the request is already inspected. Read only missing or changed details.
Act directly without narrating steps. Batch related operations. Keep the implementation small.
Test the requested behavior including edge cases, fix failures, then report the outcome in one sentence.`;

const contractInstructions = [
  "Silently map each requirement to a check. Preserve working behavior.",
  "For constrained inputs, accept only the specified grammar. Validate the entire input before converting values.",
  "Batch work. Run assertions covering normal, boundary, malformed and interacting cases where applicable.",
  "Check the final artifacts against every explicit constraint. Report changes and test outcome in one sentence.",
].join(" ");

function hasProjectTools(variant: Profile) {
  return variant !== "baseline" && variant !== "recover" && variant !== "direct" && variant !== "contract" && variant !== "review";
}

function terminalInstructions(variant: Profile) {
  if (variant === "contract" || variant === "contract-tools") {
    return "Complete the task in the isolated terminal environment.\n" + contractInstructions;
  }
  if (variant === "baseline" || variant === "recover" || variant === "review") {
    return "You are in an isolated terminal environment. Use Bash to inspect, edit, build and test the project. Complete the task in the environment and verify the result.";
  }
  if (variant === "focused" || variant === "direct") {
    return "Complete the task in the isolated terminal environment.\n" + focusedInstructions;
  }
  return "You are in an isolated terminal environment. Use file tools to inspect and change code, Bash to build and test. Complete the task in the environment and verify the result." +
    (variant === "verify" ? "\n" + checkInstructions : "");
}

/** Harbor executes every action remotely. Never register host file tools here. */
export function createTerminalSession(
  model: LanguageModel,
  execute: RunCommand,
  maxSteps = stepLimit(),
  variant = profile(),
) {
  return session(
    model,
    {
      ...(hasProjectTools(variant) && createContainerTools(execute)),
      bash: bashTool(execute),
      ...(variant === "verify" && { verify: verificationTool(execute) }),
    },
    () => true,
    maxSteps,
    terminalInstructions(variant),
  );
}
