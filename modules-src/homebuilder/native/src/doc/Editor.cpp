#include "doc/Editor.h"

#include <algorithm>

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

bool Editor::autoBegin(const char* label) {
  if (transaction_) return false;
  transaction_ = Edit{label, {}};
  return true;
}

void Editor::autoCommit(bool started) {
  if (started) commit();
}

ObjectId Editor::create(Object object, EditStatus* status) {
  if (document_.objects.size() >= kMaxObjects) {
    if (status) *status = EditStatus::Full;
    return kNoObject;
  }
  const bool started = autoBegin("Add");
  object.id = document_.nextId++;
  if (document_.nextId == kNoObject) document_.nextId = 1;
  sanitize(object, document_.lot);
  record(object.id, std::nullopt, object);
  put(object.id, object);
  autoCommit(started);
  if (status) *status = EditStatus::Ok;
  return object.id;
}

EditStatus Editor::update(const Object& requested) {
  const Object* current = document_.find(requested.id);
  if (!current) return EditStatus::NotFound;
  Object next = requested;
  sanitize(next, document_.lot);
  if (next == *current) return EditStatus::Ok;
  const bool started = autoBegin("Edit");
  const Object before = *current;
  record(next.id, before, next);
  put(next.id, next);
  autoCommit(started);
  return EditStatus::Ok;
}

EditStatus Editor::remove(ObjectId id) {
  const Object* current = document_.find(id);
  if (!current) return EditStatus::NotFound;
  const bool started = autoBegin("Delete");
  const Object before = *current;
  record(id, before, std::nullopt);
  put(id, std::nullopt);
  autoCommit(started);
  return EditStatus::Ok;
}

EditStatus Editor::begin(std::string label) {
  if (transaction_) return EditStatus::Busy;
  transaction_ = Edit{std::move(label), {}};
  return EditStatus::Ok;
}

EditStatus Editor::commit() {
  if (!transaction_) return EditStatus::NoTransaction;
  Edit edit = std::move(*transaction_);
  transaction_.reset();
  edit.changes.erase(std::remove_if(edit.changes.begin(), edit.changes.end(),
                       [](const Change& change) { return change.before == change.after; }),
    edit.changes.end());
  if (edit.changes.empty()) {
    revision_++;
    return EditStatus::Ok;
  }
  undo_.push_back(std::move(edit));
  if (undo_.size() > kMaxHistory) undo_.erase(undo_.begin());
  redo_.clear();
  revision_++;
  return EditStatus::Ok;
}

EditStatus Editor::cancel() {
  if (!transaction_) return EditStatus::NoTransaction;
  Edit edit = std::move(*transaction_);
  transaction_.reset();
  for (auto it = edit.changes.rbegin(); it != edit.changes.rend(); ++it) put(it->id, it->before);
  revision_++;
  return EditStatus::Ok;
}

bool Editor::undo() {
  if (!canUndo()) return false;
  Edit edit = std::move(undo_.back());
  undo_.pop_back();
  for (auto it = edit.changes.rbegin(); it != edit.changes.rend(); ++it) put(it->id, it->before);
  redo_.push_back(std::move(edit));
  return true;
}

bool Editor::redo() {
  if (!canRedo()) return false;
  Edit edit = std::move(redo_.back());
  redo_.pop_back();
  for (const Change& change : edit.changes) put(change.id, change.after);
  undo_.push_back(std::move(edit));
  return true;
}

void Editor::replace(Document document) {
  validate(document);
  document_ = std::move(document);
  transaction_.reset();
  undo_.clear();
  redo_.clear();
  dirty_.clear();
  dirtyAll_ = true;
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

}
