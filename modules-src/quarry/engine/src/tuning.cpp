#include "tuning.h"
#include "progression.h"
#include <emscripten/emscripten.h>
#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <sstream>

Tuning g_tune;

namespace {
const char* kSrcIds[X_N] = {
    "hand_dig", "exc_bucket", "exc_load", "lift", "plot", "blast_rock", "haul_manual", "haul_auto", "core", "core_ore",
    "core_marble", "hole_charged", "blast_clear", "tip_dump", "tip_offsite", "grade", "loader_bucket", "loader_truck",
    "drill_hole", "plant_output", "sale", "sale_cap", "barrow_tipped", "helper_barrow", "truck_tipped", "skid_load",
    "arch_safety", "arch_tunnel", "tunnel_round", "tunnel_hand",
};
const float kSrcDefault[X_N] = {
    3, 1.4f, 0.6f, 12, 60, 0.9f, 2, 1, 8, 30,
    15, 15, 25, 2, 0.6f, 1.2f, 1.2f, 0.8f,
    30, 4, 0.05f, 400, 40, 10, 12, 10,
    20, 25, 9, 1.5f,
};
struct Init { Init() { std::copy(kSrcDefault, kSrcDefault + X_N, g_tune.src); } } g_init;

float clampf(float v, float lo, float hi) { return std::isfinite(v) ? std::clamp(v, lo, hi) : lo; }
float lin(float c) { return c <= 0.04045f ? c / 12.92f : std::pow((c + 0.055f) / 1.055f, 2.4f); }
bool hex(const std::string& s, glm::vec3& out) {
    if (s.size() != 7 || s[0] != '#') return false;
    char* end = nullptr;
    unsigned long v = std::strtoul(s.c_str() + 1, &end, 16);
    if (end != s.c_str() + 7) return false;
    out = {lin(((v >> 16) & 255) / 255.f), lin(((v >> 8) & 255) / 255.f), lin((v & 255) / 255.f)};
    return true;
}
int skillOf(const std::string& id) {
    for (int s = 0; s < SKILL_N; ++s) if (id == kSkills[s].id) return s;
    char* end = nullptr;
    long n = std::strtol(id.c_str(), &end, 10);
    return end && *end == 0 && n >= 0 && n < SKILL_N ? (int)n : -1;
}
int lvl(float v) { return std::clamp((int)std::lround(v), 1, 99); }

void line(std::istringstream& in) {
    std::string key;
    if (!(in >> key)) return;
    auto& t = g_tune;
    auto num = [&](float lo, float hi, float& out) { float v; if (in >> v) out = clampf(v, lo, hi); };
    if (key == "xp.global") num(0, 100, t.xpGlobal);
    else if (key == "xp.manual") num(0, 100, t.xpManual);
    else if (key == "xp.auto") num(0, 100, t.xpAuto);
    else if (key == "xp.linear") num(0, 100000, t.curveLinear);
    else if (key == "xp.coef") num(0, 1000, t.curveCoef);
    else if (key == "xp.power") num(1, 4, t.curvePower);
    else if (key == "xp.daily_share") num(0, 5, t.dailyShare);
    else if (key == "xp.daily_min") num(0, 1e6f, t.dailyMin);
    else if (key == "xp.skill") { std::string s; float v; if (in >> s >> v) { int k = skillOf(s); if (k >= 0) t.skillMul[k] = clampf(v, 0, 100); } }
    else if (key == "xp.src") {
        std::string id; float v;
        if (in >> id >> v) for (int i = 0; i < X_N; ++i) if (id == kSrcIds[i]) t.src[i] = clampf(v, 0, 1e6f);
    } else if (key == "gate") {
        std::string id, s; float l;
        if (in >> id >> s >> l) {
            int k = skillOf(s);
            std::vector<Need> needs;
            std::string ns; float nl;
            while (needs.size() < 6 && in >> ns >> nl) { int nk = skillOf(ns); if (nk >= 0) needs.push_back({(Skill)nk, lvl(nl)}); }
            if (k >= 0) for (auto& g : kGates) if (id == g.what) { g.skill = (Skill)k; g.level = lvl(l); g.needs = needs; }
        }
    } else if (key == "tool") {
        std::string id; float l, sp, h;
        if (in >> id >> l >> sp >> h)
            for (auto& tl : kTools) if (id == tl.id) { tl.level = lvl(l); tl.speed = clampf(sp, 0.1f, 20.f); tl.maxHardness = std::clamp((int)std::lround(h), 1, 3); }
    } else if (key == "skin") {
        std::string id, s; float l, r, g, b;
        if (in >> id >> s >> l >> r >> g >> b) {
            int k = skillOf(s);
            for (auto& c : kCosmetics) if (id == c.id && k >= 0) { c.skill = (Skill)k; c.level = lvl(l); c.tint = {clampf(r, 0, 3), clampf(g, 0, 3), clampf(b, 0, 3), 1}; }
        }
    } else if (key == "work") {
        std::string k; float v;
        if (!(in >> k >> v)) return;
        struct W { const char* id; float* p; float lo, hi; } ws[] = {
            {"hand_speed", &t.handSpeed, 0.05f, 50}, {"tunnel_speed", &t.tunnelSpeed, 0.05f, 50}, {"level_bonus", &t.levelBonus, 0, 0.2f},
            {"exc_skill", &t.excSkill, 0, 0.1f}, {"barrow_cap", &t.barrowCap, 0.15f, 3}, {"skid_cap", &t.skidCap, 0.3f, 10},
            {"truck_cap", &t.truckCap, 1.f, 60}, {"arch_every", &t.archEvery, 0.5f, 20}, {"arch_time", &t.archTime, 0.2f, 120},
            {"round_time", &t.roundTime, 0.1f, 30}, {"tunnel_round", &t.tunnelRound, 0.02f, 2}, {"core_depth", &t.coreDepth, 2, 40},
            {"core_time", &t.coreTime, 0.1f, 60}, {"drill_time", &t.drillTime, 0.5f, 120},
        };
        for (auto& w : ws) if (k == w.id) *w.p = clampf(v, w.lo, w.hi);
    } else if (key == "color") {
        std::string k, h; glm::vec3 c;
        if (!(in >> k >> h) || !hex(h, c)) return;
        static const char* plantIds[5] = {"plant_units", "plant_steel", "plant_belts", "plant_cabin", "plant_glass"};
        for (int i = 0; i < 5; ++i) if (k == plantIds[i]) t.plant[i] = glm::vec4(c, t.plant[i].w);
        if (k == "arch") t.arch = c;
        else if (k == "lamp_body") t.lampBody = c;
        else if (k == "lamp_lens") t.lens = c;
        else if (k == "sun_tint") t.sunTint = c;
    } else if (key == "light") {
        std::string k, h; float i, r; glm::vec3 c;
        if (!(in >> k >> h >> i >> r) || !hex(h, c)) return;
        if (k == "headlamp") { t.headlamp = glm::vec4(c, clampf(i, 0, 40)); t.headlampRange = clampf(r, 2, 60); }
        else if (k == "mine_lamp") { t.mineLamp = glm::vec4(c, clampf(i, 0, 40)); t.mineLampRange = clampf(r, 2, 60); }
    } else if (key == "world") {
        std::string k; float v;
        if (!(in >> k >> v)) return;
        if (k == "sun") t.sunStrength = clampf(v, 0.05f, 4);
        else if (k == "fog") t.fog = clampf(v, 0, 20);
    }
}
}  // namespace

float xs(XpSrc s) { return g_tune.src[s]; }

void applyTuning(const std::string& text) {
    std::string cur;
    auto flush = [&] { std::istringstream in(cur); line(in); cur.clear(); };
    for (char c : text) { if (c == '\n' || c == ';') flush(); else cur += c; }
    flush();
    rebuildXpTable();
    ++g_tune.version;
}

void loadTuningFromPage() {
    char* p = (char*)EM_ASM_PTR({ return stringToNewUTF8(Module.qTuneText || ''); });
    std::string s = p ? p : "";
    std::free(p);
    if (!s.empty()) applyTuning(s);
}
