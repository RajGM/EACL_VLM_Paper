const fs = require('fs');
const csvParser = require('csv-parser');
const fastcsv = require('fast-csv');

const mstFile = 'subject_mst.csv';
const filesToUpdate = ['gemini-2.0.csv', 'gpt-4o.csv', 'gpt-5-mini.csv'];

// Step 1: Load subject -> MST mapping
function loadMSTMap() {
  return new Promise((resolve, reject) => {
    const map = {};
    fs.createReadStream(mstFile)
      .pipe(csvParser())
      .on('data', (row) => {
        const subject = (row.subject || '').trim().toLowerCase();
        const mst = row.MST ? row.MST.trim() : 'NA';
        if (subject) map[subject] = mst;
      })
      .on('end', () => resolve(map))
      .on('error', reject);
  });
}

// Step 2: Append MST_from_subject_mst to each file
function appendMST(fileName, mstMap) {
  const outputRows = [];

  fs.createReadStream(fileName)
    .pipe(csvParser())
    .on('data', (row) => {
      const subjectId = (row.subject_id || '').trim().toLowerCase();
      const mst = mstMap[subjectId] || 'NA';
      outputRows.push({ ...row, MST_Benchmark: mst });
    })
    .on('end', () => {
      const outputFile = fileName.replace('.csv', '_Append.csv');
      const ws = fs.createWriteStream(outputFile);
      fastcsv.write(outputRows, { headers: true }).pipe(ws)
        .on('finish', () => console.log(`✅ Created ${outputFile}`));
    })
    .on('error', (err) => console.error(`Error processing ${fileName}:`, err));
}

// Step 3: Run everything
(async () => {
  try {
    const mstMap = await loadMSTMap();
    for (const file of filesToUpdate) {
      appendMST(file, mstMap);
    }
  } catch (err) {
    console.error('❌ Error:', err);
  }
})();
