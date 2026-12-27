import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Arm } from "./launch.js";
import type { Task } from "./tasks.js";

// Freeze the attempt number before waiting for images or worker slots.
// A later worker must compete for the same marker, never invent a retry.
export function planAttempt(arm: Arm, task: Task, index: number, score: number | null | undefined, retry: boolean) {
  if (index && (!retry || score != null)) return [];
  return [{ arm, job: arm + "-" + task + "-" + (index + 1) }];
}

export function claimAttempt(root: string, job: string) {
  try {
    writeFileSync(join(root, job + ".started"), new Date().toISOString(), { flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}
