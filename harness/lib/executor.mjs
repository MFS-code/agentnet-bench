import { sh, shellDisplay } from "./util.mjs";

// Left side: model name used in records/CLI. Right side: cursor-agent slug
// (see `cursor-agent --list-models`).
const MODEL_SLUGS = new Map([
  ["gpt-5.6", "gpt-5.6-sol-medium"],
  ["composer-2.5", "composer-2.5"],
  ["sonnet-5", "claude-sonnet-5-thinking-high"]
]);

export function cursorAgentCommand({ workspace, model, prompt, readOnly = false }) {
  const slug = MODEL_SLUGS.get(model) ?? model;
  const args = [
    "-p",
    "--output-format", "json",
    "--force",
    "--trust",
    ...(readOnly ? ["--mode", "ask"] : []),
    "--model", slug,
    "--workspace", workspace,
    prompt
  ];
  return {
    file: "cursor-agent",
    args,
    display: shellDisplay("cursor-agent", args)
  };
}

function numberAt(object, paths) {
  for (const keys of paths) {
    let value = object;
    for (const key of keys) value = value?.[key];
    if (Number.isFinite(value)) return value;
  }
  return null;
}

function parseOutput(stdout) {
  const text = stdout.trim();
  if (!text) return { raw: null, answer: "" };
  const raw = JSON.parse(text);
  const answer = [
    raw.result,
    raw.output,
    raw.message?.content,
    raw.message,
    raw.content
  ].find((value) => typeof value === "string") ?? "";
  return { raw, answer };
}

export async function executeCursorAgent({
  workspace,
  model,
  prompt,
  timeoutMs,
  dryRun = false,
  readOnly = false
}) {
  const command = cursorAgentCommand({ workspace, model, prompt, readOnly });
  if (dryRun) return { dryRun: true, command: command.display };
  const started = performance.now();
  const result = await sh(command.file, command.args, {
    cwd: workspace,
    timeoutMs,
    allowExitCodes: [0, 1]
  });
  const wallMs = Math.round(performance.now() - started);
  if (result.timedOut) {
    return { timedOut: true, wallMs, exitCode: result.exitCode, stderr: result.stderr };
  }
  const parsed = parseOutput(result.stdout);
  return {
    timedOut: false,
    wallMs,
    exitCode: result.exitCode,
    stderr: result.stderr,
    answer: parsed.answer,
    raw: parsed.raw,
    tokensIn: numberAt(parsed.raw, [
      ["usage", "input_tokens"],
      ["usage", "inputTokens"],
      ["input_tokens"]
    ]),
    tokensOut: numberAt(parsed.raw, [
      ["usage", "output_tokens"],
      ["usage", "outputTokens"],
      ["output_tokens"]
    ]),
    turns: numberAt(parsed.raw, [["turns"], ["usage", "turns"]])
  };
}
