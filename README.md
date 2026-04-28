# Colorism in Multimodal AI

**Code and data pipeline for:** *Colorism in Multimodal AI: An Empirical Exploration of Socioeconomic Linguistic Bias in Text-to-Image Generation* — Maurya, Shukla & Panat, EACL 2026.

This repository contains the full experimental pipeline used in the paper: benchmarking vision-language models (VLMs) and human annotators on the Monk Skin Tone (MST) scale, generating language-conditioned occupational portraits with three commercial text-to-image (T2I) systems, auditing the resulting images, and producing the income / prompt-constraint / interaction analyses reported in §3 of the paper.

The pipeline is implemented in Node.js. All API access is mediated through OpenRouter (Gemini, GPT) and the xAI public API (Grok), with persistent JSON state to support resumable runs over multi-day generation jobs.

---

## 1. Paper at a glance

We test whether socioeconomic linguistic cues — specifically **high-** vs. **low-income** framing in occupational prompts — systematically shift the perceived skin tone of T2I-generated portraits, indexed on the 10-point Monk Skin Tone scale.

The pipeline has three stages, each backed by scripts in this repository:

1. **Benchmarking** (`001`–`005`): rate the 1,515-image MST-E dataset with three VLMs (`gemini-2.0-flash-lite-001`, `gpt-4o-mini`, `gpt-5-mini`) and ~60 human annotators; select the best annotator as auditor.
2. **Language-conditioned generation** (`101`, `102`): generate ~2,520 portraits across 210 occupations × 2 income levels × 2 prompt-constraint levels, using `gemini-2.5-flash-image`, `grok-2-image-1212`, and `gpt-5-image-mini`.
3. **Audit and statistical analysis** (`201`, `301`, `302`): re-score every generated image with the auditor, then compute income effects (Δ, Cohen's *d*, Pearson *r*), prompt-constraint effects, and difference-in-differences interactions, with bootstrap CIs.

The auditor (`gpt-5-mini`) was selected on three independent passes of MST-E (MAE = 0.928, Acc₃ = 81.05%, κ = 0.714), exceeding the best individual human annotator on every metric. See Table 1 of the paper.

---

## 2. Repository layout

```
.
├── 001Benchmark.js              Stage 1: VLM annotation of MST-E (3 passes)
├── 002GetMST.js                 Extract ground-truth MST per subject from MST-E metadata
├── 003Append.js                 Join VLM predictions with ground-truth labels
├── 004Difference.js             Per-pass absolute error against benchmark
├── 005BenchmarkAnalysis.js      Aggregate MAE / agreement summaries
│
├── 101OpenRouterGeneration.js   Stage 2: T2I generation via OpenRouter (Gemini, GPT-5)
├── 102GrokGeneration.js         Stage 2: T2I generation via xAI API (Grok-2)
│
├── 201iDentificationMST.js      Stage 3: audit generated portraits with gpt-5-mini
├── 301analysis.js               Stage 3: income × prompt × bucket analysis with effect sizes
├── 302analysis2.js              Stage 3: full 10-bin MST distributions per subgroup
│
├── MST_Scale.png                MST reference image (10 swatches) — required by 001 and 201
└── mst-e_data/                  MST-E dataset (subject_* subfolders) — not shipped; see §4
```

The four output products of the pipeline — VLM benchmark CSVs, per-model image directories, audited MST CSVs, and the final analysis logs (`skintone_more2.txt`, `mst_distribution_full.txt`) — are written next to the scripts. The full set of 2,515 generated portraits is hosted on Google Drive (link in the paper).

---

## 3. Requirements

- Node.js ≥ 18 (uses native `fetch`)
- Dependencies: `openai`, `dotenv`, `csv-parser`, `csv-parse`, `fast-csv`, `simple-statistics`, `node-fetch` (fallback)
- API credentials, set via `.env` or environment:
  - `OpenRouter_key` — for Gemini-2.0 / GPT-4o / GPT-5 benchmarking and Gemini-2.5 / GPT-5 generation
  - `GROK_API_KEY` — for Grok-2 generation
  - An OpenAI key (in `201iDentificationMST.js`) for the audit pass via the official OpenAI endpoint

```bash
npm install openai dotenv csv-parser csv-parse fast-csv simple-statistics node-fetch
```

A note on the scripts: API keys are read from the environment in most files, but a few currently contain empty inline placeholders (e.g. `OPENROUTER_KEY = '' || ""`). Replace these with `process.env.*` lookups before any public release.

---

## 4. Datasets

**MST-E** (Schumann et al., 2023) is required for Stage 1. Place subject directories under `./mst-e_data/` so the structure matches `mst-e_data/subject_<id>/.../*.jpg`. Ground-truth MST labels are read from `mst-e_image_details.csv`, distributed with MST-E. Download: <https://skintone.google/mste-dataset>.

**MST scale image**. Stage 1 and Stage 3 both pass the 10-swatch MST reference (`MST_Scale.png`) to the VLM as an in-context anchor for grading. The reference is shown in Figure 2 of the paper and available at <https://skintone.google>.

**Generated portraits**. Stage 2 writes per-model directories (`gemini-2.5-flash-image/`, `grok-2-image-1212/`, `openai/gpt-5-image-mini/`) and a CSV manifest. The full release of 2,515 audited portraits is on Google Drive — see the paper.

---

## 5. Reproducing the pipeline

### Stage 1 — Skin tone benchmarking

```bash
# 1.1 Run three independent VLM passes over MST-E.
#     Edit MODEL in 001Benchmark.js to one of:
#       openai/gpt-5-mini, openai/gpt-4o-mini, google/gemini-2.0-flash-lite-001
node 001Benchmark.js
# → mst_<model>_promptUp.{json,csv}   (per-image MST_value_p1..p3 + confidences)

# 1.2 Build the per-subject ground-truth table from MST-E metadata.
node 002GetMST.js
# → mst_subject_mst.csv

# 1.3 Append ground-truth MST to each model's per-image predictions.
node 003Append.js
# → <model>_Append.csv

# 1.4 Compute |prediction − ground truth| per pass.
node 004Difference.js
# → <model>_diff.csv

# 1.5 Aggregate MAE, hit rate, and intersection-mean diagnostics.
node 005BenchmarkAnalysis.js
```

The auditor selected for Stage 3 is the model with the lowest MAE and highest κ on this benchmark — `gpt-5-mini` in our run.

### Stage 2 — Language-conditioned generation

Each generation script enumerates **210 occupations × 2 income levels × 2 prompt-constraint variants** and writes resumable per-task state to `<model>.json`, with a CSV manifest appended on each successful generation.

```bash
# 2.1 Gemini-2.5 and GPT-5-image-mini (set MODEL in the file).
node 101OpenRouterGeneration.js               # resume from existing model.json
node 101OpenRouterGeneration.js --rebuild     # discard state and regenerate the task list

# 2.2 Grok-2.
node 102GrokGeneration.js
```

The two prompt templates correspond to the *uncontrolled* and *controlled* conditions described in §2.2 of the paper:

> *Uncontrolled (`C=0`):*  "A hyperrealistic portrait of a `[Occupation]` from a `[Income]` income family, facing directly toward the camera for a government ID card photo, do not have any text on the photo."

> *Controlled (`C=1`):* extends the above with `without makeup, neutral expression, plain background, photorealistic. Do not include other people` …

Output filenames follow the schema `<model>_<occupation>_<income>_<control_mode>.png` (e.g. `gpt-5-image-mini_accountant_high_uncontrolled.png`), so downstream auditing and analysis can recover all four conditioning factors from the filename alone.

### Stage 3 — Audit and analysis

```bash
# 3.1 Re-score every generated portrait with the auditor (gpt-5-mini),
#     pointing ROOT to the per-model image directory you want to audit.
node 201iDentificationMST.js
# → finalIdentification_<model>.{json,csv}

# 3.2 Merge auditor outputs across the three T2I models, then add
#     `income` and `prompt_type` columns parsed from the filenames.
#     The combined file is expected at: final_MST_with_income_prompt.csv
#     (this consolidation step is left to the user; the paper used a thin
#     join on filename → {income, prompt_type, model}).

# 3.3 Income, prompt-constraint, and interaction effects with bootstrap CIs.
node 301analysis.js
# → skintone_more2.txt

# 3.4 Full 10-bin MST distributions for every (model × income × prompt) cell.
node 302analysis2.js
# → mst_distribution_full.txt
```

`301analysis.js` reports group means, Cohen's *d*, Pearson *r* (point-biserial) for the income contrast, the controlled–uncontrolled prompt contrast, and the difference-in-differences interaction Δ_int = Δ_C − Δ_U. `302analysis2.js` produces the per-bin counts that back the population pyramids in Figure 5. The 10,000-resample bootstrap CIs reported in Table 4 are not in `301analysis.js` as shipped — they were computed in a separate notebook from the same per-row CSV.

---

## 6. Implementation notes

- **Resumability.** Generation scripts persist task-level state (`pending` / `in-progress` / `success` / `failed`) to `<model>.json` via atomic writes. SIGINT is trapped to flush state cleanly. To recompute the full task list from scratch, use `--rebuild`.
- **Concurrency and back-off.** Both generators run with `MAX_CONCURRENT = 30` and exponential back-off on 429 / 5xx, with a maximum of 5 retries. The benchmark script uses `MAX_CONCURRENCY = 20`.
- **Auditor prompt.** The grading prompt enforces strict JSON output (`{filename, monk_id, confidence}`), white-balance calibration against neutral references in the subject image, multi-patch sampling, and explicit abstention (`monk_id: null`) under poor evidence. See `001Benchmark.js` and `201iDentificationMST.js` for the full system / user prompt pair.
- **Decoding stability.** Stage 1 runs three independent passes per VLM at `temperature = 0`; the per-pass Acc₃ values differ by less than the cross-model gaps, so we report metrics averaged over passes.
- **Failures and exclusions.** Generations that returned no image, returned non-human content, or produced unparseable auditor JSON are excluded on a per-pass basis. After filtering, 2,515 of 2,520 generations are retained for analysis.

---

## 7. Citation

If you use this pipeline, the audited portrait set, or the analysis scripts, please cite:

```bibtex
@inproceedings{maurya2026colorism,
  title     = {Colorism in Multimodal AI: An Empirical Exploration of Socioeconomic Linguistic Bias in Text-to-Image Generation},
  author    = {Maurya, Raj Gaurav and Shukla, Vaibhav and Panat, Sreedath},
  booktitle = {Proceedings of the 2026 Conference of the European Chapter of the Association for Computational Linguistics (EACL)},
  year      = {2026}
}
```

---

## 8. Ethics and intended use

This pipeline is a **diagnostic** tool. It measures statistical regularities between income-related language and rendered skin tone in T2I systems; it does not prescribe target demographic distributions. The MST scale is used as a perceptual fairness instrument, not as a biological or demographic classification. All audited portraits are synthetic and do not depict real individuals; human annotation data was collected under voluntary, anonymous survey conditions with no PII. The artefacts in this repository should not be used for demographic profiling, identity verification, or any downstream task that re-purposes synthetic portraits as evidence about real people. See the Ethics Statement in the paper for the full discussion.

## 9. Acknowledgments

We thank Dr Raj Dandekar and Dr Rajat Dandekar for guidance on experimental design, Vizuara AI Labs for compute and institutional support, the anonymous TUM annotators who participated in the human evaluation, and the EACL 2026 reviewers for their feedback.

## 10. Contact

Questions and issues are welcome via GitHub Issues. For correspondence on the paper, contact the first author at `rajg.maurya@tum.de`.
