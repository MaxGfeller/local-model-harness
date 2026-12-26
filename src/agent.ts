import { Agent, Session, type ApproveFn } from "@openharness/core";
import { createModel } from "./model.js";
import { createWorkspaceTools } from "./workspace.js";

const systemPrompt = `You are a coding assistant working in the user's local project.
Use relative paths. List files to orient yourself and read files before changing them.
Prefer small exact edits. Line numbers in readFile results are not part of the file.
Only delete files when explicitly asked. If a change is denied, respect that choice.
Check tool results before claiming success. You cannot run commands or tests.
Keep replies concise and summarize what changed.`;

/** One in-memory conversation. OpenHarness owns tool execution and follow-up steps. */
export function createSession(directory: string, model: string, confirmChange: ApproveFn) {
  const agent = new Agent({
    name: "local",
    model: createModel(model),
    systemPrompt,
    tools: createWorkspaceTools(directory),
    maxSteps: 20,
    // The CLI may be launched from a different project than the selected workspace.
    instructions: false,
    approve: (call) =>
      call.toolName === "readFile" || call.toolName === "listFiles" || confirmChange(call),
  });

  return new Session({ agent });
}
