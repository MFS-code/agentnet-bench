#!/usr/bin/env node
import { access, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendContext, baseTaskPrompt, buildA1Context } from "./lib/conditions.mjs";
import { routeAndPack } from "./lib/agentnetApi.mjs";
import { executeCursorAgent } from "./lib/executor.mjs";
import { indexWorkspace } from "./lib/index.mjs";
import { executeInternalCondition } from "./lib/internal.mjs";
import { appendRecord, existingCellKeys, makeRecord } from "./lib/record.mjs";
import { createWorktree, destroyWorktree, ensureRepo } from "./lib/repos.mjs";
import { diffStats, localizationScore, parseLocalizationAnswer } from "./lib/score.mjs";
import { setupWorkspace } from "./lib/setup.mjs";
import { snapshotPatch, validateWorkspace } from "./lib/validate.mjs";
import {
  AGENTNET_ROOT,
  BENCH_ROOT,
  RESULTS_ROOT,
  ensureDir,
  loadRepoDotEnv,
  distFingerprint,
  seededShuffle,
  sh,
  sha256,
  withDirLock
} from "./lib/util.mjs";

const VALID_CONDITIONS = new Set(["A0", "A1", "A2", "B0", "B1"]);

function parseArgs(argv) {
  const options = {
    instanceSpecs: [],
    conditions: ["A0", "A1", "A2"],
    models: ["gpt-5.6"],
    n: 1,
    concurrency: 1,
    batch: null,
    dryRun: false,
    timeoutMin: 25,
    seed: null,
    allowUnverified: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--instances") options.instanceSpecs.push(argv[++index]);
    else if (arg === "--conditions") options.conditions = argv[++index].split(",").filter(Boolean);
    else if (arg === "--models") options.models = argv[++index].split(",").filter(Boolean);
    else if (arg === "--n") options.n = Number(argv[++index]);
    else if (arg === "--concurrency") options.concurrency = Number(argv[++index]);
    else if (arg === "--batch") options.batch = argv[++index];
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--timeout-min") options.timeoutMin = Number(argv[++index]);
    else if (arg === "--seed") options.seed = Number(argv[++index]);
    else if (arg === "--allow-unverified") options.allowUnverified = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.instanceSpecs.length) throw new Error("--instances is required.");
  if (!options.batch) throw new Error("--batch is required.");
  if (!/^[A-Za-z0-9_.-]+$/.test(options.batch)) {
    throw new Error("--batch may contain only letters, digits, dots, underscores, and hyphens.");
  }
  if (!Number.isInteger(options.n) || options.n < 1) throw new Error("--n must be positive.");
  if (!Number.isInteger(options.concurrency) || options.concurrency < 1) {
    throw new Error("--concurrency must be positive.");
  }
  for (const condition of options.conditions) {
    if (!VALID_CONDITIONS.has(condition)) throw new Error(`Unknown condition: ${condition}`);
  }
  options.seed ??= Number.parseInt(sha256(options.batch).slice(0, 8), 16);
  return options;
}

async function pathExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function loadInstanceSpec(spec) {
  let filePath = spec;
  let filter = null;
  if (!(await pathExists(filePath))) {
    const splitAt = spec.lastIndexOf(":");
    if (splitAt !== -1) {
      filePath = spec.slice(0, splitAt);
      filter = spec.slice(splitAt + 1);
    }
  }
  const instances = JSON.parse(await readFile(filePath, "utf8"));
  if (!Array.isArray(instances)) throw new Error(`${filePath} must contain an array.`);
  return {
    filePath,
    instances: filter
      ? instances.filter((instance) => instance.id.includes(filter))
      : instances
  };
}

async function gitSha(root) {
  if (!root) return null;
  try {
    return (await sh("git", ["-C", root, "rev-parse", "HEAD"])).stdout.trim();
  } catch {
    return null;
  }
}


function isLocalization(instance) {
  return instance.family === "localization-only" || instance.family === "localization";
}

function groundTruthZoneHit(instance, zoneFilePaths) {
  const truth = instance.groundTruthCoreFiles ?? instance.groundTruthFiles ?? [];
  if (!truth.length) return null;
  const owned = new Set(zoneFilePaths);
  return truth.every((filePath) => owned.has(filePath));
}

