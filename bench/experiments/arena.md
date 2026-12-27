# Muse Glimmer 1.5 on Terminal-Bench 2.0

## Five harnesses on the same model

We completed 390 trials, one per harness on each eligible task, plus 116 local follow-ups. **The original harness solved 40/69 on the common set.** Terminus 2 solved three more. Our agent spent the least time in the agent phase, partly because some command failures ended its turn prematurely. Pi used the fewest tokens and cost the least. With one attempt per cell, the small differences in solve counts give weak evidence for a ranking.

All five harnesses received a score on 69 tasks. For usage totals we restrict all five to the same 59 tasks with complete counters. The win and loss columns describe each comparator against ours on the 69, excluding ties. Agent seconds are cumulative, including time waiting for commands. They exclude setup and grading.

| Harness | Solved | Rate | Wins | Losses | Output | Uncached input | Agent seconds | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Terminus 2 | 43 | 62.3% | 7 | 4 | 660,094 | 1,029,903 | 21,569 | 2.579 |
| mini-swe-agent 3.1.0 | 42 | 60.9% | 8 | 6 | 401,991 | 720,606 | 19,382 | 1.633 |
| OpenCode 1.19.6 | 41 | 59.4% | 6 | 5 | 418,549 | 739,898 | 23,151 | 1.941 |
| Ours, recover at 203eba4 | 40 | 58.0% | — | — | 322,193 | 612,353 | 10,597 | 1.350 |
| Pi 1.12.0 | 38 | 55.1% | 7 | 9 | 230,270 | 544,323 | 17,305 | 0.731 |

All five solved 26 tasks and all five missed 16. Ours alone solved the chess move task. Terminus alone solved reverse path tracing. OpenCode alone solved the compressor and MTEB leaderboard. Four agents solved the OCaml fix where our original adapter stopped on a build timeout. Head-to-head changes are more informative than the difference of one between our total and OpenCode's.

### Missing scores and verifier sensitivity

| Harness | Pass | Zero | Ungraded |
| --- | ---: | ---: | ---: |
| Terminus 2 | 46 | 28 | 4 |
| mini-swe-agent | 43 | 29 | 6 |
| OpenCode | 43 | 29 | 6 |
| Ours | 40 | 32 | 6 |
| Pi | 40 | 33 | 5 |

Nine tasks had at least one missing score. They were compile-compcert, filter-js-from-html, mailman, mteb-retrieve, pytorch-model-cli, pytorch-model-recovery, query-optimize, torch-pipeline-parallelism and torch-tensor-parallelism. We retain a valid reward after a process error, including three passes. Agent deadlines and execution errors after inference count as zeros in the absence of a reward. Infrastructure errors without a usable grade remain blank. In particular, a recorded OpenCode authentication error on compile-compcert followed 25 calls.

As a sensitivity check, remove a further six tasks where any zero lacked test counts. These are adaptive-rejection-sampler, extract-moves-from-video, overfull-hbox, qemu-alpine-ssh, rstan-to-pystan and train-fasttext. On the remaining 63, Terminus and mini scored 42, OpenCode 40, ours 39 and Pi 38. A missing test report can reflect installation failure, contention with a command the agent left running, or a timeout. The filter cannot isolate external outages.

### Reading the [trial data](arena-trials.csv)

Use `v1` for the five-way comparison. Use the task and checksum for matching. A blank score or counter means unavailable. The `passed` and `tests` columns count individual checks from the verifier report. Only `score` measures task success. The `elapsedMs` column covers the agent phase, `peakInput` is the maximum request input and `expandedCalls` counts requests allowed 8,192 tokens. The CSV contains no prompts, solutions or private tool output.

- H12 used v2 and the vim1/vim2 repeat. H13 used v3. H14–H16 used v4–v6.
- H17 used v7 on the reserved set and sanity for development. H18 used v8, repeatA/B and expandA/B. H21 shares expandB and one task with H18.
- H19 and H20 used v9 and v10 against their respective control runs. H22 used v12 against expandA. The follow-up samples overlap, so adding up wins would double count evidence.

