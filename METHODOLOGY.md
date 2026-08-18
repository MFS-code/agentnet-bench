# AgentNet Benchmark Methodology

Status: pre-registered design, frozen 2026-08-08. The "Locked" fields were
fixed before data collection started and change only via an amendment note at
the bottom.

## What we are measuring

AgentNet's claim is not "our model is smarter". It is an *infrastructure*
claim: partitioning a repository into persistent, specialized ownership zones
(a) hands better context to whoever does the work, (b) lets limited agents
produce correct changes they otherwise could not, and (c) enforces local
conventions the way human code owners do. Each of those is a separate,
falsifiable claim, and each gets its own experiment family.

### Research questions

- **RQ1 — Context quality (external build).** Given the same executor model and
  the same budget, does an AgentNet context package improve task success and
  efficiency over (a) the agent finding context by itself and (b) a naive
  retrieval control?
- **RQ2 — Internal build.** Can AgentNet owner agents on the (limited) Kontext
  runtime produce correct proposals, and how do they compare to a
  *capability-matched* single agent on the same runtime — not to a
  state-of-the-art IDE harness?
- **RQ3 — Governance/review.** Do owner agents catch injected defects and
  convention violations in incoming diffs at a higher rate (and lower
  false-positive rate) than one generalist reviewer with the same total budget?
- **RQ4 — Scaling.** Does the AgentNet effect grow with repo size and with how
  cross-cutting the task is? (Interaction, not just main effect.)

## Conditions

Per task, per executor model:

| ID | Condition | What it isolates |
|----|-----------|------------------|
| A0 | Executor agent, full repo checkout, own tools, no aid | Baseline |
| A1 | A0 + naive retrieval control (ripgrep/top-k file list for the task) | "Any curated context helps" confound |
| A2 | A0 + AgentNet context package (zone-aware handoff) | RQ1 |
| B0 | Single generic agent on the Kontext runner, whole-repo access, no zones | Capability-matched baseline for B1 |
| B1 | AgentNet internal owner build (proposal produced by zone owners) | RQ2 |
| R0 | Generalist reviewer agent over a candidate diff | Baseline for R1 |
| R1 | AgentNet owner review of the same diff | RQ3 |

Key fairness rule: **B1 is compared to B0, never to A0.** The Kontext runtime
is deliberately limited; comparing the internal build against a full-featured
external harness confounds harness capability with the ownership idea. A2 vs
A0/A1 is the harness-equal comparison for external agents; B1 vs B0 is the
harness-equal comparison on the runtime.

Executor models: at least two, one strong (GPT-5.6 class) and one cheap
(composer class), to test whether zone context substitutes for model strength
(we expect the effect to be *larger* for the weaker model — that is the
interesting result if it holds).

## Controls and validity threats

1. **Same model, same budget per comparison row.** Token ceiling and turn
   ceiling fixed per task class; record actual usage.
2. **Repeats.** Nondeterministic agents: n ≥ 3 runs per (task, condition,
   model) cell for pilots, n ≥ 5 for the article numbers. pass@1 estimated as
   fraction of successful runs.
3. **Memorization.** For PR-replay tasks the upstream fix may be in training
   data. Mitigations: (i) prefer PRs merged after 2025-06; (ii) include
   perturbed/synthetic tasks that cannot be memorized (convention tasks local
   to the target repo, injected-defect review tasks); (iii) report
   memorization-suspect tasks separately. Memorization inflates *all*
   conditions equally on success, but deflates the measured value of context —
   i.e., it biases *against* AgentNet, which is the acceptable direction.
4. **Task blinding.** Task prompts are written from the upstream issue/PR
   description, never from the diff. Validators are the upstream tests (or
   held-out tests we write before running any condition).
5. **Indexing cost accounting.** AgentNet's one-time indexing/governance build
   cost is reported separately from per-task cost (amortized infrastructure vs
   marginal task cost), not hidden.
6. **No cherry-picking.** The task list is frozen before pilots. Tasks may be
   dropped only for harness reasons (validator broken, flaky test), logged in
   the amendment section, never for outcome reasons.

## Metrics

- **Primary: functional success** — validator test suite passes on the
  produced patch (binary per run; pass@1 across runs).
- **Localization** — file-level precision/recall of touched files vs the
  ground-truth patch.
- **Efficiency** — total tokens (prompt+completion, all calls), wall-clock,
  tool-call/turn count.
- **Context economy** — bytes of context handed to the executor (A1/A2), and
  context-package assembly cost.
- **Review (R-family)** — defect catch rate, false-positive flags per clean
  diff, convention-violation catch rate.
- **Failure taxonomy** — every failed run coded: wrong-location / wrong-fix /
  harness-error / budget-exhausted / validator-flake.

## Statistics

- Paired-per-task design. Primary comparisons (pre-registered): A2 vs A0,
  A2 vs A1, B1 vs B0, R1 vs R0.
- Binary success, paired: McNemar exact test per comparison; success rates
  reported with Wilson 95% CIs. For article numbers, pairing is at the
  *instance* level (per-instance pass@1 across the n repeats), never at the
  individual-run level — repeats of the same instance are correlated and
  run-level pairing would inflate the effective sample size. The harness
  reporter's run-level pairing is for pilot debugging only.
- Tokens/time: paired bootstrap CIs on the median ratio.
- Holm–Bonferroni across the four primary comparisons.
- Everything else (per-repo splits, model interactions, scaling with repo
  size) is exploratory and labeled as such.
- Pilots (n=3) are for harness debugging and effect-size estimation only; the
  article numbers come from a clean final run.

## Task families

Families:

1. **PR-replay** — revert a real merged fix/feature, prompt from the issue
   text, validate with the PR's own tests. Ground truth exists by
   construction ("a syscall implemented somewhere else already").
