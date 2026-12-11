#!/usr/bin/env python3
"""Split large data files into byte-exact parts for hosts with a per-file size cap.

usage: split_assets.py <src_dir> <out_dir> [--max-mib 20]

Copies every file under src_dir into out_dir. Files larger than the cap are written as
<name>.p0, <name>.p1, ... and listed in <out_dir>/parts.json with their total size and
SHA-256, which the browser loader (qGet in boot.js) uses to fetch the parts and stitch
them back into the original bytes.
"""
import hashlib
import json
import shutil
import sys
from pathlib import Path


def main() -> None:
    args = sys.argv[1:]
    cap_mib = 20
    if "--max-mib" in args:
        i = args.index("--max-mib")
        cap_mib = int(args[i + 1])
        del args[i:i + 2]
    src, out = Path(args[0]).resolve(), Path(args[1]).resolve()
    cap = cap_mib * 1024 * 1024
    manifest = {}
    for f in sorted(p for p in src.rglob("*") if p.is_file()):
        rel = f.relative_to(src).as_posix()
        dst = out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        size = f.stat().st_size
        if size <= cap:
            shutil.copyfile(f, dst)
            continue
        digest = hashlib.sha256()
        count = 0
        with f.open("rb") as fh:
            while True:
                block = fh.read(cap)
                if not block:
                    break
                digest.update(block)
                (out / f"{rel}.p{count}").write_bytes(block)
                count += 1
        manifest[rel] = {"size": size, "parts": count, "sha256": digest.hexdigest()}
        print(f"split {rel}: {size} bytes -> {count} parts")
    (out / "parts.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
