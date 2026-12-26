import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { marathon, marathonSolution } from "./marathon.js";
import { projects } from "./projects/index.js";
import { tasksFor, type Task, type Files } from "./scenario.js";

// A whole journey becomes one unassisted terminal assignment. The initial
// image gets only the starter files. Harbor injects tests after the attempt.
async function exportTask(root: string, name: string, task: Task, solution: Files) {
  const dir = join(root, name);
  await cp("bench/project-template", dir, { recursive: true });
  const prompts = task.turns.map((turn, index) => index + 1 + ". " + turn.prompt);
  const instruction = [
    "Finish the project in /app. Keep the synchronous run(input) API exported from index.js. Use only built-in Node.js modules. Test your implementation in the terminal.",
    ...prompts,
  ].join("\n\n");
  await writeFile(join(dir, "instruction.md"), instruction + "\n");
  await writeFile(join(dir, "solution/files.json"), JSON.stringify(solution));
  await writeFile(join(dir, "tests/cases.json"), JSON.stringify(task.turns.at(-1)!.checks));
  await writeFile(join(dir, "environment/package.json"), '{"type":"module"}\n');
  for (const [file, text] of Object.entries(task.files)) {
    const path = join(dir, "environment", file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

export async function exportProjects(root: string) {
  for (const project of projects) {
    const solution = Object.assign(
      {},
      project.starter,
      ...project.stages.map((stage) => stage.solution),
    );
    await exportTask(root, project.name, tasksFor(project).at(-1)!, solution);
  }
  await exportTask(root, "warehouse", marathon(), marathonSolution());
}
