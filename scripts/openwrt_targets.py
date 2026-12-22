#!/usr/bin/env python3
"""Load and expose the repository OpenWrt target registry.

Generated from hello-yunshu/openwrt-release-automation
templates/openwrt_targets.py (template version 1.0.1,
profile pkgtype-sdk). Do not edit this generated copy directly;
update the shared template and regenerate it.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

TEMPLATE_VERSION = "1.0.1"
TEMPLATE_PROFILE = "pkgtype-sdk"

ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "metadata/openwrt-targets.json"


def version_key(value: str) -> tuple[int, ...]:
    if not re.fullmatch(r"\d+(?:\.\d+)+", value):
        raise ValueError(f"invalid OpenWrt version: {value!r}")
    return tuple(int(part) for part in value.split("."))


if TEMPLATE_PROFILE == "pkgtype-sdk":
    """Single-row-per-package-type registry used by simple LuCI packages."""
    REQUIRED = ("openwrtVersion", "pkgtype", "arch", "sdkImageBranch", "sdkSwap")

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

elif TEMPLATE_PROFILE == "native-matrix":
    """Multi-row native target matrix with package manager metadata."""
    REGISTRY = ROOT / "metadata" / "openwrt-targets.json"
    REQUIRED = (
        "openwrtVersion",
        "target",
        "subtarget",
        "sdkPrefix",
        "packageArch",
        "rustTarget",
        "packageManager",
    )

    def load(root: Path = ROOT) -> list[dict]:
        data = json.loads((root / "metadata" / "openwrt-targets.json").read_text(encoding="utf-8"))
        if data.get("schemaVersion") != 1:
            raise ValueError("unsupported metadata/openwrt-targets.json schemaVersion")
        rows = data.get("targets")
        if not isinstance(rows, list) or not rows:
            raise ValueError("metadata/openwrt-targets.json has no targets")
        seen = set()
        for row in rows:
            missing = [key for key in REQUIRED if key not in row]
            if missing:
                raise ValueError(f"OpenWrt target row missing keys: {missing}")
            version_key(row["openwrtVersion"])
            if row["packageManager"] not in ("apk", "ipk"):
                raise ValueError(f"unsupported packageManager: {row['packageManager']!r}")
            key = (row["openwrtVersion"], row["packageArch"], row["packageManager"])
            if key in seen:
                raise ValueError(f"duplicate OpenWrt target row: {key}")
            seen.add(key)
        return rows

    def latest_version(rows: list[dict], package_manager: str) -> str:
        versions = [row["openwrtVersion"] for row in rows if row["packageManager"] == package_manager]
        if not versions:
            raise ValueError(f"no OpenWrt targets registered for {package_manager}")
        return max(versions, key=version_key)

    def workflow_matrix(rows: list[dict]) -> dict:
        ordered = sorted(rows, key=lambda row: (version_key(row["openwrtVersion"]),
                                                row["packageManager"], row["packageArch"]))
        include = []
        for row in ordered:
            include.append({
                "openwrt_version": row["openwrtVersion"],
                "openwrt_target": row["target"],
                "openwrt_subtarget": row["subtarget"],
                "sdk_prefix": row["sdkPrefix"],
                "package_arch": row["packageArch"],
                "rust_target": row["rustTarget"],
                "package_manager": row["packageManager"],
            })
        return {"include": include}

    def expected_target_args(rows: list[dict]) -> list[str]:
        ordered = sorted(rows, key=lambda row: (version_key(row["openwrtVersion"]),
                                                row["packageManager"], row["packageArch"]))
        args: list[str] = []
        for row in ordered:
            args.extend(["--expected-target",
                         f"{row['openwrtVersion']}:{row['packageArch']}:{row['packageManager']}"])
        return args

elif TEMPLATE_PROFILE == "runtime-registry":
    """Enabled-entry registry with FFI/ELF contract metadata."""
    REQUIRED = (
        "openwrtVersion", "target", "subtarget", "packageArch", "pkgtype", "rustTarget",
    )

    def entries() -> list[dict[str, object]]:
        data = json.loads(REGISTRY.read_text(encoding="utf-8"))
        if data.get("schemaVersion") != 1 or not isinstance(data.get("targets"), list):
            raise ValueError("invalid OpenWrt target registry")
        result = []
        seen: set[tuple[str, str, str, str]] = set()
        for item in data["targets"]:
            if not isinstance(item, dict) or any(not item.get(key) for key in REQUIRED):
                raise ValueError("target registry entry is missing required fields")
            identity = tuple(str(item[key]) for key in ("openwrtVersion", "target", "subtarget", "packageArch"))
            if identity in seen:
                raise ValueError(f"duplicate target registry identity: {'/'.join(identity)}")
            seen.add(identity)
            if item.get("enabled", True):
                result.append(item)
        if not result:
            raise ValueError("target registry has no enabled entries")
        return result

    def matrix() -> list[dict[str, object]]:
        return [
            {
                "branch": f"v{item['openwrtVersion']}",
                "release_version": item["openwrtVersion"],
                "openwrt_target": item["target"],
                "openwrt_subtarget": item["subtarget"],
                "sdk_prefix": item.get("sdkPrefix", ""),
                "package_arch": item["packageArch"],
                "rust_target": item["rustTarget"],
                "pkgtype": item["pkgtype"],
                "elf_machine": item.get("elfMachine", "AArch64"),
                "elf_class": item.get("elfClass", "ELF64"),
                "elf_abi": item.get("elfABI"),
                "elf_interpreter": item.get("elfInterpreter"),
                "support_tier": item.get("supportTier", "p0-openwrt-package"),
            }
            for item in entries()
        ]

else:
    raise RuntimeError(f"unknown OpenWrt targets template profile: {TEMPLATE_PROFILE!r}")


def main() -> int:
    parser = argparse.ArgumentParser()
    if TEMPLATE_PROFILE == "pkgtype-sdk":
        parser.add_argument("--matrix", action="store_true")
        args = parser.parse_args()
        if not args.matrix:
            parser.error("choose --matrix")
        print(json.dumps(workflow_matrix(load()), separators=(",", ":")))
    elif TEMPLATE_PROFILE == "native-matrix":
        parser.add_argument("--matrix", action="store_true")
        parser.add_argument("--expected-target-args", action="store_true")
        parser.add_argument("--latest-apk", action="store_true")
        args = parser.parse_args()
        rows = load()
        if args.matrix:
            print(json.dumps(workflow_matrix(rows), separators=(",", ":")))
        elif args.expected_target_args:
            print("\n".join(expected_target_args(rows)))
        elif args.latest_apk:
            print(latest_version(rows, "apk"))
        else:
            parser.error("choose an output mode")
    elif TEMPLATE_PROFILE == "runtime-registry":
        parser.add_argument("--matrix", action="store_true")
        parser.add_argument("--count", action="store_true")
        args = parser.parse_args()
        if args.matrix:
            print(json.dumps({"include": matrix()}, separators=(",", ":")))
        elif args.count:
            print(len(entries()))
        else:
            print(json.dumps(entries(), indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())