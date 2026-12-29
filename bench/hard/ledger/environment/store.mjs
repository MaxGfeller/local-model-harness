// Legacy in-memory desk, only one deposit per request.
export function apply(dir, command) {
  const deposit = command.ops?.[0];
  return {
    rev: deposit ? 1 : 0, at: command.at ?? 0, holds: [],
    rows: deposit ? [[deposit.to, deposit.n, deposit.n]] : [],
  };
}
