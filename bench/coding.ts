import { cp, readdir } from "node:fs/promises";
import { exportProjects } from "./export-projects.js";
import { projects } from "./projects/index.js";
import { exportRepositories, repositoryIds } from "./repos/export.js";

// All four suites share Harbor's binary grading protocol. File-only journeys
// have separate checkpoints and should never contribute to this denominator.
async function directories(path: string) {
  return (await readdir(path, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
}

async function taskGroups() {
  return {
    projects: [...projects.map(p => p.name), "warehouse"],
    terminal: await directories("bench/tasks"),
    hard: await directories("bench/hard"),
    repos: await repositoryIds(),
  };
}

function selection(groups: Awaited<ReturnType<typeof taskGroups>>, selected?: string[]) {
  const ids = Object.values(groups).flat();
  if (new Set(ids).size !== ids.length) throw new Error("Duplicate local task name.");
  for (const name of selected ?? []) {
    if (!ids.includes(name)) throw new Error("Unknown coding task: " + name);
  }
  return selected?.length ? selected : ids;
}

export async function codingIds(selected?: string[]) {
  return selection(await taskGroups(), selected);
}

export async function exportCoding(target: string, selected?: string[]) {
  const groups = await taskGroups();
  const wanted = new Set(selection(groups, selected));
  if (groups.projects.some(id => wanted.has(id))) await exportProjects(target);
  // Preserve the original directory layout and checksums. Harbor's include
  // filter selects individual tasks inside the generated projects group.
  for (const [root, tasks] of [["bench/tasks", groups.terminal], ["bench/hard", groups.hard]] as const) {
    for (const id of tasks) {
      if (wanted.has(id)) await cp(root + "/" + id, target + "/" + id, { recursive: true });
    }
  }
  const repos = groups.repos.filter(id => wanted.has(id));
  if (repos.length) await exportRepositories(target, repos);
}
