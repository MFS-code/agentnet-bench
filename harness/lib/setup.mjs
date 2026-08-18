import { readFile } from "node:fs/promises";
import path from "node:path";
import { RESULTS_ROOT, ensureDir, sh } from "./util.mjs";

const SETUP_COMMANDS = new Map([
  ["fastify/fastify", [["npm", "ci", "--no-audit", "--no-fund"]]],
  ["vuejs/core", [["pnpm", "install", "--frozen-lockfile", "--prefer-offline"]]],
  ["redis/redis", [["make", "-j8"]]],
  ["tokio-rs/tokio", []],
  [
    "django/django",
    [
      ["python3", "-m", "venv", ".bench-venv"],
      [".bench-venv/bin/pip", "install", "-q", "-e", "."]
    ]
  ],
  ["gohugoio/hugo", []],
  ["mit-pdos/xv6-riscv", []]
]);

const RUST_REPOS = new Set(["tokio-rs/tokio"]);

function validateSetupCommands(instance, commands) {
  if (!Array.isArray(commands)) {
    throw new Error(`${instance.id}: setupCmds must be an array of argv arrays.`);
  }
  return commands.map((argv, index) => {
    if (!Array.isArray(argv) || argv.length === 0) {
      throw new Error(`${instance.id}: setupCmds[${String(index)}] must be a non-empty argv array.`);
    }
    return argv.map(String);
  });
}

function repoCacheName(repo) {
  return repo.replace("/", "__");
}

export function setupEnvironment(instance) {
  const env = { ...process.env };
  if (instance.repo === "vuejs/core") {
    env.PUPPETEER_SKIP_DOWNLOAD = "1";
    env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
  }
  if (RUST_REPOS.has(instance.repo)) {
    env.CARGO_TARGET_DIR = path.join(
      RESULTS_ROOT,
      ".cache",
      "cargo-target",
      repoCacheName(instance.repo)
    );
  }
  return env;
}

async function pinnedPnpmCommand(workspace, argv) {
  try {
    const packageJson = JSON.parse(await readFile(path.join(workspace, "package.json"), "utf8"));
    const match = /^pnpm@(.+)$/.exec(packageJson.packageManager ?? "");
    if (!match) return null;
    const version = match[1] === "11.13.0" ? "11.13.1" : match[1];
    return ["npx", "-y", `pnpm@${version}`, ...argv.slice(1)];
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function hasNpmLockfile(workspace) {
  for (const fileName of ["package-lock.json", "npm-shrinkwrap.json"]) {
    try {
      await readFile(path.join(workspace, fileName));
      return true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return false;
}

export async function setupWorkspace(instance, workspace, { timeoutMs }) {
  const commands = validateSetupCommands(
    instance,
    instance.setupCmds ?? SETUP_COMMANDS.get(instance.repo) ?? []
  );
  const env = setupEnvironment(instance);
  if (env.CARGO_TARGET_DIR) await ensureDir(env.CARGO_TARGET_DIR);

  const started = performance.now();
  for (const configuredArgv of commands) {
    const argv = instance.repo === "fastify/fastify" &&
      configuredArgv[0] === "npm" &&
      configuredArgv[1] === "ci" &&
      !(await hasNpmLockfile(workspace))
      ? ["npm", "install", "--no-package-lock", "--no-audit", "--no-fund"]
      : configuredArgv;
    const elapsedMs = performance.now() - started;
    const remainingMs = timeoutMs > 0 ? Math.max(1, timeoutMs - elapsedMs) : 0;
    try {
      const result = await sh(argv[0], argv.slice(1), {
        cwd: workspace,
        env,
        timeoutMs: remainingMs
      });
      if (result.timedOut) {
        throw new Error(`${instance.id}: setup command timed out: ${argv.join(" ")}`);
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes("setup command timed out")) throw error;
      if (instance.repo !== "vuejs/core" || argv[0] !== "pnpm") throw error;
      const fallback = await pinnedPnpmCommand(workspace, argv);
      if (!fallback) throw error;
      const fallbackRemainingMs = timeoutMs > 0
        ? Math.max(1, timeoutMs - (performance.now() - started))
        : 0;
      const result = await sh(fallback[0], fallback.slice(1), {
        cwd: workspace,
        env,
        timeoutMs: fallbackRemainingMs
      });
      if (result.timedOut) {
        throw new Error(`${instance.id}: setup command timed out: ${fallback.join(" ")}`);
      }
    }
  }
  return {
    durationMs: Math.round(performance.now() - started),
    commandCount: commands.length
  };
}
