import { access, rm } from "node:fs/promises";
import path from "node:path";
import { RESULTS_ROOT, ensureDir, sh, withDirLock } from "./util.mjs";

const REPO_CACHE = path.join(RESULTS_ROOT, ".cache/repos");

function repoParts(repo) {
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(repo);
  if (!match) throw new Error(`Invalid GitHub repository name: ${repo}`);
  return { owner: match[1], name: match[2] };
}

export function cachedRepoPath(repo) {
  const { owner, name } = repoParts(repo);
  return path.join(REPO_CACHE, `${owner}__${name}`);
}

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

export async function ensureRepo(repo) {
  const cachePath = cachedRepoPath(repo);
  if (!(await exists(path.join(cachePath, ".git")))) {
    await ensureDir(path.dirname(cachePath));
    await sh("git", ["clone", `https://github.com/${repo}.git`, cachePath], {
      timeoutMs: 20 * 60_000
    });
  }
  return cachePath;
}

// Concurrent `git worktree add/remove` against one cached clone race on the
// repo lock and fail with exit 128, so all worktree mutations are serialized
// per repo across processes.
function repoLockPath(cachePath) {
  return `${cachePath}.bench-lock`;
}

export async function createWorktree({ repo, commit, workspace }) {
  const cachePath = await ensureRepo(repo);
  await ensureDir(path.dirname(workspace));
  await rm(workspace, { recursive: true, force: true });
  await withDirLock(repoLockPath(cachePath), async () => {
    // Killed runs leave "missing but already registered" worktree entries
    // that make the next add for the same path fail with exit 128.
    await sh("git", ["-C", cachePath, "worktree", "prune"]);
    await sh("git", ["-C", cachePath, "worktree", "add", "--detach", workspace, commit], {
      timeoutMs: 5 * 60_000
    });
  });
  return { cachePath, workspace };
}

export async function destroyWorktree({ repo, workspace }) {
  const cachePath = cachedRepoPath(repo);
  if (await exists(path.join(cachePath, ".git"))) {
    await withDirLock(repoLockPath(cachePath), async () => {
      await sh("git", ["-C", cachePath, "worktree", "remove", "--force", workspace], {
        allowExitCodes: [0, 128]
      });
      await sh("git", ["-C", cachePath, "worktree", "prune"]);
    });
  }
  await rm(workspace, { recursive: true, force: true });
}

export async function fetchPullRequest(repo, prNumber) {
  const cachePath = await ensureRepo(repo);
  const ref = `refs/bench/pr-${String(prNumber)}`;
  const found = await sh("git", ["-C", cachePath, "show-ref", "--verify", "--quiet", ref], {
    allowExitCodes: [0, 1]
  });
  if (found.exitCode !== 0) {
    await sh(
      "git",
      ["-C", cachePath, "fetch", "origin", `pull/${String(prNumber)}/head:${ref}`],
      { timeoutMs: 10 * 60_000 }
    );
  }
  return ref;
}
