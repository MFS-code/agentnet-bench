// Ops characterization: index one worktree per repository and record wall
// time and graph size, to establish AgentNet's indexing envelope (see
// METHODOLOGY.md). Usage:
//   node harness/tools/indexEnvelope.mjs <instances.json> [...more]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { loadRepoDotEnv, RESULTS_ROOT, ensureDir } from "../lib/util.mjs";
import { createWorktree, destroyWorktree } from "../lib/repos.mjs";
import { buildProject } from "../lib/agentnetApi.mjs";

await loadRepoDotEnv();
const rows = [];
for (const spec of process.argv.slice(2)) {
  const instances = JSON.parse(await readFile(spec, "utf8"));
  const instance = instances.find((entry) => entry.status !== "rejected") ?? instances[0];
  const workspace = path.join(
    RESULTS_ROOT,
    "workspaces/ops-index",
    `${instance.repo.replace("/", "__")}-${instance.baseCommit.slice(0, 8)}`
  );
  process.stdout.write(`indexing ${instance.repo} @ ${instance.baseCommit.slice(0, 8)}\n`);
  await createWorktree({ repo: instance.repo, commit: instance.baseCommit, workspace });
  const startedAt = Date.now();
  let row;
  try {
    const result = await buildProject(workspace, { timeoutMs: 45 * 60_000 });
    row = {
      repo: instance.repo,
      commit: instance.baseCommit,
      ok: true,
      wallMs: Date.now() - startedAt,
      graphNodes: result.graphNodes,
      graphEdges: result.graphEdges,
      zones: result.zones
    };
  } catch (error) {
    row = {
      repo: instance.repo,
      commit: instance.baseCommit,
      ok: false,
      wallMs: Date.now() - startedAt,
      error: (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 300)
    };
  }
  rows.push(row);
  process.stdout.write(`${JSON.stringify(row)}\n`);
  await destroyWorktree({ repo: instance.repo, workspace });
}
const outPath = path.join(await ensureDir(path.join(RESULTS_ROOT, "ops")), "index-envelope.json");
await writeFile(outPath, `${JSON.stringify(rows, null, 2)}\n`, "utf8");
process.stdout.write(`ENVELOPE_DONE ${outPath}\n`);
