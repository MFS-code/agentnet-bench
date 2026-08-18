import { runInternalBuild } from "./agentnetApi.mjs";

export async function executeInternalCondition({
  workspace,
  condition,
  promptText,
  model,
  deterministic = false,
  timeoutMs
}) {
  return runInternalBuild(
    { workspace, condition, promptText },
    { deterministic, timeoutMs, model }
  );
}
