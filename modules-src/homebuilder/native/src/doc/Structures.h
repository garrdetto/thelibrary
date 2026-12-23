#pragma once

#include "doc/Document.h"
#include "doc/Kit.h"

namespace hb::structures {

/** Builds a garden structure (a pergola, a shed, a fountain…) into a kit standing at its foot. */
void build(kit::Kit& kit, const doc::Object& object);

}