The 8,400 primary requests reported $16.2575 and the 1,985 follow-up requests $4.8221. **$21.08 is a lower bound** across these trials. Sum `knownUsd` for reported charges including partially metered trials. There are 24 requests without price data. The `usd` field requires complete trial coverage. Installation pilots and earlier experiments are outside these totals.

Harbor 0.31.0 ran Linux amd64 containers on an Apple Silicon host with concurrent trials and shared network bandwidth. Installed agents used cached packages. OpenCode snapshots were disabled. Only setup failures without a model request or score were retried. Two duplicate queued launches were stopped before any requests, preserving the original trials. The comparison uses the frozen original harness throughout. The full five-way table measures neither the later profiles nor local Ollama inference.

## What happened in our 78 runs

The original harness at `203eba4` passed **40 of 72 scored tasks** (55.6%). Six have no grade. Counting only confirmed passes across all 78 attempts gives 51.3%. Neither percentage estimates the official 89-task score. Run order matters here. The first 23 graded tasks gave 19 passes, the remaining 49 gave 21.

| Outcome | Tasks | Evidence |
| --- | ---: | --- |
| Passed | 40 | Median 8 requests and 51 seconds. All 40 had reported tests. None reached a generation cutoff. |
| Command timeout followed by zero | 10 | Harbor raised a runtime error after 60 or 300 seconds. The model never saw the partial result. |
| Agent deadline followed by zero | 4 | Doom for MIPS, Alpine SSH, QEMU startup and Stan migration exhausted the task timer. |
| Other zeros | 18 | Five reached a generation cutoff. Others missed requirements, misread inputs, or lacked working verification. |
| Missing reward | 6 | Mailman, PyTorch CLI and SQL had command timeouts. PyTorch recovery and the two Torch parallelism verifiers timed out. |

The 32 zeros took 11,662 agent seconds, compared with 3,345 for successes. Both groups had a median of eight calls. Long commands and a few very long investigations distort the mean. A lower global step budget would not address most failures. Four of the zeros had no reported tests. Missing curl or uvx affected the R sampler, video moves and Alpine SSH. The retrieval verifier timed out downloading a dependency. Its agent had written and reread the requested file, which does not establish its correctness.

**Why keep the timeout fix?** Across all 116 follow-up attempts we logged 26 timeout warnings in 17 trials. Glimmer took another action in 16 of those trials and eventually passed five. For example, after a 300-second install interruption on pMARS, it checked the package state, repaired the unfinished configuration and built a working binary. The original pMARS run passed without that interruption. The number of solves attributable to the warning remains unknown.

Across every scored task shared by the original and the timeout-only build (`v3`), the totals were 9/12 → 10/12. The larger sample includes controls collected for later experiments. The one new solve was OCR, where the new attempt installed dependencies in time and never used timeout recovery. Total generated tokens rose from 31,351 to 67,090, uncached input from 52,263 to 64,414, agent time from 1,520 to 2,023 seconds and reported cost from $0.0852 to $0.1526. This exploratory comparison gives no reliable estimate of the fix's effect across the suite.

**Where the traces suggest a useful next test.** Our chess move task passed after reconstructing the board from pixels. A legal-move listing contained the decisive evidence even though a subsequent engine call failed. In the ReLU task an incomplete check also ended in an exception, but the final claim was wrong. Test whether preserving the last failing assertion and the exact check it interrupted helps Glimmer distinguish those situations. Count changes in verifier reward, unsupported success claims, and unnecessary extra turns on already-correct solutions. Use fresh pairs and keep the same response budget.

## Selection and controls

Each arm uses its own tool loop on fresh Harbor task containers. The gateway pins Inworld on OpenRouter, low reasoning effort and 4,096 generated tokens per call for all arms. All have a ceiling of 500 requests per task, including any auxiliary calls. Agent timers exclude installation and grading. Measure solved tasks first, then output, uncached input, runtime and reported cost. Failures stay in the cost totals. Missing counters are unknown.

