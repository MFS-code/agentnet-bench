// Derive localization instances from verified PR-replay instances: same
// source PRs and prompts, but the task is to name the ground-truth files.
// Motivated by the indexing envelope result: the original localization
// repos (go, kubernetes, TypeScript) exceed AgentNet's indexing ceiling, so
// A2 localization is only measurable on repos that index successfully.
// Usage: node harness/tools/deriveLocalization.mjs <replay.json> [...more]
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

for (const spec of process.argv.slice(2)) {
  const instances = JSON.parse(await readFile(spec, "utf8"));
  const verified = instances.filter((entry) => entry.status === "verified");
  const derived = verified.map((entry, index) => ({
    id: `loc-${entry.repo.split("/")[1]}-${String(index + 1).padStart(2, "0")}`,
    family: "localization",
    repo: entry.repo,
    prNumber: entry.prNumber ?? null,
    prUrl: entry.prUrl ?? null,
    issueNumber: entry.issueNumber ?? null,
    mergedAt: entry.mergedAt ?? null,
    baseCommit: entry.baseCommit,
    promptSource: entry.promptSource ?? "issue",
    promptText: entry.promptText,
    groundTruthFiles: entry.groundTruthFiles,
    derivedFrom: entry.id,
    status: "verified",
    notes: "Derived from verified PR-replay instance; ground truth is the merged PR's changed files."
  }));
  if (derived.length === 0) continue;
  const outPath = path.join(
    path.dirname(spec),
    `loc-${path.basename(spec, ".json")}.json`
  );
  await writeFile(outPath, `${JSON.stringify(derived, null, 2)}\n`, "utf8");
  process.stdout.write(`${outPath}: ${String(derived.length)} instances\n`);
}
