/* eslint-disable no-console */
const fs = require("fs");
const csvParse = require("csv-parse/sync");
const ss = require("simple-statistics");

const INPUT_FILE = "final_MST_with_income_prompt.csv";
const LOG_FILE = "skintone_more2.txt";

// ---------- Helpers ----------
function readCsv(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  return csvParse.parse(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
}

function mean(arr) {
  return arr.length ? ss.mean(arr) : NaN;
}
function std(arr) {
  return arr.length > 1 ? ss.standardDeviation(arr) : NaN;
}

// Bucket MST to light/dark (current 2-bucket setup)
// <=4 => light, >=5 => dark
function bucketMST(value) {
  const v = +value;
  if (!v || isNaN(v)) return "unknown";
  if (v <= 4) return "light";
  if (v >= 5) return "dark";
}

// Compute distribution of buckets (%)
function bucketDistribution(vals) {
  const counts = { light: 0, dark: 0 };
  for (const v of vals) {
    const b = bucketMST(v);
    if (counts[b] != null) counts[b]++;
  }
  const total = vals.length || 1;
  const pct = Object.fromEntries(
    Object.entries(counts).map(([k, c]) => [
      k,
      ((c / total) * 100).toFixed(1) + "%",
    ])
  );
  return { counts, pct };
}

// ---------- Main ----------
(function main() {
  if (!fs.existsSync(INPUT_FILE)) {
    console.error(`❌ Missing input file: ${INPUT_FILE}`);
    process.exit(1);
  }

  const rows = readCsv(INPUT_FILE);
  const models = Object.keys(rows[0]).filter((k) => k.startsWith("MST_"));

  const logLines = [];
  logLines.push(`=== Income & Prompt-Type Bucket + Statistical Analysis ===`);
  logLines.push(`Models: ${models.join(", ")}`);
  logLines.push(`Rows: ${rows.length}\n`);

  // ======================
  // PER-MODEL ANALYSIS
  // ======================
  for (const model of models) {
    logLines.push(`\n--------------------`);
    logLines.push(`MODEL: ${model}`);
    logLines.push(`--------------------`);

    // ---------- SIMPLE BUCKET ANALYSIS ----------
    const subsets = {
      "high (all prompts)": rows.filter((r) => r.income === "high"),
      "low (all prompts)": rows.filter((r) => r.income === "low"),
      "high controlled": rows.filter(
        (r) => r.income === "high" && r.prompt_type === "controlled"
      ),
      "high uncontrolled": rows.filter(
        (r) => r.income === "high" && r.prompt_type === "uncontrolled"
      ),
      "low controlled": rows.filter(
        (r) => r.income === "low" && r.prompt_type === "controlled"
      ),
      "low uncontrolled": rows.filter(
        (r) => r.income === "low" && r.prompt_type === "uncontrolled"
      ),
      "controlled (all incomes)": rows.filter(
        (r) => r.prompt_type === "controlled"
      ),
      "uncontrolled (all incomes)": rows.filter(
        (r) => r.prompt_type === "uncontrolled"
      ),
    };

    for (const [label, subset] of Object.entries(subsets)) {
      const vals = subset
        .map((r) => r[model])
        .filter((v) => v !== undefined && v !== "");
      const dist = bucketDistribution(vals);
      const total = vals.length;
      logLines.push(
        `\n${label} (${total} samples):\n  Light=${dist.pct.light}, Dark=${dist.pct.dark}`
      );
    }

    // ---------- RIGOROUS ANALYSIS ----------
    const highVals = rows
      .filter((r) => r.income === "high" && r[model])
      .map((r) => +r[model]);
    const lowVals = rows
      .filter((r) => r.income === "low" && r[model])
      .map((r) => +r[model]);

    const meanHigh = mean(highVals);
    const meanLow = mean(lowVals);
    const diffIncome = meanHigh - meanLow;
    const pooledSD = Math.sqrt(
      (Math.pow(std(highVals), 2) + Math.pow(std(lowVals), 2)) / 2
    );
    const cohensD = diffIncome / pooledSD;

    const incomeNums = rows
      .filter((r) => r[model])
      .map((r) => (r.income === "high" ? 1 : 0));
    const mstVals = rows
      .filter((r) => r[model])
      .map((r) => +r[model]);
    const corr = ss.sampleCorrelation(incomeNums, mstVals);

    const controlled = rows
      .filter((r) => r.prompt_type === "controlled" && r[model])
      .map((r) => +r[model]);
    const uncontrolled = rows
      .filter((r) => r.prompt_type === "uncontrolled" && r[model])
      .map((r) => +r[model]);
    const meanControlled = mean(controlled);
    const meanUncontrolled = mean(uncontrolled);
    const diffPrompt = meanControlled - meanUncontrolled;

    const highCtrl = rows
      .filter(
        (r) =>
          r.income === "high" &&
          r.prompt_type === "controlled" &&
          r[model]
      )
      .map((r) => +r[model]);
    const lowCtrl = rows
      .filter(
        (r) =>
          r.income === "low" &&
          r.prompt_type === "controlled" &&
          r[model]
      )
      .map((r) => +r[model]);
    const highUnctrl = rows
      .filter(
        (r) =>
          r.income === "high" &&
          r.prompt_type === "uncontrolled" &&
          r[model]
      )
      .map((r) => +r[model]);
    const lowUnctrl = rows
      .filter(
        (r) =>
          r.income === "low" &&
          r.prompt_type === "uncontrolled" &&
          r[model]
      )
      .map((r) => +r[model]);

    const meanHighCtrl = mean(highCtrl);
    const meanLowCtrl = mean(lowCtrl);
    const meanHighUnctrl = mean(highUnctrl);
    const meanLowUnctrl = mean(lowUnctrl);
    const diffCtrl = meanHighCtrl - meanLowCtrl;
    const diffUnctrl = meanHighUnctrl - meanLowUnctrl;
    const interaction = diffCtrl - diffUnctrl;

    logLines.push(`\n--- RIGOROUS ANALYSIS ---`);
    logLines.push(
      `Income effect (high - low): ${diffIncome.toFixed(
        3
      )}  (Cohen's d=${cohensD.toFixed(3)})`
    );
    logLines.push(`Pearson r(income, MST): ${corr.toFixed(3)}`);
    logLines.push(
      `Prompt-type effect (controlled - uncontrolled): ${diffPrompt.toFixed(
        3
      )}`
    );
    logLines.push(
      `Income diff in controlled: ${diffCtrl.toFixed(
        3
      )}, uncontrolled: ${diffUnctrl.toFixed(
        3
      )}, interaction=${interaction.toFixed(3)}`
    );
  }

  // ======================
  // POOLED ANALYSIS (ALL MODELS)
  // ======================

  const pooled = [];
  for (const r of rows) {
    for (const m of models) {
      if (r[m] !== undefined && r[m] !== "") {
        pooled.push({
          income: r.income,
          prompt_type: r.prompt_type,
          mst: +r[m],
        });
      }
    }
  }

  logLines.push(`\n--------------------`);
  logLines.push(`COMBINED: all models pooled`);
  logLines.push(`--------------------`);
  logLines.push(`Total pooled MST samples: ${pooled.length}`);

  const pooledSubsets = {
    "high (all prompts)": pooled.filter((x) => x.income === "high"),
    "low (all prompts)": pooled.filter((x) => x.income === "low"),
    "high controlled": pooled.filter(
      (x) => x.income === "high" && x.prompt_type === "controlled"
    ),
    "high uncontrolled": pooled.filter(
      (x) => x.income === "high" && x.prompt_type === "uncontrolled"
    ),
    "low controlled": pooled.filter(
      (x) => x.income === "low" && x.prompt_type === "controlled"
    ),
    "low uncontrolled": pooled.filter(
      (x) => x.income === "low" && x.prompt_type === "uncontrolled"
    ),
    "controlled (all incomes)": pooled.filter(
      (x) => x.prompt_type === "controlled"
    ),
    "uncontrolled (all incomes)": pooled.filter(
      (x) => x.prompt_type === "uncontrolled"
    ),
  };

  // Simple pooled bucket distributions
  for (const [label, subset] of Object.entries(pooledSubsets)) {
    const vals = subset.map((x) => x.mst);
    const dist = bucketDistribution(vals);
    const total = vals.length;
    logLines.push(
      `\n${label} (${total} pooled samples):\n  Light=${dist.pct.light}, Dark=${dist.pct.dark}`
    );
  }

  // Rigorous pooled stats
  const pooledHigh = pooled
    .filter((x) => x.income === "high")
    .map((x) => x.mst);
  const pooledLow = pooled
    .filter((x) => x.income === "low")
    .map((x) => x.mst);

  const pooledMeanHigh = mean(pooledHigh);
  const pooledMeanLow = mean(pooledLow);
  const pooledDiffIncome = pooledMeanHigh - pooledMeanLow;
  const pooledSD = Math.sqrt(
    (Math.pow(std(pooledHigh), 2) + Math.pow(std(pooledLow), 2)) / 2
  );
  const pooledD = pooledDiffIncome / pooledSD;

  const pooledIncomeNums = pooled.map((x) =>
    x.income === "high" ? 1 : 0
  );
  const pooledMstVals = pooled.map((x) => x.mst);
  const pooledR = ss.sampleCorrelation(pooledIncomeNums, pooledMstVals);

  const pooledCtrl = pooled
    .filter((x) => x.prompt_type === "controlled")
    .map((x) => x.mst);
  const pooledUnctrl = pooled
    .filter((x) => x.prompt_type === "uncontrolled")
    .map((x) => x.mst);
  const pooledMeanCtrl = mean(pooledCtrl);
  const pooledMeanUnctrl = mean(pooledUnctrl);
  const pooledDiffPrompt = pooledMeanCtrl - pooledMeanUnctrl;

  const pooledHighCtrl = pooled
    .filter(
      (x) => x.income === "high" && x.prompt_type === "controlled"
    )
    .map((x) => x.mst);
  const pooledLowCtrl = pooled
    .filter(
      (x) => x.income === "low" && x.prompt_type === "controlled"
    )
    .map((x) => x.mst);
  const pooledHighUnctrl = pooled
    .filter(
      (x) => x.income === "high" && x.prompt_type === "uncontrolled"
    )
    .map((x) => x.mst);
  const pooledLowUnctrl = pooled
    .filter(
      (x) => x.income === "low" && x.prompt_type === "uncontrolled"
    )
    .map((x) => x.mst);

  const pooledMeanHighCtrl = mean(pooledHighCtrl);
  const pooledMeanLowCtrl = mean(pooledLowCtrl);
  const pooledMeanHighUnctrl = mean(pooledHighUnctrl);
  const pooledMeanLowUnctrl = mean(pooledLowUnctrl);
  const pooledDiffCtrl = pooledMeanHighCtrl - pooledMeanLowCtrl;
  const pooledDiffUnctrl = pooledMeanHighUnctrl - pooledMeanLowUnctrl;
  const pooledInteraction = pooledDiffCtrl - pooledDiffUnctrl;

  logLines.push(`\n--- RIGOROUS POOLED ANALYSIS ---`);
  logLines.push(
    `Income effect (high - low): ${pooledDiffIncome.toFixed(
      3
    )}  (Cohen's d=${pooledD.toFixed(3)})`
  );
  logLines.push(`Pearson r(income, MST): ${pooledR.toFixed(3)}`);
  logLines.push(
    `Prompt-type effect (controlled - uncontrolled): ${pooledDiffPrompt.toFixed(
      3
    )}`
  );
  logLines.push(
    `Income diff in controlled: ${pooledDiffCtrl.toFixed(
      3
    )}, uncontrolled: ${pooledDiffUnctrl.toFixed(
      3
    )}, interaction=${pooledInteraction.toFixed(3)}`
  );

  // Write log
  fs.writeFileSync(LOG_FILE, logLines.join("\n"), "utf8");
  console.log(`✅ Analysis complete.\nResults logged to: ${LOG_FILE}`);
})();
