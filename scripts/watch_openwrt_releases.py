#!/usr/bin/env python3
"""Detect new OpenWrt stable releases and qualify them through a PR."""
from __future__ import annotations

import argparse
import json
import re
import sys
import urllib.request
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import openwrt_targets as targets  # noqa: E402

DEFAULT_VERSIONS_URL = "https://downloads.openwrt.org/.versions.json"


@dataclass
class Plan:
    versions: list[str]
    rows: list[dict]
    manual: list[str]


def fetch_versions(url: str = DEFAULT_VERSIONS_URL) -> dict:
    with urllib.request.urlopen(url, timeout=30) as response:
        data = json.load(response)
    if not isinstance(data, dict):
        raise ValueError("versions index is not a JSON object")
    return data


def stable_versions(index: dict) -> list[str]:
    versions = []
    for key in ("stable_version", "oldstable_version"):
        value = index.get(key)
        if isinstance(value, str) and re.fullmatch(r"\d+\.\d+\.\d+", value) and value not in versions:
            versions.append(value)
    if not versions:
        raise ValueError("versions index contains no stable_version/oldstable_version")
    return versions


def series(version: str) -> str:
    return ".".join(version.split(".")[:2])


def plan(index: dict, current: list[dict]) -> Plan:
    rows = [dict(row) for row in current]
    manual: list[str] = []
    for version in stable_versions(index):
        existing_series = [row for row in rows if series(row["openwrtVersion"]) == series(version)]
        if not existing_series:
            manual.append(version)
            continue
        template = dict(max(existing_series, key=lambda row: targets.version_key(row["openwrtVersion"])))
        if template["openwrtVersion"] == version:
            continue
        updated = dict(template)
        updated["openwrtVersion"] = version
        updated["sdkSwap"] = True
        rows = [row for row in rows if row["pkgtype"] != template["pkgtype"]] + [updated]
    rows.sort(key=lambda row: row["pkgtype"])
    changed = any(
        (row["openwrtVersion"], row["pkgtype"], row["arch"], row["sdkImageBranch"], row["sdkSwap"])
        not in {(old["openwrtVersion"], old["pkgtype"], old["arch"], old["sdkImageBranch"], old["sdkSwap"])
                for old in current}
        for row in rows
    )
    versions = sorted(
        {row["openwrtVersion"] for row in rows} - {row["openwrtVersion"] for row in current},
        key=targets.version_key,
    )
    return Plan(versions=versions if changed else [], rows=rows if changed else current, manual=manual)


def apply(root: Path, change: Plan) -> None:
    if not change.versions:
        return
    path = root / "metadata/openwrt-targets.json"
    path.write_text(json.dumps({"schemaVersion": 1, "targets": change.rows}, indent=2) + "\n",
                    encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--versions-file")
    parser.add_argument("--versions-url", default=DEFAULT_VERSIONS_URL)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--github-output")
    args = parser.parse_args()
    index = (json.loads(Path(args.versions_file).read_text(encoding="utf-8"))
             if args.versions_file else fetch_versions(args.versions_url))
    current = targets.load(ROOT)
    change = plan(index, current)
    print(f"OpenWrt series candidates: {change.versions or 'none'}")
    for version in change.versions:
        print(f"  {version}: package target advanced")
    for version in change.manual:
        print(f"  {version}: new release series needs manual target review")
    if args.write:
        apply(ROOT, change)
    if args.github_output:
        with open(args.github_output, "a", encoding="utf-8") as handle:
            handle.write(f"changed={'true' if change.versions else 'false'}\n")
            handle.write(f"versions={','.join(change.versions)}\n")
            handle.write(f"manual={','.join(change.manual)}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
