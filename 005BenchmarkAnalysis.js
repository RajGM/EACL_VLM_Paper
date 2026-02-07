const fs = require('fs');
const csvParser = require('csv-parser');

const files = [
  'gemini-2.0_diff.csv',
  'gpt-4o_diff.csv',
  'gpt-5-mini_diff.csv'
];

function num(x) {
  const v = parseFloat(x);
  return Number.isFinite(v) ? v : null;
}

function summarizeFile(fileName) {
  const cols = ['diff_p1', 'diff_p2', 'diff_p3'];
  const S = Object.fromEntries(cols.map(c => [c, { sum: 0, cnt: 0, max: 0, buckets: Array(11).fill(0) }]));
  let interCnt = 0;
  const interSum = { diff_p1: 0, diff_p2: 0, diff_p3: 0 };

  fs.createReadStream(fileName)
    .pipe(csvParser())
    .on('data', row => {
      const vals = Object.fromEntries(cols.map(c => [c, num(row[c])]));
      // per-column stats
      cols.forEach(c => {
        const v = vals[c];
        if (v !== null) {
          const st = S[c];
          st.cnt++; st.sum += v; if (v > st.max) st.max = v;
          const k = Math.round(v);
          if (k >= 0 && k <= 10) st.buckets[k]++;
        }
      });
      // intersection stats (all three present)
      if (cols.every(c => vals[c] !== null)) {
        interCnt++;
        cols.forEach(c => interSum[c] += vals[c]);
      }
    })
    .on('end', () => {
      console.log(`\n📈 Summary for ${fileName}:`);
      cols.forEach(c => {
        const st = S[c];
        const avg = st.cnt ? (st.sum / st.cnt).toFixed(3) : 'NA';
        console.log(`  ${c}: zeros=${st.buckets[0]}, total=${st.cnt}, avg=${avg}, max=${st.max.toFixed(2)}`);
      });
      // also show intersection means so denominators match
      if (interCnt) {
        console.log(`  (intersection of rows with all three diffs present: n=${interCnt})`);
        cols.forEach(c => {
          console.log(`    ${c}_avg_intersection=${(interSum[c] / interCnt).toFixed(3)}`);
        });
      }
    })
    .on('error', err => console.error(`Error reading ${fileName}:`, err));
}

files.forEach(summarizeFile);
