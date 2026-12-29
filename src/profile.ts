// "standard" preserves each environment's original tools. The interactive
// session has approved writes and Bash, while Harbor has only container Bash.
export const settings = {
  baseline: { tools: "standard", prompt: "standard", preload: false },
  tools: { tools: "project", prompt: "standard", preload: false },
  context: { tools: "project", prompt: "standard", preload: true },
  verify: { tools: "project", prompt: "verify", preload: false },
  focused: { tools: "project", prompt: "focused", preload: true },
  direct: { tools: "bash", prompt: "focused", preload: true },
  contract: { tools: "bash", prompt: "contract", preload: false },
  "contract-tools": { tools: "project", prompt: "contract", preload: false },
  review: { tools: "bash", prompt: "standard", preload: false },
  incremental: { tools: "standard", prompt: "incremental", preload: false },
  bounded: { tools: "standard", prompt: "careful", preload: false },
  elastic: { tools: "standard", prompt: "careful", preload: false },
  careful: { tools: "standard", prompt: "careful", preload: false },
  lean: { tools: "standard", prompt: "lean", preload: false },
  progress: { tools: "standard", prompt: "standard", preload: false },
  consumer: { tools: "standard", prompt: "consumer", preload: false },
  targets: { tools: "standard", prompt: "standard", preload: false },
  crosscheck: { tools: "standard", prompt: "crosscheck", preload: false },
  literal: { tools: "standard", prompt: "literal", preload: false },
  split: { tools: "standard", prompt: "standard", preload: false },
  recover: { tools: "standard", prompt: "standard", preload: false },
} as const;

export type Profile = keyof typeof settings;
export const profiles = Object.keys(settings) as Profile[];

export function recoversCutoff(variant: Profile) {
  const recoverable: Profile[] = ["bounded", "progress", "recover", "split", "targets", "crosscheck", "literal", "consumer", "lean", "careful", "elastic"];
  return recoverable.includes(variant);
}

export const defaultProfile: Profile = "split";

export function profile(value = process.env.HARNESS_PROFILE ?? defaultProfile): Profile {
  const selected = profiles.find((name) => name === value);
  if (!selected) throw new Error("Choose a profile from " + profiles.join(", "));
  return selected;
}
