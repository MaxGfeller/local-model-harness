# Small-model experiment log

**Current workflow.** Use `pnpm benchmark --suite coding` to evaluate the single agent. Compare [Git revisions](../README.md#compare-multiple-revisions) with the same task list. Historical profile names, commands and recommendations below describe the revisions under study. The last revision accepting profile selection is `b7578d8`.

The [Strands work classification study](work-classification.md) compares review counts on 60 labeled changes and decisions on 71 saved attempts.

The [unified loop study](unified.md) compares two follow-up checks on identical solutions and tests the selected loop from scratch. The checklist gained four passes and lost one across 39 pairs. The integrated agent passed 17/20 fresh attempts.

The [adaptive profile study](adaptive.md) combines all 20 local coding tasks, compares caller and specification reviews, and tests planning and verification. Its [companion study](adaptive-replays.md) covers file-only tasks, paired reviews, Strands and context compaction.

The [repository study](repos.md) tests how well the hard-project results transfer to eight upstream changes. It compares the two original profiles, tests predicted outputs and measures the cost of an extra compatibility review.

The [hard project study](hard.md) compares initial guidance, bounded audits and Strands on longer tasks. Use `--profile thorough` for the combined approach.

The [paired follow-up study](local-reviews.md) adds an eight-step recovery after a second cutoff. The results below document the earlier profile selection.

**Ship `recover` with standard output and the existing 4,096-token hosted limit.** A single continuation helped when per-call generation limits cut off edits. It consumes no extra calls unless the final stop reason is explicitly `length`. Keep `--profile baseline` for comparisons. Extra tools, context and verification strategies remain selectable in the [historical guide](https://github.com/MaxGfeller/local-model-harness/blob/b7578d8/bench/README.md#agent-profiles).

Across 170 scored attempts on 13 distinct tasks, OpenRouter reported $1.0564 for the benchmark calls. All 1,014 calls reported Inworld. The [trial data](profiles.csv) covers the new experiments only. The [earlier output experiment](tool-output.md) covers another 62 attempts.

## Response limits and recovery

These comparisons use the same per-call budget on both sides. Each entry gives **baseline → recover**. Token counts include reasoning and failed attempts. A continuation may require several model calls and must fit within the 500 steps and original task deadline.

| CSV group | Limit | Passed | Generated tokens | Trials resumed |
| --- | ---: | ---: | ---: | ---: |
| `stress` • three projects twice | 2,048 | 1/6 → 3/6 | 14,715 → 31,325 | 6/6 |
| `confirm` • all projects once | 2,560 | 3/6 → 6/6 | 16,151 → 30,730 | 4/6 |
| `replica` • all projects once on the default commit | 2,560 | 2/6 → 6/6 | 15,996 → 31,400 | 5/6 |
| `screen` + `held` • all projects twice | 4,096 | 11/12 → 12/12 | 40,867 → 41,107 | 0/12 |

At 2,048 the control stopped early five times. Recovery resumed all six attempts. Both Sheet attempts hit the limit again, and one Warehouse solution failed one of 37 checks. H11 tried preventing the cutoff by asking for small writes up front. It passed 2/6 with 16,313 generated tokens, and four attempts still hit the cap.

At 2,560 the original control missed Router, Sheet and Warehouse. Recovery passed those three as well as Booking after a cutoff. The repeat on commit `956f869` reversed the launch order. The control also missed Booking, and recovery passed all six again. Pooling these two matched runs gives **5/12 → 12/12**. The tradeoff was 32,147 → 62,130 generated tokens (+93%) and $0.0428 → $0.0903. Nine trials resumed. The control had seven cutoff failures. Different samples reached the limit in each arm.

At 4,096 **the intervention never ran** in the 12 candidate trials. The observed one-pass difference cannot be credited to recovery. The default keeps the original tool menu and initial prompt. Tests check both environments, aggregate usage, cancellation, denial and the single-continuation bound. Retain the higher normal cap because recovery at smaller caps still costs extra generation and can fail.

## Screening results

`screen` contains two attempts each on Booking, Sheet and Warehouse. Each row reports totals for all six attempts. Commands include prefetch reads. The table above reuses the baseline and H10 rows.

| ID | Profile | Passed | Calls | Commands | Generated | Uncached input |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Control | baseline | 5/6 | 27 | 21 | 24,197 | 6,181 |
| H1 | tools | 5/6 | 43 | 69 | 28,126 | 8,736 |
| H2 | context | 5/6 | 46 | 105 | 27,779 | 8,954 |
| H3 | verify | 4/6 | 59 | 78 | 36,850 | 13,361 |
| H4 | focused | 2/6 | 32 | 83 | 25,145 | 6,495 |
| H5 | direct | 4/6 | 27 | 59 | 24,849 | 7,131 |
| H6 | contract | 4/6 | 30 | 24 | 26,345 | 7,902 |
| H7 | contract-tools | 5/6 | 42 | 57 | 28,239 | 9,889 |
| H8 | baseline at 8,192 | 4/6 | 26 | 20 | 22,837 | 7,584 |
| H9 | review | 5/6 | 61 | 52 | 45,439 | 16,255 |
| H10 | recover | 6/6 | 24 | 18 | 23,287 | 4,721 |
| H11 | incremental | 3/6 | 33 | 27 | 23,613 | 11,248 |

- **Tools and retrieval.** H1 broke even on solves and increased generation by 16%. H2 spent 38 commands retrieving context, then the model still requested 31 file reads. H4 reduced those reads to 12 and lost three solves. H5 regained two. No evidence here justifies sending source automatically on every request. These small projects offer little opportunity to measure search quality in large repositories.
- **Verification.** H3 made 14 explicit checks and prompted twice. Both Sheet attempts failed the external verifier. H9 spent 88% more generated tokens than the control for the same score. Three reviews exhausted their six extra steps. An exit code alone cannot measure coverage.
- **Larger responses.** H8 solved both Sheet attempts and lost both Booking attempts. On a separate four-attempt Sheet retest per arm (`sheet`), the score rose from 2/4 to 3/4. Neither retest arm recorded any length stops. There is no consistent gain from raising the cap.
- **Contract prompts.** The command-only H6 missed both Sheet attempts. H7 tied the control and looked promising on the public sample. We tested it further below.

## Validation of the contract prompt with project tools

| CSV group | Baseline | H7 | Generated tokens, baseline → H7 |
| --- | ---: | ---: | ---: |
| `held` • Planner, Router, Stock twice each | 6/6 | 6/6 | 16,670 → 19,148 |
| `cli` • build-cache and event-rollup twice each | 4/4 | 3/4 | 12,241 → 13,300 |
| `public` • four Terminal-Bench 2.0 tasks | 3/4 | 4/4 | 11,884 → 5,295 |
| `public2` • repeat those four and add a Cython build | 5/5 | 4/5 | 14,258 → 12,078 |

The initial screen and first three validation groups totaled 18/20 for each profile. H7 missed the large stream check in event-rollup. The first public control failed the Vim script requirement. H6 also scored 3/4 on that public sample, missing asynchronous cancellation. Both profiles solved the Cython build on the second public pass, and H7 missed cleanup on cancellation. Across both groups, each passed 8/9. H7 used 17,373 generated tokens against 26,142 for baseline (34% fewer), but it increased generation on the local projects from 40,867 to 47,387 (16% more) at the same 11/12 score.

The two public groups contain five unique tasks. They are development samples, with four reused tasks, and provide no estimate of the full 89-task benchmark. Recovery was tested on local projects. No public score is attributed to it.

## Hypotheses and iteration history

We ranked candidates by solves under a fixed step and time limit, then generated tokens and uncached input. We used the results of each screen to choose the next experiments.

| ID | Change | Prediction and comparison |
| --- | --- | --- |
| H1 | Add dedicated container file operations and literal code search alongside Bash. | Compared with the control, typed operations should reduce quoting mistakes and generated tokens. Track tool use and failures. |
| H2 | Supply a bounded initial view of the project using the same safe read operations. | Compared with H1, relevant starting context should reduce exploratory model turns. Count automatic reads and their prompt cost too. |
| H3 | Give the agent a named verification tool and request evidence after the last change. | Compared with H1, one bounded reminder when a check is missing or failed should catch incomplete solutions. Track checks, extra turns and cost. |
| H4 onward | Refine the most promising approaches, then validate on other tasks. | Require a second matched comparison before making any default change. |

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

## Reproduction

Use the [benchmark setup](../README.md) from a clean checkout. Each run below incurs OpenRouter charges. Use Muse Glimmer 1.5, low reasoning effort, Inworld only, standard output, Harbor 0.31.0 and 500 steps. Clear overrides before running. These commands reproduce the task selections and settings. They cannot reproduce model sampling or cache state.

```sh
unset HARNESS_PROFILE HARNESS_TOOL_OUTPUT HARNESS_MAX_STEPS HARNESS_MAX_OUTPUT_TOKENS

# Screen. Use a single invocation per profile so the tasks form one matched job.
screen() {
  pnpm benchmark --task booking --task sheet --task warehouse --repeat 2 "$@"
}
for profile in baseline tools context verify focused direct contract contract-tools review recover incremental; do
  screen --profile "$profile"
done
screen --profile baseline --max-output-tokens 8192

# Held projects and CLI repairs.
for profile in baseline contract-tools recover; do
  pnpm benchmark --task planner --task router --task stock --repeat 2 --profile "$profile"
done
for profile in baseline contract-tools; do
  pnpm benchmark --suite terminal --repeat 2 --profile "$profile"
done

# Terminal-Bench 2.0.
public_sample() {
  pnpm benchmark --suite terminal-bench --task cancel-async-tasks --task fix-git \
    --task large-scale-text-editing --task log-summary-date-ranges "$@"
}
for profile in baseline contract contract-tools; do
  public_sample --profile "$profile"
done
for profile in contract-tools baseline; do
  public_sample --profile "$profile" --task build-cython-ext
done

# Sheet retest, stress test, confirmation and independent repeat.
for limit in 4096 8192; do
  pnpm benchmark --task sheet --repeat 4 --profile baseline --max-output-tokens "$limit"
done
for profile in baseline recover incremental; do
  screen --profile "$profile" --max-output-tokens 2048
done
pnpm benchmark --profile recover --max-output-tokens 2560
pnpm benchmark --profile baseline --max-output-tokens 2560
pnpm benchmark --profile baseline --max-output-tokens 2560
pnpm benchmark --max-output-tokens 2560

# Compare only jobs within a group. Substitute their printed directories.
pnpm benchmark:compare CONTROL_DIR CANDIDATE_DIR
pnpm -s benchmark:report --csv CONTROL_DIR CANDIDATE_DIR > comparison.csv
```

**Data and limits.** Each CSV job name begins with the Git revision used to run it. The export adds a `group` column to the output of `benchmark:report --csv`. Each group was checked for matching task checksums, repetitions, model, provider, route and step limit. Missing counters are blank, including some introduced during this series. A blank tool count can also mean that tool was never called. The original control used the fixed 4,096 limit before it became configurable. The CSV omits command text, generated code and credentials.

Each trial used a fresh container. Verifiers ran after the agent finished and no verifier feedback went back to the model. Jobs overlapped, so timing and cache reads may reflect contention and shared prefixes. These samples are small, model responses varied and multiple candidates were screened. No significance or Ollama speed claim follows. The CLI was exercised separately with a live approved verification and an intentional generation cutoff. The benchmark scores cover Docker workers only.
