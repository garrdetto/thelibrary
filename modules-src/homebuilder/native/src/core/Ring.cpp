#include "core/Ring.h"

#include <cstdlib>
#include <cstring>

namespace hb {

RecordBuffer::RecordBuffer(size_t payloadCapacity) {
  storage_ = static_cast<uint8_t*>(std::calloc(1, kHeaderBytes + payloadCapacity));
  header().capacity = static_cast<uint32_t>(payloadCapacity);
}

RecordBuffer::~RecordBuffer() { std::free(storage_); }

bool RecordBuffer::push(uint16_t type, const void* payload, uint16_t size) {
  return pushWithText(type, payload, size, {});
}

bool RecordBuffer::pushWithText(uint16_t type, const void* fixed, uint16_t fixedSize, std::string_view text) {
  RecordBufferHeader& head = header();
  const size_t textSize = text.size() > 1024 ? 1024 : text.size();
  const uint32_t size = static_cast<uint32_t>(fixedSize + textSize);
  const uint32_t needed = static_cast<uint32_t>(kRecordHeaderBytes) + padded(size);
  if (head.used + needed > head.capacity) {
    head.dropped += 1;
    return false;
  }
  uint8_t* cursor = storage_ + kHeaderBytes + head.used;
  cursor[0] = static_cast<uint8_t>(type & 0xff);
  cursor[1] = static_cast<uint8_t>(type >> 8);
  cursor[2] = static_cast<uint8_t>(size & 0xff);
  cursor[3] = static_cast<uint8_t>(size >> 8);
  if (fixedSize) std::memcpy(cursor + kRecordHeaderBytes, fixed, fixedSize);
  if (textSize) std::memcpy(cursor + kRecordHeaderBytes + fixedSize, text.data(), textSize);
  head.used += needed;
  return true;
}

}
