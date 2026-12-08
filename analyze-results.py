"""Recompute the manuscript's descriptive statistics and paired comparisons."""
import argparse
import csv
import math
from collections import defaultdict
from decimal import Decimal, ROUND_HALF_UP

import numpy as np
from scipy import stats


def rounded_lcp(value):
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv_file")
    args = parser.parse_args()
    observations = defaultdict(dict)
    with open(args.csv_file, newline="", encoding="utf-8") as source:
        for row in csv.DictReader(source):
            image_id, fmt = row["image_id"], row["format"]
            measures = tuple(float(row[key]) for key in ("lcp_ms", "file_size_bytes", "cls"))
            if fmt in observations[image_id] or not all(map(math.isfinite, measures)):
                raise ValueError(f"Duplicate or invalid observation: {image_id}, {fmt}")
            if measures[0] <= 0 or measures[1] <= 0 or measures[2] < 0:
                raise ValueError(f"Out-of-range metrics: {image_id}, {fmt}")
            observations[image_id][fmt] = measures

    formats = ("jpg", "webp", "avif")
    if set(observations) != {f"prod-{i:02d}" for i in range(1, 31)} or any(
        set(image) != set(formats) for image in observations.values()
    ):
        raise ValueError("Expected 30 complete JPEG/WebP/AVIF triplets")

    data = {
        fmt: np.asarray([observations[key][fmt] for key in sorted(observations)])
        for fmt in formats
    }
    for fmt, values in data.items():
        mean_lcp, mean_bytes, mean_cls = values.mean(axis=0)
        print(f"{fmt}: n={len(values)}, mean LCP={mean_lcp:.2f} ms, "
              f"mean payload={mean_bytes:.2f} bytes, mean CLS={mean_cls:.6g}, "
              f"LCP range={rounded_lcp(values[:, 0].min())}–{rounded_lcp(values[:, 0].max())} ms")

    jpeg = data["jpg"]
    for fmt in formats[1:]:
        modern = data[fmt]
        relative = (jpeg[:, :2] - modern[:, :2]) / jpeg[:, :2]
        reductions = relative[:, 0]
        mean_lcp, mean_bytes = relative.mean(axis=0)
        interval = stats.ttest_1samp(reductions, 0.20).confidence_interval()
        threshold = stats.ttest_1samp(reductions, 0.20, alternative="greater")
        ordinary = stats.ttest_rel(jpeg[:, :2], modern[:, :2], axis=0)
        print(f"{fmt} vs JPEG: mean paired LCP reduction={mean_lcp:.2%} "
              f"(95% CI {interval.low:.2%}–{interval.high:.2%}); "
              f"threshold p={threshold.pvalue:.8g}, adjusted p={min(1, 2 * threshold.pvalue):.8g}; "
              f"ordinary LCP p={ordinary.pvalue[0]:.8g}; "
              f"mean paired payload reduction={mean_bytes:.2%}, payload p={ordinary.pvalue[1]:.8g}; "
              f"observed above 20%={sum(reductions > 0.20)}/30, "
              f"paired LCP reduction range={reductions.min():.2%}–{reductions.max():.2%}")


if __name__ == "__main__":
    main()
