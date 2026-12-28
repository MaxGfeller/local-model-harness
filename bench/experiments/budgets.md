# H23 · How much room should Glimmer get per response?

**Keep the 4,096 default for now.** Letting Inworld set the limit solved the most trials. It also more than doubled generated tokens and cost 5.2 times as much on the fully metered subset. Of its two wins over fixed 4,096, only one involved a response over that threshold. The strongest case for more room was compression, where 16,384 was faster than the provider default in both successful pairs.

## Results

Each comparison used a fresh Harbor environment on the same Terminal-Bench 2.0 task and repeat for each policy. The [trial data](budget-trials.csv) includes all 40 attempts. Select `included=1` for seven matched task rounds, 28 trials. Across those, every policy solved the same three rounds and missed the same one. The remaining three differed.

| Policy | Solved | Wins / losses vs fixed | Length stops | Agent timeouts | Total agent seconds |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 4,096 | 4/7 | — | 6 | 0 | 203 |
| Elastic 4,096 → 8,192 | 5/7 | 1 / 0 | 5 | 1 | 1,036 |
| Fixed 16,384 | 4/7 | 1 / 1 | 1 | 1 | 717 |
| Provider default | 6/7 | 2 / 0 | 0 | 0 | 1,128 |

The next table uses the six rounds with complete usage for every policy. It excludes regex chess because a timed-out request lacked counters. Output includes reasoning. Agent time includes commands and excludes installation and grading.

| Policy | Output | Reasoning | Uncached input | Agent seconds | USD |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed 4,096 | 47,035 | 34,702 | 22,507 | 182 | 0.0824 |
| Elastic | 138,202 | 111,981 | 28,777 | 586 | 0.3105 |
| Fixed 16,384 | 61,913 | 42,027 | 22,387 | 267 | 0.1079 |
| Provider default | 118,108 | 77,198 | 56,779 | 841 | 0.4306 |

### What changed on each task?

| Task | 4,096 | Elastic | 16,384 | Provider |
| --- | ---: | ---: | ---: | ---: |
| Compressor | 1/2 | 1/2 | 2/2 | 2/2 |
| Rust and C++ | 2/2 | 2/2 | 1/2 | 2/2 |
| Async cancellation | 1/2 | 2/2 | 1/2 | 2/2 |
| Regex chess | 0/1 | 0/1 | 0/1 | 0/1 |

- **Compressor.** Fixed 4,096 recovered from one cutoff to produce 2,495 bytes in the first attempt. It hit three cutoffs in the repeat and failed all checks. The two 16,384 passes took 40 and 137 seconds. Provider default took 419 and 311. Elastic spent 80,843 generated tokens on the unsuccessful repeat, including 67,818 reasoning tokens. Its file failed the round trip. More generated tokens did not reliably produce better code.
- **Rust and C++.** The 16,384 failure left a compiled binary alongside the requested source. Its longest response had 1,705 tokens. The other seven runs passed.
- **Cancellation.** No response exceeded 1,554 tokens. Both first-round failures missed cancellation above the concurrency limit. Sampling differences can change reward even when no response reaches the cap.
- **Regex chess.** Fixed stopped twice at 4,096 and passed zero of four checks. Elastic and provider default passed two each. The high-budget run passed one. All four missed full correctness. Early failures explain part of the fixed policy's speed.

### Loop warnings

The [detector](../../src/loop-detector.ts) observed all 40 attempts without intervening. **Zero alerts** means no exact repeats met the configured thresholds. Long runs often changed code, tool inputs or outputs while making little progress. The detector cannot recognize that pattern. Synthetic tests exercise repeated streaming reasoning and text, single and alternating tool cycles, changing results and continued tool execution after an alert. A separate replay of 194 earlier local traces produced no tool alerts on available untruncated events. Those traces omit reasoning, so replay cannot assess reasoning loops.

Keep warnings advisory. A future trial could track time since a new passing check or a smaller valid artifact, then compare a single progress reminder against silent observation. Avoid terminating an agent based on elapsed time alone beyond the existing trial deadline.

## Protocol and exclusions

See the [runner guide](../README.md#compare-response-budgets) for settings and report fields. The model was `meta/muse-glimmer-1.5` on OpenRouter through Inworld with low reasoning effort, 500 model steps and 450 agent seconds. The gateway recorded the limit actually sent on every request. Provider default means omission of the cap. The endpoint can still enforce limits. This was a small, intentionally cutoff-heavy hosted development sample. It cannot establish a general winner or predict Ollama latency.

```sh
pnpm benchmark:budgets --run study --repeat 2 --jobs 4
pnpm benchmark:budgets --report --run study
```

The original 32 attempts (`glimmer-01`, `ebfbff2`) had three second-round zeros with no test counts after verifier dependency failures. Two regex runs also recorded elapsed times over their deadline during the interruption. The six complete groups alone scored 4, 5, 3 and 5 in table order. We repeated **all four policies** for both affected tasks (`glimmer-recheck`, `295df5d`) with the same inference and worker code. The CSV round number is relative to each run. The replacement compressor group counted. The replacement regex group's 16,384 verifier timed out without a report, so that entire group stayed out. No result was chosen by score. The offline report as of `bc60b7b` automatically excludes groups with missing test evidence.

The two runs recorded $1.8298 and $1.2543 across 1,057 requests, including failed and excluded attempts. **$3.0841 is a lower bound** because two requests lacked prices. Sum `knownUsd` across all rows to reproduce it. Blank counters are unknown.
