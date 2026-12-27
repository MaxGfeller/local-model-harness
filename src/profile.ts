export const profiles = ["baseline", "tools", "context", "verify", "focused", "direct", "contract", "contract-tools", "review", "recover"] as const;
export type Profile = (typeof profiles)[number];

export function preloads(variant: Profile) {
  return variant === "context" || variant === "focused" || variant === "direct";
}

export function profile(value = process.env.HARNESS_PROFILE ?? "baseline"): Profile {
  const selected = profiles.find((name) => name === value);
  if (!selected) throw new Error("Choose a profile from " + profiles.join(", "));
  return selected;
}
