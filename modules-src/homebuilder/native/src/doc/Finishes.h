#pragma once

#include <cstdint>
#include <string_view>

#include "render/Material.h"

namespace hb::doc {

struct FinishInfo {
  std::string_view key;
  std::string_view label;
  Material material;
};

const FinishInfo* finishTable(uint32_t& count);

}
