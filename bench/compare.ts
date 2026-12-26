import { compareJobs, loadJob } from "./harbor-report.js";

const [before, after] = process.argv.slice(2);
try {
  if (!before || !after)
    throw new Error("Usage: pnpm benchmark:compare BASELINE_DIR CANDIDATE_DIR");
  const { byTask, changes, averages } = compareJobs(await loadJob(before), await loadJob(after));
  console.table(byTask);
  console.log("Mean change per trial (after minus before)");
  console.table(changes);
  console.table(averages);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