The [task list](../arena/tasks.ts) pins 78 eligible names from 89. The other 11 are outside this evaluation because of cryptanalysis, credential recovery, offensive security or biological sequence work. No missing task counts as a pass or failure. The five-task comparison from the previous round was exploratory. In the single round containing all five tasks, our contract-tools and OpenCode with Opus 4.5 both passed 4/5 and missed the same cancellation assertion. Those runs do not establish relative harness strength.

We use new Glimmer trials for all five harnesses. Installation pilots are outside the score. Of the development tasks, the first five repeat familiar prompts. The following 12 are reserved for validation before examining their traces or scores.

- cobol-modernization, custom-memory-heap-crash, distribution-search, filter-js-from-html
- git-multibranch, kv-store-grpc, openssl-selfsigned-cert, polyglot-rust-c
- prove-plus-comm, raman-fitting, sparql-university, write-compressor

## H12 • Check literal requirements independently

The current default applied a transformation to a million lines, verified exact file equality twice and still lost the point. The source used an equivalent spelling of a command, omitting punctuation explicitly required by the prompt. Four of five verifier checks passed. An exit code and a correct output file did not prove compliance with the source constraint.

Test `literal` against `recover` with identical tools and cutoff recovery. Add one general instruction to check the saved representation against exact requirements. No task name, verifier text, answer or extra generation pass. Compare across different languages and formats. A repeat of the motivating task alone is insufficient to change the default.

## H13 • Recover command timeouts

Two independent trials ended inside Harbor's Docker adapter. The sampler's first command tried to install a runtime. The SQL task's second command timed the unoptimized query. At 60 and 120 seconds respectively Harbor raised a RuntimeError that bypassed our TimeoutError handler. Neither model received a tool result. The sampler scored zero. SQL was ungraded.

Keep the original prompt and model. Enforce the timeout within the remote shell, return partial output and an actionable status, and recognize Harbor's transport timeout specifically. Check for progress beyond the failed command and external verifier success separately. Use the previously frozen harness for controls. The overall trial deadline is unchanged.

## H14 • Verify as a fresh client

On configure-git-webserver the agent made two successful pushes locally as root. It then removed and recreated the bare repository, rewrote the hook, emptied the web directory and checked the server root. The verifier's client received a 404 for the pushed file. The logs establish the gap in coverage, but do not isolate a single cause for the failed deployment.

Compare `consumer` to the same timeout-aware build on configure-git-webserver, nginx-request-logging, pypi-server and build-cython-ext. Ask for the actual client workflow after cleanup with the intended permissions. Keep this instruction opt-in. Inspect the final action and test results, as well as cost.

## H15 • Continue after separated response cutoffs

The timeout-aware R run recovered the package installation and passed five of nine checks. It hit the 4,096-token limit at steps 6 and 33, with 26 completed tool calls in between. At the second cutoff 4,093 tokens were reasoning. Sampling still failed, and the requested test function and sample files were missing.

The `progress` profile keeps the first recovery unchanged. After that it permits up to two more continuations only following completed tool calls. No extra calls for ordinary stops or consecutive cutoffs. Keep the original approval policy, shared 500-step budget, and response limit. Compare to the timeout-aware control. Record whether additional continuations actually fired.

## H16 • Minimize installation work

In the original run, an install command occupied 282 of 348 seconds on financial-document-processor. A 300-second command attempting to install two OCR stacks stopped code-from-image. Package setup also occupied 110 seconds on the Git deployment, 50 seconds on regex-log and 29 seconds on the C/Python polyglot.

Test `lean` on these five tasks and the R sampler. Compare to a fresh or existing timeout-aware control with no other prompt changes. Measure command duration and verified solves, including the risk of skipping a needed dependency. Network load and shared Docker resources can dominate wall time.

## H17 • Validate a combined candidate on unseen tasks

One trial of `lean` announced work and stopped on step one without an action. The missing output failed the verifier. Another left a binary in the deliverable directory, the same failure observed independently in three other agents. Ordinary chat still permits text-only answers. The new execution-only option gives a no-action stop a single follow-up within the original budget. Never continue after a user denial, cancellation or error.

