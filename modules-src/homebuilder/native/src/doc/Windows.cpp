#include <algorithm>
#include <cmath>
#include <vector>

#include <glm/gtc/constants.hpp>

#include "doc/OpeningMesh.h"

namespace hb::arch {

using doc::Object;

namespace {

constexpr float kFrameWidth = 0.06f;

}

void buildWindow(const OpeningFrame& o, const Object& window, float G0, float G1, float B, float T, float ext, float half) {
  const uint32_t frame = window.finish;
  const float width = G1 - G0;
  const float height = T - B;
  const float midU = (G0 + G1) * 0.5f;
  const float midY = (B + T) * 0.5f;
  const float sash = 0.045f;
  // A sash: a narrow frame with its glass, at depth w0..w1.
  const auto sashAt = [&](float u0, float u1, float y0, float y1, float w0, float w1) {
    o.frame(frame, u0, u1, y0, y1, sash, w0, w1);
    o.glass(u0 + sash, u1 - sash, y0 + sash, y1 - sash, (w0 + w1) * 0.5f);
  };
  switch (static_cast<doc::WindowStyle>(window.style)) {
    case doc::WindowStyle::Picture:
      o.glass(G0, G1, B, T, 0.0f);
      break;
    case doc::WindowStyle::DoubleHung:
    case doc::WindowStyle::Colonial: {
      sashAt(G0, G1, B, midY + 0.02f, -0.035f, -0.005f);
      sashAt(G0, G1, midY - 0.02f, T, 0.005f, 0.035f);
      if (static_cast<doc::WindowStyle>(window.style) == doc::WindowStyle::Colonial) {
        const int cols = countFor(width, 0.3f, 2);
        const int rows = countFor(height * 0.5f, 0.32f, 2);
        o.muntins(frame, G0 + sash, G1 - sash, B + sash, midY + 0.02f - sash, cols, rows, -0.02f, 0.018f);
        o.muntins(frame, G0 + sash, G1 - sash, midY - 0.02f + sash, T - sash, cols, rows, 0.02f, 0.018f);
      }
      break;
    }
    case doc::WindowStyle::Casement: {
      const int leaves = width > 1.4f ? 3 : width > 0.7f ? 2 : 1;
      for (int i = 0; i < leaves; ++i) {
        const float u0 = G0 + width * static_cast<float>(i) / static_cast<float>(leaves);
        const float u1 = G0 + width * static_cast<float>(i + 1) / static_cast<float>(leaves);
        if (i > 0) o.box(frame, {u0 - 0.025f, B, -0.03f}, {u0 + 0.025f, T, 0.03f});
        sashAt(u0 + (i > 0 ? 0.025f : 0.0f), u1 - (i + 1 < leaves ? 0.025f : 0.0f), B, T, -0.02f, 0.02f);
      }
      break;
    }
    case doc::WindowStyle::Sliding:
      sashAt(G0, midU + 0.03f, B, T, -0.035f, -0.005f);
      sashAt(midU - 0.03f, G1, B, T, 0.005f, 0.035f);
      break;
    case doc::WindowStyle::Prairie: {
      o.glass(G0, G1, B, T, 0.0f);
      const float inset = std::min(0.12f, std::min(width, height) * 0.2f);
      o.muntins(frame, G0, G1, B, T, 1, 1, 0.0f);
      for (const float u : {G0 + inset, G1 - inset}) o.box(frame, {u - 0.011f, B, -0.012f}, {u + 0.011f, T, 0.012f});
      for (const float y : {B + inset, T - inset}) o.box(frame, {G0, y - 0.011f, -0.012f}, {G1, y + 0.011f, 0.012f});
      break;
    }
    case doc::WindowStyle::Transom: {
      const float bar = T - std::max(0.25f, height * 0.25f);
      o.box(frame, {G0, bar - 0.03f, -0.03f}, {G1, bar + 0.03f, 0.03f});
      o.glass(G0, G1, B, bar - 0.03f, 0.0f);
      o.glass(G0, G1, bar + 0.03f, T, 0.0f);
      if (width > 0.9f) o.box(frame, {midU - 0.025f, B, -0.03f}, {midU + 0.025f, bar - 0.03f, 0.03f});
      break;
    }
    case doc::WindowStyle::Awning: {
      const int rows = height > 1.3f ? 2 : 1;
      for (int i = 0; i < rows; ++i) {
        const float y0 = B + height * static_cast<float>(i) / static_cast<float>(rows);
        const float y1 = B + height * static_cast<float>(i + 1) / static_cast<float>(rows);
        if (i > 0) o.box(frame, {G0, y0 - 0.025f, -0.03f}, {G1, y0 + 0.025f, 0.03f});
        sashAt(G0, G1, y0 + (i > 0 ? 0.025f : 0.0f), y1, -0.02f, 0.02f);
        o.box(finishes().metal, {midU - 0.05f, y0 + 0.06f, -0.06f}, {midU + 0.05f, y0 + 0.08f, -0.02f});
      }
      break;
    }
    case doc::WindowStyle::SingleHung: {
      // A fixed upper pane in the frame and one sash below that slides up in front of it.
      const float rail = midY + 0.02f;
      o.glass(G0, G1, rail, T, 0.02f);
      o.box(frame, {G0, rail - 0.03f, 0.0f}, {G1, rail + 0.03f, 0.04f});
      sashAt(G0, G1, B, rail, -0.035f, -0.005f);
      o.box(finishes().metal, {midU - 0.05f, B + 0.05f, -0.06f}, {midU + 0.05f, B + 0.07f, -0.035f});
      break;
    }
    case doc::WindowStyle::Hopper: {
      // One sash hinged at the bottom that tips in from the top, with its latch on the inside of the top rail.
      sashAt(G0, G1, B, T, -0.02f, 0.02f);
      o.box(finishes().metal, {midU - 0.05f, T - 0.08f, 0.02f}, {midU + 0.05f, T - 0.06f, 0.06f});
      break;
    }
    case doc::WindowStyle::FrenchCasement: {
      // A pair of casements that meet in the middle with no post between them, each with a lever handle.
      sashAt(G0, midU - 0.002f, B, T, -0.02f, 0.02f);
      sashAt(midU + 0.002f, G1, B, T, -0.02f, 0.02f);
      for (const float u : {midU - 0.07f, midU + 0.04f}) o.box(finishes().metal, {u, midY - 0.06f, 0.02f}, {u + 0.03f, midY + 0.06f, 0.05f});
      break;
    }
    case doc::WindowStyle::Craftsman: {
      // A double-hung window with a shorter upper sash split into upright lites over a single-pane lower sash.
      const float rail = B + height * 0.58f;
      sashAt(G0, G1, B, rail + 0.02f, -0.035f, -0.005f);
      sashAt(G0, G1, rail - 0.02f, T, 0.005f, 0.035f);
      o.muntins(frame, G0 + sash, G1 - sash, rail - 0.02f + sash, T - sash, countFor(width, 0.25f, 3), 1, 0.02f, 0.022f);
      break;
    }
    case doc::WindowStyle::EndVent: {
      // A wide fixed pane in the middle with a sliding sash at each end.
      const float end = width * 0.25f;
      sashAt(G0, G0 + end + 0.03f, B, T, -0.035f, -0.005f);
      sashAt(G1 - end - 0.03f, G1, B, T, -0.035f, -0.005f);
      o.box(frame, {G0 + end, B, 0.0f}, {G0 + end + 0.04f, T, 0.03f});
      o.box(frame, {G1 - end - 0.04f, B, 0.0f}, {G1 - end, T, 0.03f});
      o.glass(G0 + end + 0.04f, G1 - end - 0.04f, B, T, 0.015f);
      break;
    }
    case doc::WindowStyle::GlassBlock: {
      // Square glass blocks laid in mortar joints.
      o.glass(G0, G1, B, T, 0.0f);
      const uint32_t mortar = doc::defaultFinish("concrete-light");
      o.muntins(mortar, G0, G1, B, T, countFor(width, 0.19f, 2), countFor(height, 0.19f, 2), 0.0f, 0.012f);
      break;
    }
    case doc::WindowStyle::Arched:
    case doc::WindowStyle::Gothic: {
      // A square lower part and a head whose bars fan out from the middle (or cross, under a pointed arch).
      const Shape shape = windowShape(window.style, G0, G1, B, T);
      const bool pointed = shape.curve == Curve::Pointed;
      const float spring = T - shape.rise();
      o.slab(finishes().glass, shape, -0.006f, 0.006f);
      const float w0 = -0.014f, w1 = 0.014f;
      if (spring - B > 0.2f) {
        o.box(frame, {G0, spring - 0.018f, w0 * 1.4f}, {G1, spring + 0.018f, w1 * 1.4f});
        const int cols = countFor(width, 0.34f, 2);
        const int rows = countFor(spring - B, 0.36f, 1);
        o.muntins(frame, G0, G1, B, spring - 0.018f, cols, rows, 0.0f);
      }
      if (pointed) {
        o.bar(frame, {midU, spring}, {midU, T - 0.02f}, 0.022f, w0, w1);
        for (const float t : {-0.5f, 0.5f}) {
          o.bar(frame, {midU + t * width * 0.5f, spring}, shape.top(-t * 0.35f, 0.0f), 0.022f, w0, w1);
        }
      } else {
        const float hub = std::min(width * 0.14f, shape.rise() * 0.35f);
        const Shape eye{Curve::Arch, midU - hub, midU + hub, spring, spring + hub};
        o.ring(frame, eye, -0.011f, 0.011f, w0, w1, false);
        for (int i = 1; i < 6; ++i) {
          const float a = glm::pi<float>() * static_cast<float>(i) / 6.0f;
          const glm::vec2 d(std::cos(a), std::sin(a));
          o.bar(frame, glm::vec2(midU, spring) + d * hub, shape.top(d.x), 0.02f, w0, w1);
        }
      }
      break;
    }
    case doc::WindowStyle::Round:
    case doc::WindowStyle::Octagon: {
      const Shape shape = windowShape(window.style, G0, G1, B, T);
      o.slab(finishes().glass, shape, -0.006f, 0.006f);
      o.bar(frame, {midU, B}, {midU, T}, 0.022f, -0.014f, 0.014f);
      o.bar(frame, {G0, midY}, {G1, midY}, 0.022f, -0.013f, 0.013f);
      break;
    }
    case doc::WindowStyle::Diamond: {
      // Leaded glass: thin bars crossing at an angle.
      sashAt(G0, G1, B, T, -0.02f, 0.02f);
      const float a = G0 + sash, b = G1 - sash, lo = B + sash, hi = T - sash;
      const float step = std::max(0.14f, (b - a) / static_cast<float>(countFor(b - a, 0.17f, 2)));
      const float slope = 1.5f;
      const int reach = static_cast<int>((b - a + (hi - lo) / slope) / step) + 1;
      for (int i = -reach; i <= reach; ++i) {
        for (const float dir : {1.0f, -1.0f}) {
          // y = lo + slope · dir · (u − start), kept inside the pane.
          const float start = (dir > 0.0f ? a : b) + dir * step * static_cast<float>(i);
          glm::vec2 p(start, lo);
          glm::vec2 q(start + dir * (hi - lo) / slope, hi);
          const auto fit = [&](glm::vec2& end, glm::vec2 other) {
            const float edge = std::clamp(end.x, a, b);
            if (std::abs(end.x - other.x) > 1e-5f) end.y += (edge - end.x) * (other.y - end.y) / (other.x - end.x);
            end.x = edge;
          };
          if (std::max(p.x, q.x) <= a + 1e-3f || std::min(p.x, q.x) >= b - 1e-3f) continue;
          fit(p, q);
          fit(q, p);
          o.bar(finishes().metal, p, q, 0.008f, -0.009f, 0.009f);
        }
      }
      break;
    }
    case doc::WindowStyle::Jalousie: {
      // Overlapping glass slats in clips, tilted a little open.
      const int slats = countFor(height, 0.1f, 4);
      const float sh = height / static_cast<float>(slats);
      const float tilt = 0.03f * ext;
      for (int i = 0; i < slats; ++i) {
        const float y = B + sh * static_cast<float>(i);
        const float top = std::min(y + sh * 1.08f, T);
        for (const float side : {-1.0f, 1.0f}) {
          const float d = side * 0.003f;
          o.quad(finishes().glass, {G0 + 0.02f, y, tilt + d}, {G1 - 0.02f, y, tilt + d}, {G1 - 0.02f, top, -tilt + d}, {G0 + 0.02f, top, -tilt + d}, {0.0f, 0.0f, side});
        }
        for (const float u : {G0, G1 - 0.02f}) o.box(finishes().metal, {u, y + 0.01f, -0.03f}, {u + 0.02f, y + 0.05f, 0.03f});
      }
      break;
    }
    case doc::WindowStyle::SteelGrid: {
      const int cols = countFor(width, 0.42f, 2);
      const int rows = countFor(height, 0.36f, 2);
      o.glass(G0, G1, B, T, 0.0f);
      o.muntins(frame, G0, G1, B, T, cols, rows, 0.0f, 0.02f);
      if (cols > 2 && rows > 2) {
        // An opening light in the middle, with a heavier frame.
        const float u0 = G0 + width * std::floor(static_cast<float>(cols) / 2.0f - 0.5f) / static_cast<float>(cols);
        const float u1 = u0 + width * (cols % 2 == 0 ? 2.0f : 1.0f) / static_cast<float>(cols);
        const float y0 = B + height * std::floor(static_cast<float>(rows) / 2.0f) / static_cast<float>(rows);
        const float y1 = std::min(T, y0 + height * 2.0f / static_cast<float>(rows));
        o.frame(frame, u0 - 0.018f, u1 + 0.018f, y0 - 0.018f, y1 + 0.018f, 0.036f, -0.025f, 0.025f);
      }
      break;
    }
    case doc::WindowStyle::Bay:
    case doc::WindowStyle::Bow:
    case doc::WindowStyle::Greenhouse: {
      // Panes standing out from the wall around a seat, under a small roof of their own.
      const auto style = static_cast<doc::WindowStyle>(window.style);
      const float face = ext * half;
      std::vector<glm::vec2> plan;
      if (style == doc::WindowStyle::Bay) {
        const float depth = std::clamp(width * 0.25f, 0.25f, 0.6f);
        plan = {{G0, face}, {G0 + depth, face + ext * depth}, {G1 - depth, face + ext * depth}, {G1, face}};
      } else if (style == doc::WindowStyle::Bow) {
        const float depth = std::clamp(width * 0.2f, 0.2f, 0.55f);
        for (int i = 0; i <= 5; ++i) {
          const float t = static_cast<float>(i) / 5.0f;
          plan.push_back({glm::mix(G0, G1, t), face + ext * depth * (1.0f - (2.0f * t - 1.0f) * (2.0f * t - 1.0f))});
        }
      } else {
        plan = {{G0, face}, {G0, face + ext * 0.38f}, {G1, face + ext * 0.38f}, {G1, face}};
      }
      const float glassTop = style == doc::WindowStyle::Greenhouse ? T - std::min(0.3f, height * 0.3f) : T;
      for (size_t i = 0; i + 1 < plan.size(); ++i) {
        const float length = glm::distance(plan[i], plan[i + 1]);
        if (length < 0.05f) continue;
        const OpeningFrame side = o.turned(plan[i], plan[i + 1]);
        side.frame(frame, 0.0f, length, B, glassTop, sash, -0.022f, 0.022f);
        side.glass(sash, length - sash, B + sash, glassTop - sash, 0.0f);
        if (length > 0.45f && style != doc::WindowStyle::Greenhouse) side.muntins(frame, sash, length - sash, B + sash, glassTop - sash, countFor(length, 0.36f, 1), countFor(height, 0.42f, 2), 0.0f, 0.018f);
      }
      // The seat, and a skirt that tapers back to the wall below it.
      std::vector<glm::vec2> seat;
      for (const glm::vec2 p : plan) seat.push_back({p.x < midU ? p.x - 0.02f : p.x + 0.02f, p.y + (p.y == face ? 0.0f : ext * 0.03f)});
      o.plate(frame, seat, B - 0.06f, B);
      const float under = std::max(B - 0.32f, 0.02f);
      const float roof = T + 0.24f;
      const uint32_t roofing = finishes().black;
      for (size_t i = 0; i + 1 < seat.size(); ++i) {
        const glm::vec2 a = seat[i];
        const glm::vec2 b = seat[i + 1];
        const glm::vec3 out(a.y == b.y || std::abs(b.x - a.x) > 1e-4f ? 0.0f : (a.x < midU ? -1.0f : 1.0f), 0.0f, ext);
        const auto shrink = [&](float u) { return glm::mix(midU, u, 0.82f); };
        if (B > 0.1f) o.quad(frame, {a.x, B - 0.06f, a.y}, {b.x, B - 0.06f, b.y}, {shrink(b.x), under, face}, {shrink(a.x), under, face}, out - glm::vec3(0.0f, 0.4f, 0.0f));
        if (style == doc::WindowStyle::Greenhouse) continue;
        const glm::vec2 ea(a.x + (a.x < midU ? -0.04f : 0.04f), a.y == face ? face : a.y + ext * 0.05f);
        const glm::vec2 eb(b.x + (b.x < midU ? -0.04f : 0.04f), b.y == face ? face : b.y + ext * 0.05f);
        o.quad(roofing, {ea.x, T + 0.04f, ea.y}, {eb.x, T + 0.04f, eb.y}, {shrink(eb.x), roof, face}, {shrink(ea.x), roof, face}, out + glm::vec3(0.0f, 0.8f, 0.0f));
        o.quad(frame, {ea.x, T, ea.y}, {eb.x, T, eb.y}, {eb.x, T + 0.04f, eb.y}, {ea.x, T + 0.04f, ea.y}, out);
      }
      if (style == doc::WindowStyle::Greenhouse) {
        // A sloping glass roof and a slatted plant shelf.
        const float far = face + ext * 0.38f;
        for (const float side : {-1.0f, 1.0f}) {
          const float d = side * 0.004f;
          o.quad(finishes().glass, {G0, glassTop + d, far}, {G1, glassTop + d, far}, {G1, T + d, face}, {G0, T + d, face}, {0.0f, side, 0.0f});
        }
        for (const float u : {G0, midU - 0.015f, G1 - 0.03f}) {
          o.quad(frame, {u, glassTop + 0.02f, far}, {u + 0.03f, glassTop + 0.02f, far}, {u + 0.03f, T + 0.02f, face}, {u, T + 0.02f, face}, {0.0f, 1.0f, ext});
          o.quad(frame, {u, glassTop - 0.02f, far}, {u + 0.03f, glassTop - 0.02f, far}, {u + 0.03f, T - 0.02f, face}, {u, T - 0.02f, face}, {0.0f, -1.0f, -ext});
        }
        const float shelf = B + (glassTop - B) * 0.5f;
        for (int i = 0; i < 5; ++i) {
          const float w = face + ext * (0.04f + 0.066f * static_cast<float>(i));
          o.box(frame, {G0 + 0.03f, shelf, std::min(w, w + ext * 0.04f)}, {G1 - 0.03f, shelf + 0.015f, std::max(w, w + ext * 0.04f)});
        }
      } else {
        o.plate(frame, seat, T, T + 0.03f);
      }
      break;
    }
    case doc::WindowStyle::Standard:
    default:
      o.glass(G0, G1, B, T, 0.0f);
      if (width > 1.2f - 2.0f * kFrameWidth) o.box(frame, {midU - 0.025f, B, -0.03f}, {midU + 0.025f, T, 0.03f});
      break;
  }
}

}
