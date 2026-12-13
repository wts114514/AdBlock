#!/usr/bin/env python3
"""Sync the app version from the release tag into all manifest files.

Usage: set_version.py v1.0.9
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2) + "\n")


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: set_version.py <version>")
    version = sys.argv[1].strip()
    if version.startswith("v"):
        version = version[1:]
    if not version:
        raise SystemExit("empty version")

    conf_path = ROOT / "src-tauri" / "tauri.conf.json"
    conf = json.loads(conf_path.read_text())
    conf["version"] = version
    write_json(conf_path, conf)

    package_path = ROOT / "package.json"
    package = json.loads(package_path.read_text())
    package["version"] = version
    write_json(package_path, package)

    lock_path = ROOT / "package-lock.json"
    lock = json.loads(lock_path.read_text())
    lock["version"] = version
    if "" in lock.get("packages", {}):
        lock["packages"][""]["version"] = version
    write_json(lock_path, lock)

    print(f"version set to {version}")


if __name__ == "__main__":
    main()
