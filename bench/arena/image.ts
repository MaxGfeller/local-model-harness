import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import type { Task } from "./tasks.js";

// Only remove the specific, previously absent tag that this job pulled.
// Other projects, pre-existing images, containers and volumes are untouched.
export async function installImage(task: Task) {
  const tag = "alexgshaw/" + task + ":20251031";
  function inspect() {
    try {
      return execFileSync("docker", ["image", "inspect", "--format", "{{.Id}}", tag],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { return undefined; }
  }
  if (inspect()) return () => {};
  const pull = spawn("docker", ["pull", "--platform", "linux/amd64", tag],
    { stdio: ["ignore", "ignore", "inherit"] });
  const [code] = await once(pull, "close");
  const id = inspect();
  if (code !== 0 || !id) throw new Error("Could not pull " + tag);
  return () => {
    if (inspect() !== id) return;
    try { execFileSync("docker", ["image", "rm", tag], { stdio: "ignore" }); }
    catch { console.warn("Retained image in use", tag); }
  };
}
