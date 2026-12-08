"""Extract the primary benchmark CSV from the Week 4 evidence ZIP."""
import argparse
import csv
import json
import math
from pathlib import Path
from zipfile import ZipFile

FORMATS = ("jpg", "webp", "avif")
HEADER = ("image_id", "format", "file_size_bytes", "lcp_ms", "cls")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_row(archive, item):
    report = json.loads(archive.read(item["outputFile"]))
    label = item["outputFile"]
    require(not report.get("runtimeError"), f"{label}: runtime error")
    require(report["requestedUrl"] == report["finalDisplayedUrl"] == item["url"],
            f"{label}: unexpected URL")
    audits = report["audits"]
    hero_nodes = [
        node for node in audits["lcp-breakdown-insight"]["details"]["items"]
        if node["type"] == "node"
    ]
    require(len(hero_nodes) == 1 and
            f'src="{item["assetPath"]}"' in hero_nodes[0]["snippet"],
            f"{label}: unexpected LCP element")
    size = archive.getinfo(item["assetPath"].lstrip("/")).file_size
    require(size > 0 and size == item["bytes"], f"{label}: invalid asset size")
    lcp = audits["largest-contentful-paint"]["numericValue"]
    cls = audits["cumulative-layout-shift"]["numericValue"]
    require(type(lcp) in (int, float) and math.isfinite(lcp) and lcp > 0,
            f"{label}: invalid LCP")
    require(type(cls) in (int, float) and math.isfinite(cls) and cls >= 0,
            f"{label}: invalid CLS")
    return item["id"], item["format"], size, lcp, cls


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path, default=Path("master_benchmark_results.csv"))
    parser.add_argument("--sample", action="store_true", help="Print the first scheduled row")
    args = parser.parse_args()

    with ZipFile(args.archive) as archive:
        manifest = json.loads(archive.read("audit-schedule.json"))
        entries = manifest["schedule"]
        expected = {(f"prod-{index:02d}", fmt) for index in range(1, 31) for fmt in FORMATS}
        expected_reports = {f"lighthouse-runs/{image_id}-{fmt}.json" for image_id, fmt in expected}
        reports = [name for name in archive.namelist()
                   if name.startswith("lighthouse-runs/") and name.endswith(".json")]
        require(manifest["seed"] == 42 and len(entries) == 90 and
                {(item["id"], item["format"]) for item in entries} == expected,
                "Expected the complete seed-42 primary schedule")
        require(len(reports) == 90 and set(reports) == expected_reports,
                "Primary report folder contains missing, extra, or duplicate reports")
        for item in entries:
            stem = f'{item["id"]}-{item["format"]}'
            require(item["outputFile"] == f"lighthouse-runs/{stem}.json",
                    f"{stem}: unexpected scheduled report path")
        rows = [read_row(archive, item) for item in (entries[:1] if args.sample else entries)]

    if args.sample:
        print(",".join(HEADER))
        print(",".join(map(str, rows[0])))
    else:
        with args.output.open("w", newline="", encoding="utf-8") as out:
            writer = csv.writer(out)
            writer.writerow(HEADER)
            writer.writerows(rows)
        print(f"Validated and wrote {len(rows)} rows to {args.output}")


if __name__ == "__main__":
    main()