2. **Feature-by-analogy** — implement X in module A the way it exists in
   module B of the same repo (tests written ahead of time). Measures whether
   zone context surfaces the analog.
3. **Cross-zone change** — tasks whose ground-truth patch spans ≥3 ownership
   zones (API + implementation + tests + docs). Where AgentNet should shine
   or visibly break.
4. **Convention enforcement** — repo-local conventions not enforced by
   tooling; measure whether produced patches follow them and whether owner
   review catches violations.
5. **Defect-injection review** — hand-crafted or reverted real bugs inside
   otherwise-plausible diffs; owners vs generalist reviewer.
6. **Localization-only** — "which files must change for this issue?"
   Cheap to run at scale, isolates retrieval quality from patch-writing.

## Standardized anchors (external benchmarks)

Standardized benchmarks score a scaffold + model; our claim is about a
context layer. So we never report "AgentNet's SWE-bench score" as a
standalone number — we report a within-benchmark A/B: identical minimal
scaffold and model, with vs without the AgentNet context pack, on the same
instances. The delta is the result; the official grader makes it
unimpeachable.

- **SWE-bench Verified subset** (primary anchor): seeded random subset of
  50–100 instances, official Docker grader, minimal bash-style scaffold.
  Arms: A0 (scaffold alone), A1 (BM25-style retrieval, mirroring the
  original paper's baseline), A2 (scaffold + context pack). B1 (internal
  Haiku owner build) is run on the same subset where the ground-truth patch
  is ≤ 3 files. Presented as "subset, n=X, same-scaffold A/B" — never as a
  leaderboard claim (leaderboards require the full 500).
- **Multi-SWE-bench slice** (language breadth): Go/TS/Rust/C instances
  matching AgentNet's parser coverage. Same A/B protocol.
- **SWE-bench-Live slice** (memorization insurance): a small slice of
  post-cutoff instances; if the A2-vs-A0 delta holds here, the memorization
  critique loses force.

Indexing cost per repo@commit is reported alongside, as with all families.

## Reproducibility & iteration protocol

The results will be public and AgentNet will keep changing after
publication, so the harness must make "re-run everything against the new
AgentNet" a one-command, apples-to-apples operation.

1. **Dev/holdout split.** Every instance is deterministically assigned:
   holdout iff `sha256(instanceId) % 5 < 2` (40%). Iterate on AgentNet
   against the dev set as often as you like. The holdout set is run only
   for publishable snapshots. Published numbers always say which split they
   came from; headline numbers are holdout-only. This is what keeps
   "iterating to make the stats better" honest — you cannot overfit to
   tasks you don't measure against.
2. **Version-keyed records.** Every record carries `agentnetSha` (the git
   sha of the AgentNet build under test), harness sha, model slug, prompt
   template version, and instance-list hash. Reports always group by
   `agentnetSha`, so "v0.3 vs v0.4" comparisons are first-class.
3. **Control-arm reuse.** A0/A1 outcomes do not depend on AgentNet's code.
   Their records are cached keyed by (instance, condition, model,
   promptTemplateVersion) and reused across AgentNet versions — when
   iterating, only A2/B0/B1 (and R1) arms are re-run. This cuts iteration
   cost roughly in half and keeps the paired comparison valid because the
   pairing is per-instance, not per-day.
4. **One-command snapshot.** `node harness/run.mjs --snapshot
   <name>` = frozen instance list + locked budgets + all arms + report.
   The report generator emits both the full markdown and a compact
   headline table (per-family success rates + deltas with CIs) suitable
   for a screenshot/post, with the snapshot manifest hash printed on it so
   any number traces back to exact code, tasks, and models.
5. **Public repro path.** Everything needed to re-run lives in-repo:
   instance JSONs (with upstream commit pins), validator Dockerfiles,
   harness, and manifests. An outsider with Docker, `cursor-agent`, and an
   Anthropic key can reproduce any snapshot with one command. Raw JSONL
   records for published snapshots are committed under
   `results/published/`.

## Locked parameters

- Task list hash: `d528e3d57192cc05e92b62811e6a148c166df4e70b73649b16924704e2dd884f`
  (sha256 over sorted `id|repo|baseCommit|status` of all 122 non-rejected
  instances in `tasks/instances/`, frozen 2026-08-08 ~07:50 after
  verification and the envelope amendment)
- Models + versions: external executor `composer-2.5` (primary; `gpt-5.6`
  = `gpt-5.6-sol-medium` reserved for a replication subset); internal
  owner model `claude-haiku-4-5-20251001` for both B0 and B1
  (capability-matched by construction)
- Budgets per task class: replay/analogy 25 min per cell, localization
  10 min per cell, internal builds 15 min per cell; product budgets as
  shipped (12 files / 96KB per file / 192KB total per build request,
  32k output tokens per owner build, 4,096-char internal request cap)
- n per cell: 1 for the main sweep (all instances × conditions), n=2
  reserved for a variance subset if budget allows
- Known product ceilings measured before the sweep (Family 7): indexing
  fails above ~30k graph nodes (golang/go, kubernetes, TypeScript all
  overflow V8 string length in `saveGraphArtifacts`; django at 30,453
  nodes/167s is the largest success), so giant-repo localization runs
  A0/A1 only and A2 localization uses the derived in-envelope sets.
- Amendments:
  - 2026-08-11: Public headline claim locked to ownership-scoped **review**
    (R0 vs R1), not coding recovery.
  - 2026-08-08: added "Standardized anchors" and "Reproducibility &
    iteration protocol" sections (record fields agentnetSha /
    promptTemplateVersion / split, `--snapshot`, control-arm reuse). The
    SWE-bench adapter itself is not yet implemented. Published headline
    numbers are holdout-only.