Freeze `careful` before reading the 12 reserved results. Combine the remote timeout fix, bounded progress recovery, a short prompt for exact saved formats and client checks, separate scratch files and the no-action guard. Omit the dependency instruction. Compare a single fresh attempt per task against the original `recover` at 203eba4. This measures the combination. Attribution to individual components requires separate controls. Keep opt-in if held-out gains are inconclusive.

## Development audit

The first 24 local attempts include the five familiar prompts. At this checkpoint the original loop solved 19 of 23 graded tasks. SQL was ungraded. The order favored smaller images, so this is a diagnostic sample. A pass requires the task reward. Partial test counts below explain the result and confer no partial credit.

| Task or group | Evidence in the original run |
| --- | --- |
| adaptive-rejection-sampler, code-from-image | The R install at 60 s and a combined OCR installation at 300 s ended the adapter before Glimmer received the result. Neither produced its deliverables. Both graded zero. |
| query-optimize | The original query exceeded 120 s on the second call. The independent verifier exceeded 900 s, leaving no reward. Under H13 the command also timed out after 120 s. Glimmer used the response to aggregate once and returned 500 rows in under a second. Row count alone cannot establish equivalence. |
| large-scale-text-editing | Byte equality passed, source syntax failed. Under H12 the saved command included the missing colon. A fresh pair passed on **both** sides, so the first difference could be sampling variation. |
| configure-git-webserver | The original and timeout-aware controls recreated the repository after local testing. Both failed. H14 ran an SSH push and changed ownership of the repository and web root. The external check passed. One successful trial cannot identify which change was necessary. |
| cancel-async-tasks | A trailing echo hid an assertion failure in a successful shell status. Glimmer checked the number of active workers under cancellation. All six external checks passed. This was a failure of the earlier five-task harness. |
| build-cython-ext | 32 calls, 306 of 333 seconds in commands. Import tests revealed a missing module, a removed Python import and NumPy aliases. Repeated repository test failures prompted inspection of actual graph attributes. The final build passed 11/11. A blanket stop on repeated failed tests would have interrupted recovery. |
| schemelike-metacircular-eval | 34 calls, 15,997 output tokens, peak input 47,366. Small identity and equality examples isolated the closure issue. The nested evaluator check was slow. The external test passed. This long success argues for preserving useful debugging context. |
| largest-eigenval, llm-inference-batching-scheduler | Glimmer changed a slow single-vector method to subspace iteration and checked batching plans using the supplied metrics. Passed 3/3 and 6/6. Both used over 6,000 generated tokens, so a low task-wide token cap would be costly. |
| financial-document-processor, count-dataset-tokens | 338 of 348 and 148 of 153 seconds were in shell commands. OCR and PDF extraction processed 17 documents. Dataset metadata identified the relevant fields. Both passed. |
| build-pmars, nginx-request-logging, pypi-server | Used the source package for a headless build, checked the configured web service, and built and served a package. Passed 4/4, 8/8 and 1/1. Installation time dominated model time in all three. |
| polyglot-c-py, regex-log | The C/Python file passed both interpreters without leaving an extra binary in the output directory. The regex was tested on synthetic edge cases. H16 lost both trials, one due to an extra binary and one due to a no-action stop. |
| fix-git, git-leak-recovery, merge-diff-arc-agi-task | The agent inspected repository history, resolved the merge and checked the tree on fix-git. All three passed. The bundle merge also passed the behavioral check on the reconstructed transformation. |
| constraints-scheduling, multi-source-data-merger, log-summary-date-ranges, sqlite-db-truncate | Passed in 3, 3, 5 and 6 calls. The date calculation received an independent check. Direct parsing recovered records from damaged SQLite pages. These short trajectories leave little room for a mandatory planning or review turn. |

### Early controlled observations

| Change | Original → candidate | Interpretation |
| --- | --- | --- |
| H12 literal, six pairs | 5/6 → 6/6 | Output 11,984 → 12,497, uncached input 13,338 → 14,232, cost $0.02219 → $0.02278. Only the motivating task changed. |
| H13 remote timeout, R sampler | 0 → 0 | Partial installation was diagnosed and repaired. 5/9 checks passed, but the second generation cutoff left an incomplete implementation. |
| H15 continuation, R sampler | 0 → 0 | 8/9 checks passed. The sampler rejected a valid invocation. Only one cutoff occurred so the new branch never ran. Two HTTP 429 responses lacked usage. |
| H16 lean, first two pairs | 2/2 → 0/2 | Output fell from 7,615 to 2,271 because one trajectory stopped immediately. Reject a speed claim. |

