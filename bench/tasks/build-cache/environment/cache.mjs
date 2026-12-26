import { statSync } from "node:fs";

export function needsBuild(source, output) {
  return statSync(source).mtimeMs > statSync(output).mtimeMs;
}
