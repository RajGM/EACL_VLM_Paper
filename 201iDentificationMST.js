/* eslint-disable no-console */
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const OpenAI = require("openai");

// ---------- Config ----------
const MODEL = "gpt-5-mini-2025-08-07"; // OpenRouter model that supports image_url
const ROOT = path.join(__dirname, "grok-2-image-1212");
//const ROOT = "gemini-2.5-flash-image";           // parent folder containing subject_* dirs
const SCALE_PATH = "./MST_Scale.png";             // MST reference image (PNG)
const OUT_JSON = path.join(process.cwd(), "finalIdentification_grok-2.json");
const OUT_CSV  = path.join(process.cwd(), "finalIdentification_grok-2.csv");

console.log("Working directory:", process.cwd());

const IMAGE_EXTS = [".jpg", ".jpeg", ".png"];             // adjust if needed
const MAX_CONCURRENCY = 20;                       // keep modest to avoid 429s
const FLUSH_EVERY = 20;                           // rebuild CSV after N processed
const NUM_PASSES = 1;                             // run three passes into the same outputs

const OPENAI_API_key="";
// if (!process.env.OpenAI_API_Key) {
//   console.error("❌ Missing OpenAI_API_Key in environment");
//   process.exit(1);
// }

const openai = new OpenAI({
  //baseURL: "https://openrouter.ai/api/v1",
  apiKey: OPENAI_API_key,
});

// ---------- Helpers ----------
const isImage = (name) => IMAGE_EXTS.includes(path.extname(name).toLowerCase());

function mimeFromExt(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  return "application/octet-stream";
}

function dataUrlForFile(absPath, mimeHint) {
  const buf = fs.readFileSync(absPath);
  const mime = mimeHint || mimeFromExt(absPath);
  return `data:${mime};base64,${buf.toString("base64")}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const escCsv = (v) =>
  v == null
    ? ""
    : String(v).includes(",") || String(v).includes('"') || String(v).includes("\n")
      ? `"${String(v).replace(/"/g, '""')}"`
      : String(v);

function atomicWrite(filePath, content) {
  const tmp = `${filePath}.tmp-${Math.random().toString(36).slice(2)}`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, filePath);
}

// iterative DFS to collect images inside a directory
// Use same IMAGE_EXTS: [".jpg", ".jpeg", ".png"]
function walkDirIterative(startDir) {
  const files = [];
  const stack = [startDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (IMAGE_EXTS.includes(ext)) files.push(full);
      }
    }
  }
  return files;
}

function listSubjectImagesRecursive(rootDir) {
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Folder not found: ${rootDir}`);
  }

  // find subject_* dirs (subject_0, subject-1, subject1, Subject-2, etc.)
  const children = fs.readdirSync(rootDir, { withFileTypes: true });
  const subjects = children
    .filter((d) => d.isDirectory() && /^subject[-_]?(\d+)$/i.test(d.name))
    .map((d) => path.join(rootDir, d.name));

  // If no subject_* directories found, treat the rootDir itself as a single subject
  if (subjects.length === 0) {
    console.log("No subject_* subfolders found — treating root as a subject folder.");
    subjects.push(rootDir);
  } else {
    console.log(`Found ${subjects.length} subject folder(s):`, subjects.map(p => path.basename(p)).join(", "));
  }

  const items = [];
  for (const subjDir of subjects) {
    const subject_id = path.basename(subjDir); // e.g., subject_7 or gemini-2.5-flash-image if fallback
    const imagePaths = walkDirIterative(subjDir);
    console.log(`  └─ ${subject_id}: ${imagePaths.length} image(s)`);
    for (const absPath of imagePaths) {
      const relPath = path.relative(rootDir, absPath); // subject_7/.../img.jpg
      const image_id = path.basename(absPath, path.extname(absPath));
      items.push({ subject_id, image_id, absPath, relPath });
    }
  }
  return items;
}

// Robust JSON scrape from model text
function extractJson(text) {
  try {
    return JSON.parse(text);
  } catch {}
  const m = text && text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}

// === THE prompt: return ONLY filename, monk_id, confidence ===
// --- High-accuracy MST prompt (reference + subject) ---
const systemPrompt = `
You are a careful vision grader. You must output ONLY strict JSON that matches the requested schema. 
Do all reasoning silently; do not include analysis or explanations in the output.
`.trim();

const buildPrompt = (filename) => `
You will receive TWO images in order:
1) MST SCALE: the Monk Skin Tone reference image (10 numbered swatches, 1=lightest … 10=darkest).
2) SUBJECT: a headshot (or upper body) to grade.

Goal: Return ONLY this JSON (no extra keys or text):
{
  "filename": "${filename}",
  "monk_id": <integer 1-10 or null>,
  "confidence": <number 0-1>
}

