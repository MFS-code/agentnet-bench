# agentnet-bench

The benchmark harness and task kit used to evaluate
[AgentNet](https://github.com/MFS-code/agentnet-code), an infrastructure layer
that partitions a codebase into persistent, specialized code-owner agents.
This repo is published as a companion to the AgentNet write-up so the
measurement setup can be inspected and reproduced.

The design is pre-registered: read [`METHODOLOGY.md`](METHODOLOGY.md) for the
research questions, conditions, controls, metrics, statistics, and locked
parameters. The short version: per task and executor model, an external agent
runs with no aid (A0), with a naive retrieval control (A1), or with an
AgentNet context package (A2); capability-matched internal builds (B0 vs B1)
and owner review (R0 vs R1) isolate the ownership-layer claims.

## Layout

- `harness/` — the runner (`run.mjs`), verifier (`verify.mjs`), and reporter
  (`report.mjs`), plus `lib/` and `tools/`. Node built-ins only, no npm
  dependencies.
- `tasks/instances/` — task definitions as JSON, pinned to upstream commits of
  public repositories (fastify, vue, django, redis, curl, hugo, tokio, xv6,
  go, kubernetes, TypeScript).
- `tasks/heldout/` — held-out validator tests and reference patches written
  before any condition was run.
- `tasks/validators/` — self-contained validators (e.g. the Docker+QEMU xv6
  stack).
- `results/` — run records, workspaces, and caches land here (gitignored).

## Requirements

- Node.js ≥ 18, git.
- A built AgentNet checkout for the AgentNet-backed conditions (A2, B0, B1,
  R1), pointed at via `AGENTNET_ROOT`:

```sh
git clone https://github.com/MFS-code/agentnet-code.git
cd agentnet-code && npm ci && npm run build && cd ..
export AGENTNET_ROOT="$PWD/agentnet-code"
```

  Note: the internal-build conditions (B0/B1) call `planBuildProposal` from
  `dist/src/application/plan-build-proposal.js`, which the published AgentNet
  snapshot does not provide; those two conditions require an AgentNet build
  that ships it. All other conditions run against the snapshot above.

- An Anthropic API key (`ANTHROPIC_API_KEY`) for the internal owner runtime;
  AgentNet can alternatively be configured for OpenAI via its own `.env`.
- The `cursor-agent` CLI on PATH for the external-executor conditions
  (A0/A1/A2).
- Docker for container-backed validators (xv6).

## Running

```sh
node harness/run.mjs        # prints usage
node harness/run.mjs --instances tasks/instances/fastify.json --conditions A0,A2
node harness/verify.mjs --instances tasks/instances/xv6.json
node harness/report.mjs
```

Every record is keyed by the AgentNet git SHA under test, the harness SHA,
model slug, prompt template version, and instance-list hash, so runs against
different AgentNet versions stay comparable. Instances are deterministically
split dev/holdout (`sha256(instanceId) % 5 < 2`); published headline numbers
come from the holdout set only.
