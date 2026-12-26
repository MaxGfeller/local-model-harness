import { lstatSync, realpathSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { createFsTools, NodeFsProvider } from "@openharness/core";
import { tool } from "ai";
import { z } from "zod";

/**
 * OpenHarness resolves paths through the provider before each operation.
 * Check existing parents too, since a new file can sit below a symlink.
 */
class Workspace extends NodeFsProvider {
  override resolvePath(filePath: string): string {
    const root = super.resolvePath(".");
    const target = super.resolvePath(filePath);
    const local = relative(root, target);
    const parts = local.split(sep);
    if (isAbsolute(local) || parts[0] === "..") {
      throw new Error("Path is outside the workspace.");
    }

    let current = root;
    for (const part of parts) {
      if (part.toLowerCase() === ".git") {
        throw new Error("Git metadata is off limits.");
      }
      if (/^\.env(?:\.|$)/i.test(part)) {
        throw new Error("Environment files are off limits.");
      }
      current = join(current, part);
      const entry = lstatSync(current, { throwIfNoEntry: false });
      if (!entry) continue;
      if (!entry.isDirectory() && (!entry.isFile() || entry.nlink > 1)) {
        throw new Error("Only regular files and directories are supported. Links are disabled.");
      }
    }
    return target;
  }
}

export function createWorkspaceTools(directory: string) {
  const fs = new Workspace({ cwd: realpathSync(directory) });
  const { readFile, writeFile, editFile: edit, listFiles } = createFsTools(fs);

  // OpenHarness 0.7 passes replacements to String.replace. Escape dollar signs
  // so code containing $& or $$ is written exactly as shown in the preview.
  const editFile: typeof edit = {
    ...edit,
    execute(input, options) {
      if (!input.oldString) throw new Error("Specify the exact text to replace.");
      const newString = input.newString.replaceAll("$", () => "$$");
      return edit.execute!({ ...input, newString }, options);
    },
  };

  // Keep recursive deletion out of both the model's schema and the implementation.
  const deleteFile = tool({
    description: "Delete a single file in the workspace.",
    inputSchema: z.object({ filePath: z.string().min(1) }),
    execute: async ({ filePath }) => {
      const path = fs.resolvePath(filePath);
      await unlink(path);
      return { deleted: path };
    },
  });

  return { readFile, writeFile, editFile, deleteFile, listFiles };
}
