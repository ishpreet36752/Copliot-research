# Hero image format benchmark

This controlled study compares JPEG, WebP, and AVIF across 30 matched mock e-commerce images and 90 Lighthouse audits under simulated mobile Slow 4G.

- [Final paper (PDF)](Statistical%20Analysis%20and%20Metric%20Comparisons%20Report.pdf)
- [Validated 90-run dataset (CSV)](master_benchmark_results.csv)
- [Image encoding](encode.mjs), [page and schedule generation](build-pages-and-schedule.mjs), and [Lighthouse audits](run-benchmarks.mjs)
- [Report extraction](parse-results.py) and [paired statistical analysis](analyze-results.py)

## Recompute the results

Install NumPy and SciPy in Python, then run:

```sh
python analyze-results.py master_benchmark_results.csv
```

The input contains 30 complete JPEG/WebP/AVIF triplets. The analysis reports absolute paired comparisons and separate one-sided tests of mean relative LCP reduction against 20%, with Bonferroni adjustment across the two newer formats.

## Re-run the benchmark

Use Node.js 24, compatible Chrome or Chromium, and Lighthouse 13.7.0. Install the Node dependencies with `npm install`. The audit runner expects Lighthouse in the parent directory's `node_modules`.

Retrieve the original photos listed in [asset-manifest.json](asset-manifest.json), honor each source license, and match the listed paths and SHA-256 values. Run `node encode.mjs --all` followed by `node build-pages-and-schedule.mjs <encoded-run-directory>`. Serve the repository root with `python -m http.server 18887 --bind 127.0.0.1`. Run `node run-benchmarks.mjs --preflight`, then `node run-benchmarks.mjs`. Source and encoded images and the original audit JSON archive are separate from this repository.
