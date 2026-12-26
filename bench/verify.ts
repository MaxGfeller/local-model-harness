import { isDeepStrictEqual } from "node:util";
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";
import type { Check, Files } from "./scenario.js";

export interface Grade {
  passed: number;
  total: number;
  failures: string[];
}

// Each hidden example gets a fresh JS environment. The guest can only import
// workspace modules, never Node APIs, the verifier, credentials or the network.
async function evaluate(files: Files, input: unknown) {
  const engine = await getQuickJS();
  const vm = engine.newContext();
  try {
    vm.runtime.setMemoryLimit(16 * 1024 * 1024);
    vm.runtime.setMaxStackSize(512 * 1024);
    vm.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 250));
    vm.runtime.setModuleLoader((name) => {
      if (!Object.hasOwn(files, name)) throw new Error("Unknown module " + name);
      return files[name]!;
    });
    const json = JSON.stringify(input);
    const script = `import { run } from "./index.js";
      globalThis.answer = JSON.stringify(run(JSON.parse(${JSON.stringify(json)})));`;
    vm.unwrapResult(vm.evalCode(script, "check.js", { type: "module" })).dispose();
    const value = vm.getProp(vm.global, "answer");
    try {
      return JSON.parse(vm.getString(value));
    } finally {
      value.dispose();
    }
  } finally {
    vm.dispose();
  }
}

export async function verify(files: Files, checks: Check[]): Promise<Grade> {
  const failures: string[] = [];
  for (const [name, input, expected] of checks) {
    try {
      const actual = await evaluate(files, input);
      if (!isDeepStrictEqual(actual, expected)) failures.push(name);
    } catch (error) {
      failures.push(name + " — " + String(error).slice(0, 160));
    }
  }
  return { passed: checks.length - failures.length, total: checks.length, failures };
}
