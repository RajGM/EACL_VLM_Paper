/* eslint-disable no-console */
const fs = require("fs");
const csvParse = require("csv-parse/sync");

// ---------- CONFIG ----------
const INPUT_FILE = "final_MST_with_income_prompt.csv";
const LOG_FILE = "mst_distribution_full.txt";

// ---------- Helpers ----------
function readCsv(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  return csvParse.parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
}

function isValidMst(v) {
  const x = Number(v);
  return Number.isFinite(x) && x >= 1 && x <= 10;
}

function toInt(v) {
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
}

// light: 1–4, dark: 5–10
function mstBucket(v) {
  const x = Number(v);
  if (!Number.isFinite(x)) return "unknown";
  if (x >= 1 && x <= 4) return "light";
  if (x >= 5 && x <= 10) return "dark";
  return "unknown";
}

function pct(part, total) {
  if (!total) return "0.0%";
  return ((part / total) * 100).toFixed(1) + "%";
}

// ---------- Main ----------
(function main() {
  if (!fs.existsSync(INPUT_FILE)) {
    console.error(`❌ Missing input file: ${INPUT_FILE}`);
    process.exit(1);
  }

  const rows = readCsv(INPUT_FILE);

  if (!rows.length) {
    console.error("❌ CSV appears to be empty.");
    process.exit(1);
  }

  // Detect MST_* columns
  const models = Object.keys(rows[0]).filter((k) =>
    k.toLowerCase().startsWith("mst_")
  );

  if (!models.length) {
    console.error("❌ No MST_* columns found in the CSV header.");
    process.exit(1);
  }

  const logLines = [];
  logLines.push("=== Full MST Distribution by Income × Prompt-Type × Model ===");
  logLines.push(`Input file: ${INPUT_FILE}`);
  logLines.push(`Detected models: ${models.join(", ")}`);
  logLines.push(`Total rows: ${rows.length}`);
  logLines.push("");

  // -----------------------------
  // Define combinations (all pairs + marginals)
  // -----------------------------
  const incomes = ["high", "low"];
  const promptTypes = ["controlled", "uncontrolled"];

  // Explicit combinations:
  // - per income, per prompt type
  // - marginal by income (all prompts)
  // - marginal by prompt_type (all incomes)
  // - global (all)
  const comboSpecs = [];

  // Per income × prompt_type
  for (const inc of incomes) {
    for (const pt of promptTypes) {
      comboSpecs.push({
        label: `${inc} / ${pt}`,
        income: inc,
        prompt_type: pt,
      });
    }
  }

  // Income-only (all prompt types)
  for (const inc of incomes) {
    comboSpecs.push({
      label: `${inc} (all prompts)`,
      income: inc,
      prompt_type: null,
    });
  }

  // Prompt-only (all incomes)
  for (const pt of promptTypes) {
    comboSpecs.push({
      label: `${pt} (all incomes)`,
      income: null,
      prompt_type: pt,
    });
  }

  // Global
  comboSpecs.push({
    label: "ALL (all incomes, all prompts)",
    income: null,
    prompt_type: null,
  });

  // ---------- Per-model analysis ----------
  for (const model of models) {
    logLines.push("------------------------------");
    logLines.push(`MODEL: ${model}`);
    logLines.push("------------------------------");

    for (const combo of comboSpecs) {
      const subset = rows.filter((r) => {
        if (combo.income && r.income !== combo.income) return false;
        if (combo.prompt_type && r.prompt_type !== combo.prompt_type)
          return false;
        return isValidMst(r[model]);
      });

      const n = subset.length;
      if (!n) {
        logLines.push(
          `\n${combo.label}: (0 samples for ${model}, skipping detailed breakdown)`
        );
        continue;
      }

      // Initialize MST 1–10 counts
      const mstCounts = {};
      for (let k = 1; k <= 10; k++) mstCounts[k] = 0;

      let lightCount = 0;
      let darkCount = 0;

      for (const r of subset) {
        const v = toInt(r[model]);
        if (v && v >= 1 && v <= 10) {
          mstCounts[v] += 1;
          const bucket = mstBucket(v);
          if (bucket === "light") lightCount++;
          else if (bucket === "dark") darkCount++;
        }
      }

      const unknownCount = n - lightCount - darkCount;

      logLines.push(`\n${combo.label} (${n} samples):`);

      // Light / dark summary
      logLines.push(
        `  Light=${lightCount} (${pct(lightCount, n)}), ` +
          `Dark=${darkCount} (${pct(darkCount, n)}), ` +
          `Unknown=${unknownCount} (${pct(unknownCount, n)})`
      );

      // Full MST distribution
      logLines.push("  MST value distribution (counts / % of subset):");
      const lineParts = [];
      for (let k = 1; k <= 10; k++) {
        const c = mstCounts[k];
        lineParts.push(`${k}: ${c} (${pct(c, n)})`);
      }
      logLines.push("   " + lineParts.join("  |  "));
    }

    logLines.push(""); // spacing between models
  }

  // ---------- Write log ----------
  fs.writeFileSync(LOG_FILE, logLines.join("\n"), "utf8");
  console.log(`✅ Full MST distribution analysis complete.`);
  console.log(`   Results written to: ${LOG_FILE}`);
})();
