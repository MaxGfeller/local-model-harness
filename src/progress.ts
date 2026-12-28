// One bounded, redacted format for historical traces and live judge inputs.
export function excerpt(value: unknown) {
  const text = (typeof value === "string" ? value : JSON.stringify(value)) ?? "";
  const clean = text
    .replace(/\b(?:sk-|ghp_|github_pat_|AKIA)[\w-]{12,}/g, "[redacted]")
    .replace(/(bearer\s+|(?:password|api_key|token)\s*[=:]\s*)[^\s"']+/gi, "$1[redacted]");
  return clean.length <= 12000 ? clean : clean.slice(0, 4000) + "\n…\n" + clean.slice(-8000);
}

export type Observation =
  | { type: "tool.done"; result: string }
  | { type: "tool.error"; error: string };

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

export function describe(action: string, event: Observation) {
  if (event.type === "tool.error") return action + " -> error " + clip(event.error, 66);
  const { exitCode, stdout, stderr } = fields(event.result);
  const outcome = exitCode == null ? event.result : `exit ${exitCode} ${stdout ?? ""} ${stderr ?? ""}`;
  return action + " -> " + clip(outcome, 66);
}

export function actionLabel(tool: string, input: string) {
  const args = fields(input);
  return tool + " " + clip(String(args.command ?? args.path ?? input), 46);
}

export function stepLabel(step: number, detail: string, cutoff = false) {
  const suffix = cutoff ? " response cut off" : "";
  return `${step}. ${clip(detail || "no tool call", 128)}${suffix}`;
}

export function progressState(task: string, steps: string[]) {
  return (task ? "Task: " + task + "\n" : "") + steps.join("\n");
}
