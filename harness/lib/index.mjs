import { access, cp, rename, rm } from "node:fs/promises";
import path from "node:path";
import { buildProject } from "./agentnetApi.mjs";
import { RESULTS_ROOT, distFingerprint, ensureDir } from "./util.mjs";

const INDEX_CACHE = path.join(RESULTS_ROOT, ".cache/agentnet");

// The dist fingerprint is part of the key: artifacts produced by an older
// AgentNet build (e.g. pre-generations) must not satisfy a newer one.
async function cacheName(repo, sha) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new Error(`Invalid repository cache key: ${repo}`);
  }
  if (!/^[A-Za-z0-9_.-]+$/.test(sha)) throw new Error(`Invalid commit cache key: ${sha}`);
  const dist = (await distFingerprint()).slice(0, 12);
  return `${repo.replace("/", "__")}@${sha}@dist-${dist}`;
}

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

export async function indexCachePath(repo, sha) {
  return path.join(INDEX_CACHE, await cacheName(repo, sha), ".agentnet");
}

export async function indexWorkspace({ workspace, repo, sha, deterministic = false }) {
  const cachePath = await indexCachePath(repo, sha);
  const target = path.join(workspace, ".agentnet");
  if (await exists(path.join(cachePath, "governance.json"))) {
    await rm(target, { recursive: true, force: true });
    await cp(cachePath, target, { recursive: true });
    return { cached: true, cachePath };
  }

  await rm(target, { recursive: true, force: true });
  // Generous budget: large repos index in ~3 minutes solo but contend badly
  // for CPU when several batches run at once.
  const build = await buildProject(workspace, { deterministic, timeoutMs: 45 * 60_000 });
  const temporary = `${path.dirname(cachePath)}.tmp-${process.pid}-${Date.now()}`;
  await ensureDir(temporary);
  await cp(target, path.join(temporary, ".agentnet"), { recursive: true });
  await ensureDir(path.dirname(path.dirname(cachePath)));
  try {
    await rename(temporary, path.dirname(cachePath));
  } catch (error) {
    if (!(await exists(cachePath))) throw error;
    await rm(temporary, { recursive: true, force: true });
  }
  return { cached: false, cachePath, build };
}
