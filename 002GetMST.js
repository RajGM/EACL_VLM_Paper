const fs = require('fs');
const csvParser = require('csv-parser');
const fastcsv = require('fast-csv');

const inputFile = 'mst-e_image_details.csv';
const outputFile = 'mst_subject_mst.csv';

// normalize helper
const norm = v => (v ?? '').toString().trim();

const rowsBySubject = new Map();

fs.createReadStream(inputFile)
  .pipe(csvParser())
  .on('data', (row) => {
    const subject =
      norm(row.subject_id) ||
      norm(row.subject_name) ||
      ''; // prefer subject_id if present, else subject_name

    const mstRaw = norm(row.MST);
    const mst = mstRaw === '' ? null : Number(mstRaw);

    if (!subject) return;         // skip if no subject
    if (mst === null || Number.isNaN(mst)) return; // skip if MST invalid

    // last one wins on duplicate subjects
    rowsBySubject.set(subject, mst);
  })
  .on('end', () => {
    const data = Array.from(rowsBySubject.entries()).map(([subject, MST]) => ({
      subject,
      MST
    }));
    const ws = fs.createWriteStream(outputFile);
    fastcsv.write(data, { headers: true })
      .pipe(ws)
      .on('finish', () => console.log(`✅ Wrote ${outputFile} (${data.length} rows)`));
  })
  .on('error', (err) => {
    console.error('Error:', err);
  });
