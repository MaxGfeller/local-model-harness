import { tool } from "ai";
import { z } from "zod";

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

/** A plan is a working interpretation of the request, never proof of success. */
export class Criteria {
  private items: string[] = [];

  replace(output: unknown) {
    const parsed = z.object({ criteria }).safeParse(output);
    if (parsed.success) this.items = parsed.data.criteria;
  }

  get count() { return this.items.length; }

  reminder() {
    if (!this.items.length) return "";
    return "\nCompare your proposed criteria with the original request. The request takes precedence.\n" +
      this.items.map((item, i) => (i + 1) + ". " + JSON.stringify(item)).join("\n");
  }
}
