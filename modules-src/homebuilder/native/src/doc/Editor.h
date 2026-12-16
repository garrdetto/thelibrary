#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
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
  // Creates and deletes change the object order; updates never do. Edits that create or delete keep the
  // order on both sides so undo, redo and cancel restore the document exactly (picking ties follow order).
  bool structural = false;
  std::vector<ObjectId> orderBefore;
  std::vector<ObjectId> orderAfter;
  ObjectId nextIdBefore = 1;
  ObjectId nextIdAfter = 1;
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
  void startTransaction(std::string label);
  void markStructural();
  std::vector<ObjectId> order() const;
  void restoreOrder(const std::vector<ObjectId>& order);
  void autoCommit(bool started);
  void refitHosted(ObjectId wall);

  Document document_;
  std::optional<Edit> transaction_;
  std::vector<Edit> undo_;
  std::vector<Edit> redo_;
  void forgetRefit(ObjectId id);
  void endTransaction();

  // Within an open transaction, the state each hosted object was last given on purpose (by create or update, or as it was
  // when the transaction began): refits always start again from it, so a wall dragged in and back out leaves its openings
  // and wall items as they were. Objects a refit took off a too-small wall wait in refitRemoved_ to come back, and keep their
  // place in the object limit meanwhile.
  std::unordered_map<ObjectId, Object> refitBase_;
  std::unordered_set<ObjectId> refitRemoved_;
  std::unordered_set<ObjectId> dirty_;
  bool dirtyAll_ = true;
  uint64_t revision_ = 0;
};

}