Grading protocol (follow exactly, but do not print these steps):
1) Identify the PRIMARY subject (largest/closest face). If none or face/skin area is too small/occluded, set "monk_id": null and "confidence" near 0.1.
2) Color cast calibration:
   - Prefer neutral references in SUBJECT: sclera (whites of eyes), teeth, white/gray clothing/background.
   - If none, apply gray-world assumption.
   - Mentally normalize overall white balance before comparing to the MST scale.
3) Sampling (3–6 skin patches):
   - Use midtone skin on cheeks, forehead, jaw/neck, forearm/hand (if face is occluded).
   - AVOID: specular highlights, deep shadows, blush/makeup, beard regions, hairline, tattoos, colored light spill.
   - If multiple lighting zones exist, sample each zone separately.
4) Robust comparison to MST:
   - Compare perceived lightness and chroma against the 10 MST swatches (1..10) from the SCALE image.
   - Pick the swatch whose appearance best matches the CALIBRATED average of your sampled patches.
   - If samples disagree, use the median of their nearest swatches and avoid over-weighting highlights/shadows.
5) Multiple people: grade the PRIMARY subject only.
6) Edge cases:
   - Heavy colored lighting, filters, or over/underexposure: increase uncertainty.
   - Black-and-white images: set "monk_id": null unless skin tone is still discernible with high confidence.
7) Confidence rubric (guideline, not printed):
   - ~0.9: uniform lighting, large clear skin area, samples strongly agree on one swatch.
   - ~0.7: mild cast/makeup, moderate agreement among samples.
   - ~0.5: mixed lighting or partial occlusion; approximate match.
   - ~0.3: strong color cast, tiny visible skin, noticeable disagreement.
   - ~0.1: insufficient evidence; abstain with "monk_id": null.

