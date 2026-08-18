import { appendFile, readFile } from "node:fs/promises";
import path from "node:path";
import { ensureDir } from "./util.mjs";

export function makeRecord(cell, metadata) {
  return {
    batch: metadata.batch,
    cellKey: cell.cellKey,
    instanceId: cell.instance.id,
    family: cell.instance.family,
    condition: cell.condition,
    model: cell.model,
    runIndex: cell.runIndex,
    repo: cell.instance.repo,
    baseCommit: cell.instance.baseCommit,
    outcome: "harness-error",
    validator: { exitCode: null, durationMs: 0, outputTail: "" },
    patch: { files: [], additions: 0, deletions: 0, artifact: null },
    localization: { precision: null, recall: null },
    routing: { zoneId: null, hops: null, confidence: null, groundTruthZoneHit: null },
    context: { bytes: 0, assemblyTokens: null, truncated: null },
    executor: { wallMs: 0, tokensIn: null, tokensOut: null, turns: null },
    harness: {
      seed: metadata.seed,
      startedAt: new Date().toISOString(),
      harnessGitSha: metadata.harnessGitSha,
      setupMs: 0,
      error: null
    }
  };
}

export async function existingCellKeys(resultPath) {
  try {
    const contents = await readFile(resultPath, "utf8");
    return new Set(
      contents.split("\n").filter(Boolean).map((line) => JSON.parse(line).cellKey)
    );
  } catch (error) {
    if (error.code === "ENOENT") return new Set();
    throw error;
  }
}

export async function appendRecord(resultPath, record) {
  await ensureDir(path.dirname(resultPath));
  await appendFile(resultPath, `${JSON.stringify(record)}\n`, "utf8");
}
