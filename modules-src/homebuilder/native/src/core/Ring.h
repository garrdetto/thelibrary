#pragma once

#include <cstddef>
#include <cstdint>
#include <string_view>

namespace hb {

struct RecordBufferHeader {
  uint32_t used;
  uint32_t capacity;
  uint32_t dropped;
  uint32_t reserved;
};

struct RecordView {
  uint16_t type;
  uint16_t size;
  const uint8_t* payload;
};

class RecordBuffer {
public:
  static constexpr size_t kHeaderBytes = sizeof(RecordBufferHeader);
  static constexpr size_t kRecordHeaderBytes = 4;

  explicit RecordBuffer(size_t payloadCapacity);
  ~RecordBuffer();
  RecordBuffer(const RecordBuffer&) = delete;
  RecordBuffer& operator=(const RecordBuffer&) = delete;

  uint8_t* base() { return storage_; }
  RecordBufferHeader& header() { return *reinterpret_cast<RecordBufferHeader*>(storage_); }

  bool push(uint16_t type, const void* payload, uint16_t size);
  bool pushWithText(uint16_t type, const void* fixed, uint16_t fixedSize, std::string_view text);

  template <typename Visitor>
  void drain(Visitor&& visit) {
    RecordBufferHeader& head = header();
    const uint32_t used = head.used < head.capacity ? head.used : head.capacity;
    const uint8_t* cursor = storage_ + kHeaderBytes;
    const uint8_t* end = cursor + used;
    while (cursor + kRecordHeaderBytes <= end) {
      RecordView record{};
      record.type = static_cast<uint16_t>(cursor[0] | (cursor[1] << 8));
      record.size = static_cast<uint16_t>(cursor[2] | (cursor[3] << 8));
      record.payload = cursor + kRecordHeaderBytes;
      if (record.payload + record.size > end) break;
      visit(record);
      cursor = record.payload + padded(record.size);
    }
    head.used = 0;
  }

  static constexpr uint32_t padded(uint32_t size) { return (size + 3u) & ~3u; }

private:
  uint8_t* storage_;
};

}
