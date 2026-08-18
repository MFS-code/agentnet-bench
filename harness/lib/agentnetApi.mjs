import path from "node:path";
import { BENCH_ROOT, cleanEnv, requireAgentnetRoot, sh } from "./util.mjs";

const CHILD = path.join(BENCH_ROOT, "harness/lib/agentnetApiChild.mjs");

async function invoke(operation, payload, options = {}) {
  const deterministic = options.deterministic ?? false;
  if (!deterministic && operation !== "buildProject"
    && !process.env.ANTHROPIC_API_KEY && !process.env.CLAUDE_API_KEY) {
    throw new Error(
      `AgentNet adapter: ${operation} needs a real provider but no ANTHROPIC_API_KEY/`
      + "CLAUDE_API_KEY is set. Call loadRepoDotEnv() first, or pass deterministic: true."
    );
  }
  const agentnetRoot = requireAgentnetRoot();
  const env = cleanEnv(
    {
      AGENTNET_ROOT: agentnetRoot,
      ...(deterministic ? { VITEST: "1" } : {}),
      ...(options.model ? { CLAUDE_MODEL: options.model } : {})
    },
    { stripAnthropic: deterministic }
  );
  const dnsOrder = process.env.BENCH_DNS_RESULT_ORDER;
  const nodeArgs = dnsOrder ? [`--dns-result-order=${dnsOrder}`] : [];
  const result = await sh(process.execPath, [...nodeArgs, CHILD], {
    cwd: agentnetRoot,
    env,
    input: JSON.stringify({ operation, payload }),
    timeoutMs: options.timeoutMs ?? 30 * 60_000,
    allowExitCodes: [0, 1]
  });
  if (result.timedOut) {
    throw new Error(
      `AgentNet adapter timed out after ${String(options.timeoutMs ?? 30 * 60_000)}ms (${operation}).`
    );
  }
  let response;
  try {
    response = JSON.parse(result.stdout);
  } catch {
    const detail = [
      `exitCode=${String(result.exitCode)}`,
      result.signal ? `signal=${String(result.signal)}` : null,
      `stdout=${JSON.stringify((result.stdout ?? "").slice(-400))}`,
      `stderr=${JSON.stringify((result.stderr ?? "").slice(-400))}`
    ].filter(Boolean).join(" ");
    throw new Error(`AgentNet adapter emitted invalid JSON (${operation}): ${detail}`);
  }
  if (!response.ok) throw new Error(response.error || "AgentNet adapter failed.");
  return response.value;
}

export function buildProject(workspace, options) {
  return invoke("buildProject", { workspace }, options);
}

export function routeAndPack(workspace, promptText, options) {
  return invoke("routeAndPack", { workspace, promptText }, options);
}

export function runInternalBuild({ workspace, condition, promptText }, options) {
  return invoke("internalBuild", { workspace, condition, promptText }, options);
}