The [exact profiles](../../src/profile.ts) use agent-side controls only. Inspect a local run under `bench-results/arena/<run>/<job>.events`, `<job>.jsonl`, and `<job>/<trial>/verifier/`. Keep traces out of version control. The two primary files are an action timeline and per-request usage. Verifier output is available for analysis after the trial.

## H18 • Expand the response budget only after truncation

In write-compressor, steps 4, 7, 9 and 17 each consumed 4,093 reasoning tokens out of 4,096. Three continuations provided more actions but the fourth cutoff stopped the turn. The task is now development data for H18. H17 remains frozen.

Compare `elastic` to `careful` on write-compressor, adaptive-rejection-sampler, extract-elf and polyglot-c-py. The last two are controls for variance when no cutoff occurs. Increase the hosted limit to 8,192 only for the rest of a turn following a length stop. No change to the 500-step or wall-clock budget. Keep this unequal-budget experiment out of the five-agent comparison. The proxy logs the actual limit per call.

## H19 • Independently test the most uncertain assumption

The ReLU run checked a subset of its output before an IndexError. Glimmer then claimed all rows matched. The verifier reported six unmatched rows. The ELF extractor emitted 701 entries at an assumed base address. The grader found zero coverage. Both the original and careful Raman fits missed the two peak checks.

Compare a short instruction to seek independent evidence with a fresh timeout-aware recover control, at 4,096 tokens. Fix the sample before launch. Use model-extraction-relu-logits, extract-elf, raman-fitting, distribution-search, largest-eigenval and circuit-fibsqrt. Check for false success claims as well as reward, time and tokens. These tasks are development data.

## H20 • Check measurable bounds together

The original CoreWars trial measured 71 wins where the request required 75. It reported the count accurately but stopped four wins short. A good aggregate concealed an unsatisfied individual constraint. Several tasks combine correctness with a size or speed target.

Compare `targets` with fresh `recover` controls on winning-avg-corewars, distribution-search, circuit-fibsqrt, portfolio-optimization, write-compressor and extract-elf. Both have the remote timeout fix and one cutoff recovery. The candidate adds one instruction on explicit bounds. Measure whether it checks all requirements on a single final artifact. No mandatory extra model call.

## Results from the first controlled rounds

The frozen validation candidate was commit `22e0d25` against `203eba4`. We ran the tasks in opposite orders in fresh containers. Only the 12 reserved pairs measure H17 on unseen tasks. Development sets overlap. A win is a change from zero to one on the same task. These are single attempts unless specified.

| Pair | Scored | Solved | Generated tokens | Uncached input | Agent seconds | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H13 timeout handling vs original | 5 | 4 → 4 | 11,843 → 47,278 | 15,505 → 22,854 | 276 → 950 | .0244 → .0914 |
| H14 consumer vs timeout-aware | 4 | 3 → 2 | 10,140 → 16,524 | 29,893 → 27,648 | 556 → 488 | .0426 → .0501 |
| H16 lean vs timeout-aware | 6 | 4 → 3 | 37,099 → 24,440 | 22,715 → 21,196 | 1,100 → 809 | .0708 → .0474 |
| H17 careful vs original, reserved | 12 | 8 → 9 | 50,523 → 69,566 | 37,305 → 49,886 | 356 → 565 | .0869 → .1227 |
| H17 careful vs original, development | 8 | 3 → 5 | 14,023 → 22,445 | 15,734 → 33,217 | 744 → 1,550 | .0267 → .0484 |
| H18 elastic vs careful, first round | 4 | 1 → 2 | 34,853 → 46,327 | 24,084 → 30,126 | 1,090 → 1,390 | .0623 → .1215 |
| H18 elastic vs careful, second round | 4 | 2 → 2 | 23,907 → 40,133 | 11,690 → 12,272 | 1,247 → 1,414 | .0399 → .0710 |

