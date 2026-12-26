export type Files = Record<string, string>;
export type Check = [name: string, input: unknown, expected: unknown];

export interface Stage {
  id: string;
  request: string;
  // Reference implementations seed independent tasks and validate the grader.
  // Future revisions and all checks stay outside the agent's workspace.
  solution: Files;
  checks: Check[];
}

export interface Project {
  name: string;
  starter: Files;
  regression: Check[];
  stages: Stage[];
}

export interface Task {
  id: string;
  files: Files;
  turns: { prompt: string; checks: Check[] }[];
}

export function tasksFor(project: Project): Task[] {
  let files = project.starter;
  let checks = project.regression;
  const tasks: Task[] = [];
  for (const stage of project.stages) {
    checks = [...checks, ...stage.checks];
    const prompt = stage.request + " Preserve earlier behavior. Change the source files directly.";
    tasks.push({ id: project.name + "/" + stage.id, files, turns: [{ prompt, checks }] });
    files = { ...files, ...stage.solution };
  }
  tasks.push({
    id: project.name + "/journey",
    files: project.starter,
    turns: tasks.flatMap((task) => task.turns),
  });
  return tasks;
}
