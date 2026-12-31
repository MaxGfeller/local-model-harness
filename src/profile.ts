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
  checked: { tools: "standard", prompt: "adaptive", preload: false },
  tracked: { tools: "standard", prompt: "adaptive", preload: false },
  adaptive: { tools: "standard", prompt: "adaptive", preload: false },
  downstream: { tools: "standard", prompt: "matrix", preload: false },
  matrix: { tools: "standard", prompt: "matrix", preload: false },
  audit: { tools: "standard", prompt: "standard", preload: false },
  thorough: { tools: "standard", prompt: "precision", preload: false },
  precision: { tools: "standard", prompt: "precision", preload: false },
  split: { tools: "standard", prompt: "standard", preload: false },
  recover: { tools: "standard", prompt: "standard", preload: false },
} as const;

export type Profile = keyof typeof settings;
export const profiles = Object.keys(settings) as Profile[];

export function auditsChanges(variant: Profile) {
  return variant === "checked" || variant === "tracked" || variant === "adaptive" || variant === "audit" || variant === "thorough" || variant === "downstream";
}

export function splitsWrites(variant: Profile) {
  const singlePass: Profile[] = ["split", "precision", "matrix"];
  return singlePass.includes(variant) || auditsChanges(variant);
}

export function recoversCutoff(variant: Profile) {
  const recoverable: Profile[] = ["bounded", "progress", "recover", "targets", "crosscheck", "literal", "consumer", "lean", "careful", "elastic"];
  return splitsWrites(variant) || recoverable.includes(variant);
}

export const defaultProfile: Profile = "split";

export function profile(value = process.env.HARNESS_PROFILE ?? defaultProfile): Profile {
  const selected = profiles.find((name) => name === value);
  if (!selected) throw new Error("Choose a profile from " + profiles.join(", "));
  return selected;
}

// File fixtures cannot honor profiles that require a shell or project retrieval.
const fixtureProfiles = ["baseline", "split", "adaptive"] as const;
export type FixtureProfile = typeof fixtureProfiles[number];

export function fixtureProfile(value = "baseline"): FixtureProfile {
  const selected = fixtureProfiles.find(name => name === value);
  if (!selected) throw new Error("File-only profiles: " + fixtureProfiles.join(", "));
  return selected;
}
