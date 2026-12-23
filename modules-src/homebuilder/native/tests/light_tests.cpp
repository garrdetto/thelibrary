#define DOCTEST_CONFIG_NO_EXCEPTIONS_BUT_WITH_ALL_ASSERTS
#include <doctest/doctest.h>

#include <vector>

#include "doc/Arch.h"
#include "doc/Catalog.h"
#include "doc/Editor.h"
#include "doc/Lamps.h"
#include "doc/Roof.h"
#include "light/ProbeGrid.h"

using namespace hb::doc;
namespace arch = hb::arch;
namespace light = hb::light;

namespace {

Object wall(glm::vec2 a, glm::vec2 b) {
  Object object;
  object.kind = ObjectKind::Wall;
  object.a = a;
  object.b = b;
  object.thickness = 0.2f;
  object.size = {0.0f, 2.8f, 0.0f};
  object.finish = defaultFinish("brick-red");
  object.finish2 = defaultFinish("drywall-white");
  return object;
}

/** Two 4 by 4 m rooms side by side (x −4 to 0 and 0 to 4), with a window in the left one's front (+z) wall when asked. */
arch::Model house(bool window) {
  Editor editor;
  EditStatus status = EditStatus::Ok;
  const ObjectId front = editor.create(wall({-4.0f, 2.0f}, {0.0f, 2.0f}), &status);
  editor.create(wall({0.0f, 2.0f}, {4.0f, 2.0f}), &status);
  editor.create(wall({4.0f, 2.0f}, {4.0f, -2.0f}), &status);
  editor.create(wall({4.0f, -2.0f}, {0.0f, -2.0f}), &status);
  editor.create(wall({0.0f, -2.0f}, {-4.0f, -2.0f}), &status);
  editor.create(wall({-4.0f, -2.0f}, {-4.0f, 2.0f}), &status);
  editor.create(wall({0.0f, 2.0f}, {0.0f, -2.0f}), &status);
  if (window) {
    Object pane;
    pane.kind = ObjectKind::Window;
    pane.host = front;
    pane.position = {2.0f, 0.9f, 0.0f};
    pane.size = {1.6f, 1.3f, 0.0f};
    pane.finish = defaultFinish("trim-white");
    pane.finish2 = defaultFinish("trim-white");
    editor.create(pane, &status);
    REQUIRE(status == EditStatus::Ok);
  }
  for (const Object& roof : arch::autoRoofs(editor.document(), arch::build(editor.document()), 0, 0)) {
    editor.create(roof, &status);
    REQUIRE(status == EditStatus::Ok);
  }
  return arch::build(editor.document());
}

light::ProbeGrid bake(const arch::Model& model, const std::vector<light::RoomLamp>& lamps = {}, glm::vec3 sun = {0.0f, 1.0f, 0.0f}) {
  light::ProbeGrid grid;
  light::Daylight day;
  day.sunDirection = glm::normalize(sun);
  grid.begin(model, std::vector<glm::vec3>(finishCount(), glm::vec3(0.7f)), defaultFinish("glass-clear"), day, lamps);
  grid.step(0.0);
  return grid;
}

}

TEST_CASE("Rooms are told apart and from outdoors") {
  const light::ProbeGrid grid = bake(house(false));
  const uint32_t left = grid.roomAt({-2.0f, 1.0f, 0.0f});
  const uint32_t right = grid.roomAt({2.0f, 1.0f, 0.0f});
  CHECK(left != 0);
  CHECK(right != 0);
  CHECK(left != right);
  CHECK(grid.roomAt({-2.0f, 1.0f, 2.3f}) == 0);
  CHECK(grid.roomAt({-2.0f, 6.0f, 0.0f}) == 0);
}

TEST_CASE("Daylight comes through the window, fades into the room and stays out of the room beside it") {
  const light::ProbeGrid grid = bake(house(true));
  CHECK_FALSE(grid.busy());
  const float near = grid.sample({-2.0f, 1.4f, 1.2f}).mean().g;
  const float far = grid.sample({-2.0f, 1.4f, -1.5f}).mean().g;
  const float beside = grid.sample({2.0f, 1.4f, 1.2f}).mean().g;
  CHECK(near > far);
  CHECK(far > 0.002f);
  CHECK(beside < far * 0.05f);
  // The window side of a thing is the brighter side.
  const light::Probe middle = grid.sample({-2.0f, 1.4f, 0.0f});
  CHECK(middle.facing({0.0f, 0.0f, 1.0f}).g > middle.facing({0.0f, 0.0f, -1.0f}).g);
}

TEST_CASE("Sun through the window brightens the room") {
  const arch::Model model = house(true);
  const float overhead = bake(model).average();
  const float slanting = bake(model, {}, {0.0f, 0.6f, 0.8f}).average();
  CHECK(slanting > overhead * 1.5f);
}

TEST_CASE("A lamp's bounced light keeps to its own room") {
  const light::ProbeGrid grid = bake(house(false), {{{2.0f, 2.2f, 0.0f}, {0.8f, 0.6f, 0.4f}, 7.0f}});
  const glm::vec3 lit = grid.sample({2.0f, 1.0f, 1.0f}).mean();
  const glm::vec3 dark = grid.sample({-2.0f, 1.0f, 1.0f}).mean();
  CHECK(lit.r > 0.01f);
  CHECK(lit.r > lit.b);
  CHECK(dark.r < lit.r * 0.02f);
}

TEST_CASE("A room without a window or a lamp is made up to the least light asked for") {
  light::ProbeGrid grid;
  light::Daylight day;
  day.sunDirection = {0.0f, 1.0f, 0.0f};
  const std::vector<glm::vec3> albedo(finishCount(), glm::vec3(0.7f));
  grid.begin(house(false), albedo, defaultFinish("glass-clear"), day, {{{2.0f, 2.2f, 0.0f}, {0.8f, 0.6f, 0.4f}, 7.0f}}, 0.02f);
  grid.step(0.0);
  const light::Probe dark = grid.sample({-2.0f, 1.0f, 1.0f});
  CHECK(dark.mean().g == doctest::Approx(0.02f).epsilon(0.1));
  CHECK(dark.facing({0.0f, 1.0f, 0.0f}).g > dark.facing({0.0f, -1.0f, 0.0f}).g);
  const glm::vec3 asked = grid.sample({2.0f, 1.0f, 1.0f}).mean();
  const glm::vec3 alone = bake(house(false), {{{2.0f, 2.2f, 0.0f}, {0.8f, 0.6f, 0.4f}, 7.0f}}).sample({2.0f, 1.0f, 1.0f}).mean();
  CHECK(asked.g >= alone.g * 0.999f);
}

TEST_CASE("Working in small steps gives the same light as all at once") {
  const arch::Model model = house(true);
  const light::ProbeGrid whole = bake(model);
  light::ProbeGrid parts;
  light::Daylight day;
  parts.begin(model, std::vector<glm::vec3>(finishCount(), glm::vec3(0.7f)), defaultFinish("glass-clear"), day, {});
  int steps = 0;
  while (!parts.step(0.05)) REQUIRE(++steps < 200000);
  CHECK(steps > 1);
  CHECK(parts.average() == doctest::Approx(whole.average()));
}

TEST_CASE("Every lamp in the table is in the catalog, with glowing parts it has") {
  uint32_t lamps = 0;
  for (uint32_t i = 0; i < modelCount(); ++i) {
    const LampInfo* lamp = lampInfo(model(i).key);
    if (!lamp) continue;
    lamps++;
    CHECK((lamp->glows >> model(i).partCount) == 0);
  }
  CHECK(lamps == 14);
}
