#include <algorithm>
#include <cmath>
#include <utility>

#include "doc/OpeningMesh.h"

namespace hb::arch {

using doc::Object;
using mesh::PartSet;

void buildDoor(const OpeningFrame& o, const Object& door, float L0, float L1, float B, float T, float ext, float half) {
  const Finishes& f = finishes();
  const uint32_t leaf = door.finish;
  const float t = 0.022f;
  const float width = L1 - L0;
  float height = T - B;
  const float mid = (L0 + L1) * 0.5f;
  const auto knob = [&](const OpeningFrame& on, float u) { if (u > L0 + 0.02f && u < L1 - 0.06f) on.handle(u, B + 0.95f); };
  const auto sixPanel = [&](const OpeningFrame& on, float u0, float u1, float y0, float y1) {
    const float m = 0.1f;
    const float cw = (u1 - u0 - 3.0f * m) * 0.5f;
    const float avail = y1 - y0 - 4.0f * m;
    const float rows[3] = {avail * 0.4f, avail * 0.38f, avail * 0.22f};
    float y = y0 + m;
    for (float rh : rows) {
      on.panel(leaf, u0 + m, u0 + m + cw, y, y + rh, t);
      on.panel(leaf, u1 - m - cw, u1 - m, y, y + rh, t);
      y += rh + m;
    }
  };
  const auto glazedLeaf = [&](const OpeningFrame& on, float u0, float u1, float y0, float y1, int cols, int rows, float bottomRail) {
    on.frame(leaf, u0, u1, y0, y1, 0.11f, -t, t, bottomRail);
    const float g0 = u0 + 0.11f, g1 = u1 - 0.11f, gb = y0 + bottomRail, gt = y1 - 0.11f;
    on.glass(g0, g1, gb, gt, 0.0f);
    on.muntins(leaf, g0, g1, gb, gt, cols, rows, 0.0f);
  };
  switch (static_cast<doc::DoorStyle>(door.style)) {
    case doc::DoorStyle::Panel: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      sixPanel(d, L0, L1, B, T);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::HalfGlass: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      const float split = B + height * 0.48f;
      d.box(leaf, {L0, B, -t}, {L1, split, t});
      const float m = 0.1f;
      const float cw = (width - 3.0f * m) * 0.5f;
      d.panel(leaf, L0 + m, L0 + m + cw, B + m, split - m, t);
      d.panel(leaf, L1 - m - cw, L1 - m, B + m, split - m, t);
      d.frame(leaf, L0, L1, split, T, 0.11f, -t, t, 0.06f);
      d.glass(L0 + 0.11f, L1 - 0.11f, split + 0.06f, T - 0.11f, 0.0f);
      d.muntins(leaf, L0 + 0.11f, L1 - 0.11f, split + 0.06f, T - 0.11f, 2, 3, 0.0f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::FullGlass: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      glazedLeaf(d, L0, L1, B, T, countFor(width - 0.22f, 0.25f, 2), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::French: {
      const OpeningFrame left = o.hinged(L0 + t, mid);
      const OpeningFrame right = o.hinged(L1 - t, mid);
      glazedLeaf(left, L0, mid - 0.004f, B, T, countFor(width * 0.5f - 0.22f, 0.22f, 1), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      glazedLeaf(right, mid + 0.004f, L1, B, T, countFor(width * 0.5f - 0.22f, 0.22f, 1), countFor(height - 0.33f, 0.35f, 3), 0.22f);
      knob(left, mid - 0.08f);
      knob(right, mid + 0.04f);
      break;
    }
    case doc::DoorStyle::Sliding: {
      const float lap = 0.04f;
      const OpeningFrame d = o.sliding(L0 - mid + lap);
      o.frame(leaf, L0, mid + lap, B, T, 0.07f, -0.05f, -0.01f, 0.1f);
      o.glass(L0 + 0.07f, mid + lap - 0.07f, B + 0.1f, T - 0.07f, -0.03f);
      d.frame(leaf, mid - lap, L1, B, T, 0.07f, 0.01f, 0.05f, 0.1f);
      d.glass(mid - lap + 0.07f, L1 - 0.07f, B + 0.1f, T - 0.07f, 0.03f);
      d.box(f.metal, {mid - lap + 0.075f, B + 0.8f, 0.05f}, {mid - lap + 0.1f, B + 1.2f, 0.07f});
      o.box(f.metal, {mid + lap - 0.1f, B + 0.8f, -0.07f}, {mid + lap - 0.075f, B + 1.2f, -0.05f});
      break;
    }
    case doc::DoorStyle::Dutch: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      const float split = B + height * 0.5f;
      d.box(leaf, {L0, B, -t}, {L1, split - 0.004f, t});
      d.box(leaf, {L0, split + 0.004f, -t}, {L1, T, t});
      d.box(leaf, {L0 - 0.01f, split - 0.03f, std::min(ext * t, ext * (t + 0.07f))}, {L1 + 0.01f, split, std::max(ext * t, ext * (t + 0.07f))});
      const float m = 0.1f;
      d.panel(leaf, L0 + m, L1 - m, B + m, split - m - 0.03f, t);
      d.panel(leaf, L0 + m, L1 - m, split + m, T - m, t);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Barn:
    case doc::DoorStyle::BarnGlass: {
      // Hung on the outside face of the wall from a rail long enough for the leaf to clear the opening.
      const bool glazed = static_cast<doc::DoorStyle>(door.style) == doc::DoorStyle::BarnGlass;
      const float w = ext * (half + 0.03f + t);
      const float a = L0 - 0.05f;
      const float b = L1 + 0.05f;
      const float top = T + 0.04f;
      const auto span = [&](float from, float to) { return glm::vec2(std::min(w + ext * from, w + ext * to), std::max(w + ext * from, w + ext * to)); };
      const OpeningFrame d = o.sliding(-(b - a) - 0.02f);
      const uint32_t black = f.black;
      if (glazed) {
        d.frame(leaf, a, b, B + 0.01f, top, 0.12f, w - t, w + t, 0.2f);
        d.box(f.glass, {a + 0.12f, B + 0.21f, w - 0.005f}, {b - 0.12f, top - 0.12f, w + 0.005f});
        d.muntins(leaf, a + 0.12f, b - 0.12f, B + 0.21f, top - 0.12f, 2, countFor(height, 0.55f, 3), w, 0.03f);
      } else {
        d.box(leaf, {a, B + 0.01f, w - t}, {b, top, w + t});
        const int boards = countFor(b - a, 0.16f, 3);
        const float bw = (b - a) / static_cast<float>(boards);
        for (int i = 0; i < boards; ++i) {
          const float u = a + bw * static_cast<float>(i);
          for (const float side : {-1.0f, 1.0f}) {
            d.box(leaf, {u + 0.004f, B + 0.01f, w + std::min(side * t, side * (t + 0.006f))}, {u + bw - 0.004f, top, w + std::max(side * t, side * (t + 0.006f))});
          }
        }
        const glm::vec2 brace = span(t, t + 0.024f);
        for (const float y : {B + 0.12f, B + height * 0.5f - 0.07f, top - 0.2f}) d.box(leaf, {a + 0.01f, y, brace.x}, {b - 0.01f, y + 0.14f, brace.y});
        d.bar(leaf, {a + 0.08f, B + 0.26f}, {b - 0.08f, B + height * 0.5f - 0.07f}, 0.13f, brace.x, brace.y);
        d.bar(leaf, {a + 0.08f, B + height * 0.5f + 0.07f}, {b - 0.08f, top - 0.2f}, 0.13f, brace.x, brace.y);
      }
      const glm::vec2 rail = span(t + 0.006f, t + 0.014f);
      o.box(black, {a - (b - a) - 0.1f, top + 0.05f, rail.x}, {b + 0.08f, top + 0.09f, rail.y});
      for (int i = 0; i < 5; ++i) {
        const float u = glm::mix(a - (b - a), b, static_cast<float>(i) / 4.0f);
        const glm::vec2 stud(std::min(ext * half, rail.x), std::max(ext * half, rail.y));
        o.box(black, {u - 0.012f, top + 0.058f, stud.x}, {u + 0.012f, top + 0.082f, stud.y});
      }
      const glm::vec2 strap = span(t, t + 0.022f);
      for (const float u : {a + 0.12f, b - 0.17f}) {
        d.box(black, {u, top - 0.2f, strap.x}, {u + 0.05f, top + 0.12f, strap.y});
        d.box(black, {u - 0.02f, top + 0.088f, strap.x}, {u + 0.07f, top + 0.17f, strap.y});
      }
      for (const float side : {-1.0f, 1.0f}) {
        const float w0 = w + std::min(side * t, side * (t + 0.05f));
        const float w1 = w + std::max(side * t, side * (t + 0.05f));
        d.box(black, {b - 0.13f, B + 0.85f, w0}, {b - 0.105f, B + 1.2f, w1});
      }
      break;
    }
    case doc::DoorStyle::Craftsman: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      // Three upright lites over a dentil shelf, then three tall flat panels.
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      const float g0 = T - std::max(0.35f, height * 0.26f);
      const float m = 0.1f;
      d.box(f.glass, {L0 + m, g0, -t - 0.002f}, {L1 - m, T - m, t + 0.002f});
      d.muntins(leaf, L0 + m, L1 - m, g0, T - m, 3, 1, 0.0f, 0.03f);
      d.frame(leaf, L0 + m - 0.02f, L1 - m + 0.02f, g0 - 0.02f, T - m + 0.02f, 0.02f, -t - 0.01f, t + 0.01f);
      const float shelf = g0 - 0.05f;
      d.box(leaf, {L0 + 0.04f, shelf - 0.04f, -t - 0.025f}, {L1 - 0.04f, shelf, t + 0.025f});
      const int dentils = countFor(width - 0.12f, 0.06f, 6);
      for (int i = 0; i < dentils; ++i) {
        const float u = L0 + 0.06f + (width - 0.12f) * (static_cast<float>(i) + 0.25f) / static_cast<float>(dentils);
        d.box(leaf, {u, shelf - 0.075f, -t - 0.015f}, {u + (width - 0.12f) * 0.5f / static_cast<float>(dentils), shelf - 0.04f, t + 0.015f});
      }
      const float pw = (width - 4.0f * m) / 3.0f;
      for (int i = 0; i < 3; ++i) {
        const float u = L0 + m + static_cast<float>(i) * (pw + m);
        d.panel(leaf, u, u + pw, B + 0.2f, shelf - 0.15f, t, 0.006f);
      }
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Shaker: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      // Five flat panels sunk between square stiles and rails.
      const float m = 0.11f;
      const float rail = m * 0.8f;
      const float ph = (height - 6.0f * rail) / 5.0f;
      d.box(leaf, {L0 + m, B + rail, -t + 0.013f}, {L1 - m, T - rail, t - 0.013f});
      d.frame(leaf, L0, L1, B, T, m, -t, t, rail);
      for (int r = 0; r < 5; ++r) {
        const float y = B + rail + static_cast<float>(r) * (ph + rail);
        d.box(leaf, {L0 + m, y + ph, -t}, {L1 - m, y + ph + rail, t});
      }
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Sidelights:
    case doc::DoorStyle::SidelightsTransom: {
      // An entry door between two tall glass sidelights, each framed and split by a mullion.
      const bool transom = static_cast<doc::DoorStyle>(door.style) == doc::DoorStyle::SidelightsTransom && height > 2.2f;
      if (transom) {
        const float bar = T - std::max(0.32f, height - 2.1f);
        o.box(f.trim, {L0, bar - 0.05f, -0.04f}, {L1, bar, 0.04f});
        o.frame(leaf, L0, L1, bar, T, 0.05f, -t, t);
        o.glass(L0 + 0.05f, L1 - 0.05f, bar + 0.05f, T - 0.05f, 0.0f);
        o.muntins(leaf, L0 + 0.05f, L1 - 0.05f, bar + 0.05f, T - 0.05f, countFor(width, 0.3f, 3), 1, 0.0f);
        T = bar - 0.05f;
        height = T - B;
      }
      const float side = std::clamp(width * 0.2f, 0.18f, 0.4f);
      const float d0 = L0 + side + 0.05f;
      const float d1 = L1 - side - 0.05f;
      for (const float u : {d0 - 0.05f, d1}) o.box(f.trim, {u, B, -0.04f}, {u + 0.05f, T, 0.04f});
      for (const float u0 : {L0, d1 + 0.05f}) {
        const float u1 = u0 + side;
        o.frame(leaf, u0, u1, B, T, 0.06f, -t, t, 0.25f);
        o.glass(u0 + 0.06f, u1 - 0.06f, B + 0.25f, T - 0.06f, 0.0f);
        o.muntins(leaf, u0 + 0.06f, u1 - 0.06f, B + 0.25f, T - 0.06f, 1, countFor(height - 0.31f, 0.45f, 3), 0.0f);
      }
      const OpeningFrame d = o.hinged(d0 + t, d1);
      d.box(leaf, {d0, B, -t}, {d1, T, t});
      const float m = 0.1f;
      const float cw = (d1 - d0 - 3.0f * m) * 0.5f;
      const float avail = height - 3.0f * m;
      d.panel(leaf, d0 + m, d0 + m + cw, B + m, B + m + avail * 0.62f, t);
      d.panel(leaf, d1 - m - cw, d1 - m, B + m, B + m + avail * 0.62f, t);
      d.panel(leaf, d0 + m, d1 - m, T - m - avail * 0.38f, T - m, t);
      if (d1 - 0.1f > d0 + 0.02f) d.handle(d1 - 0.1f, B + 0.95f);
      break;
    }
    case doc::DoorStyle::Bifold: {
      // Four narrow folding leaves, two each side, each with two raised panels and a small knob where the pairs meet.
      const float lw = width / 4.0f;
      for (int i = 0; i < 4; ++i) {
        const float u0 = L0 + lw * static_cast<float>(i) + 0.003f;
        const float u1 = L0 + lw * static_cast<float>(i + 1) - 0.003f;
        const OpeningFrame d = i < 2 ? o.folding(L0, L0 + lw, 0, i == 1) : o.folding(L1, L1 - lw, 0, i == 2);
        d.box(leaf, {u0, B, -0.018f}, {u1, T, 0.018f});
        const float m = std::min(0.07f, lw * 0.2f);
        d.panel(leaf, u0 + m, u1 - m, B + m, B + height * 0.42f, 0.018f, 0.006f);
        if (i == 1) d.box(f.metal, {u1 - 0.05f, B + 0.95f, -0.045f}, {u1 - 0.025f, B + 0.975f, 0.045f});
        if (i == 2) d.box(f.metal, {u0 + 0.025f, B + 0.95f, -0.045f}, {u0 + 0.05f, B + 0.975f, 0.045f});
        d.panel(leaf, u0 + m, u1 - m, B + height * 0.42f + m, T - m, 0.018f, 0.006f);
      }
      o.box(f.metal, {L0, T - 0.02f, -0.03f}, {L1, T, 0.03f});
      break;
    }
    case doc::DoorStyle::ModernSlot: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      // A flush slab with a narrow upright glass slot by the hinges and a tall bar pull.
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      const float s0 = L0 + std::min(0.14f, width * 0.15f);
      const float s1 = s0 + std::min(0.13f, width * 0.15f);
      d.box(f.glass, {s0, B + 0.22f, -t - 0.002f}, {s1, T - 0.22f, t + 0.002f});
      const uint32_t black = doc::defaultFinish("metal-black");
      const float pu = L1 - 0.11f;
      d.box(black, {pu, B + 0.6f, -0.07f}, {pu + 0.025f, B + 1.5f, -0.05f});
      d.box(black, {pu, B + 0.6f, 0.05f}, {pu + 0.025f, B + 1.5f, 0.07f});
      for (const float y : {B + 0.65f, B + 1.45f}) d.box(black, {pu + 0.005f, y, -0.05f}, {pu + 0.02f, y + 0.02f, 0.05f});
      break;
    }
    case doc::DoorStyle::Louvered: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      // Stiles and rails around two fields of slanted slats, as on closet and shutter doors.
      d.frame(leaf, L0, L1, B, T, 0.09f, -t, t, 0.18f);
      const float mid0 = B + height * 0.45f;
      d.box(leaf, {L0 + 0.09f, mid0, -t}, {L1 - 0.09f, mid0 + 0.1f, t});
      for (const auto& [y0, y1] : {std::pair{B + 0.18f, mid0}, std::pair{mid0 + 0.1f, T - 0.09f}}) {
        const int slats = countFor(y1 - y0, 0.04f, 4);
        const float sh = (y1 - y0) / static_cast<float>(slats);
        for (int i = 0; i < slats; ++i) {
          const float y = y0 + sh * static_cast<float>(i);
          d.box(leaf, {L0 + 0.09f, y, -t * 0.8f}, {L1 - 0.09f, y + sh * 0.45f, 0.0f});
          d.box(leaf, {L0 + 0.09f, y + sh * 0.35f, 0.0f}, {L1 - 0.09f, y + sh * 0.8f, t * 0.8f});
        }
      }
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Arched: {
      // An arched plank door with iron straps and a small grille.
      const OpeningFrame d = o.hinged(L0 + t, L1);
      const Shape shape = doorShape(door.style, L0, L1, B, T);
      d.slab(leaf, shape, -t, t);
      const int boards = countFor(width, 0.15f, 4);
      const float spring = T - shape.rise();
      for (int i = 1; i < boards; ++i) {
        const float u = L0 + width * static_cast<float>(i) / static_cast<float>(boards);
        const float top = shape.top((u - mid) / (width * 0.5f)).y - 0.03f;
        d.panel(f.black, u - 0.002f, u + 0.002f, B, top, t, 0.0008f);
        for (const float s : {-1.0f, 1.0f}) d.facePanel(leaf, u - 0.012f, u + 0.012f, B + 0.02f, top, t, s, 0.004f);
      }
      for (const float y : {B + 0.3f, spring - 0.12f}) d.panel(f.black, L0 + 0.02f, L1 - 0.16f, y, y + 0.045f, t, 0.006f);
      const float g = std::min(0.12f, width * 0.14f);
      d.box(f.glass, {mid - g, B + 1.45f, -t - 0.002f}, {mid + g, B + 1.45f + g * 2.4f, t + 0.002f});
      d.frame(f.black, mid - g - 0.015f, mid + g + 0.015f, B + 1.435f, B + 1.465f + g * 2.4f, 0.018f, -t - 0.012f, t + 0.012f);
      d.muntins(f.black, mid - g, mid + g, B + 1.45f, B + 1.45f + g * 2.4f, 3, 3, 0.0f, 0.012f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::ArchedPanel: {
      // A gently arched slab with an arched upper panel over a square one.
      const OpeningFrame d = o.hinged(L0 + t, L1);
      const Shape shape = doorShape(door.style, L0, L1, B, T);
      d.slab(leaf, shape, -t, t);
      const float m = 0.12f;
      const float split = B + height * 0.42f;
      Shape upper = shape.inset(m);
      upper.y0 = split + m * 0.6f;
      for (const float s : {-1.0f, 1.0f}) {
        const float a = s * t;
        const float b = s * (t + 0.009f);
        d.ring(leaf, upper, 0.0f, 0.022f, std::min(a, b), std::max(a, b), true);
        d.slab(leaf, upper.inset(0.055f), std::min(a, b), std::max(a, b));
      }
      d.panel(leaf, L0 + m, L1 - m, B + 0.18f, split - m * 0.4f, t, 0.009f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Farmhouse: {
      // Divided lites over an X-braced panel.
      const OpeningFrame d = o.hinged(L0 + t, L1);
      const float split = B + height * 0.42f;
      d.box(leaf, {L0, B, -t}, {L1, split, t});
      d.frame(leaf, L0, L1, split, T, 0.11f, -t, t, 0.02f);
      d.glass(L0 + 0.11f, L1 - 0.11f, split + 0.02f, T - 0.11f, 0.0f);
      d.muntins(leaf, L0 + 0.11f, L1 - 0.11f, split + 0.02f, T - 0.11f, 3, 3, 0.0f);
      const float a = L0 + 0.1f, b = L1 - 0.1f, lo = B + 0.12f, hi = split - 0.05f;
      for (const float s : {-1.0f, 1.0f}) {
        const float w0 = std::min(s * t, s * (t + 0.012f));
        const float w1 = std::max(s * t, s * (t + 0.012f));
        d.frame(leaf, a - 0.03f, b + 0.03f, lo - 0.03f, hi + 0.03f, 0.05f, w0, w1);
        d.bar(leaf, {a, lo}, {b, hi}, 0.06f, w0, w1 - 0.002f);
        d.bar(leaf, {a, hi}, {b, lo}, 0.06f, w0, w1 - 0.003f);
      }
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::DoublePanel: {
      const OpeningFrame left = o.hinged(L0 + t, mid);
      const OpeningFrame right = o.hinged(L1 - t, mid);
      left.box(leaf, {L0, B, -t}, {mid - 0.003f, T, t});
      right.box(leaf, {mid + 0.003f, B, -t}, {L1, T, t});
      sixPanel(left, L0, mid - 0.003f, B, T);
      sixPanel(right, mid + 0.003f, L1, B, T);
      knob(left, mid - 0.1f);
      right.handle(mid + 0.1f, B + 0.95f);
      break;
    }
    case doc::DoorStyle::Pivot: {
      // An oversized slab that turns on a pivot set in from its edge, with a full-height bar.
      const float hinge = L0 + std::min(0.25f, width * 0.2f);
      const OpeningFrame d = o.hinged(hinge, L1);
      d.box(leaf, {L0 + 0.004f, B, -0.03f}, {L1, T, 0.03f});
      const int lines = countFor(height, 0.32f, 4);
      for (int i = 1; i < lines; ++i) {
        const float y = B + height * static_cast<float>(i) / static_cast<float>(lines);
        d.panel(f.black, L0 + 0.004f, L1, y - 0.02f, y + 0.02f, 0.03f, 0.001f);
      }
      for (const float s : {-1.0f, 1.0f}) {
        d.box(f.black, {L1 - 0.14f, B + 0.25f, std::min(s * 0.07f, s * 0.1f)}, {L1 - 0.11f, T - 0.25f, std::max(s * 0.07f, s * 0.1f)});
        for (const float y : {B + 0.4f, T - 0.42f}) d.box(f.black, {L1 - 0.135f, y, std::min(s * 0.03f, s * 0.07f)}, {L1 - 0.115f, y + 0.02f, std::max(s * 0.03f, s * 0.07f)});
      }
      break;
    }
    case doc::DoorStyle::TransomEntry: {
      const float bar = height > 2.15f ? T - std::max(0.3f, height - 2.06f) : T - height * 0.14f;
      o.box(f.trim, {L0, bar - 0.045f, -0.04f}, {L1, bar, 0.04f});
      o.frame(leaf, L0, L1, bar, T, 0.045f, -t, t);
      o.glass(L0 + 0.045f, L1 - 0.045f, bar + 0.045f, T - 0.045f, 0.0f);
      o.muntins(leaf, L0 + 0.045f, L1 - 0.045f, bar + 0.045f, T - 0.045f, countFor(width, 0.28f, 3), 1, 0.0f);
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.box(leaf, {L0, B, -t}, {L1, bar - 0.047f, t});
      sixPanel(d, L0, L1, B, bar - 0.047f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::Pocket: {
      // Slides out of sight into the wall beside it.
      const OpeningFrame d = o.sliding(-width - 0.02f);
      d.box(leaf, {L0, B, -0.018f}, {L1, T, 0.018f});
      d.panel(leaf, L0 + 0.1f, L1 - 0.1f, B + 0.16f, B + height * 0.45f, 0.018f, 0.006f);
      d.panel(leaf, L0 + 0.1f, L1 - 0.1f, B + height * 0.45f + 0.1f, T - 0.1f, 0.018f, 0.006f);
      d.panel(f.metal, L1 - 0.07f, L1 - 0.03f, B + 0.9f, B + 1.05f, 0.018f, 0.002f);
      o.box(f.metal, {L0, T - 0.012f, -0.012f}, {L1, T, 0.012f});
      break;
    }
    case doc::DoorStyle::SteelGlass: {
      // Slender steel bars: a pair of leaves when wide, one when narrow.
      const auto steel = [&](const OpeningFrame& on, float u0, float u1) {
        on.frame(leaf, u0, u1, B, T, 0.04f, -0.02f, 0.02f, 0.06f);
        on.glass(u0 + 0.04f, u1 - 0.04f, B + 0.06f, T - 0.04f, 0.0f);
        on.muntins(leaf, u0 + 0.04f, u1 - 0.04f, B + 0.06f, T - 0.04f, countFor(u1 - u0, 0.42f, 1), countFor(height, 0.5f, 3), 0.0f, 0.02f);
      };
      if (width > 1.15f) {
        const OpeningFrame left = o.hinged(L0 + t, mid);
        const OpeningFrame right = o.hinged(L1 - t, mid);
        steel(left, L0, mid - 0.002f);
        steel(right, mid + 0.002f, L1);
        knob(left, mid - 0.07f);
        right.handle(mid + 0.09f, B + 0.95f);
      } else {
        const OpeningFrame d = o.hinged(L0 + t, L1);
        steel(d, L0, L1);
        knob(d, L1 - 0.08f);
      }
      break;
    }
    case doc::DoorStyle::SliderWide: {
      // Four tall panes: the two in the middle slide apart over the fixed ones.
      const float q = width / 4.0f;
      const auto pane = [&](const OpeningFrame& on, float u0, float u1, float w) {
        on.frame(leaf, u0, u1, B, T, 0.05f, w - 0.02f, w + 0.02f, 0.07f);
        on.glass(u0 + 0.05f, u1 - 0.05f, B + 0.07f, T - 0.05f, w);
      };
      pane(o, L0, L0 + q + 0.03f, -0.025f);
      pane(o, L1 - q - 0.03f, L1, -0.025f);
      const OpeningFrame left = o.sliding(-q + 0.03f);
      const OpeningFrame right = o.sliding(q - 0.03f);
      pane(left, L0 + q - 0.03f, mid - 0.001f, 0.022f);
      pane(right, mid + 0.001f, L1 - q + 0.03f, 0.022f);
      left.box(f.black, {mid - 0.035f, B + 0.85f, 0.042f}, {mid - 0.015f, B + 1.15f, 0.065f});
      right.box(f.black, {mid + 0.015f, B + 0.85f, 0.042f}, {mid + 0.035f, B + 1.15f, 0.065f});
      break;
    }
    case doc::DoorStyle::FoldingWall: {
      // Pairs of glass leaves that fold up against one end.
      const int pairs = countFor(width, 1.5f, 1);
      const float lw = width / static_cast<float>(pairs * 2);
      for (int i = 0; i < pairs * 2; ++i) {
        const int pair = i / 2;
        const float base = L0 + lw * 2.0f * static_cast<float>(pair);
        const OpeningFrame d = o.folding(base, base + lw, pair, i % 2);
        const float u0 = L0 + lw * static_cast<float>(i) + 0.002f;
        const float u1 = u0 + lw - 0.004f;
        d.frame(leaf, u0, u1, B, T, 0.06f, -0.022f, 0.022f, 0.09f);
        d.glass(u0 + 0.06f, u1 - 0.06f, B + 0.09f, T - 0.06f, 0.0f);
        if (i == pairs * 2 - 1) d.box(f.black, {u1 - 0.045f, B + 0.9f, -0.05f}, {u1 - 0.025f, B + 1.1f, 0.05f});
      }
      break;
    }
    case doc::DoorStyle::Screen: {
      // A light frame filled with close bars standing in for mesh, with a cross rail and a kick panel.
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.frame(leaf, L0, L1, B, T, 0.08f, -0.015f, 0.015f, 0.12f);
      const float rail = B + height * 0.4f;
      d.box(leaf, {L0 + 0.08f, rail, -0.015f}, {L1 - 0.08f, rail + 0.07f, 0.015f});
      d.box(leaf, {L0 + 0.08f, B + 0.12f, -0.006f}, {L1 - 0.08f, B + 0.34f, 0.006f});
      for (const auto& [y0, y1] : {std::pair{B + 0.34f, rail}, std::pair{rail + 0.07f, T - 0.08f}}) {
        d.muntins(f.black, L0 + 0.08f, L1 - 0.08f, y0, y1, countFor(width - 0.16f, 0.022f, 12), countFor(y1 - y0, 0.022f, 12), 0.0f, 0.0022f);
      }
      knob(d, L1 - 0.09f);
      break;
    }
    case doc::DoorStyle::Planks: {
      // Horizontal boards with shadow gaps and a long offset bar.
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      const int planks = countFor(height, 0.18f, 8);
      const float ph = height / static_cast<float>(planks);
      for (int i = 0; i < planks; ++i) d.panel(leaf, L0, L1, B + ph * static_cast<float>(i) + 0.004f, B + ph * static_cast<float>(i + 1) - 0.004f, t, 0.008f);
      for (const float s : {-1.0f, 1.0f}) {
        d.box(f.black, {L1 - 0.13f, B + 0.5f, std::min(s * 0.055f, s * 0.08f)}, {L1 - 0.105f, B + 1.6f, std::max(s * 0.055f, s * 0.08f)});
        for (const float y : {B + 0.6f, B + 1.48f}) d.box(f.black, {L1 - 0.125f, y, std::min(s * t, s * 0.055f)}, {L1 - 0.11f, y + 0.02f, std::max(s * t, s * 0.055f)});
      }
      break;
    }
    case doc::DoorStyle::Porthole: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      const float r = std::min(0.2f, width * 0.24f);
      const float y = B + std::min(1.55f, height - r - 0.12f);
      const Shape eye{Curve::Round, mid - r, mid + r, y - r, y + r};
      d.slab(f.glass, eye, -t - 0.002f, t + 0.002f);
      d.ring(f.metal, eye, -0.025f, 0.012f, -t - 0.012f, t + 0.012f, false);
      d.panel(f.metal, L0 + 0.03f, L1 - 0.03f, B + 0.03f, B + 0.25f, t, 0.0015f);
      knob(d, L1 - 0.1f);
      break;
    }
    case doc::DoorStyle::GarageRaised:
    case doc::DoorStyle::GarageFlush:
    case doc::DoorStyle::GarageRibbed:
    case doc::DoorStyle::GarageCarriage:
    case doc::DoorStyle::GarageGlass:
    case doc::DoorStyle::GarageWindows:
    case doc::DoorStyle::GarageBoard:
    case doc::DoorStyle::GaragePlank:
    case doc::DoorStyle::GarageLong:
    case doc::DoorStyle::GarageSlat:
    case doc::DoorStyle::GarageCrossbuck: {
      const int sections = countFor(height, 0.53f, 3);
      const float sh = height / static_cast<float>(sections);
      const auto style = static_cast<doc::DoorStyle>(door.style);
      PartSet whole;
      OpeningFrame d = o;
      d.set = &whole;
      d.leaves = nullptr;
      if (style == doc::DoorStyle::GarageGlass) {
        const int cols = countFor(width, 0.8f, 2);
        d.frame(leaf, L0, L1, B, T, 0.06f, -t, t);
        for (int c = 1; c < cols; ++c) {
          const float u = L0 + width * static_cast<float>(c) / static_cast<float>(cols);
          d.box(leaf, {u - 0.03f, B, -t}, {u + 0.03f, T, t});
        }
        for (int r = 1; r < sections; ++r) d.box(leaf, {L0, B + sh * r - 0.03f, -t}, {L1, B + sh * r + 0.03f, t});
        d.glass(L0 + 0.06f, L1 - 0.06f, B + 0.06f, T - 0.06f, 0.0f);
        rollSections(o, whole, L0, L1, B, T, sections, ext);
        break;
      }
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      if (style == doc::DoorStyle::GarageRaised || style == doc::DoorStyle::GarageWindows) {
        const int cols = countFor(width, 0.62f, 2);
        const float m = 0.07f;
        const float cw = (width - m * static_cast<float>(cols + 1)) / static_cast<float>(cols);
        for (int r = 0; r < sections; ++r) {
          // The windows model swaps the top row of panels for lites.
          const bool lites = style == doc::DoorStyle::GarageWindows && r == sections - 1;
          for (int c = 0; c < cols; ++c) {
            const float u = L0 + m + static_cast<float>(c) * (cw + m);
            const float y0 = B + sh * r + m;
            const float y1 = B + sh * (r + 1) - m;
            if (lites) {
              d.box(f.glass, {u, y0, std::min(ext * t, ext * (t + 0.004f))}, {u + cw, y1, std::max(ext * t, ext * (t + 0.004f))});
              d.facePanel(leaf, u - 0.02f, u, y0, y1, t, ext, 0.014f);
              d.facePanel(leaf, u + cw, u + cw + 0.02f, y0, y1, t, ext, 0.014f);
            } else {
              d.moulding(leaf, u, u + cw, y0, y1, t, ext, 0.01f);
            }
          }
        }
        for (int r = 1; r < sections; ++r) d.facePanel(leaf, L0, L1, B + sh * r - 0.004f, B + sh * r + 0.004f, t, ext, 0.002f);
      } else if (style == doc::DoorStyle::GarageLong) {
        // Long raised panels, two or three to a section, with a row of long lites.
        const int cols = countFor(width, 1.3f, 2);
        const float m = 0.07f;
        const float cw = (width - m * static_cast<float>(cols + 1)) / static_cast<float>(cols);
        for (int r = 0; r < sections; ++r) {
          for (int c = 0; c < cols; ++c) {
            const float u = L0 + m + static_cast<float>(c) * (cw + m);
            const float y0 = B + sh * static_cast<float>(r) + m;
            const float y1 = B + sh * static_cast<float>(r + 1) - m;
            if (r == sections - 1) {
              d.box(f.glass, {u, y0, std::min(ext * t, ext * (t + 0.004f))}, {u + cw, y1, std::max(ext * t, ext * (t + 0.004f))});
              d.facePanel(leaf, u - 0.02f, u, y0, y1, t, ext, 0.014f);
              d.facePanel(leaf, u + cw, u + cw + 0.02f, y0, y1, t, ext, 0.014f);
              d.facePanel(leaf, u - 0.02f, u + cw + 0.02f, y0 - 0.02f, y0, t, ext, 0.014f);
              d.facePanel(leaf, u - 0.02f, u + cw + 0.02f, y1, y1 + 0.02f, t, ext, 0.014f);
            } else {
              d.moulding(leaf, u, u + cw, y0, y1, t, ext, 0.012f);
            }
          }
        }
      } else if (style == doc::DoorStyle::GarageSlat) {
        const int slats = countFor(width, 0.075f, 16);
        const float sw = width / static_cast<float>(slats);
        for (int i = 0; i < slats; ++i) d.facePanel(leaf, L0 + sw * static_cast<float>(i) + sw * 0.18f, L0 + sw * static_cast<float>(i + 1) - sw * 0.18f, B, T, t, ext, 0.022f);
      } else if (style == doc::DoorStyle::GarageCrossbuck) {
        // Carriage bays with an X in each lower field and lites above.
        const int bays = countFor(width, 1.2f, 2);
        const float bw = width / static_cast<float>(bays);
        const float w0 = std::min(ext * t, ext * (t + 0.018f));
        const float w1 = std::max(ext * t, ext * (t + 0.018f));
        for (int i = 0; i < bays; ++i) {
          const float u0 = L0 + bw * static_cast<float>(i) + 0.02f;
          const float u1 = L0 + bw * static_cast<float>(i + 1) - 0.02f;
          const float top = T - sh;
          d.frame(leaf, u0, u1, B, T, 0.09f, w0, w1);
          d.box(leaf, {u0 + 0.09f, top - 0.045f, w0}, {u1 - 0.09f, top + 0.045f, w1});
          d.bar(leaf, {u0 + 0.09f, B + 0.09f}, {u1 - 0.09f, top - 0.045f}, 0.08f, w0, w1 - ext * 0.002f);
          d.bar(leaf, {u0 + 0.09f, top - 0.045f}, {u1 - 0.09f, B + 0.09f}, 0.08f, w0, w1 - ext * 0.003f);
          d.box(f.glass, {u0 + 0.09f, top + 0.045f, std::min(ext * t, ext * (t + 0.004f))}, {u1 - 0.09f, T - 0.09f, std::max(ext * t, ext * (t + 0.004f))});
          d.muntins(leaf, u0 + 0.09f, u1 - 0.09f, top + 0.045f, T - 0.09f, 3, 1, ext * (t + 0.01f), 0.02f);
          for (const float y : {B + 0.3f, top - 0.3f}) d.facePanel(f.black, i % 2 == 0 ? u0 : u1 - 0.3f, i % 2 == 0 ? u0 + 0.3f : u1, y, y + 0.045f, t, ext, 0.026f);
        }
      } else if (style == doc::DoorStyle::GarageBoard) {
        // Board and batten: wide upright boards, a batten over each joint, and a Z of rails across.
        const int boards = countFor(width, 0.3f, 6);
        const float bw = width / static_cast<float>(boards);
        for (int i = 0; i < boards; ++i) d.facePanel(leaf, L0 + bw * i + 0.004f, L0 + bw * (i + 1) - 0.004f, B, T, t, ext, 0.008f);
        for (int i = 1; i < boards; ++i) d.facePanel(leaf, L0 + bw * i - 0.03f, L0 + bw * i + 0.03f, B, T, t, ext, 0.02f);
        for (const float y : {B + 0.2f, T - 0.32f}) d.facePanel(leaf, L0 + 0.04f, L1 - 0.04f, y, y + 0.12f, t, ext, 0.03f);
        const uint32_t black = doc::defaultFinish("metal-black");
        for (const float u : {mid - 0.25f, mid + 0.17f}) d.facePanel(black, u, u + 0.08f, B + 0.95f, B + 1.0f, t, ext, 0.045f);
      } else if (style == doc::DoorStyle::GaragePlank) {
        // Modern horizontal planks with shadow gaps and an upright strip of frosted lites near one side.
        const int planks = countFor(height, 0.15f, 10);
        const float ph = height / static_cast<float>(planks);
        for (int r = 0; r < planks; ++r) d.facePanel(leaf, L0, L1, B + ph * r + 0.006f, B + ph * (r + 1) - 0.006f, t, ext, 0.01f);
        const float s0 = L1 - std::min(0.5f, width * 0.15f);
        const float s1 = s0 + 0.16f;
        if (s1 < L1 - 0.05f) {
          d.box(f.glass, {s0, B + sh * 0.5f, std::min(ext * t, ext * (t + 0.012f))}, {s1, T - sh * 0.5f, std::max(ext * t, ext * (t + 0.012f))});
          d.facePanel(f.metal, s0 - 0.02f, s1 + 0.02f, B + sh * 0.5f - 0.02f, B + sh * 0.5f, t, ext, 0.016f);
          d.facePanel(f.metal, s0 - 0.02f, s1 + 0.02f, T - sh * 0.5f, T - sh * 0.5f + 0.02f, t, ext, 0.016f);
        }
      } else if (style == doc::DoorStyle::GarageFlush) {
        for (int r = 0; r < sections; ++r) d.facePanel(leaf, L0 + 0.03f, L1 - 0.03f, B + sh * r + 0.02f, B + sh * (r + 1) - 0.02f, t, ext, 0.006f);
      } else if (style == doc::DoorStyle::GarageRibbed) {
        const int ribs = countFor(height, 0.1f, 6);
        for (int r = 0; r < ribs; ++r) {
          const float y = B + height * (static_cast<float>(r) + 0.5f) / static_cast<float>(ribs);
          d.facePanel(leaf, L0, L1, y - 0.012f, y + 0.012f, t, ext, 0.01f);
        }
      } else {
        // Carriage house: two leaves of vertical boards, a row of lites across the top and black strap hinges and pulls.
        const uint32_t black = doc::defaultFinish("metal-black");
        const int boards = countFor(width, 0.15f, 6);
        for (int i = 0; i < boards; ++i) {
          const float u = L0 + width * static_cast<float>(i) / static_cast<float>(boards);
          d.facePanel(leaf, u + 0.006f, u + width / static_cast<float>(boards) - 0.006f, B, T - sh, t, ext, 0.008f);
        }
        const float top0 = T - sh + 0.06f;
        const float top1 = T - 0.06f;
        for (const float half0 : {L0, mid}) {
          const float half1 = half0 == L0 ? mid : L1;
          const int lites = countFor(half1 - half0, 0.4f, 2);
          const float lw = (half1 - half0) / static_cast<float>(lites);
          for (int i = 0; i < lites; ++i) {
            const float u0 = half0 + lw * static_cast<float>(i) + 0.05f;
            const float u1 = half0 + lw * static_cast<float>(i + 1) - 0.05f;
            d.box(f.glass, {u0, top0, std::min(ext * t, ext * (t + 0.004f))}, {u1, top1, std::max(ext * t, ext * (t + 0.004f))});
          }
          d.facePanel(leaf, half0 + 0.03f, half1 - 0.03f, T - sh, top0, t, ext, 0.012f);
          for (const float y : {B + 0.35f, T - sh - 0.35f}) {
            d.facePanel(black, half0 + 0.05f, half0 + 0.45f, y, y + 0.05f, t, ext, 0.02f);
            d.facePanel(black, half1 - 0.45f, half1 - 0.05f, y, y + 0.05f, t, ext, 0.02f);
          }
        }
        d.facePanel(black, mid - 0.12f, mid - 0.09f, B + 0.9f, B + 1.15f, t, ext, 0.04f);
        d.facePanel(black, mid + 0.09f, mid + 0.12f, B + 0.9f, B + 1.15f, t, ext, 0.04f);
      }
      rollSections(o, whole, L0, L1, B, T, sections, ext);
      break;
    }
    case doc::DoorStyle::Flush:
    default: {
      const OpeningFrame d = o.hinged(L0 + t, L1);
      d.box(leaf, {L0, B, -t}, {L1, T, t});
      knob(d, L1 - 0.1f);
      break;
    }
  }
}

}
