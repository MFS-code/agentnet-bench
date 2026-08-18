import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BENCH_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const RESULTS_ROOT = path.join(BENCH_ROOT, "results");
export const AGENTNET_ROOT = process.env.AGENTNET_ROOT
  ? path.resolve(process.env.AGENTNET_ROOT)
  : null;

export function requireAgentnetRoot() {
  if (!AGENTNET_ROOT) {
    throw new Error(
      "Set AGENTNET_ROOT to a built AgentNet checkout "
      + "(git clone https://github.com/MFS-code/agentnet-code && npm ci && npm run build)"
    );
  }
  return AGENTNET_ROOT;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function cleanEnv(extra = {}, { stripAnthropic = false } = {}) {
  const env = { ...process.env, ...extra };
  for (const key of Object.keys(env)) {
    if (/^(npm_|NPM_)/.test(key)) {
      delete env[key];
    }
  }
  if (stripAnthropic) {
    delete env.ANTHROPIC_API_KEY;
    delete env.CLAUDE_API_KEY;
  }
  return env;
}

export async function sh(file, args = [], options = {}) {
  const {
    cwd = BENCH_ROOT,
    env = process.env,
    timeoutMs = 0,
    allowExitCodes = [0],
    input,
    maxOutputBytes = 16 * 1024 * 1024,
    tailOutput = false
  } = options;
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    const timer = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
        }, timeoutMs)
      : null;

    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.length;
      if (tailOutput) {
        stdout.splice(0, stdout.length, Buffer.concat([...stdout, chunk]).subarray(-maxOutputBytes));
      } else if (stdoutBytes <= maxOutputBytes) {
        stdout.push(chunk);
      }
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.length;
      if (tailOutput) {
        stderr.splice(0, stderr.length, Buffer.concat([...stderr, chunk]).subarray(-maxOutputBytes));
      } else if (stderrBytes <= maxOutputBytes) {
        stderr.push(chunk);
      }
    });
    child.on("error", reject);
    child.on("close", (exitCode, signal) => {
      if (timer) clearTimeout(timer);
      const result = {
        exitCode,
        signal,
        timedOut,
        durationMs: Math.round(performance.now() - started),
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8")
      };
      if (timedOut || allowExitCodes.includes(exitCode)) {
        resolve(result);
        return;
      }
      const detail = result.stderr.trim() || result.stdout.trim();
      reject(new Error(`${file} exited ${String(exitCode)}${detail ? `: ${detail}` : ""}`));
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export function parseCommand(command) {
  if (Array.isArray(command)) return command.map(String);
  if (typeof command !== "string" || !command.trim()) {
    throw new Error("validateCmd must be a non-empty string or argv array.");
  }
  const args = [];
  let token = "";
  let quote = null;
  let escaped = false;
  for (const char of command.trim()) {
    if (escaped) {
      token += char;
      escaped = false;
    } else if (char === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote) {
      if (char === quote) quote = null;
      else token += char;
    } else if (char === "'" || char === "\"") {
      quote = char;
    } else if (/\s/.test(char)) {
      if (token) {
        args.push(token);
        token = "";
      }
    } else if (/[|&;<>()`$]/.test(char)) {
      throw new Error(`validateCmd contains unsupported shell metacharacter: ${char}`);
    } else {
      token += char;
    }
  }
  if (quote || escaped) throw new Error("validateCmd has an unterminated quote or escape.");
  if (token) args.push(token);
  return args;
}

export function shellDisplay(file, args) {
  const quote = (value) => {
    const text = String(value);
    return /^[A-Za-z0-9_./:=+-]+$/.test(text)
      ? text
      : `'${text.replaceAll("'", "'\\''")}'`;
  };
  return [file, ...args].map(quote).join(" ");
}

export function seededShuffle(values, seed) {
  let state = seed >>> 0;
  const random = () => {
    state += 0x6d2b79f5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const output = [...values];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [output[index], output[swap]] = [output[swap], output[index]];
  }
  return output;
}

export async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

/**
 * Load .env files into process.env (existing env wins). The AgentNet
 * dist API reads provider credentials from process.env; without this, runs
 * started from a plain shell would silently use the deterministic provider.
 */
export async function loadRepoDotEnv() {
  const candidates = [
    ...(AGENTNET_ROOT ? [path.join(AGENTNET_ROOT, ".env")] : []),
    path.join(BENCH_ROOT, ".env")
  ];
  let loaded = false;
  for (const envPath of candidates) {
    let contents;
    try {
      contents = await readFile(envPath, "utf8");
    } catch {
      continue;
    }
    for (const line of contents.split("\n")) {
      const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
      if (!match) continue;
      const [, key, rawValue] = match;
      const value = /^(["']).*\1$/.test(rawValue) ? rawValue.slice(1, -1) : rawValue;
      process.env[key] ??= value;
    }
    loaded = true;
  }
  return loaded;
}

export async function ensureDir(directory) {
  await mkdir(directory, { recursive: true });
  return directory;
}

const DIST_FINGERPRINT_FILES = [
  "dist/src/orchestration/build.js",
  "dist/src/agents/runtime.js",
  "dist/src/context/local.js",
  "dist/src/agents/chat.js",
  "dist/src/build/apply.js"
];

let distFingerprintPromise = null;

/**
 * Content hash over the dist modules the harness calls into. Missing files
 * (pre-merge builds) hash as sentinels so the fingerprint still changes when
 * they appear. Used in run manifests and to invalidate index caches when
 * AgentNet's build changes.
 */
export function distFingerprint() {
  distFingerprintPromise ??= (async () => {
    if (!AGENTNET_ROOT) return sha256("agentnet-root-unset");
    const contents = await Promise.all(DIST_FINGERPRINT_FILES.map(async (filePath) => {
      try {
        return await readFile(path.join(AGENTNET_ROOT, filePath));
      } catch {
        return Buffer.from(`missing:${filePath}`);
      }
    }));
    return sha256(Buffer.concat(contents));
  })();
  return distFingerprintPromise;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Cross-process mutex via atomic mkdir. Guards git worktree operations that
 * share a cached clone, and batch result files. A lock older than staleMs is
 * assumed abandoned (crashed process) and is broken.
 */
export async function withDirLock(lockPath, fn, { staleMs = 10 * 60_000, pollMs = 500 } = {}) {
  for (;;) {
    try {
      await mkdir(lockPath);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > staleMs) {
          await rm(lockPath, { recursive: true, force: true });
          continue;
        }
      } catch {
        continue;
      }
      await sleep(pollMs);
    }
  }
  try {
    return await fn();
  } finally {
    await rm(lockPath, { recursive: true, force: true });
  }
}

export function tailBytes(value, byteLimit = 8_192) {
  const buffer = Buffer.from(value);
  return buffer.subarray(Math.max(0, buffer.length - byteLimit)).toString("utf8");
}
