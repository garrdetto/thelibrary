#!/usr/bin/env python3
"""Embed engine/shaders/*.wgsl as C++ string constants. common.wgsl is prepended to every other shader."""
import sys, pathlib
out, files = pathlib.Path(sys.argv[1]), [pathlib.Path(p) for p in sys.argv[2:]]
common = next((f.read_text() for f in files if f.stem == "common"), "")
lines = ["#pragma once", "namespace shaders {"]
for f in sorted(files):
    if f.stem == "common": continue
    src = common + "\n" + f.read_text()
    chunks = [src[i:i + 12000] for i in range(0, len(src), 12000)]   # stay below literal limits
    lines.append(f"inline const char* {f.stem} = " + "\n".join(f'R"WGSL({c})WGSL"' for c in chunks) + ";")
lines.append("}")
out.write_text("\n".join(lines))
