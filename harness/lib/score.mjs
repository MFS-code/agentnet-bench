import { sh } from "./util.mjs";

export async function diffStats(workspace) {
  await sh("git", ["-C", workspace, "add", "-N", "--", "."]);
  const [names, numstat] = await Promise.all([
    sh("git", ["-C", workspace, "diff", "--name-only", "HEAD"]),
    sh("git", ["-C", workspace, "diff", "--numstat", "HEAD"])
  ]);
  let additions = 0;
  let deletions = 0;
  for (const line of numstat.stdout.trim().split("\n").filter(Boolean)) {
    const [added, deleted] = line.split("\t");
    if (added !== "-") additions += Number(added);
    if (deleted !== "-") deletions += Number(deleted);
  }
  return {
    files: names.stdout.trim().split("\n").filter(Boolean).sort(),
    additions,
    deletions
  };
}

/**
 * Extract a JSON array of paths from a model answer. Prose or fences around
 * the array are tolerated; an unusable answer returns null and must be scored
 * as a task failure (P/R = 0), never as a harness error.
 */
export function parseLocalizationAnswer(answer, workspace = null) {
  const candidates = [];
  const trimmed = (answer ?? "").trim();
  candidates.push(trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
  const first = trimmed.indexOf("[");
  const last = trimmed.lastIndexOf("]");
  if (first !== -1 && last > first) candidates.push(trimmed.slice(first, last + 1));
  for (const candidate of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      continue;
    }
    if (!Array.isArray(parsed) || parsed.some((entry) => typeof entry !== "string")) continue;
    const normalized = parsed.map((entry) => {
      let value = entry.trim().replaceAll("\\", "/");
      if (workspace) {
        const prefix = `${workspace.replaceAll("\\", "/").replace(/\/$/, "")}/`;
        if (value.startsWith(prefix)) value = value.slice(prefix.length);
      }
      while (value.startsWith("./")) value = value.slice(2);
      return value;
    });
    return [...new Set(normalized)].sort();
  }
  return null;
}

export function localizationScore(predicted, instance) {
  const truth = new Set(instance.groundTruthCoreFiles ?? instance.groundTruthFiles ?? []);
  if (predicted === null) {
    return {
      precision: 0,
      recall: 0,
      predicted: null,
      truth: [...truth].sort(),
      unparseable: true
    };
  }
  const choices = new Set(predicted);
  let hits = 0;
  for (const filePath of choices) {
    if (truth.has(filePath)) hits += 1;
  }
  return {
    precision: choices.size === 0 ? (truth.size === 0 ? 1 : 0) : hits / choices.size,
    recall: truth.size === 0 ? 1 : hits / truth.size,
    predicted: [...choices].sort(),
    truth: [...truth].sort()
  };
}
