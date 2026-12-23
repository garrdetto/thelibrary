#include "doc/Editor.h"

#include "doc/Deck.h"

#include <algorithm>
#include <cstdint>
#include <unordered_map>

namespace hb::doc {

Editor::Editor() = default;

void Editor::touch(ObjectId id) {
  dirty_.insert(id);
  revision_++;
}

void Editor::put(ObjectId id, const std::optional<Object>& value) {
  auto& objects = document_.objects;
  auto it = std::find_if(objects.begin(), objects.end(), [id](const Object& object) { return object.id == id; });
  if (value) {
    if (it != objects.end()) *it = *value;
    else objects.push_back(*value);
  } else if (it != objects.end()) {
    objects.erase(it);
  }
  touch(id);
}

void Editor::record(ObjectId id, const std::optional<Object>& before, const std::optional<Object>& after) {
  for (Change& change : transaction_->changes) {
    if (change.id == id) {
      change.after = after;
      return;
    }
  }
  transaction_->changes.push_back({id, before, after});
}

void Editor::endTransaction() {
  transaction_.reset();
  refitBase_.clear();
  refitRemoved_.clear();
}

void Editor::forgetRefit(ObjectId id) {
  refitBase_.erase(id);
  refitRemoved_.erase(id);
}

void Editor::startTransaction(std::string label) {
  refitBase_.clear();
  refitRemoved_.clear();
  transaction_ = Edit{};
  transaction_->label = std::move(label);
  transaction_->nextIdBefore = document_.nextId;
}

void Editor::markStructural() {
  if (transaction_->structural) return;
  transaction_->structural = true;
  transaction_->orderBefore = order();
}

std::vector<ObjectId> Editor::order() const {
  std::vector<ObjectId> ids;
  ids.reserve(document_.objects.size());
  for (const Object& object : document_.objects) ids.push_back(object.id);
  return ids;
}

void Editor::restoreOrder(const std::vector<ObjectId>& ids) {
  std::unordered_map<ObjectId, size_t> rank;
  rank.reserve(ids.size());
  for (size_t i = 0; i < ids.size(); i++) rank.emplace(ids[i], i);
  const auto key = [&rank](const Object& object) {
    const auto it = rank.find(object.id);
    return it == rank.end() ? SIZE_MAX : it->second;
  };
  std::stable_sort(document_.objects.begin(), document_.objects.end(), [&key](const Object& a, const Object& b) { return key(a) < key(b); });
}

bool Editor::autoBegin(const char* label) {
  if (transaction_) return false;
  startTransaction(label);
  return true;
}

void Editor::autoCommit(bool started) {
  if (started) commit();
}

ObjectId Editor::create(Object object, EditStatus* status) {
  if (document_.objects.size() + refitRemoved_.size() >= kMaxObjects) {
    if (status) *status = EditStatus::Full;
    return kNoObject;
  }
  sanitize(object, document_.lot);
  if (!fitToDocument(object, document_)) {
    if (status) *status = EditStatus::Rejected;
    return kNoObject;
  }
  const bool started = autoBegin("Add");
  markStructural();
  // Ids of objects a refit took off a wall stay theirs until the edit ends: they come back under the same id.
  object.id = allocateId(document_, &refitRemoved_);
  record(object.id, std::nullopt, object);
  put(object.id, object);
  if (transaction_ && object.onWall()) refitBase_[object.id] = object;
  // Leave the cursor on a free id, so a saved document reloads with the same cursor (validate keeps a free one).
  document_.nextId = object.id >= kMaxObjectId ? 1 : object.id + 1;
  document_.nextId = allocateId(document_, &refitRemoved_);
  autoCommit(started);
  if (status) *status = EditStatus::Ok;
  return object.id;
}

EditStatus Editor::update(const Object& requested) {
  const Object* current = document_.find(requested.id);
  if (!current) return EditStatus::NotFound;
  Object next = requested;
  next.kind = current->kind;
  sanitize(next, document_.lot);
  if (!fitToDocument(next, document_)) return EditStatus::Rejected;
  if (next == *current) return EditStatus::Ok;
  const bool started = autoBegin("Edit");
  const Object before = *current;
  record(next.id, before, next);
  put(next.id, next);
  forgetRefit(next.id);
  if (next.onWall()) refitBase_[next.id] = next;
  if (next.kind == ObjectKind::Wall) refitHosted(next.id);
  autoCommit(started);
  return EditStatus::Ok;
}

EditStatus Editor::remove(ObjectId id) {
  const Object* current = document_.find(id);
  if (!current) return EditStatus::NotFound;
  const bool started = autoBegin("Delete");
  markStructural();
  if (current->kind == ObjectKind::Wall) {
    // Removing objects moves the others in memory: keep the wall by value.
    const Object wall = *current;
    std::vector<ObjectId> hosted;
    for (const Object& object : document_.objects) {
      if (object.isHosted() && object.host == id) hosted.push_back(object.id);
    }
    for (const ObjectId opening : hosted) {
      record(opening, *document_.find(opening), std::nullopt);
      put(opening, std::nullopt);
      forgetRefit(opening);
    }
    // Decks attached to it stay where they stand, free.
    std::vector<ObjectId> decks;
    for (const Object& object : document_.objects) {
      if (object.kind == ObjectKind::Deck && object.host == id) decks.push_back(object.id);
    }
    for (const ObjectId deckId : decks) {
      const Object before = *document_.find(deckId);
      Object after = deck::detached(before, wall);
      sanitize(after, document_.lot);
      record(deckId, before, after);
      put(deckId, after);
      forgetRefit(deckId);
    }
    // Whatever a refit took off this wall goes with it for good.
    std::vector<ObjectId> waiting;
    for (const ObjectId removed : refitRemoved_) {
      const auto base = refitBase_.find(removed);
      if (base != refitBase_.end() && base->second.host == id) waiting.push_back(removed);
    }
    for (const ObjectId removed : waiting) forgetRefit(removed);
  }
  forgetRefit(id);
  const Object before = *document_.find(id);
  record(id, before, std::nullopt);
  put(id, std::nullopt);
  autoCommit(started);
  return EditStatus::Ok;
}

void Editor::refitHosted(ObjectId wall) {
  std::vector<ObjectId> hosted;
  for (const Object& object : document_.objects) {
    if (object.onWall() && object.host == wall) hosted.push_back(object.id);
  }
  for (const ObjectId id : refitRemoved_) {
    const auto base = refitBase_.find(id);
    if (base != refitBase_.end() && base->second.host == wall) hosted.push_back(id);
  }
  for (const ObjectId id : hosted) {
    const Object* found = document_.find(id);
    const std::optional<Object> current = found ? std::optional<Object>(*found) : std::nullopt;
    auto base = refitBase_.find(id);
    if (base == refitBase_.end()) {
      if (!current) continue;
      base = refitBase_.emplace(id, *current).first;
    }
    Object fitted = base->second;
    if (!fitToDocument(fitted, document_)) {
      // The wall became too small for it: it goes in the same step, and undo (or growing the wall again) brings it back.
      if (!current) continue;
      markStructural();
      record(id, current, std::nullopt);
      put(id, std::nullopt);
      refitRemoved_.insert(id);
      continue;
    }
    if (current && fitted == *current) continue;
    record(id, current, fitted);
    put(id, fitted);
    if (!current) {
      refitRemoved_.erase(id);
      restoreOrder(transaction_->orderBefore);
    }
  }
}

EditStatus Editor::changeLot(const Lot& next, const char* label) {
  if (next == document_.lot) return EditStatus::Ok;
  const bool started = autoBegin(label);
  if (!transaction_->lotBefore) transaction_->lotBefore = document_.lot;
  document_.lot = next;
  transaction_->lotAfter = next;
  lotDirty_ = true;
  revision_++;
  autoCommit(started);
  return EditStatus::Ok;
}

void Editor::restoreLot(const Lot& lot) {
  document_.lot = lot;
  lotDirty_ = true;
  revision_++;
}

EditStatus Editor::setLawn(const Lawn& lawn) {
  Lot next = document_.lot;
  next.lawn = lawn;
  sanitizeLawn(next.lawn);
  return changeLot(next, "Lawn");
}

EditStatus Editor::grade(const GradeStroke& stroke) {
  Lot next = document_.lot;
  if (!doc::grade(next, stroke)) return EditStatus::Ok;
  return changeLot(next, "Grade");
}

bool Editor::takeLotDirty() {
  const bool dirty = lotDirty_;
  lotDirty_ = false;
  return dirty;
}

EditStatus Editor::begin(std::string label) {
  if (transaction_) return EditStatus::Busy;
  startTransaction(std::move(label));
  return EditStatus::Ok;
}

EditStatus Editor::commit() {
  if (!transaction_) return EditStatus::NoTransaction;
  Edit edit = std::move(*transaction_);
  endTransaction();
  edit.changes.erase(std::remove_if(edit.changes.begin(), edit.changes.end(),
                       [](const Change& change) { return change.before == change.after; }),
    edit.changes.end());
  if (edit.lotBefore && *edit.lotBefore == *edit.lotAfter) {
    edit.lotBefore.reset();
    edit.lotAfter.reset();
  }
  if (edit.changes.empty() && !edit.lotBefore) {
    // Nothing changed overall (for example, add then delete in one edit): leave no trace, not even a used id.
    if (edit.structural) restoreOrder(edit.orderBefore);
    document_.nextId = edit.nextIdBefore;
    revision_++;
    return EditStatus::Ok;
  }
  edit.nextIdAfter = document_.nextId;
  if (edit.structural) edit.orderAfter = order();
  undo_.push_back(std::move(edit));
  if (undo_.size() > kMaxHistory) undo_.erase(undo_.begin());
  redo_.clear();
  revision_++;
  return EditStatus::Ok;
}

EditStatus Editor::cancel() {
  if (!transaction_) return EditStatus::NoTransaction;
  Edit edit = std::move(*transaction_);
  endTransaction();
  for (auto it = edit.changes.rbegin(); it != edit.changes.rend(); ++it) put(it->id, it->before);
  if (edit.structural) restoreOrder(edit.orderBefore);
  if (edit.lotBefore) restoreLot(*edit.lotBefore);
  document_.nextId = edit.nextIdBefore;
  revision_++;
  return EditStatus::Ok;
}

bool Editor::undo() {
  if (!canUndo()) return false;
  Edit edit = std::move(undo_.back());
  undo_.pop_back();
  for (auto it = edit.changes.rbegin(); it != edit.changes.rend(); ++it) put(it->id, it->before);
  if (edit.structural) restoreOrder(edit.orderBefore);
  if (edit.lotBefore) restoreLot(*edit.lotBefore);
  document_.nextId = edit.nextIdBefore;
  redo_.push_back(std::move(edit));
  return true;
}

bool Editor::redo() {
  if (!canRedo()) return false;
  Edit edit = std::move(redo_.back());
  redo_.pop_back();
  for (const Change& change : edit.changes) put(change.id, change.after);
  if (edit.structural) restoreOrder(edit.orderAfter);
  if (edit.lotAfter) restoreLot(*edit.lotAfter);
  document_.nextId = edit.nextIdAfter;
  undo_.push_back(std::move(edit));
  return true;
}

void Editor::replace(Document document) {
  validate(document);
  document_ = std::move(document);
  endTransaction();
  undo_.clear();
  redo_.clear();
  dirty_.clear();
  dirtyAll_ = true;
  lotDirty_ = true;
  revision_++;
}

void Editor::setName(std::string name) {
  Document copy = document_;
  copy.name = std::move(name);
  validate(copy);
  document_.name = copy.name;
  revision_++;
}

bool Editor::takeDirty(std::unordered_set<ObjectId>& ids, bool& all) {
  all = dirtyAll_;
  ids.swap(dirty_);
  dirty_.clear();
  dirtyAll_ = false;
  return all || !ids.empty();
}

namespace {

std::string_view kindNoun(ObjectKind kind, bool plural) {
  switch (kind) {
    case ObjectKind::Wall: return plural ? "walls" : "wall";
    case ObjectKind::Door: return plural ? "doors" : "door";
    case ObjectKind::Window: return plural ? "windows" : "window";
    case ObjectKind::Roof: return plural ? "roofs" : "roof";
    case ObjectKind::Item: return plural ? "furniture" : "furniture";
    case ObjectKind::Deck: return plural ? "decks" : "deck";
    case ObjectKind::Path: return plural ? "path segments" : "path";
    case ObjectKind::Pool: return plural ? "pools" : "pool";
    case ObjectKind::Fence: return plural ? "fences" : "fence";
    case ObjectKind::Room: return plural ? "room surfaces" : "room surfaces";
    case ObjectKind::Stairs: return plural ? "stairs" : "stairs";
    case ObjectKind::Bed: return plural ? "planting beds" : "planting bed";
    case ObjectKind::Structure: return plural ? "garden structures" : "garden structure";
    case ObjectKind::Rug: return plural ? "rugs" : "rug";
    case ObjectKind::Block: break;
  }
  return plural ? "blocks" : "block";
}

bool movedOnly(const Object& before, const Object& after) {
  Object probe = after;
  probe.position = before.position;
  probe.a = before.a;
  probe.b = before.b;
  probe.yawDegrees = before.yawDegrees;
  return probe == before;
}

}

std::string describeEdit(const Edit& edit) {
  if (edit.changes.empty() && edit.lotBefore && edit.lotAfter) {
    return edit.lotBefore->terrain == edit.lotAfter->terrain ? "Mow the lawn" : "Grade the ground";
  }
  struct Tally {
    ObjectKind kind = ObjectKind::Block;
    uint32_t count = 0;
  };
  Tally added, removed, changed;
  bool allMoves = true;
  const auto count = [](Tally& tally, ObjectKind kind) {
    if (tally.count == 0) tally.kind = kind;
    // Hosted parts that ride along (openings refitted with their wall) are counted under the first kind seen.
    if (tally.kind == kind) tally.count++;
  };
  for (const Change& change : edit.changes) {
    if (!change.before && change.after) count(added, change.after->kind);
    else if (change.before && !change.after) count(removed, change.before->kind);
    else if (change.before && change.after) {
      if (changed.count == 0 || changed.kind == change.after->kind) allMoves = allMoves && movedOnly(*change.before, *change.after);
      count(changed, change.after->kind);
    }
  }
  const auto phrase = [](const char* verb, const Tally& tally) {
    std::string text(verb);
    text += ' ';
    if (tally.count > 1 && tally.kind != ObjectKind::Item) text += std::to_string(tally.count) + ' ';
    text += kindNoun(tally.kind, tally.count > 1);
    return text;
  };
  if (added.count) return phrase("Add", added);
  if (removed.count) return phrase("Delete", removed);
  if (changed.count) return phrase(allMoves ? "Move" : "Change", changed);
  return "Edit";
}

std::vector<std::string> Editor::history(size_t count) const {
  std::vector<std::string> out;
  for (auto it = undo_.rbegin(); it != undo_.rend() && out.size() < count; ++it) out.push_back(describeEdit(*it));
  return out;
}

}
