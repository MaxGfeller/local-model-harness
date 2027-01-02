import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { createSkillTool, type SkillInfo } from "@openharness/core";
import type { ToolSet } from "ai";
import { parse } from "yaml";

// ACP can serve multiple unrelated projects from one process. Never chdir or
// search the launch directory. A standalone workspace is its own project.
export function locations(directory: string) {
  const home = homedir();
  const cwd = realpathSync(directory);
  const project = [cwd];
  for (let dir = cwd; !existsSync(join(dir, ".git")); ) {
    if (dir === home || dirname(dir) === dir) {
      project.splice(0, project.length - 1);
      break;
    }
    dir = dirname(dir);
    project.unshift(dir);
  }
  return {
    home, cwd, project,
    codex: process.env.CODEX_HOME || join(home, ".codex"),
    claude: process.env.CLAUDE_CONFIG_DIR || join(home, ".claude"),
    config: process.env.XDG_CONFIG_HOME || join(home, ".config"),
  };
}

export type Locations = ReturnType<typeof locations>;

// In particular, a checked-in link must never turn a local credential file
// into project instructions, skill contents, or server configuration.
export function configFile(path: string, global = false) {
  try {
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1 || file.size > 2 * 1024 * 1024) return;
    if (!global && realpathSync(path) !== resolve(path)) return;
    return readFileSync(path, "utf8").trim();
  } catch {
    return;
  }
}

function rules(dir: string, global = false) {
  for (const name of ["AGENTS.override.md", "AGENTS.md", "CLAUDE.md"]) {
    const body = configFile(join(dir, name), global);
    if (body) return `Instructions from ${join(dir, name)}\n${body}`;
  }
}

export function nestedRules(root: string, directory: string) {
  const parts = relative(root, directory).split(sep);
  if (!parts[0] || parts[0] === "..") return;
  let dir = root;
  return parts.map(part => rules(dir = join(dir, part))).filter(Boolean).join("\n\n");
}

// Accept standard YAML descriptions (including quoted and folded values).
// OpenHarness's skill tool publishes only the catalog until a skill is used.
function skillAt(path: string, global: boolean): SkillInfo | undefined {
  const raw = configFile(path, global);
  const match = raw && /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(raw);
  if (!match) return;
  try {
    const { name, description } = parse(match[1]!, { maxAliasCount: 0, logLevel: "silent" });
    if (typeof name !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name) ||
        typeof description !== "string" || !description.trim()) return;
    return { name, description: description.trim(), location: path, content: raw.slice(match[0].length).trim() };
  } catch {
    return;
  }
}

function scanSkills(directory: string, global: boolean, found: Map<string, SkillInfo>, visited = new Set<string>()) {
  try {
    const dir = realpathSync(directory);
    if ((!global && dir !== resolve(directory)) || visited.has(dir)) return;
    visited.add(dir);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory() || (global && entry.isSymbolicLink())) scanSkills(path, global, found, visited);
      if (entry.name !== "SKILL.md") continue;
      const skill = skillAt(path, global);
      if (skill) found.set(skill.name, skill);
    }
  } catch {
    // Missing and unreadable skill folders are optional.
  }
}

export function guidance({ home, config, codex, claude, project }: Locations): { context: string; tools: ToolSet } {
  const opencode = join(config, "opencode");
  const skills = new Map<string, SkillInfo>();
  const shared = [".cursor", ".gemini", ".copilot", ".agents"];
  const global = ["/etc/codex", opencode, claude, codex, ...shared.map(dir => join(home, dir))];
  for (const dir of global) scanSkills(join(dir, "skills"), true, skills);
  for (const root of project) {
    for (const dir of [".github", ".opencode", ".claude", ".codex", ...shared]) {
      scanSkills(join(root, dir, "skills"), false, skills);
    }
  }
  const user = rules(codex, true) || rules(join(home, ".agents"), true) ||
    rules(opencode, true) || rules(claude, true) || configFile(join(home, "AGENTS.md"), true);
  const context = [
    "Follow applicable project instructions. More specific directories take precedence. " +
      "Before changing files in a subdirectory, read the file or list that directory for scoped instructions.",
    user, ...project.map(dir => rules(dir)),
    skills.size && "Use the skill tool to load a relevant skill before following it. Honor explicit skill requests such as $skill-name or /skill-name.",
  ].filter(Boolean).join("\n\n");
  return { context, tools: skills.size ? { skill: createSkillTool([...skills.values()]) } : {} };
}
