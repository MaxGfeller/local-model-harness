import { lstatSync, realpathSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { createFsTools, NodeFsProvider } from "@openharness/core";
import { tool } from "ai";
import { z } from "zod";
import { nestedRules } from "./discovery.js";
import { toolOutput } from "./tool-output.js";

/**
 * OpenHarness resolves paths through the provider before each operation.
 * Check existing parents too, since a new file can sit below a symlink.
 */
class Workspace extends NodeFsProvider {
  // Both writeFile and editFile go through here. Check the saved text even
  // for tiny changes that won't get a separate model review.
  override async writeFile(filePath: string, content: string) {
    await super.writeFile(filePath, content);
    if (await readFile(this.resolvePath(filePath), "utf8") !== content) {
      throw new Error("The saved file did not match the requested content. Inspect it before retrying.");
    }
  }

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

export function createWorkspaceTools(directory: string, mode = toolOutput(), scoped = false) {
  const fs = new Workspace({ cwd: realpathSync(directory) });
  const compact = mode === "compact";
  // Allow one full OpenHarness line (2,000 characters, even in UTF-8) so
  // pagination always advances. The provider adds line numbers separately.
  const tools = createFsTools(fs, compact ? { maxOutputBytes: 6144 } : undefined);
  const { writeFile, editFile: edit } = tools;

  // OpenHarness treats maxLines as a default. Clamp explicit requests too,
  // keeping its original one-based offsets and continuation instructions.
  const readFile: typeof tools.readFile = {
    ...tools.readFile,
    async execute(input, options) {
      const page = compact ? { ...input, limit: Math.min(input.limit ?? 120, 120) } : input;
      const result = await tools.readFile.execute!(page, options);
      if (Symbol.asyncIterator in result) throw new Error("Expected a single file tool result.");
      const instructions = scoped && nestedRules(fs.resolvePath("."), dirname(fs.resolvePath(input.filePath)));
      return instructions ? { ...result, instructions } : result;
    },
  };

  const listFiles: typeof tools.listFiles = {
    ...tools.listFiles,
    async execute(input, options) {
      const page = compact ? { ...input, limit: Math.min(input.limit ?? 48, 48) } : input;
      const result = await tools.listFiles.execute!(page, options);
      if (Symbol.asyncIterator in result) throw new Error("Expected a single file tool result.");
      const instructions = scoped && nestedRules(fs.resolvePath("."), fs.resolvePath(input.dirPath ?? "."));
      return instructions ? { ...result, instructions } : result;
    },
  };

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

// Search and automatic context must use the same path checks as readFile.
// Skip hidden files and large dependency trees before opening any content.
export function workspaceSource(directory: string) {
  const fs = new Workspace({ cwd: realpathSync(directory), maxFileSize: 512 * 1024 });
  return {
    async files(signal?: AbortSignal, root = ".") {
      const queue = [root];
      const paths: string[] = [];
      for (let i = 0; i < queue.length && i < 500; i++) {
        signal?.throwIfAborted();
        const dir = queue[i]!;
        const entries = await fs.readdir(dir);
        for (const entry of entries) {
          if (entry.name.startsWith(".") || ["node_modules", "dist", "build"].includes(entry.name)) continue;
          const file = join(dir, entry.name);
          if (entry.isDirectory && queue.length < 500) queue.push(file);
          if (entry.isFile) paths.push(file);
          if (paths.length >= 2000) return paths;
        }
      }
      return paths;
    },
    read: (file: string) => fs.readFile(file),
  };
}

export function searchTool(directory: string) {
  const source = workspaceSource(directory);
  return tool({
    description: "Search up to 2000 project files for literal text. Narrow dirPath for large projects.",
    inputSchema: z.object({
      query: z.string().min(1),
      dirPath: z.string().default("."),
      offset: z.number().int().positive().default(1),
    }),
    execute: async ({ query, dirPath, offset }, { abortSignal }) => {
      if (/[\n\r\0]/.test(query)) throw new Error("Search for one line of literal text.");
      const matches: string[] = [];
      let count = 0;
      for (const file of await source.files(abortSignal, dirPath)) {
        abortSignal?.throwIfAborted();
        // An unreadable, linked or oversized file cannot contribute results.
        const text = await source.read(file).catch(() => "");
        if (text.includes("\0") || !text.includes(query)) continue;
        const lines = text.split("\n");
        for (const [i, line] of lines.entries()) {
          const index = line.indexOf(query);
          if (index < 0 || ++count < offset) continue;
          if (matches.length === 40) return { matches, nextOffset: count };
          matches.push(file + ":" + (i + 1) + ": " + line.slice(Math.max(0, index - 120), index + 180));
        }
      }
      return { matches };
    },
  });
}
