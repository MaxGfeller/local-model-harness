import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface Trial {
  id: string;
  task: string;
  grade: "pass" | "fail" | "unknown";
  output?: number;
  windows: Window[];
}

interface Window {
  step: number;
  state: string;
  remaining?: number;
}

type Event =
  | { type: "tool.start"; id: string; tool: string; args: string }
  | { type: "tool.done"; id: string; result: string }
  | { type: "tool.error"; id: string; error: string }
  | { type: "step.done"; reason: string; usage: { outputTokens: number } };

function clip(text: string, limit: number) {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length <= limit ? s : s.slice(0, limit / 2) + "…" + s.slice(-limit / 2);
}

// Trace redaction and middle truncation can leave partial JSON strings.
function fields(text: string) {
  try {
    return JSON.parse(text) ?? {};
  } catch {
    return {};
  }
}

function describe(action: string, event: Extract<Event, { type: "tool.done" | "tool.error" }>) {
  if (event.type === "tool.error") return action + " -> error " + clip(event.error, 66);
  const { exitCode, stdout, stderr } = fields(event.result);
  const outcome = exitCode == null ? event.result : `exit ${exitCode} ${stdout ?? ""} ${stderr ?? ""}`;
  return action + " -> " + clip(outcome, 66);
}

/** Keep the grader, model identity, token totals and all future events out of the prompt. */
export function windows(task: string, events: Event[], output?: number): Window[] {
  const pending = new Map<string, string>();
  const recent: string[] = [];
  const samples: Window[] = [];
  let spent = 0;
  let step = 0;
  let actions: string[] = [];
  const countsOnly = task === "code-from-image";
  for (const e of events) {
    if (e.type === "tool.start") {
      const args = fields(e.args);
      pending.set(e.id, e.tool + " " + clip(args.command ?? args.path ?? e.args, 46));
    }
    if (e.type === "tool.done" || e.type === "tool.error") {
      actions.push(describe(pending.get(e.id) ?? "tool", e));
      pending.delete(e.id);
    }
    if (e.type !== "step.done") continue;
    step++;
    spent += e.usage.outputTokens;
    const detail = countsOnly ? actions.length + " actions" : actions.join(" | ");
    const cutoff = e.reason === "length" ? " response cut off" : "";
    recent.push(`${step}. ${clip(detail || "no tool call", 128)}${cutoff}`);
    actions = [];
    if (recent.length > 5) recent.shift();
    if (step % 5 === 0) {
      const state = (countsOnly ? "" : "Task: " + task + "\n") + recent.join("\n");
      samples.push({ step, state, remaining: output === undefined ? undefined : output - spent });
    }
  }
  if (output !== undefined && spent > output) throw new Error("Trace exceeds metered output");
  // A terminal decision cannot prevent any subsequent completed step.
  return samples.filter(sample => sample.step < step);
}

// Both checked-in manifests are flat, comma-free fields with a header.
function manifest(name: string) {
  const [header, ...rows] = readFileSync(`bench/experiments/${name}-trials.csv`, "utf8").trim().split(/\r?\n/);
  const keys = header!.split(",");
  return rows.map(line => {
    const values = line.split(",");
    if (values.length !== keys.length) throw new Error("Invalid manifest row: " + line);
    return Object.fromEntries(keys.map((key, i) => [key, values[i]!]));
  });
}

export function history(): Trial[] {
  const trials: Trial[] = [];
  for (const source of ["arena", "budget"]) {
    for (const row of manifest(source)) {
      if (source === "arena" && row.arm !== "local") continue;
      const task = row.task!;
      const root = join("bench-results", source === "arena" ? "arena" : "budgets", row.run!);
      const pattern = source === "arena"
        ? new RegExp(`^local-${task}-[0-9]+\\.events$`)
        : new RegExp(`^${row.policy}-${task}-${row.round}\\.events$`);
      const files = readdirSync(root).filter(name => pattern.test(name));
      if (files.length !== 1) throw new Error(`Expected one trace for ${task} in ${root}`);
      const file = files[0]!;
      const events = readFileSync(join(root, file), "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
      const score = row.score ?? row.reward;
      const graded = Number(row.tests) > 0 && (score === "1" || score === "0");
      const output = row.output ? Number(row.output) : undefined;
      trials.push({
        id: row.run + "/" + file.replace(/\.events$/, ""), task, output,
        grade: graded ? (score === "1" ? "pass" : "fail") : "unknown",
        windows: windows(task, events, output),
      });
    }
  }
  return trials;
}
