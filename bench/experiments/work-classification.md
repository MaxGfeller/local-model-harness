# Can Strands classify work well enough to schedule reviews?

**Historical experiment.** We tested Strands in shadow mode before adopting it for [interactive review scheduling](../../README.md#how-a-turn-works). It detected small but consequential changes that the six-line rule missed. It also recommended skipping four audits that fixed failing implementations. The most promising use is to add scrutiny when a small change looks sensitive. We have yet to test that policy in live grading.

[Individual decisions and grades](work-classification.csv) · [Classifier](../../src/review-classifier.ts) · [Earlier evidence-sufficiency experiment](adaptive-replays.md)

## Labeled decisions

We assigned labels before running each cohort. The first set contains [36 constructed tool traces](../decisions/work-fixtures.ts), six per category. The second uses [24 selected commits](../decisions/work-commits.ts) from this harness and open-harness. For each commit we used the subject as a substitute request and reconstructed actions from additions, deletions and zero-context diff hunks. There is no shell or test history for those patches. Four releases include removing changeset files.

The target is how many additional model reviews to run. Exploration, documentation and mechanical edits need zero. A localized behavior change needs one. Substantial or sensitive work needs two. Ordinary implementation checks and file read-back still apply. Labels are subjective. This sample deliberately includes changes that are hard for a line count to distinguish, and several commits share a release process.

| Policy | Exact count on 36 traces | Exact count on 24 commits | Exact count overall | Review vs skip | Too few | Too many |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Current heuristic | 18 | 12 | 30/60 | 34/60 | 17 | 13 |
| Strands | 30 | 17 | 47/60 | 51/60 | 6 | 7 |
| Hybrid | 31 | 15 | 46/60 | 50/60 | 6 | 8 |

The earlier rule could only schedule zero or two, so the binary comparison matters. Strands got the six-way class right on 43/60. It recommended at least one review on all 20 substantial or sensitive changes. The heuristic skipped nine. Strands identified just four of the 12 localized changes as localized. It underestimated a deletion safeguard and treated several behavior changes as routine substitutions.

The hybrid assigns two reviews to deletions. With no shell commands it skips turns without edits and turns confined to text or documentation files. It uses the Strands decision everywhere else. These shortcuts would save 17 of 60 classifications. The study called Strands on all 60 to score both policies against identical predictions. Always reviewing deletions hurt the release examples.

## Would the selected reviews have helped?

We replayed tool calls and results from saved workspaces, then joined the predictions to previously recorded grades. These Bash-only tasks used a different review protocol. The historical audits could edit and run tests. Interactive checks today are read-only. These are **estimates of which historical outcomes a gate would retain**. They cannot establish a live improvement or measure the effect of adding just one read-only check.

| Cohort | Before audit | Audit every eligible attempt | Strands or hybrid | Audits selected |
| --- | ---: | ---: | ---: | ---: |
| [Hard projects](hard.md), initial implementation | 7/32 | 22/32 | 18/32 | 26/31 |
| [Separate follow-up set](unified.md), after caller review | 28/39 | 31/39 | 31/39 | 36/38 |

On the first set we used an audit if at least one review was suggested. Five completed implementations were labeled mechanical, including four failed importer or query solutions the audit fixed. The second set used a different checkpoint after a caller review, so only a recommendation of two kept the audit. This retained all four rescues and one regression. Some tasks overlap across sets. Each includes one ineligible attempt with its original grade. One interrupted job without a snapshot is excluded from the second set.

The historical harness already ran the audit on every eligible attempt in these comparisons. The earlier interactive heuristic saw no dedicated file mutations in these shell-only traces. Its literal replay yields the before-audit column. The hybrid has no shortcuts for these traces. Reusing each recorded audit once controls for sampling variation while scoring the selection. No grader results went to Strands.

## Reproduction

We used local Ollama 0.40.26 and `strands-decider:latest` (digest prefix `fd88a2b3ab3f`) with a single six-way choice per eligible trace. Median classification times were 426 ms on fixtures, 1,477 ms on commits, 865 ms on the first historical set and 2,298 ms on the second. A separate Glimmer session was active on this Mac. Timing includes the HTTP request and varies with hardware load. The model's scores are uncalibrated.

Run these commands from the repository root with Ollama running. The default port is 11434. We used `--port 39179` on a separate loopback server for the four classification runs. Each command emits JSON lines. The commits suite also requires the sibling open-harness checkout at the listed revisions. The historical suites require the original ignored snapshots under `bench-results/hard-study` and `bench-results/coding-after-study`. Run `pnpm benchmark:scope:report` to recompute the tables offline from the checked-in CSV without the snapshots or models.

```sh
pnpm --silent benchmark:scope --suite cases
pnpm --silent benchmark:scope --suite commits
pnpm --silent benchmark:scope --suite history
pnpm --silent benchmark:scope --suite second
```

## ACP and cache check

With the former `--review-shadow` flag, the compiled ACP CLI returned `end_turn` after 22 ms for a scripted coding response. Real local Strands finished after 2,850 ms. The prediction appeared in the private log and stayed out of the ACP response. This checks asynchronous delivery. It does not measure Glimmer generation speed.

On the same Ollama server, Glimmer was already processing a separate request with 47,632 prompt tokens. Both models remained resident after the Strands request. When the Glimmer HTTP request reached its five-minute timeout, a retry reused all 26,624 tokens processed so far, leaving 21,008. The initial cache miss preceded the shadow call. This observation shows that loading Strands preserved Glimmer's partial cache in this instance. It cannot isolate latency impact or guarantee residency under different memory pressure. The [earlier concurrent study](decisions.md#what-happens-to-glimmer) measured throughput during bursts of three decisions.
