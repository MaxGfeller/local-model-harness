# H24 · Can a local judge detect stalled Glimmer runs?

**Keep the detector advisory.** PPLX Decider Flash caught the most stalls, but a hard stop at its first warning would have interrupted 10 successful runs. Strands Decider is the best candidate for a low-frequency reminder on this Mac. It ranked the labeled examples well and usually stayed silent on successful trajectories. At the chosen threshold it also missed three of four reviewed stalls. Neither finding establishes that intervening will improve task scores.

[Runner guide](../README.md#evaluate-local-decision-models) · [Decision scores](decision-windows.csv) · [Glimmer timings](decision-throughput.csv) · [Labels](../decisions/fixtures.ts) · [Question](../decisions/ollama.ts)

## How often did the judges warn?

Each judge saw the same inputs. We counted a warning when Ollama returned a score of at least 0.8 for `stalled`. We picked this threshold before the main replay. The scores are model-specific and have no demonstrated calibration.

| Judge | Synthetic stalls caught | Controls flagged | Reviewed stalls caught | Reviewed progress flagged | Passes flagged | Failures flagged | Failed output after warning |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Laya | 0/12 | 0/12 | 0/4 | 1/8 | 4/100 | 5/54 | 63,181 (6.9%) |
| Strands Decider | 10/12 | 0/12 | 1/4 | 0/8 | 3/100 | 8/54 | 91,693 (10.0%) |
| PPLX Decider Flash | 12/12 | 0/12 | 4/4 | 1/8 | 10/100 | 21/54 | 336,621 (36.7%) |

**Only the two labeled sets measure stall detection.** The 12 hand-reviewed historical windows were deliberately selected for repeated outcomes and errors before scoring the set. A stall meant several attempts without a meaningful change in the failure or evidence of recovery. One reviewer labeled these short excerpts. The labels are subjective and this small diagnostic sample cannot estimate population accuracy.

- **Laya** missed even identical repeated failures and repeated response cutoffs at 0.8. It ranked the stalled member higher in 8 of 12 matched pairs. Strands and PPLX did so in all 12.
- **Strands** missed the parser and dependency loops. In the historical review it caught degenerate output across different inputs, but missed repeated timeouts and empty decompression. All three flagged successes were on the same image task where only action counts were supplied. Excluding those five windows after the fact gives 0/97 flagged passes for Strands, 4/97 for Laya and 10/97 for PPLX. Keep the full sample as the primary result.
- **PPLX** flagged the eigenvalue solver while it was advancing from compilation errors to numerical checks. Five of its ten flagged passes were compression runs. In one, the judge correctly noticed repeated empty output at step 50. The agent recovered and passed after another 2,978 tokens. This is a concrete reason to separate a stall from an unrecoverable run.

**Savings are an upper bound.** For each metered failure we count all generated tokens strictly after its first warning, including reasoning. The denominator is 918,226 tokens across 49 eligible metered failures. Five other failures lack complete usage. Compression, MIPS interpretation and regex chess account for 257,116 of PPLX's 336,621 tokens (76%). Requiring two consecutive PPLX warnings at 0.8 in an exploratory rescore reduced the count to two flagged passes, two flagged failures and just 5,560 metered tokens. No decision changed a run or actually saved tokens.

### Sensitivity

| Judge | Synthetic AUROC | Reviewed AUROC | Order flips at 0.8 | Stalls at 0.5, synthetic / reviewed | Passes flagged at 0.5 | Failures flagged at 0.5 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Laya | 0.618 | 0.344 | 1/24 | 12/12, 4/4 | 100/100 | 54/54 |
| Strands Decider | 1.000 | 1.000 | 1/24 | 12/12, 4/4 | 68/100 | 47/54 |
| PPLX Decider Flash | 1.000 | 0.938 | 0/24 | 12/12, 4/4 | 25/100 | 34/54 |

AUROC measures whether a random labeled stall scores higher than a random labeled control, with ties worth half. After the first Laya run, we added a second pass over the 24 fixtures reversing the order of the two criteria and reran Laya. The order check is exploratory. The 0.5 sensitivity check was planned. Tuning to these examples would require new held-out tasks to validate the result.

## Local cost

| Judge | Warm p50 / p95 | Total for 689 windows | First request | Installed | Ollama size after replay |
| --- | ---: | ---: | ---: | ---: | ---: |
| Laya | 68 / 78 ms | 46 s | 264 ms | 846 MB | 1.13 GB |
| Strands Decider | 289 / 350 ms | 199 s | 1,157 ms | 2.0 GB | 19.64 GB |
| PPLX Decider Flash | 793 / 985 ms | 548 s | 1,262 ms | 5.6 GB | 6.15 GB |

Warm latency includes the local HTTP round trip and excludes fixtures and warm-up. Replay started on battery and switched to a 20 W power adapter during PPLX. Other downloads ran during the first two replays. Compare timing only approximately. Ollama's reported allocation can change substantially over a run, particularly for Strands. These snapshots do not establish peak physical memory or a memory leak.

### What happens to Glimmer?

The table uses the runs on AC power. Each judge had its own solo baseline. We averaged Glimmer's decode tokens per second for four coding prompts before and after the paired trials, then compared that with the same prompts during a burst of three decisions each. All 36 decisions finished during generation. Each generation reached 96 tokens. This stress test makes contention visible. A judge called once per five steps would run much less frequently.

| Judge | Solo tok/s | Idle tok/s | Active tok/s | Active vs solo | Mean solo → active cycle | Judge allocation alongside |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Laya | 16.88 | 16.50 | 15.63 | −7.4% | 5.80 → 6.18 s | 1.26 GB |
| Strands Decider | 17.23 | 16.62 | 15.81 | −8.2% | 5.74 → 6.09 s | 2.57 GB |
| PPLX Decider Flash | 18.33 | 18.56 | 14.46 | −21.1% | 5.35 → 6.77 s | 6.08 GB |

Ollama evicted Glimmer when loading PPLX on the first attempt and evicted PPLX on the next Glimmer request. The original runner aborted on missing residency. We added queue and residency checks and repeated the experiment. Both models stayed loaded on the retry. Ollama logged 5.7 GiB of free system memory before the first PPLX load and 8.2 GiB on retry. Check residency when deploying. A successful pairing on this machine is no guarantee under other memory pressure.

Earlier on battery, Laya changed throughput from 20.93 to 20.55 tok/s and Strands from 17.09 to 16.04. The small sample, thermal conditions, power source and background work limit comparisons. In particular the small difference between Laya and Strands on AC is inconclusive.

## Reproduction and scope

- Apple M4 Pro, 48 GiB, Ollama 0.40.25, MLX, Node 22.22.0. Local model ID prefixes were Laya `1c38facaf300`, Strands `fd88a2b3ab3f`, PPLX `4b41cf615edc` and Glimmer 1.5 `48d59e0e5f2d`. Glimmer used 4,096 context, temperature zero, seed 42 and thinking disabled.
- [194 local-harness arena runs](arena-trials.csv) plus [40 budget runs](budget-trials.csv), including rechecks. The original agent used hosted Glimmer. The judges and throughput test ran locally. The historical runs cover 78 tasks, repeat some tasks heavily and mix harness variants. This measures offline decisions, with no new Terminal-Bench success rate.
- Every five completed steps, if at least one more step follows, send just the latest block with clipped tool details. This yielded 689 windows from 165 runs across 65 tasks. Of 234 runs, 69 had no eligible point. Of 18 runs missing verifier evidence, 11 had windows and contribute no pass/fail metrics. The 154 graded eligible runs consist of 100 successes and 54 failures.
- The [window CSV](decision-windows.csv) has 713 rows per judge. Step zero identifies the synthetic examples. `stalled` is blank for unlabeled windows. `reversed` is the alternate score on synthetic examples. Grade and remaining output are only for offline scoring. Count each run's first crossing by ID and judge. The [throughput CSV](decision-throughput.csv) includes 16 generations per judge, with prompt indices in [runner order](../decisions/alongside.ts). The checked-in data excludes trace text and generated code.

**Next test.** On unseen tasks, compare silence against one Strands reminder at 0.8 when tool outcomes are available. Measure verifier wins and losses, tokens, and end-to-end time in matched pairs. Keep completion under the agent's control. A local judge can detect a real plateau on a trajectory that will ultimately succeed.
