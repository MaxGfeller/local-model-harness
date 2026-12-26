import { isUtf8 } from "node:buffer";
import type { ShellResult } from "@openharness/core";

export type ToolOutput = "standard" | "compact";

export function toolOutput(value = process.env.HARNESS_TOOL_OUTPUT ?? "standard"): ToolOutput {
  if (value === "standard" || value === "compact") return value;
  throw new Error("Expected standard or compact for tool output.");
}

const shellBudget = 4096;
const gap = "\n… output truncated, use a narrower command …\n";

/** Keep the beginning for context and more of the end for test diagnostics.
 * Slice before encoding so a very large command never needs a second full copy. */
function excerpt(text: string, budget: number) {
  if (Buffer.byteLength(text) <= budget) return text;
  const available = budget - Buffer.byteLength(gap);
  const start = Math.floor(available / 3);
  const end = available - start;
  let head = Buffer.from(text.slice(0, start)).subarray(0, start);
  let tail = Buffer.from(text.slice(-end)).subarray(-end);
  // Never manufacture a replacement character at a split UTF-8 code point.
  while (!isUtf8(head)) head = head.subarray(0, -1);
  while (!isUtf8(tail)) tail = tail.subarray(1);
  return head.toString() + gap + tail.toString();
}

/** Split one byte budget between stdout and stderr. A short diagnostic is
 * always kept whole and its unused space goes to the larger stream. */
export function compactShellResult({ exitCode, stdout, stderr }: ShellResult) {
  const half = shellBudget / 2;
  const outBudget = shellBudget - Math.min(half, Buffer.byteLength(stderr));
  const errBudget = shellBudget - Math.min(half, Buffer.byteLength(stdout));
  return {
    exitCode,
    ...(stdout && { stdout: excerpt(stdout, outBudget) }),
    ...(stderr && { stderr: excerpt(stderr, errBudget) }),
  };
}