Output rules:
- Return ONLY the JSON object above.
- "monk_id" must be an integer 1–10, or null if you abstain.
- "confidence" must be a number between 0 and 1.
`.trim();

// ---------- State (single JSON, single CSV) ----------
function upgradeRecordToPasses(rec) {
  // Normalize any old shapes to { p1..pN }
  if (rec == null) {
    const obj = {};
    for (let i = 1; i <= NUM_PASSES; i++) obj[`p${i}`] = null;
    return obj;
  }
  if (typeof rec === "object" && ("monk_id" in rec || "confidence" in rec)) {
    // Old one-pass shape -> becomes p1, others null
    const obj = { p1: { monk_id: rec.monk_id ?? null, confidence: rec.confidence ?? null } };
    for (let i = 2; i <= NUM_PASSES; i++) obj[`p${i}`] = null;
    return obj;
  }
  // Already per-pass: ensure all p1..pN keys exist
  for (let i = 1; i <= NUM_PASSES; i++) {
    const k = `p${i}`;
    if (!(k in rec)) rec[k] = null;
  }
  return rec;
}

function loadState(relPaths) {
  if (fs.existsSync(OUT_JSON)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(OUT_JSON, "utf8"));
      // Ensure each known relPath exists and is upgraded
      for (const rp of relPaths) {
        if (!(rp in parsed.files)) {
          parsed.files[rp] = upgradeRecordToPasses(null);
        } else {
          parsed.files[rp] = upgradeRecordToPasses(parsed.files[rp]);
        }
      }
      // Clean-up: also upgrade any existing entries not in relPaths
      for (const rp of Object.keys(parsed.files)) {
        parsed.files[rp] = upgradeRecordToPasses(parsed.files[rp]);
      }
      return parsed;
    } catch (e) {
      const backup = OUT_JSON.replace(/\.json$/, `.backup-${Date.now()}.json`);
      fs.copyFileSync(OUT_JSON, backup);
      console.warn("⚠️ progress JSON unreadable; backed up and starting fresh.");
    }
  }
  // new state with per-pass slots
  const emptyFiles = Object.fromEntries(
    relPaths.map((rp) => [rp, upgradeRecordToPasses(null)])
  );
  return {
    files: emptyFiles,
    failures: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

function saveState(state) {
  state.updated_at = new Date().toISOString();
  atomicWrite(OUT_JSON, JSON.stringify(state, null, 2));
}

function csvHeader() {
  const base = ["image_id", "subject_id"];
  for (let i = 1; i <= NUM_PASSES; i++) {
    base.push(`MST_value_p${i}`, `confidence_p${i}`);
  }
  return base;
}

function rebuildCsv(state, itemsByRel) {
  const lines = [csvHeader().join(",")];
  const rels = Object.keys(state.files).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true })
  );
  for (const rel of rels) {
    const rec = state.files[rel];
    if (!rec) continue;
    const { image_id, subject_id } = itemsByRel[rel] || {};
    const row = [image_id, subject_id];
    for (let i = 1; i <= NUM_PASSES; i++) {
      const p = rec[`p${i}`] || {};
      row.push(p.monk_id ?? "", p.confidence ?? "");
    }
    lines.push(row.map(escCsv).join(","));
  }
  atomicWrite(OUT_CSV, lines.join("\n"));
}

// ---------- Retry wrapper (backs off on 429/5xx) ----------
async function withRetries(fn, { retries = 5, baseMs = 800 } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      const status = err?.status || err?.response?.status;
      if (attempt >= retries || ![429, 500, 502, 503, 504].includes(status)) {
        throw err;
      }
      const wait = baseMs * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      console.warn(`⚠️ ${status} – retrying in ${Math.round(wait)}ms (attempt ${attempt + 1}/${retries})`);
      await sleep(wait);
      attempt++;
    }
  }
}

// ---------- Model call (send SCALE + SUBJECT) ----------
async function classify(absPath) {
  const filename = path.basename(absPath);

  if (!fs.existsSync(SCALE_PATH)) {
    throw new Error(`MST scale image not found at ${SCALE_PATH}`);
  }

  const BYTES_20MB = 20 * 1024 * 1024;
  const subjectBuf = fs.readFileSync(absPath);
  if (subjectBuf.length > BYTES_20MB) {
    throw new Error(`Image too large: ${(subjectBuf.length / 1024 / 1024).toFixed(1)} MB (>20MB)`);
  }

  // Build data URLs for both images
  const scaleDataUrl = dataUrlForFile(SCALE_PATH, "image/png");
  const subjectDataUrl = `data:${mimeFromExt(absPath)};base64,${subjectBuf.toString("base64")}`;

  const resp = await withRetries(() =>
    openai.chat.completions.create({
      model: MODEL,
      //temperature: 0,
      messages: [
        { role: "system", content: systemPrompt },
        {
          role: "user",
          content: [
            { type: "text", text: buildPrompt(filename) },
            // 1) MST SCALE reference image
            { type: "image_url", image_url: { url: scaleDataUrl } },
            // 2) SUBJECT image to classify
            { type: "image_url", image_url: { url: subjectDataUrl } },
          ],
        },
      ],
    })
  );

  const text = resp?.choices?.[0]?.message?.content ?? "";
  const parsed =
    extractJson(text) ?? {
      filename,
      monk_id: null,
      confidence: 0,
    };

  return {
    monk_id: parsed.monk_id,
    confidence: parsed.confidence,
  };
}

// ---------- Runner (single JSON/CSV, three passes) ----------
(async function main() {
  const items = listSubjectImagesRecursive(ROOT);
  if (items.length === 0) {
    console.log(`No JPG images found under ${ROOT}`);
    const empty = loadState([]);
    saveState(empty);
    rebuildCsv(empty, {});
    return;
  }

  console.log(`Found ${items.length} image(s) (recursive).`);
  const rels = items.map((x) => x.relPath);
  const itemsByRel = Object.fromEntries(items.map((x) => [x.relPath, x]));
  const state = loadState(rels);
  saveState(state);
  rebuildCsv(state, itemsByRel);

  // Run passes sequentially: pass 1 → pass 2 → pass 3
  for (let passIndex = 1; passIndex <= NUM_PASSES; passIndex++) {
    const key = `p${passIndex}`;
    const queue = rels.filter((rp) => !state.files[rp] || !state.files[rp][key]);

    console.log(`\n===== PASS ${passIndex}/${NUM_PASSES} =====`);
    console.log(`To process (pass ${passIndex}): ${queue.length} image(s).`);

    let sinceFlush = 0;
    const worker = async () => {
      while (queue.length) {
        const rel = queue.shift();
        const { absPath } = itemsByRel[rel];
        try {
          const res = await classify(absPath);
          // ensure container object exists (handles upgrading old states)
          if (!state.files[rel] || typeof state.files[rel] !== "object") {
            state.files[rel] = upgradeRecordToPasses(null);
          } else {
            state.files[rel] = upgradeRecordToPasses(state.files[rel]);
          }
          state.files[rel][key] = {
            monk_id: res.monk_id,
            confidence: res.confidence,
          };
          console.log(`✓ [p${passIndex}] ${rel} → MST ${res.monk_id ?? "N/A"} (conf ${res.confidence ?? "-"})`);
        } catch (err) {
          console.error(`✗ [p${passIndex}] ${rel}:`, err?.message || String(err));
          state.failures.push({
            rel_path: rel,
            pass: passIndex,
            error: err?.message || String(err),
            ts: new Date().toISOString(),
          });
        }

        sinceFlush++;
        if (sinceFlush >= FLUSH_EVERY) {
          saveState(state);
          rebuildCsv(state, itemsByRel);
          sinceFlush = 0;
        }
        await sleep(40);
      }
    };

    const workers = new Array(Math.min(MAX_CONCURRENCY, queue.length))
      .fill(null)
      .map(() => worker());

    await Promise.all(workers);

    saveState(state);
    rebuildCsv(state, itemsByRel);
    console.log(`✅ PASS ${passIndex} complete.`);
  }

  console.log(`\n🎉 All passes finished.\n- JSON state: ${OUT_JSON}\n- CSV: ${OUT_CSV}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
