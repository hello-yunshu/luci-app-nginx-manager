#!/usr/bin/env python3
"""Load and expose the repository OpenWrt target registry."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = ("openwrtVersion", "pkgtype", "arch", "sdkImageBranch", "sdkSwap")


def version_key(value: str) -> tuple[int, ...]:
    if not re.fullmatch(r"\d+(?:\.\d+)+", value):
        raise ValueError(f"invalid OpenWrt version: {value!r}")
    return tuple(int(part) for part in value.split("."))


def load(root: Path = ROOT) -> list[dict]:
    data = json.loads((root / "metadata/openwrt-targets.json").read_text(encoding="utf-8"))
    if data.get("schemaVersion") != 1 or not isinstance(data.get("targets"), list) or not data["targets"]:
        raise ValueError("invalid metadata/openwrt-targets.json")
    seen = set()
    for row in data["targets"]:
        if any(key not in row for key in REQUIRED) or row["pkgtype"] not in ("ipk", "apk"):
            raise ValueError(f"invalid OpenWrt target row: {row!r}")
        version_key(row["openwrtVersion"])
        if type(row["sdkSwap"]) is not bool:
            raise ValueError("sdkSwap must be boolean")
        key = row["pkgtype"]
        if key in seen:
            raise ValueError(f"duplicate pkgtype target: {key}")
        seen.add(key)
    return data["targets"]


def workflow_matrix(rows: list[dict]) -> dict:
    include = []
    for row in sorted(rows, key=lambda item: item["pkgtype"]):
        include.append({
            "branch": "v" + row["openwrtVersion"],
            "openwrt_version": row["openwrtVersion"],
            "pkgtype": row["pkgtype"],
            "arch": row["arch"],
            "sdk_image_branch": row["sdkImageBranch"],
            "sdk_swap": row["sdkSwap"],
        })
    return {"include": include}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--matrix", action="store_true")
    args = parser.parse_args()
    if not args.matrix:
        parser.error("choose --matrix")
    print(json.dumps(workflow_matrix(load()), separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
