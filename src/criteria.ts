import { tool } from "ai";
import { z } from "zod";
import { bashTool, commandSchema, type RunCommand } from "./bash.js";

// This tool has no workspace access. Its validated output becomes part of the
// current turn's state, so a later review need not reconstruct the plan from prose.
const criteria = z.array(z.string().trim().min(1).max(160)).min(1).max(8);

export function planTool() {
  return tool({
    description: "Record up to eight concise, observable acceptance criteria from the user's request. A new list replaces the old one.",
    inputSchema: z.object({ criteria }),
    execute: async ({ criteria }) => ({ criteria }),
  });
}

// Coverage is a claim by the model. The harness observes the exit status
// itself, but cannot infer the meaning of an arbitrary test from that status.
export function coverageTool(run: RunCommand) {
  const shell = bashTool(run);
  return tool({
    description: "Run a test only, without editing. List the 1-based criteria it asserts. Exit nonzero on failure.",
    inputSchema: commandSchema.extend({
      covers: z.array(z.number().int().min(1).max(8)).min(1).max(8),
    }),
    execute: async ({ covers, ...args }, options) => {
      const result = await shell.execute!(args, options);
      return { ...result, covers };
    },
  });
}

/** A plan is a working interpretation of the request, never proof of success. */
export class Criteria {
  private items: string[] = [];
  private covered = new Set<number>();

  invalidate() { this.covered.clear(); }

  record(output: unknown) {
    const result = z.object({ exitCode: z.literal(0), covers: z.array(z.number().int()) }).safeParse(output);
    // After a failed probe, require fresh checks. Forged or stale indices
    // cannot count toward a different criterion.
    if (!result.success) return this.invalidate();
    for (const id of result.data.covers) {
      if (id > 0 && id <= this.count) this.covered.add(id);
    }
  }

  get checked() { return this.covered.size; }
  get complete() { return this.count > 0 && this.checked === this.count; }


  replace(output: unknown) {
    const parsed = z.object({ criteria }).safeParse(output);
    if (!parsed.success) return;
    this.items = parsed.data.criteria;
    this.invalidate();
  }

  get count() { return this.items.length; }

  reminder(missingOnly = false) {
    if (!this.items.length) return "";
    const items = this.items.flatMap((item, i) =>
      missingOnly && this.covered.has(i + 1) ? [] : [(i + 1) + ". " + JSON.stringify(item)]);
    if (missingOnly) return "\nCriteria without a current passing check. Verify against the original request.\n" + items.join("\n");
    return "\nCompare your proposed criteria with the original request. The request takes precedence.\n" +
      items.join("\n");
  }
}
