import { readFile } from "node:fs/promises";
import path from "node:path";
import { sh } from "./util.mjs";

const STOPWORDS = new Set([
  "about", "after", "again", "against", "also", "among", "because", "been",
  "before", "being", "between", "both", "cannot", "change", "could", "does",
  "doing", "during", "each", "from", "have", "having", "implement", "into",
  "itself", "make", "modify", "only", "other", "should", "some", "such",
  "than", "that", "their", "them", "then", "there", "these", "they", "this",
  "through", "under", "using", "very", "what", "when", "where", "which",
  "while", "with", "would", "your"
]);

export function retrievalTerms(promptText) {
  const counts = new Map();
  for (const token of promptText.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (token.length < 4 || STOPWORDS.has(token)) continue;
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 12)
    .map(([token]) => token);
}

export async function rankNaiveFiles(workspace, promptText) {
  const tracked = (await sh("git", ["-C", workspace, "ls-files", "-z"])).stdout
    .split("\0")
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right));
  const scores = new Map(tracked.map((filePath) => [filePath, 0]));
  const terms = retrievalTerms(promptText);
  for (const term of terms) {
    const result = await sh(
      "git",
      ["-C", workspace, "grep", "-c", "-I", "-e", term, "--"],
      { allowExitCodes: [0, 1] }
    );
    for (const line of result.stdout.trim().split("\n").filter(Boolean)) {
      const match = /^(.*):(\d+)$/.exec(line);
      if (match && scores.has(match[1])) {
        scores.set(match[1], scores.get(match[1]) + Number(match[2]));
      }
    }
  }
  return {
    terms,
    files: [...scores]
      .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
      .map(([filePath, score]) => ({ path: filePath, score }))
  };
}

export async function buildA1Context(workspace, promptText) {
  const ranking = await rankNaiveFiles(workspace, promptText);
  const top = ranking.files.slice(0, 20);
  const excerpts = [];
  for (const entry of top.slice(0, 3)) {
    const source = await readFile(path.join(workspace, entry.path), "utf8");
    excerpts.push(`--- ${entry.path} ---\n${source.split(/\r?\n/).slice(0, 400).join("\n")}`);
  }
  const context = [
    "Naive retrieval terms:",
    ranking.terms.join(", ") || "(none)",
    "",
    "Top tracked files:",
    ...top.map((entry) => `${entry.path}\t${String(entry.score)}`),
    "",
    "Top file contents (at most 400 lines each):",
    excerpts.join("\n\n")
  ].join("\n");
  return {
    context,
    bytes: Buffer.byteLength(context),
    terms: ranking.terms,
    rankedPaths: ranking.files.map((entry) => entry.path),
    topPaths: top.map((entry) => entry.path)
  };
}

export function baseTaskPrompt(workspace, promptText, { localization = false } = {}) {
  const order = localization
    ? "Return only a JSON array of repository-relative file paths that must change. Do not modify files."
    : "Implement the change. Modify only non-test source files unless new tests are explicitly requested. Do not commit.";
  return [
    `You are working in ${workspace}. ${promptText}`,
    order,
    "Do not consult the upstream repository, its issue tracker, or the fix itself."
  ].join("\n");
}

export function appendContext(prompt, label, context) {
  return `${prompt}\n\n${label}:\n${context}`;
}
