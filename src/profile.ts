export const profiles = ["baseline", "tools", "context", "verify", "focused", "direct"] as const;
export type Profile = (typeof profiles)[number];

export function profile(value = process.env.HARNESS_PROFILE ?? "baseline"): Profile {
  const selected = profiles.find((name) => name === value);
  if (!selected) throw new Error("Choose a profile from " + profiles.join(", "));
  return selected;
}
