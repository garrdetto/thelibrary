#pragma once

#include <vector>

#include "doc/Arch.h"
#include "doc/Document.h"
#include "doc/Kit.h"

namespace hb::fence {

/** Detailed fences for the whole document stop here; the rest are drawn as plain panels. */
constexpr size_t kMaxFenceVertices = 1500000;

struct Gate {
  kit::Kit kit;
  arch::Leaf leaf;
};

struct Geometry {
  kit::Kit kit;
  std::vector<Gate> gates;
};

Geometry build(const doc::Object& fence, const doc::Lot& lot, bool simple);

}
