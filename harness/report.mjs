#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

function mean(values) {
  const present = values.filter(Number.isFinite);
  return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null;
}

function median(values) {
  const present = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!present.length) return null;
  const middle = Math.floor(present.length / 2);
  return present.length % 2 ? present[middle] : (present[middle - 1] + present[middle]) / 2;
}

export function wilson(successes, total, z = 1.959963984540054) {
  if (total === 0) return [null, null];
  const proportion = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (proportion + (z * z) / (2 * total)) / denominator;
  const margin = z * Math.sqrt(
    (proportion * (1 - proportion) + (z * z) / (4 * total)) / total
  ) / denominator;
  return [Math.max(0, center - margin), Math.min(1, center + margin)];
}

export function mcnemarExact(leftOnly, rightOnly) {
  const discordant = leftOnly + rightOnly;
  if (discordant === 0) return 1;
  const lower = Math.min(leftOnly, rightOnly);
  let probability = 2 ** (-discordant);
  let cumulative = probability;
  for (let successes = 1; successes <= lower; successes += 1) {
    probability *= (discordant - successes + 1) / successes;
    cumulative += probability;
  }
  return Math.min(1, 2 * cumulative);
}

function format(value, digits = 3) {
  return Number.isFinite(value) ? value.toFixed(digits) : "—";
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll("\"", "\"\"")}"` : text;
}

function summarize(records) {
  const grouped = new Map();
  for (const record of records) {
    const key = [record.family, record.condition, record.model].join("\0");
    const group = grouped.get(key) ?? [];
    group.push(record);
    grouped.set(key, group);
  }
  return [...grouped].map(([key, rows]) => {
    const [family, condition, model] = key.split("\0");
    // Localization runs always record outcome "pass"; their metric is P/R,
    // so pass-rate columns would be vacuous for that family.
    const localization = family.startsWith("localization");
    const successes = localization
      ? null
      : rows.filter((row) => row.outcome === "pass").length;
    const [ciLow, ciHigh] = localization ? [null, null] : wilson(successes, rows.length);
    return {
      family,
      condition,
      model,
      runs: rows.length,
      successes,
      successRate: localization ? null : successes / rows.length,
      ciLow,
      ciHigh,
      medianWallMs: median(rows.map((row) => row.executor?.wallMs)),
      medianTokens: median(rows.map((row) => {
        const input = row.executor?.tokensIn;
        const output = row.executor?.tokensOut;
        return Number.isFinite(input) || Number.isFinite(output)
          ? (input ?? 0) + (output ?? 0)
          : null;
      })),
      localizationPrecision: mean(rows.map((row) => row.localization?.precision)),
      localizationRecall: mean(rows.map((row) => row.localization?.recall))
    };
  }).sort((a, b) =>
    a.family.localeCompare(b.family)
    || a.condition.localeCompare(b.condition)
    || a.model.localeCompare(b.model)
  );
}

function comparisons(records) {
  const buckets = new Map();
  for (const record of records) {
    const key = [record.family, record.model].join("\0");
    const bucket = buckets.get(key) ?? [];
    bucket.push(record);
    buckets.set(key, bucket);
  }
  const output = [];
  for (const [key, rows] of buckets) {
    const [family, model] = key.split("\0");
    const conditions = [...new Set(rows.map((row) => row.condition))].sort();
    const byPairKey = new Map(rows.map((row) => [
      `${row.instanceId}\0${String(row.runIndex)}\0${row.condition}`,
      row.outcome === "pass"
    ]));
    for (let leftIndex = 0; leftIndex < conditions.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < conditions.length; rightIndex += 1) {
        const left = conditions[leftIndex];
        const right = conditions[rightIndex];
        const pairRoots = new Set(rows.map((row) => `${row.instanceId}\0${String(row.runIndex)}`));
        let leftOnly = 0;
        let rightOnly = 0;
        let pairs = 0;
        for (const root of pairRoots) {
          const leftKey = `${root}\0${left}`;
          const rightKey = `${root}\0${right}`;
          if (!byPairKey.has(leftKey) || !byPairKey.has(rightKey)) continue;
          pairs += 1;
          const leftPass = byPairKey.get(leftKey);
          const rightPass = byPairKey.get(rightKey);
          if (leftPass && !rightPass) leftOnly += 1;
          if (!leftPass && rightPass) rightOnly += 1;
        }
        output.push({
          family,
          model,
          pair: `${left} vs ${right}`,
          pairs,
          leftOnly,
          rightOnly,
          pExact: mcnemarExact(leftOnly, rightOnly)
        });
      }
    }
  }
  return output;
}

export function renderReport(records) {
  const summary = summarize(records);
  const tests = comparisons(records);
  const markdown = [
    "# AgentNet Benchmark Summary",
    "",
    `Runs: ${String(records.length)}`,
    "",
    "## Outcomes",
    "",
    "| Family | Condition | Model | Pass / N (rate; 95% Wilson CI) | Median wall ms | Median tokens | Loc. P | Loc. R |",
    "|---|---|---|---:|---:|---:|---:|---:|",
    ...summary.map((row) =>
      `| ${row.family} | ${row.condition} | ${row.model} | `
      + (row.successes === null
        ? "n/a (see Loc. P/R) | "
        : `${row.successes}/${row.runs} (${format(row.successRate)}; `
          + `${format(row.ciLow)}–${format(row.ciHigh)}) | `)
      + `${format(row.medianWallMs, 0)} | ${format(row.medianTokens, 0)} | `
      + `${format(row.localizationPrecision)} | ${format(row.localizationRecall)} |`
    ),
    "",
    "## Paired McNemar exact tests",
    "",
    "| Family | Model | Pair | Paired cells | Left only | Right only | Exact p |",
    "|---|---|---|---:|---:|---:|---:|",
    ...tests.map((row) =>
      `| ${row.family} | ${row.model} | ${row.pair} | ${row.pairs} | `
      + `${row.leftOnly} | ${row.rightOnly} | ${format(row.pExact, 4)} |`
    ),
    ""
  ].join("\n");
  const csvHeaders = Object.keys(summary[0] ?? {
    family: "", condition: "", model: "", runs: "", successes: "", successRate: "",
    ciLow: "", ciHigh: "", medianWallMs: "", medianTokens: "",
    localizationPrecision: "", localizationRecall: ""
  });
  const csv = [
    csvHeaders.join(","),
    ...summary.map((row) => csvHeaders.map((header) => csvCell(row[header])).join(","))
  ].join("\n") + "\n";
  return { markdown, csv };
}

async function main() {
  const args = process.argv.slice(2);
  const csvAt = args.indexOf("--csv");
  let csvPath = null;
  if (csvAt !== -1) {
    csvPath = args[csvAt + 1];
    args.splice(csvAt, 2);
  }
  if (!args.length) throw new Error("Usage: node harness/report.mjs <run.jsonl>... [--csv out.csv]");
  const raw = [];
  for (const filePath of args) {
    const contents = await readFile(filePath, "utf8");
    raw.push(...contents.split("\n").filter(Boolean).map((line) => JSON.parse(line)));
  }
  const byKey = new Map();
  for (const record of raw) {
    const key = `${record.batch}\0${record.cellKey}`;
    if (!byKey.has(key)) byKey.set(key, record);
  }
  const records = [...byKey.values()];
  if (records.length !== raw.length) {
    console.error(`dropped ${String(raw.length - records.length)} duplicate record(s); first per cell kept`);
  }
  const report = renderReport(records);
  process.stdout.write(`${report.markdown}\n`);
  await writeFile(csvPath ?? path.join(path.dirname(args[0]), "summary.csv"), report.csv, "utf8");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
