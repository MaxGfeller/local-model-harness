import { constants } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { comparePolicies, type ReviewTrace } from "./review-classifier.js";

// A completed prediction is diagnostic only. Never persist raw evidence,
// model error messages, workspace names or a link to the ACP conversation.
export async function recordShadow(trace: ReviewTrace, prompt: string, substantial: boolean,
  directory = join(homedir(), ".local-model-harness"), compare = comparePolicies) {
  const at = new Date().toISOString();
  const result = await compare(trace, prompt, substantial).catch(() => ({
    heuristic: substantial ? 2 : 0, unavailable: true,
  }));
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = await open(join(directory, "review-shadow.jsonl"),
    constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
  try {
    await file.appendFile(JSON.stringify({ at, ...result }) + "\n");
  } finally {
    await file.close();
  }
}