- H13 made a command timeout observable. SQL is outside its five matched pairs because the original verifier never returned a grade. The candidate passed five checks, including row equality. The median still exceeded the relative speed threshold. The timeout change fixes a real transport failure even when it buys more time for an unsuccessful solution.
- H14 won Git deployment. It lost nginx after adding another log field and lost the Cython build on a repository check. H16 won the same deployment and lost the polyglot and regex. Neither prompt merits promotion.
- H17 won the Rust/C++ polyglot. The original hit two length stops in three calls without producing a file. The candidate recovered from two truncations and compiled both versions. No other reserved reward changed. A single discordant pair cannot distinguish improvement from noise. On the separate development sample the gains were Git deployment and OCR.
- The H17 HTML filter still changed five of twelve clean files and missed a dangerous case. Its own tests were insufficient. Raman passed one of three checks, down from two. Both variants missed the compressor. Binary rewards hide these differences.

### Did the larger response budget cause the wins?

On the compressor, careful failed twice. Elastic passed twice. Its first run produced correct output at 2,543 bytes, then optimized to 2,269 bytes. Its second achieved 2,474 bytes. The limit was 2,500 bytes. The largest responses used 5,315 and 4,370 tokens, so both actually used the increased capacity. The first success took 406 seconds and 30,262 generated tokens. The second took 142 seconds and 24,893. The paired failures took 106 and 21 seconds. A failure that never produces an artifact is cheap.

The first round also included the R sampler, ELF and C/Python polyglot. The repeat replaced ELF with Git deployment. Git regressed without a length stop, so the changed branch never executed on that task. Both R repeats spent over 800 seconds in commands and ran out of time. The larger limit did not fix installation latency.

The follow-up sample pairs careful and elastic on polyglot-rust-c, bn-fit-modify, regex-chess, make-mips-interpreter, gpt2-codegolf, path-tracing-reverse and sqlite-with-gcov. Count changes on tasks that never used the intervention separately.

## H21 • Validate the combined candidate across eight more tasks

After H19 lost Raman and doubled uncached input, retain the existing elastic build at `a7c02be` unchanged. Compare against the original `203eba4` on eight tasks without a baseline trial at selection time. The primary outcome is the binary reward difference. Record expansion frequency and cost as well. This is a comparison of two configurations with different response budgets. It cannot isolate the prompt, timeout handling or cutoff response.

Use build-pov-ray, caffe-cifar-10, gpt2-codegolf, hf-model-inference, make-doom-for-mips, pytorch-model-recovery, tune-mjcf and video-processing. Reuse the single already planned expandB attempt on gpt2-codegolf. Count it once. Experiments overlap and their scores must not be pooled.

## H22 • Bound new output after long tool histories

On make-mips-interpreter, careful used 194 calls. Peak input reached 278,774 tokens. The external grader could not find a generated frame. On short tasks, removing output may cost more follow-up reads. Keep the first 64 KiB of Bash results at their normal limits. Apply the existing 4 KiB shared stdout/stderr budget to subsequent results. Preserve the existing prefix and avoid a separate summary call.

Compare `bounded` against the fixed-budget careful arm of the follow-up sample on the same seven tasks. Compare peak context, calls, uncached input, time, cost and verified solves. Track whether the policy actually fired. All are development tasks.

## Follow-up results

| Trial | Scored | Solved | Output | Uncached input | Agent seconds | USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| H18, seven new pairs | 7 | 3 → 3 | 84,224 → 43,909 | 122,846 → 21,245 | 5,782 → 2,675 | .3771 → .0920 |
| H19, independent checks | 6 | 5 → 4 | 51,597 → 64,283 | 26,212 → 56,838 | 1,649 → 1,574 | .1151 → .1797 |
| H20, numeric targets | 6 | 4 → 3 | 48,341 → 38,876 | 30,186 → 32,262 | 1,075 → 634 | .1106 → .0733 |
| H21, validation | 7 | 2 → 3 | 68,972 → 51,323 | 92,700 → 71,533 | 3,050 → 4,435 | .3292 → .1859 |
| H22, bounded output | 7 | 3 → 4 | 101,575 → 86,086 | 169,851 → 65,066 | 5,782 → 3,733 | .4794 → .2531 |

