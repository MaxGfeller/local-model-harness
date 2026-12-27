# Muse Glimmer 1.5 on Terminal-Bench 2.0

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

Two independent trials ended inside Harbor's Docker adapter. The sampler's first command tried to install a runtime. The SQL task's second command timed the unoptimized query. At 60 and 120 seconds respectively Harbor raised a RuntimeError that bypassed our TimeoutError handler. Neither model received a tool result. Both scored zero.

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
