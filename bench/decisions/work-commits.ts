import { execFileSync } from "node:child_process";
import type { WorkKind } from "../../src/review-classifier.js";
import type { Action } from "./work-fixtures.js";

// Labels fixed before scoring. These are approximations of tool calls from
// committed patches. A commit subject is often more explicit than a real prompt.
export const commits: [string, WorkKind, string][] = [
  ["369c629", "documentation", "."], ["78feb6c", "documentation", "."],
  ["beaac03", "documentation", "."], ["ccfd7e8", "documentation", "../open-harness"],
  ["34861a2", "documentation", "../open-harness"], ["1a94cbd", "documentation", "../open-harness"],
  ["f1a0933", "mechanical", "../open-harness"], ["de770d5", "mechanical", "../open-harness"],
  ["c45c934", "mechanical", "../open-harness"], ["9db1d36", "mechanical", "../open-harness"],
  ["e6c8312", "localized", "."], ["e20c7b8", "localized", "."],
  ["3f94c4c", "localized", "."], ["3367cb2", "localized", "."],
  ["b4bbd21", "localized", "."], ["5b7798c", "localized", "../open-harness"],
  ["e468401", "substantial", "."], ["1e93e68", "substantial", "."],
  ["2b404ad", "substantial", "../open-harness"], ["38168a4", "substantial", "../open-harness"],
  ["fbce63a", "substantial", "../open-harness"], ["80178c0", "sensitive", "../open-harness"],
  ["9e74d18", "sensitive", "."], ["b39fcbf", "sensitive", "."],
];

export function patch(id: string, cwd: string) {
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 8_000_000 });
  const prompt = git("show", "-s", "--format=%s", id).trim();
  const actions: Action[] = [];
  for (const row of git("diff", "--no-renames", "--name-status", id + "^", id).trim().split("\n")) {
    const [status, filePath] = row.split("\t");
    if (!filePath) throw new Error("Expected a text file path");
    if (status === "D") actions.push({ toolName: "deleteFile", input: { filePath } });
    else if (status === "A") actions.push({ toolName: "writeFile", input: { filePath, content: git("show", id + ":" + filePath) } });
    else {
      const diff = git("diff", "--no-ext-diff", "--no-textconv", "-U0", id + "^", id, "--", filePath);
      for (const hunk of diff.split(/^@@ .*?@@.*\n/m).slice(1)) {
        const text = (prefix: string) => hunk.split("\n").filter(l => l.startsWith(prefix)).map(l => l.slice(1)).join("\n");
        actions.push({ toolName: "editFile", input: { filePath, oldString: text("-"), newString: text("+") } });
      }
    }
  }
  if (!actions.length) throw new Error("Expected a non-empty patch");
  return { prompt, actions };
}
