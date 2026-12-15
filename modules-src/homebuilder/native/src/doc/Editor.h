#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_set>
#include <vector>

#include "doc/Document.h"

namespace hb::doc {

struct Change {
  ObjectId id = kNoObject;
  std::optional<Object> before;
  std::optional<Object> after;
};

struct Edit {
  std::string label;
  std::vector<Change> changes;
};

enum class EditStatus : uint32_t { Ok = 0, NotFound = 1, Rejected = 2, NoTransaction = 3, Busy = 4, Full = 5 };

class Editor {
public:
  static constexpr size_t kMaxHistory = 200;

  Editor();

  const Document& document() const { return document_; }

  ObjectId create(Object object, EditStatus* status = nullptr);
  EditStatus update(const Object& object);
  EditStatus remove(ObjectId id);

  EditStatus begin(std::string label);
  EditStatus commit();
  EditStatus cancel();
  bool inTransaction() const { return transaction_.has_value(); }

  bool undo();
  bool redo();
  bool canUndo() const { return !undo_.empty() && !transaction_; }
  bool canRedo() const { return !redo_.empty() && !transaction_; }
  size_t undoDepth() const { return undo_.size(); }
  size_t redoDepth() const { return redo_.size(); }

  void replace(Document document);
  void setName(std::string name);

  uint64_t revision() const { return revision_; }
  bool takeDirty(std::unordered_set<ObjectId>& ids, bool& all);

private:
  void record(ObjectId id, const std::optional<Object>& before, const std::optional<Object>& after);
  void put(ObjectId id, const std::optional<Object>& value);
  void touch(ObjectId id);
  bool autoBegin(const char* label);
  void autoCommit(bool started);

  Document document_;
  std::optional<Edit> transaction_;
  std::vector<Edit> undo_;
  std::vector<Edit> redo_;
  std::unordered_set<ObjectId> dirty_;
  bool dirtyAll_ = true;
  uint64_t revision_ = 0;
};

}
