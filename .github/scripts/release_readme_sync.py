#!/usr/bin/env python3
"""Sync or verify the release marker blocks in a repository README.

The README owns only the text between paired HTML comment markers:

    <!-- release-version:start --> ... <!-- release-version:end -->
    <!-- release-download:start --> ... <!-- release-download:end -->

Everything outside the markers is left byte-for-byte untouched. Missing or
duplicate markers fail closed instead of guessing a location.

Version authority comes from the release tag's commit tree:
  * VERSION at the repository root
  * PKG_RELEASE (and PKG_NAME) in the package Makefile
The tag must match the configured tag format, and the README markers must
match the generated content for that tag and its release assets.
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

VERSION_START = "<!-- release-version:start -->"
VERSION_END = "<!-- release-version:end -->"
DOWNLOAD_START = "<!-- release-download:start -->"
DOWNLOAD_END = "<!-- release-download:end -->"

TAG_FORMATS = {
    "auto": None,
    "version-release": "v{version}-{release}",
    "version-r-release": "v{version}-r{release}",
    "version": "v{version}",
}

VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+\.[0-9]+(?:[-.][0-9A-Za-z.-]+)?$")


class SyncError(RuntimeError):
    """Fail-closed configuration, marker or identity error."""


def git_show(git_root: Path, spec: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(git_root), "show", spec],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip()
        raise SyncError(f"git show {spec!r} failed: {detail}")
    return result.stdout


def tag_commit(git_root: Path, tag: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(git_root), "rev-parse", "--verify", f"refs/tags/{tag}^{{commit}}"],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        detail = result.stderr.strip() or result.stdout.strip()
        raise SyncError(f"release tag {tag!r} is not available locally: {detail}")
    return result.stdout.strip()


def single_field(makefile: str, name: str, path: str) -> str:
    values = re.findall(rf"^{re.escape(name)}:=([^\s]+)\s*$", makefile, re.MULTILINE)
    if len(values) != 1:
        raise SyncError(
            f"{path} at release tag: expected exactly one {name}:= line, found {len(values)}"
        )
    return values[0]


def resolve_source(git_root: Path, tag: str, package_makefile: str) -> dict[str, str]:
    commit = tag_commit(git_root, tag)
    makefile = git_show(git_root, f"{commit}:{package_makefile}")
    literal_version = re.findall(r"^PKG_VERSION:=([0-9][^\s]*)\s*$", makefile, re.MULTILINE)
    try:
        version_text = git_show(git_root, f"{commit}:VERSION")
    except SyncError:
        if len(literal_version) != 1:
            raise SyncError(
                f"{tag}: no VERSION file at the tag and {package_makefile} has no literal PKG_VERSION"
            ) from None
        version = literal_version[0]
    else:
        lines = version_text.splitlines()
        if len(lines) != 1 or not VERSION_RE.fullmatch(lines[0].strip()):
            raise SyncError(f"VERSION at {tag} must be a single version line, got {version_text!r}")
        version = lines[0].strip()
        if literal_version and literal_version[0] != version:
            raise SyncError(
                f"{package_makefile} at {tag}: PKG_VERSION {literal_version[0]!r} "
                f"does not match VERSION {version!r}"
            )
    if not VERSION_RE.fullmatch(version):
        raise SyncError(f"invalid version {version!r} at {tag}")
    package_name = single_field(makefile, "PKG_NAME", package_makefile)
    release = single_field(makefile, "PKG_RELEASE", package_makefile)
    if not re.fullmatch(r"[1-9][0-9]*", release):
        raise SyncError(f"{package_makefile} at {tag}: invalid PKG_RELEASE {release!r}")
    return {
        "commit": commit,
        "version": version,
        "release": release,
        "package_name": package_name,
    }


def expected_tag(tag_format: str, version: str, release: str) -> str:
    template = TAG_FORMATS[tag_format]
    if template is not None:
        return template.format(version=version, release=release)
    candidates = [
        f"v{version}-{release}",
        f"v{version}-r{release}",
    ]
    if release == "1":
        candidates.append(f"v{version}")
    return candidates[0]


def validate_tag(tag: str, tag_format: str, version: str, release: str) -> None:
    if tag_format == "auto":
        candidates = [f"v{version}-{release}", f"v{version}-r{release}"]
        if release == "1":
            candidates.append(f"v{version}")
        if tag not in candidates:
            raise SyncError(
                f"tag {tag!r} is inconsistent with VERSION={version} PKG_RELEASE={release}; "
                f"expected one of {candidates}"
            )
        return
    expected = expected_tag(tag_format, version, release)
    if tag != expected:
        raise SyncError(
            f"tag {tag!r} is inconsistent with VERSION={version} PKG_RELEASE={release}; "
            f"expected {expected!r} for tag format {tag_format!r}"
        )


def load_release(path: Path, repo: str, tag: str) -> dict:
    try:
        release = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SyncError(f"cannot read release metadata {path}: {exc}") from exc
    if not isinstance(release, dict):
        raise SyncError(f"release metadata {path} must be a JSON object")
    release_tag = release.get("tagName") or release.get("tag_name")
    if release_tag != tag:
        raise SyncError(f"release metadata tag {release_tag!r} does not match requested tag {tag!r}")
    url = release.get("url") or release.get("html_url") or f"https://github.com/{repo}/releases/tag/{tag}"
    assets = release.get("assets")
    if not isinstance(assets, list):
        raise SyncError(f"release metadata {path} is missing an assets list")
    normalized = []
    for asset in assets:
        if not isinstance(asset, dict):
            raise SyncError(f"release metadata {path} contains a non-object asset entry")
        name = asset.get("name")
        if not isinstance(name, str) or not name:
            raise SyncError(f"release metadata {path} contains an asset without a name")
        asset_url = asset.get("url") or asset.get("browser_download_url") or (
            f"https://github.com/{repo}/releases/download/{tag}/{name}"
        )
        normalized.append({"name": name, "url": asset_url})
    return {"url": url, "assets": normalized}


def render_blocks(
    release: dict, tag: str, asset_prefix: str, language: str = "zh"
) -> tuple[str, str]:
    assets = release["assets"]
    main_assets = sorted(
        (
            asset
            for asset in assets
            if asset["name"].startswith(asset_prefix)
            and (asset["name"].endswith(".ipk") or asset["name"].endswith(".apk"))
        ),
        key=lambda asset: (0 if asset["name"].endswith(".ipk") else 1, asset["name"]),
    )
    if not main_assets:
        raise SyncError(
            f"release {tag} has no .ipk/.apk assets matching prefix {asset_prefix!r}"
        )
    checksums = sorted(
        (asset for asset in assets if asset["name"].lower() in {"sha256sums", "sha256sums.txt"}),
        key=lambda asset: asset["name"],
    )
    qualification = [asset for asset in assets if asset["name"] == "qualification.json"]

    if language == "en":
        version_content = f"Current version: [{tag}]({release['url']})"
        lines = [f"- [Release page]({release['url']})"]
        for asset in main_assets:
            kind = "IPK" if asset["name"].endswith(".ipk") else "APK"
            lines.append(f"- {kind}: [{asset['name']}]({asset['url']})")
        for asset in checksums:
            lines.append(f"- Checksums: [{asset['name']}]({asset['url']})")
        for asset in qualification:
            lines.append(f"- Qualification: [{asset['name']}]({asset['url']})")
    else:
        version_content = f"当前版本：[{tag}]({release['url']})"
        lines = [f"- [Release 页面]({release['url']})"]
        for asset in main_assets:
            kind = "IPK" if asset["name"].endswith(".ipk") else "APK"
            lines.append(f"- {kind}：[{asset['name']}]({asset['url']})")
        for asset in checksums:
            lines.append(f"- 校验：[{asset['name']}]({asset['url']})")
        for asset in qualification:
            lines.append(f"- 资格证据：[{asset['name']}]({asset['url']})")
    return version_content, "\n".join(lines)


def replace_block(text: str, start: str, end: str, content: str, label: str) -> str:
    start_count = text.count(start)
    end_count = text.count(end)
    if start_count != 1 or end_count != 1:
        raise SyncError(
            f"README marker {label}: expected exactly one {start!r} and one {end!r}, "
            f"found {start_count} start / {end_count} end"
        )
    start_index = text.index(start) + len(start)
    end_index = text.index(end)
    if end_index < start_index:
        raise SyncError(f"README marker {label}: {end!r} appears before {start!r}")
    return text[:start_index] + "\n" + content + "\n" + text[end_index:]


def expected_readme(
    actual: str, version_content: str, download_content: str, readme_name: str = "README"
) -> str:
    updated = replace_block(
        actual, VERSION_START, VERSION_END, version_content, f"{readme_name}: release-version"
    )
    updated = replace_block(
        updated, DOWNLOAD_START, DOWNLOAD_END, download_content, f"{readme_name}: release-download"
    )
    return updated


def print_diff(actual: str, expected: str, readme: Path) -> None:
    diff = difflib.unified_diff(
        actual.splitlines(keepends=True),
        expected.splitlines(keepends=True),
        fromfile=f"{readme} (current)",
        tofile=f"{readme} (expected)",
    )
    sys.stdout.writelines(diff)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True, help="GitHub repository in owner/name form")
    parser.add_argument("--tag", required=True, help="Release tag to sync or verify")
    parser.add_argument("--release-json", required=True, type=Path, help="gh release view JSON file")
    parser.add_argument(
        "--readme",
        action="append",
        type=Path,
        default=None,
        help="README to sync/check (repeatable; defaults to README.md and README.en.md)",
    )
    parser.add_argument("--package-makefile", required=True, help="Package Makefile path at the tag")
    parser.add_argument("--asset-prefix", required=True, help="Main package asset filename prefix")
    parser.add_argument("--git-root", default=Path("."), type=Path)
    parser.add_argument(
        "--tag-format",
        choices=sorted(TAG_FORMATS),
        default="auto",
        help="Expected tag format; auto accepts the repository conventions",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="Fail if markers are missing or stale")
    mode.add_argument("--dry-run", action="store_true", help="Print the diff without writing")
    args = parser.parse_args()

    readmes = args.readme or [Path("README.md"), Path("README.en.md")]
    try:
        source = resolve_source(args.git_root, args.tag, args.package_makefile)
        validate_tag(args.tag, args.tag_format, source["version"], source["release"])
        release = load_release(args.release_json, args.repo, args.tag)
        results = []
        for readme in readmes:
            language = "en" if readme.name.endswith(".en.md") else "zh"
            version_content, download_content = render_blocks(
                release, args.tag, args.asset_prefix, language
            )
            actual = readme.read_text(encoding="utf-8")
            expected = expected_readme(
                actual, version_content, download_content, str(readme)
            )
            results.append((readme, actual, expected))
    except (OSError, SyncError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    for readme, actual, expected in results:
        if actual != expected:
            print_diff(actual, expected, readme)
        else:
            print(f"{readme} markers already match release {args.tag}")

    if args.check:
        failed = False
        for readme, actual, expected in results:
            if actual != expected:
                print(
                    f"FAIL: {readme} release markers do not match tag {args.tag} "
                    f"(VERSION={source['version']} PKG_RELEASE={source['release']})",
                    file=sys.stderr,
                )
                failed = True
            else:
                print(f"PASS: {readme} release markers match tag {args.tag}")
        return 1 if failed else 0
    if args.dry_run:
        print("dry run: no files written")
        return 0
    for readme, actual, expected in results:
        if actual != expected:
            readme.write_text(expected, encoding="utf-8")
            print(f"updated {readme} for release {args.tag}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
