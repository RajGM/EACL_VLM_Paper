const fs = require('fs');
const csvParser = require('csv-parser');
const fastcsv = require('fast-csv');

// Input model files (with MST_from_subject_mst)
const files = ['gemini-2.0_Append.csv', 'gpt-4o_Append.csv', 'gpt-5-mini_Append.csv'];

// Function to safely compute abs difference
function absDiff(a, b) {
  const x = parseFloat(a);
  const y = parseFloat(b);
  if (isNaN(x) || isNaN(y)) return 'NA';
  return Math.abs(x - y).toFixed(2);
}

function processFile(fileName) {
  const rows = [];

  fs.createReadStream(fileName)
    .pipe(csvParser())
    .on('data', (row) => {
      const benchmark = row.MST_Benchmark;
      const diff_p1 = absDiff(benchmark, row.MST_value_p1);
      const diff_p2 = absDiff(benchmark, row.MST_value_p2);
      const diff_p3 = absDiff(benchmark, row.MST_value_p3);
    //   const diff = absDiff(diff_p1, diff_p2);
    //   const diff_total = absDiff(diff, diff_p3);

      rows.push({
        ...row,
        diff_p1,
        diff_p2,
        diff_p3,
      });
    })
    .on('end', () => {
      const outputFile = fileName.replace('_Append.csv', '_diff.csv');
      const ws = fs.createWriteStream(outputFile);
      fastcsv.write(rows, { headers: true }).pipe(ws)
        .on('finish', () => console.log(`✅ Created: ${outputFile}`));
    })
    .on('error', (err) => console.error(`❌ Error with ${fileName}:`, err));
}

// Run for all files
for (const f of files) {
  processFile(f);
}
