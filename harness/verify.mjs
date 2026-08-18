#!/usr/bin/env node
import { utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorktree, destroyWorktree, fetchPullRequest } from "./lib/repos.mjs";
import { setupWorkspace } from "./lib/setup.mjs";
import { checkoutPaths, runValidator } from "./lib/validate.mjs";
import { RESULTS_ROOT, parseCommand, readJson, tailBytes } from "./lib/util.mjs";

function parseArgs(argv) {
  const options = { timeoutMin: 25, plumbingOnly: false, instanceFiles: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--instances") options.instanceFiles.push(argv[++index]);
    else if (arg === "--timeout-min") options.timeoutMin = Number(argv[++index]);
    else if (arg === "--plumbing-only") options.plumbingOnly = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.instanceFiles.length) throw new Error("--instances is required.");
  return options;
}

function parseInstanceSpec(spec) {
  const splitAt = spec.lastIndexOf(":");
  if (splitAt === -1) return { filePath: spec, filter: null };
  return {
    filePath: spec.slice(0, splitAt),
    filter: spec.slice(splitAt + 1)
  };
}

async function verifyInstance(instance, options) {
  const workspaceRoot = path.join(
    RESULTS_ROOT,
    "workspaces",
    `verify-${instance.id}-${process.pid}`
  );
  if (options.plumbingOnly) {
    await createWorktree({
      repo: instance.repo,
      commit: instance.baseCommit,
      workspace: workspaceRoot
    });
    try {
      const setup = await setupWorkspace(instance, workspaceRoot, {
        timeoutMs: options.timeoutMin * 60_000
      });
      const validator = await runValidator(
        instance,
        workspaceRoot,
        options.timeoutMin * 60_000
      );
      return {
        verified: validator.exitCode === 0 && !validator.timedOut,
        plumbing: true,
        setupMs: setup.durationMs,
        validator
      };
    } finally {
      await destroyWorktree({ repo: instance.repo, workspace: workspaceRoot });
    }
  }

  if (!instance.prNumber) throw new Error(`${instance.id} has no prNumber.`);
  const prRef = await fetchPullRequest(instance.repo, instance.prNumber);
  const fixedWorkspace = `${workspaceRoot}-fixed`;
  const bareWorkspace = `${workspaceRoot}-bare`;
  let fixedCreated = false;
  let bareCreated = false;
  try {
    await createWorktree({
      repo: instance.repo,
      commit: instance.baseCommit,
      workspace: fixedWorkspace
    });
    fixedCreated = true;
    await createWorktree({
      repo: instance.repo,
      commit: instance.baseCommit,
      workspace: bareWorkspace
    });
    bareCreated = true;
    const setupStarted = performance.now();
    const [fixedSetup, bareSetup] = await Promise.all([
      setupWorkspace(instance, fixedWorkspace, {
        timeoutMs: options.timeoutMin * 60_000
      }),
      setupWorkspace(instance, bareWorkspace, {
        timeoutMs: options.timeoutMin * 60_000
      })
    ]);
    const setupWallMs = Math.round(performance.now() - setupStarted);
    await checkoutPaths(
      fixedWorkspace,
      prRef,
      [...new Set([...(instance.groundTruthFiles ?? []), ...(instance.testFiles ?? [])])]
    );
    const fixed = await runValidator(instance, fixedWorkspace, options.timeoutMin * 60_000);

    await checkoutPaths(bareWorkspace, prRef, instance.testFiles ?? []);
    if (instance.repo === "tokio-rs/tokio") {
      await touchPaths(bareWorkspace, instance.groundTruthFiles ?? []);
    }
    const bare = await runValidator(instance, bareWorkspace, options.timeoutMin * 60_000);
    return {
      verified: fixed.exitCode === 0 && !fixed.timedOut && bare.exitCode !== 0 && !bare.timedOut,
      setupMs: {
        fixed: fixedSetup.durationMs,
        bare: bareSetup.durationMs,
        wall: setupWallMs
      },
      fixed,
      bare
    };
  } finally {
    const cleanup = [];
    if (fixedCreated) cleanup.push(destroyWorktree({ repo: instance.repo, workspace: fixedWorkspace }));
    if (bareCreated) cleanup.push(destroyWorktree({ repo: instance.repo, workspace: bareWorkspace }));
    await Promise.all(cleanup);
  }
}

