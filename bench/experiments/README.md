# Small-model experiment log

We optimize for tasks solved under the same step and time limits. With similar solve rates, prefer fewer generated tokens, then less uncached input and lower agent time. Overlapping jobs and hosted inference make timing noisy. A single pass or failure is a lead to investigate.

## Decisions

- [Phase 1, compact output](tool-output.md) stays opt-in. Smaller responses did not consistently reduce total work.
- The current control is the original Bash-only Harbor agent with standard output. The interactive control retains its five workspace tools and approval-gated Bash.

## Next experiments

| ID | Change | Prediction and comparison |
| --- | --- | --- |
| H1 | Add dedicated container file operations and literal code search alongside Bash. | Compared with the control, typed operations should reduce quoting mistakes and generated tokens. Track tool use and failures. |
| H2 | Supply a bounded initial view of the project using the same safe read operations. | Compared with H1, relevant starting context should reduce exploratory model turns. Count automatic reads and their prompt cost too. |
| H3 | Give the agent a named verification tool and request evidence after the last change. | Compared with H1, one bounded reminder when a check is missing or failed should catch incomplete solutions. Track checks, extra turns and cost. |
| H4 | Use the findings to refine the most promising approach, then validate on other tasks. | Require a second matched comparison before making any default change. |

Use the same Muse Glimmer 1.5 model via OpenRouter, Inworld route, low effort, 500-step cap and standard output. Start with repeated booking, sheet and warehouse trials, where earlier runs showed mistakes. Reserve the other three projects, both CLI repairs and a Terminal-Bench 2.0 sample for validation. Keep task instructions, tests, and deadlines fixed. Never show hidden tests or verifier results to a running agent. Compare complete jobs including failures and record any exceptions separately.

### Refinement after screening H1

The baseline and tools profiles each passed 5/6. Container executions per attempt rose from 3.5 to 11.5, and initial H2 traces showed repeated reads of supplied files. H4 (`focused`) keeps H2 retrieval and tools, but explicitly tells the model which material it already saw, to batch operations, test edge cases and finish concisely. H5 (`direct`) keeps H4's prompt and retrieval with Bash alone. Compare H4 to H2 and H5 to H4. Both include the cost of initial reads.

### Testing the quality of checks

A passing self-check in H3 still missed invalid input. H6 (`contract`) asks the model to derive assertions from requirements, validate before conversion and check the final artifacts. It uses the single Bash tool without prefetching. H7 (`contract-tools`) uses the same instructions with the full file and search tools. Compare H6 to baseline and H7 to H6 on the same screen. There are no task identifiers, examples from hidden tests or task-specific rules in the prompt.

### A separate per-call limit

H8 tests 8,192 versus 4,096 hosted output tokens per model call with the original Bash-only baseline and the same 500-step budget. Two incomplete editing attempts (control and H6) ended with exactly 4,096 generated tokens and no edit. Record finish reasons on new calls. Compare repeated runs, including the tasks that did not hit the original limit. Do not attribute earlier failures to truncation from the count alone.

### Counterexample review

H9 (`review`) leaves the initial Bash-only session identical to baseline. If the model used a command and completed, spend at most six remaining steps on one targeted search for a counterexample. Repair only demonstrated defects. This tests whether a fresh look at the requirements helps more than enforcing an exit code. It uses the same model and history, without verifier feedback.

### Conditional continuation

H10 (`recover`) keeps the original model request, but allows a single continuation when the final response explicitly reports an output cutoff. Ask the model to inspect saved state and split edits. Keep the same per-call limit and total step budget. Compare with baseline at a deliberately constrained 2,048 tokens per call, then check generalization separately. This stress test cannot establish a gain at the normal limit.

### Preventing oversized calls

H11 (`incremental`) tests prevention instead of recovery. Five of six control attempts at 2,048 tokens ended with a cutoff. An early recovery on Sheet hit the same limit twice. Add a short instruction to save one small piece at a time, aiming for fewer than 50 lines per call. Keep baseline tools and disable follow-ups. Compare with H10 and baseline on the constrained screen and with baseline at the normal limit. Count total output, including extra planning between calls.
