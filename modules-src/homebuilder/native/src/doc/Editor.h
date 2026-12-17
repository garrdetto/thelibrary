#pragma once

#include <cstdint>
#include <optional>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "doc/Document.h"
#include "doc/Terrain.h"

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
  // The lot (its lawn and grading) on both sides, when the edit changed it.
  std::optional<Lot> lotBefore;
  std::optional<Lot> lotAfter;
};

enum class EditStatus : uint32_t { Ok = 0, NotFound = 1, Rejected = 2, NoTransaction = 3, Busy = 4, Full = 5 };

/** What an edit did, in a few words, from its changes. */
std::string describeEdit(const Edit& edit);

class Editor {
public:
  static constexpr size_t kMaxHistory = 200;

  Editor();

  const Document& document() const { return document_; }

  ObjectId create(Object object, EditStatus* status = nullptr);
  EditStatus update(const Object& object);
  EditStatus remove(ObjectId id);

  /** Mows the lawn another way; one undo step unless a transaction is open. */
  EditStatus setLawn(const Lawn& lawn);
  /** One dab of a grading brush; open a transaction around a stroke's dabs so the stroke undoes as one step. */
  EditStatus grade(const GradeStroke& stroke);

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
  /** Plain descriptions of the most recent undo steps, newest first ("Add wall", "Move door", "Grade the ground"). */
  std::vector<std::string> history(size_t count) const;

  void replace(Document document);
  void setName(std::string name);

  uint64_t revision() const { return revision_; }
  bool takeDirty(std::unordered_set<ObjectId>& ids, bool& all);
  /** True once after the lot's lawn or grading changed (or the document was replaced). */
  bool takeLotDirty();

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
  EditStatus changeLot(const Lot& next, const char* label);
  void restoreLot(const Lot& lot);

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
  bool lotDirty_ = true;
  uint64_t revision_ = 0;
};

}