async function executeCell(cell, metadata, options) {
  const record = makeRecord(cell, metadata);
  const workspace = path.join(
    RESULTS_ROOT,
    "workspaces",
    metadata.batch,
    cell.cellKey.replaceAll(/[^A-Za-z0-9_.-]/g, "_")
  );
  let completed = false;
  let executionTimedOut = false;
  try {
    await createWorktree({
      repo: cell.instance.repo,
      commit: cell.instance.baseCommit,
      workspace
    });
    const timeoutMs = options.timeoutMin * 60_000;
    const setup = await setupWorkspace(cell.instance, workspace, { timeoutMs });
    record.harness.setupMs = setup.durationMs;
    const localization = isLocalization(cell.instance);
    const promptBase = baseTaskPrompt(workspace, cell.instance.promptText, { localization });

    if (cell.condition.startsWith("A")) {
      let prompt = promptBase;
      if (cell.condition === "A1") {
        const naive = await buildA1Context(workspace, cell.instance.promptText);
        prompt = appendContext(prompt, "Deterministic naive retrieval context", naive.context);
        record.context.bytes = naive.bytes;
      } else if (cell.condition === "A2") {
        await indexWorkspace({
          workspace,
          repo: cell.instance.repo,
          sha: cell.instance.baseCommit
        });
        const assemblyStarted = performance.now();
        const assembled = await routeAndPack(workspace, cell.instance.promptText, { timeoutMs });
        const serialized = JSON.stringify(assembled.pack);
        prompt = appendContext(prompt, "AgentNet context pack (JSON)", serialized);
        record.routing.zoneId = assembled.route.zoneId;
        record.routing.hops = assembled.route.hops;
        record.routing.confidence = assembled.route.confidence;
        record.routing.groundTruthZoneHit = groundTruthZoneHit(
          cell.instance,
          assembled.zoneFilePaths
        );
        record.context.bytes = Buffer.byteLength(serialized);
        record.context.truncated = assembled.pack.truncated;
        record.context.assemblyMs = Math.round(performance.now() - assemblyStarted);
        record.harness.provider = assembled.provider ?? null;
      }

      const execution = await executeCursorAgent({
        workspace,
        model: cell.model,
        prompt,
        timeoutMs,
        dryRun: options.dryRun,
        readOnly: localization
      });
      if (options.dryRun) {
        process.stdout.write(`${execution.command}\n`);
        completed = true;
        return null;
      }
      Object.assign(record.executor, {
        wallMs: execution.wallMs,
        tokensIn: execution.tokensIn ?? null,
        tokensOut: execution.tokensOut ?? null,
        turns: execution.turns ?? null
      });
      if (execution.timedOut) {
        record.outcome = "timeout";
        executionTimedOut = true;
      } else if (localization) {
        const predicted = parseLocalizationAnswer(execution.answer, workspace);
        const score = localizationScore(predicted, cell.instance);
        record.localization = { precision: score.precision, recall: score.recall };
        record.localization.predicted = score.predicted;
        record.outcome = "pass";
        completed = true;
        return record;
      }
    } else {
      await indexWorkspace({
        workspace,
        repo: cell.instance.repo,
        sha: cell.instance.baseCommit
      });
      const started = performance.now();
      const internal = await executeInternalCondition({
        workspace,
        condition: cell.condition,
        promptText: cell.instance.promptText,
        model: cell.model,
        timeoutMs
      });
      record.executor.wallMs = Math.round(performance.now() - started);
      record.harness.provider = internal.provider ?? null;
      record.executor.proposalBytes = internal.proposalBytes;
      record.executor.filesTouched = internal.filesTouched;
      record.executor.applyFailures = internal.applied.filter((entry) => entry.status === "failed");
      if (internal.route) {
        record.routing.zoneId = internal.route.zoneId;
        record.routing.hops = internal.route.hops;
        record.routing.confidence = internal.route.confidence;
        record.routing.groundTruthZoneHit = groundTruthZoneHit(
          cell.instance,
          internal.zoneFilePaths
        );
      } else {
        record.routing.zoneId = internal.zoneId;
        record.routing.hops = 0;
      }
    }

    const artifactPath = path.join(
      path.dirname(metadata.resultPath),
      "artifacts",
      metadata.batch,
      `${cell.cellKey.replaceAll(/[^A-Za-z0-9_.-]/g, "_")}.patch`
    );
    await snapshotPatch(workspace, artifactPath);
    const patch = await diffStats(workspace);
    record.patch = {
      ...patch,
      artifact: path.relative(BENCH_ROOT, artifactPath)
    };
    if (executionTimedOut) {
      completed = true;
      return record;
    }
    const validator = await validateWorkspace(cell.instance, workspace, options.timeoutMin * 60_000);
    record.validator = {
      exitCode: validator.exitCode,
      durationMs: validator.durationMs,
      outputTail: validator.outputTail
    };
    record.outcome = validator.timedOut ? "timeout" : validator.exitCode === 0 ? "pass" : "fail";
    completed = true;
    return record;
  } catch (error) {
    record.outcome = "harness-error";
    record.harness.error = error instanceof Error ? error.stack ?? error.message : String(error);
    return record;
  } finally {
    if (completed) {
      try {
        await destroyWorktree({ repo: cell.instance.repo, workspace });
      } catch (error) {
        // Cleanup failure must not mask the record or kill sibling workers.
        console.error(`worktree cleanup failed for ${cell.cellKey}:`, error);
      }
    }
  }
}

