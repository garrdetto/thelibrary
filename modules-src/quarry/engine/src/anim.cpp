#include "anim.h"
#include "gpu.h"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <map>
#include <memory>

namespace anim {

int Set::clip(const char* name) const {
    for (size_t i = 0; i < clips.size(); ++i) if (clips[i].name == name) return (int)i;
    return -1;
}
int Set::joint(const char* name) const {
    for (int i = 0; i < n; ++i) if (names[i] == name) return i;
    return -1;
}

const Set* get(const std::string& body) {
    static std::map<std::string, std::unique_ptr<Set>> sets;
    auto it = sets.find(body);
    if (it != sets.end()) return it->second->ready ? it->second.get() : nullptr;
    Set* s = (sets[body] = std::make_unique<Set>()).get();
    gpu::fetchBytes("data/models/" + body + ".qanim", [s](const uint8_t* p, size_t len) {
        if (!p || len < 16 || std::memcmp(p, "QANM", 4)) return;
        uint32_t ver, nj, nc;
        std::memcpy(&ver, p + 4, 4); std::memcpy(&nj, p + 8, 4); std::memcpy(&nc, p + 12, 4);
        size_t o = 16;
        auto need = [&](size_t k) { return o + k <= len; };
        s->n = (int)nj;
        for (uint32_t j = 0; j < nj; ++j) {
            if (!need(20 + 64)) return;
            char nm[17] = {}; std::memcpy(nm, p + o, 16);
            int32_t par; std::memcpy(&par, p + o + 16, 4); o += 20;
            glm::mat4 ib; std::memcpy(&ib, p + o, 64); o += 64;
            s->names.push_back(nm); s->parent.push_back(par); s->invBind.push_back(ib);
        }
        for (uint32_t c = 0; c < nc; ++c) {
            if (!need(32)) return;
            Clip cl;
            char nm[17] = {}; std::memcpy(nm, p + o, 16);
            uint32_t frames, cyc; float fps, speed;
            std::memcpy(&frames, p + o + 16, 4); std::memcpy(&fps, p + o + 20, 4);
            std::memcpy(&cyc, p + o + 24, 4); std::memcpy(&speed, p + o + 28, 4); o += 32;
            cl.name = nm; cl.frames = (int)frames; cl.fps = fps; cl.cyclic = cyc != 0; cl.speed = speed;
            size_t cnt = (size_t)frames * nj;
            if (!need(cnt * 28)) return;
            cl.r.resize(cnt); cl.t.resize(cnt);
            for (size_t k = 0; k < cnt; ++k) {
                float v[7]; std::memcpy(v, p + o + k * 28, 28);
                cl.r[k] = glm::quat(v[3], v[0], v[1], v[2]);   // stored x y z w
                cl.t[k] = glm::vec3(v[4], v[5], v[6]);
            }
            o += cnt * 28;
            s->clips.push_back(std::move(cl));
        }
        s->ready = true;
    });
    return nullptr;
}

static glm::quat nlerp(glm::quat a, glm::quat b, float w) {
    if (glm::dot(a, b) < 0) b = -b;
    return glm::normalize(glm::quat(a.w + (b.w - a.w) * w, a.x + (b.x - a.x) * w, a.y + (b.y - a.y) * w, a.z + (b.z - a.z) * w));
}

void sample(const Set& s, int ci, float time, Pose& out) {
    out.r.resize(s.n); out.t.resize(s.n);
    if (ci < 0 || ci >= (int)s.clips.size()) {   // bind pose
        for (int j = 0; j < s.n; ++j) {
            glm::mat4 b = glm::inverse(s.invBind[j]);
            glm::mat4 l = s.parent[j] < 0 ? b : s.invBind[s.parent[j]] * b;
            out.r[j] = glm::quat_cast(glm::mat3(l)); out.t[j] = glm::vec3(l[3]);
        }
        return;
    }
    const Clip& c = s.clips[ci];
    float f = std::clamp(time * c.fps, 0.f, (float)(c.frames - 1));
    int f0 = (int)f, f1 = std::min(f0 + 1, c.frames - 1);
    float w = f - f0;
    const glm::quat* r0 = &c.r[(size_t)f0 * s.n]; const glm::quat* r1 = &c.r[(size_t)f1 * s.n];
    const glm::vec3* t0 = &c.t[(size_t)f0 * s.n]; const glm::vec3* t1 = &c.t[(size_t)f1 * s.n];
    for (int j = 0; j < s.n; ++j) { out.r[j] = nlerp(r0[j], r1[j], w); out.t[j] = glm::mix(t0[j], t1[j], w); }
}

void mix(Pose& a, const Pose& b, float w) {
    if (w <= 0) return;
    for (size_t j = 0; j < a.r.size() && j < b.r.size(); ++j) { a.r[j] = nlerp(a.r[j], b.r[j], w); a.t[j] = glm::mix(a.t[j], b.t[j], w); }
}

// ---------------------------------------------------------------- animator

static const char* clipFor(Act a, int step, int seed) {
    switch (a) {
        case Act::Dig: return step % 3 == 2 ? "shovel_toss" : "pick_swing";   // two strikes to loosen, then clear it
        case Act::Shovel: return step % 4 == 3 ? "gather" : "shovel_toss";
        case Act::Gather: return "gather";
        case Act::Inspect: return step % 2 ? "look_around" : "inspect";
        case Act::Chat: return (step + seed) % 3 == 2 ? "drink" : "chat";
        case Act::LookAround: return "look_around";
        case Act::Wave: return step % 2 ? "idle" : "wave";
        case Act::Drink: return "drink";
        case Act::Sit: return "sit";
        default: return nullptr;
    }
}

void Animator::play(int clip) {
    if (clip == cur) return;
    from = cur; fromT = t; fade = 0;
    cur = clip; t = 0;
}

void Animator::evalClip(const Set& s, int clip, float tt, Pose& out) {
    if (clip < 0) locomotion(s, out); else sample(s, clip, tt, out);
}

void Animator::locomotion(const Set& s, Pose& out) {
    int idle = s.clip(seed % 3 == 1 ? "idle_b" : "idle"), walk = s.clip("walking"), run = s.clip("running");
    float id = idle >= 0 ? s.clips[idle].duration() : 1.f;
    sample(s, idle, std::fmod(idleT + seed * 0.37f, std::max(id, 0.01f)), out);
    if (walk < 0) return;
    float move = glm::smoothstep(0.08f, 0.55f, speed);
    if (move <= 0) return;
    const Clip& W = s.clips[walk];
    sample(s, walk, phase * W.duration(), pb);
    if (run >= 0) {
        const Clip& R = s.clips[run];
        float rw = glm::smoothstep(W.speed * 1.15f, R.speed * 0.75f, speed);
        if (rw > 0) { sample(s, run, phase * R.duration(), pc); mix(pb, pc, rw); }
    }
    mix(out, pb, move);
}

void Animator::update(const Set& s, float dt, float groundSpeed) {
    speed += (groundSpeed - speed) * std::min(1.f, dt * 8.f);
    // gait phase: each clip plays at the rate that makes its feet match the ground speed
    int walk = s.clip("walking"), run = s.clip("running");
    if (walk >= 0) {
        const Clip& W = s.clips[walk];
        float rate = std::clamp(speed / std::max(W.speed, 0.1f), 0.55f, 1.6f) / std::max(W.duration(), 0.05f);
        if (run >= 0) {
            const Clip& R = s.clips[run];
            float rw = glm::smoothstep(W.speed * 1.15f, R.speed * 0.75f, speed);
            float rr = std::clamp(speed / std::max(R.speed, 0.1f), 0.6f, 1.5f) / std::max(R.duration(), 0.05f);
            rate = glm::mix(rate, rr, rw);
        }
        if (speed > 0.05f) phase = std::fmod(phase + rate * dt, 1.f);
    }
    idleT += dt;
    // choose the clip: moving always walks / runs; standing still plays the action
    int want = -1;
    const char* name = speed > 0.45f ? nullptr : clipFor(act, step, seed);
    if (name) want = s.clip(name);
    if (act == Act::Auto && speed < 0.2f) {
        // a still person shifts weight and looks around now and then
        stepT += dt;
        if (cur < 0 && stepT > 14.f + (seed % 7) * 2.f) { want = s.clip("look_around"); step = 0; stepT = 0; }
        else if (cur >= 0 && cur == s.clip("look_around") && t < s.clips[cur].duration() - fadeLen) want = cur;
    }
    if (want != cur) { play(want); stepT = 0; }
    if (cur >= 0) {
        const Clip& c = s.clips[cur];
        t += dt;
        if (t >= c.duration()) {
            ++step;
            int next = s.clip(clipFor(act, step, seed) ? clipFor(act, step, seed) : "idle");
            if (act == Act::Auto) next = -1;
            if (next == cur) {
                if (c.cyclic) t = std::fmod(t, std::max(c.duration(), 0.01f));
                else { from = cur; fromT = t; fade = 0; t = 0; }   // restart through a crossfade
            } else play(next);
        }
    }
    if (fade < 1) fade = std::min(1.f, fade + dt / fadeLen);
    if (from >= 0 && from < (int)s.clips.size()) fromT = std::min(fromT + dt, s.clips[from].duration());

    // evaluate
    evalClip(s, cur, t, pa);
    if (fade < 1 && from != -2) {
        evalClip(s, from, fromT, pc);
        float w = glm::smoothstep(0.f, 1.f, fade);
        mix(pc, pa, w); std::swap(pa, pc);
    }
    global.resize(s.n); pal.resize(s.n);
    for (int j = 0; j < s.n; ++j) {
        glm::mat4 l = glm::mat4_cast(pa.r[j]); l[3] = glm::vec4(pa.t[j], 1);
        global[j] = s.parent[j] < 0 ? l : global[s.parent[j]] * l;
    }
    if (!pal.empty() && hasPrev) prevPal = pal;
    for (int j = 0; j < s.n; ++j) pal[j] = global[j] * s.invBind[j];
    if (!hasPrev) { prevPal = pal; hasPrev = true; }
}

}  // namespace anim