function resolveValidateCmd(instance) {
  const command = instance.validateCmd ?? (
    typeof instance.validateHint === "string"
      ? instance.validateHint.replace(/^hint:\s*/i, "").trim()
      : ""
  );
  if (!command || (Array.isArray(command) && command.length === 0)) {
    throw new Error(`${instance.id} has no validateCmd or usable validateHint.`);
  }
  const argv = parseCommand(command);
  if (instance.repo === "django/django" && argv[0] === "./runtests.py") {
    return [".bench-venv/bin/python", "tests/runtests.py", ...argv.slice(1)];
  }
  return argv;
}

async function touchPaths(workspace, paths) {
  const now = new Date();
  await Promise.all(paths.map((filePath) => {
    const absolute = path.join(workspace, filePath);
    return utimes(absolute, now, now);
  }));
}

function rejectionReason(result) {
  if (result.plumbing) {
    if (result.validator.timedOut) return "Validator timed out.";
    return `Validator exited ${String(result.validator.exitCode)}.`;
  }
  if (result.fixed.timedOut) return "Ground-truth validator timed out.";
  if (result.fixed.exitCode !== 0) {
    if (result.fixed.outputTail.includes("node_modules/@types/mdx") &&
        result.fixed.outputTail.includes("Cannot find namespace 'JSX'")) {
      return "Ground-truth dts validation is contaminated by the parent workspace's @types/mdx package and fails before reaching the regression.";
    }
    const detail = tailBytes(result.fixed.outputTail.trim(), 4_000);
    return `Ground-truth patch failed validation (exit ${String(result.fixed.exitCode)}): ${detail}`;
  }
  if (result.bare.timedOut) return "Bare-base validator timed out.";
  if (result.bare.exitCode === 0) return "Bare base passed; the validator is vacuous.";
  return "Verification gates did not pass.";
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let failures = 0;
  for (const spec of options.instanceFiles) {
    const { filePath, filter } = parseInstanceSpec(spec);
    const instances = await readJson(filePath);
    if (!Array.isArray(instances)) throw new Error(`${filePath} must contain a JSON array.`);
    let changed = false;
    for (const instance of instances.filter((candidate) => !filter || candidate.id.includes(filter))) {
      try {
        instance.validateCmd = resolveValidateCmd(instance);
        const result = await verifyInstance(instance, options);
        const setupMs = typeof result.setupMs === "number" ? result.setupMs : result.setupMs.wall;
        const validateMs = result.plumbing
          ? result.validator.durationMs
          : result.fixed.durationMs + result.bare.durationMs;
        process.stdout.write(
          `${instance.id}: ${result.verified ? "verified" : "rejected"} ` +
          `(setup ${String(setupMs)}ms, validate ${String(validateMs)}ms)\n`
        );
        if (!result.verified) process.stdout.write(`  ${rejectionReason(result)}\n`);
        if (!result.verified) failures += 1;
        if (!options.plumbingOnly) {
          instance.status = result.verified ? "verified" : "rejected";
          if (result.verified) delete instance.rejectReason;
          else instance.rejectReason = rejectionReason(result);
          changed = true;
        }
      } catch (error) {
        failures += 1;
        const rawMessage = error instanceof Error ? error.message : String(error);
        const message = rawMessage.includes("libmemcached/memcached.h")
          ? "Django test requirements could not install: pylibmc needs the missing libmemcached/memcached.h header."
          : tailBytes(rawMessage, 2_000);
        process.stdout.write(`${instance.id}: rejected (${message})\n`);
        if (!options.plumbingOnly) {
          instance.status = "rejected";
          instance.rejectReason = `Verification error: ${message}`;
          changed = true;
        }
      }
    }
    if (changed) {
      await writeFile(filePath, `${JSON.stringify(instances, null, 2)}\n`, "utf8");
    }
  }
  if (failures) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    process.exitCode = 1;
  });
}