async function runBounded(cells, concurrency, worker) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, cells.length) }, async () => {
    while (next < cells.length) {
      const index = next;
      next += 1;
      await worker(cells[index]);
    }
  }));
}

async function main() {
  await loadRepoDotEnv();
  const options = parseArgs(process.argv.slice(2));
  const loaded = await Promise.all(options.instanceSpecs.map(loadInstanceSpec));
  const instances = [];
  for (const instance of loaded.flatMap((entry) => entry.instances)) {
    if (!options.allowUnverified && !isLocalization(instance) && instance.status !== "verified") {
      process.stdout.write(
        `${instance.id}: skipped (status is ${instance.status ?? "unset"}; pass --allow-unverified to run)\n`
      );
      continue;
    }
    instances.push(instance);
  }
  await Promise.all([...new Set(instances.map((instance) => instance.repo))].map(ensureRepo));
  const date = new Date().toISOString().slice(0, 10);
  const runDirectory = path.join(RESULTS_ROOT, "runs", date);
  await ensureDir(runDirectory);
  const resultPath = path.join(runDirectory, `${options.batch}.jsonl`);
  const [benchGitSha, agentnetGitSha] = await Promise.all([
    gitSha(BENCH_ROOT),
    gitSha(AGENTNET_ROOT)
  ]);
  const metadata = {
    batch: options.batch,
    seed: options.seed,
    harnessGitSha: benchGitSha,
    resultPath
  };
  const cells = [];
  for (const instance of instances) {
    for (const condition of options.conditions) {
      for (const model of options.models) {
        for (let runIndex = 0; runIndex < options.n; runIndex += 1) {
          cells.push({
            instance,
            condition,
            model,
            runIndex,
            cellKey: `${instance.id}|${condition}|${model}|r${String(runIndex)}`
          });
        }
      }
    }
  }
  const manifest = {
    batch: options.batch,
    createdAt: new Date().toISOString(),
    harnessGitSha: benchGitSha,
    agentnetGitSha,
    agentnetDistSha: await distFingerprint(),
    nodeVersion: process.version,
    seed: options.seed,
    models: options.models,
    conditions: options.conditions,
    instanceIds: instances.map((instance) => instance.id),
    instanceListHash: sha256(JSON.stringify(instances))
  };
  if (!options.dryRun) {
    const batchDirectory = await ensureDir(path.join(runDirectory, options.batch));
    await writeFile(
      path.join(batchDirectory, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8"
    );
  }

  const lockPath = `${resultPath}.lock`;
  await withDirLock(lockPath, async () => {
    // Read completed cells inside the lock: a queued second invocation must
    // see everything the first one recorded before choosing its work.
    const existing = options.dryRun ? new Set() : await existingCellKeys(resultPath);
    const pending = seededShuffle(
      cells.filter((cell) => !existing.has(cell.cellKey)),
      options.seed
    );
    const writtenKeys = new Set(existing);
    let writeChain = Promise.resolve();
    await runBounded(pending, options.concurrency, async (cell) => {
      const record = await executeCell(cell, metadata, options);
      if (!record) return;
      writeChain = writeChain.then(async () => {
        if (writtenKeys.has(record.cellKey)) {
          console.error(`skipping duplicate record for ${record.cellKey}`);
          return;
        }
        writtenKeys.add(record.cellKey);
        await appendRecord(resultPath, record);
      });
      await writeChain;
      process.stdout.write(`${record.cellKey}: ${record.outcome}\n`);
    });
  }, { staleMs: (options.timeoutMin + 30) * 60_000 });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  });
}
