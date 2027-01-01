import { classify, ReviewTrace, reviews } from "./review-classifier.js";

// Exercise the same endpoint, model and response validation as an actual turn.
// This synthetic edit never touches a workspace.
const trace = new ReviewTrace();
const call = { toolName: "editFile", toolCallId: "example" };
trace.observe({ ...call, type: "tool.start",
  input: { filePath: "README.md", oldString: "Instal", newString: "Install" } });
trace.observe({ ...call, type: "tool.done", output: {} });

try {
  const { kind, ms } = await classify(trace.state("Correct a spelling mistake in the README."));
  console.log(`Strands ready. The sample was classified as ${kind} in ${ms} ms (${reviews[kind]} extra reviews).`);
} catch (error) {
  console.error("Strands check failed.", error instanceof Error ? error.message : "Unknown error.");
  console.error("Start Ollama at 127.0.0.1:11434 with /v1/systemone support and run ollama pull strands-decider.");
  process.exitCode = 1;
}