Seconds include all scored pairs. The paired token and cost columns cover five pairs for H18 and H21, six for H22 and all six for H19 and H20. Missing requests and timed-out connections are excluded from both sides of each usage comparison. Some of the apparent savings are from failing earlier.

**H18** gained the Rust/C++ polyglot without using a larger response. SQLite coverage regressed while building dependencies. Neither result isolates the extra capacity. The compressor remains the strongest evidence for the budget change, and remains a development task.

**H19** lost Raman. The fresh control passed both Raman and ReLU. The candidate's independent checks also passed ReLU. Both failed ELF. In the five-arm comparison, mini and Terminus passed ELF, so an unsupported interpretation of the example warrants investigation. Adding a blanket check increased cost.

**H20** gained portfolio optimization and lost circuit-fibsqrt and extract-elf. The fresh control passed CoreWars. In the earlier five-arm runs, mini tested multiple parameter values with a reusable script and reran it after selecting the final version. Reporting results accurately did not make our original 71 wins sufficient. The candidate's circuit run stopped after two length cutoffs.

**H21** gained the Hugging Face service. Both attempts encountered a 300-second download timeout. The control exited before the API existed and failed all four tests. The candidate received exit 124, checked the partial cache, wrote the service, resumed in the background, recovered from a second timeout, and probed the HTTP endpoint including a missing field. It passed after about 879 of 900 seconds. This is a concrete reason to keep the timeout adapter. Both PyTorch recovery verifiers timed out, leaving seven comparable tasks. Neither this single win nor H17 establishes a general advantage.

**H22** only truncated results on two tasks. In the MIPS interpreter, peak input fell from 278,774 to 141,136, but both attempts timed out. On reverse path tracing both solved the task. Peak input rose from 78,408 to 85,327 and generated tokens rose from 17,351 to 46,219. The only gained point, Rust/C++, came before any truncation. Do not credit the output cap with the win.

### Additional trace audit

- The baseline G-code reader inspected 3D projections, fixed an extrusion parser, then guessed an object label after 79 calls. It failed content verification. The GPT-2 implementation met the byte limit with 4,883 bytes but generated a repeated word. Glimmer acknowledged it lacked a reference check. Both used long trajectories with little external evidence of correctness.
- Path tracing passed after compiling and rendering in a separate directory. The reverse problem claimed identical output. The last command reported stderr agreement, but the grader measured image similarity of 0.9685 against a threshold above 0.995. Video processing exited successfully and serialized TOML, while the reported takeoff was a frame outside the accepted range.
- The Windows install passed two of four tests. The verifier found no VGA configuration and insufficient screen change on simulated keyboard input. The segmentation demo converted all 48 examples, then the external invocation failed and downstream checks could not find the CSV. Missing output generated many failed checks from one initial failure.
- Training FastText, setting up Caffe, installing Stan, compiling OCaml and extracting moves all ended inside a command in the original adapter. The OCaml run had already modified the source. The new timeout behavior would return control to the model. These observations alone cannot say how many would then pass.
- Both Torch parallelism verifiers exceeded their time budgets. The PyTorch CLI and Mailman had agent command timeouts followed by missing verifier rewards. No score is inferred. On some trials the verifier script explicitly returned zero while its own dependencies were missing, including the original R and video-move extraction runs. Keep these zeros in the reported result and flag the grading limitation.

To reproduce the offline comparisons on this machine, use `pnpm benchmark:arena --run <candidate> --against <control>`. The run names are v7/v1, sanity/v1, repeatB/repeatA, v9/v9control, v10/v10control, and v12/expandA. For the follow-up H18 and H21 groups, filter expandB/expandA and expandB/v1 respectively using repeated `--task` arguments from the named samples. The first H18 round uses v8 with the compressor control in v7 and the other three controls in sanity.
