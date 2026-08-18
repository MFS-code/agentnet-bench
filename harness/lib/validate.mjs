import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchPullRequest } from "./repos.mjs";
import { setupEnvironment } from "./setup.mjs";
import { BENCH_ROOT, parseCommand, sh, tailBytes } from "./util.mjs";

async function pathExistsAt(workspace, revision, filePath) {
  const result = await sh(
    "git",
    ["-C", workspace, "cat-file", "-e", `${revision}:${filePath}`],
    { allowExitCodes: [0, 128] }
  );
  return result.exitCode === 0;
}

export async function checkoutPaths(workspace, revision, paths) {
  for (const filePath of paths) {
    const absolute = path.resolve(workspace, filePath);
    const root = path.resolve(workspace);
    if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
      throw new Error(`Instance path escapes the workspace: ${filePath}`);
    }
    if (await pathExistsAt(workspace, revision, filePath)) {
      await sh("git", ["-C", workspace, "checkout", revision, "--", filePath]);
    } else {
      await rm(absolute, { recursive: true, force: true });
    }
  }
}

export async function installHeldOutTests(instance, workspace) {
  if (instance.heldoutDir) {
    return null;
  }
  const testFiles = instance.testFiles ?? [];
  await checkoutPaths(workspace, "HEAD", testFiles);
  if (instance.prNumber) {
    const prRef = await fetchPullRequest(instance.repo, instance.prNumber);
    await checkoutPaths(workspace, prRef, testFiles);
    return prRef;
  }
  if (testFiles.length > 0) {
    throw new Error(`Instance ${instance.id} has testFiles but no prNumber or heldoutDir.`);
  }
  return null;
}

export async function snapshotPatch(workspace, artifactPath) {
  await sh("git", ["-C", workspace, "add", "-N", "--", "."]);
  const result = await sh("git", ["-C", workspace, "diff", "--binary", "HEAD"]);
  await mkdir(path.dirname(artifactPath), { recursive: true });
  await writeFile(artifactPath, result.stdout, "utf8");
  return result.stdout;
}

export async function runValidator(instance, workspace, timeoutMs) {
  const command = typeof instance.validateCmd === "string"
    ? instance.validateCmd.replaceAll("${BENCH_ROOT}", BENCH_ROOT)
    : instance.validateCmd;
  const argv = parseCommand(command);
  const setupEnv = setupEnvironment(instance);
  const env = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "SHELL", "USER", "LANG", "LC_ALL"]) {
    if (setupEnv[key] !== undefined) env[key] = setupEnv[key];
  }
  if (setupEnv.CARGO_TARGET_DIR !== undefined) env.CARGO_TARGET_DIR = setupEnv.CARGO_TARGET_DIR;
  Object.assign(env, instance.validateEnv ?? {}, { CI: "1" });
  let file = argv[0];
  let args = argv.slice(1);
  if (instance.dockerImage) {
    file = "docker";
    args = [
      "run", "--rm",
      "-v", `${workspace}:/w`,
      "-w", "/w",
      instance.dockerImage,
      ...argv
    ];
  }
  const result = await sh(file, args, {
    cwd: workspace,
    env,
    timeoutMs,
    maxOutputBytes: 8_192,
    tailOutput: true,
    allowExitCodes: Array.from({ length: 256 }, (_, index) => index)
  });
  return {
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    timedOut: result.timedOut,
    outputTail: tailBytes(`${result.stdout}${result.stderr}`)
  };
}

export async function validateWorkspace(instance, workspace, timeoutMs) {
  await installHeldOutTests(instance, workspace);
  return runValidator(instance, workspace, timeoutMs);
}
