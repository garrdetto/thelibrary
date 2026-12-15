#include "progression.h"
#include "tuning.h"
#include <emscripten/emscripten.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <sstream>

Progress g_prog;

const SkillInfo kSkills[SKILL_N] = {
    {"hand", "Hand Digging", "Shovel, pick and jackhammer work in benched lifts", true},
    {"exc", "Excavation", "Excavator bucket work: trenching, benching, loading", true},
    {"haul", "Hauling", "Moving payload up the haul road to the dump", true},
    {"load", "Loading", "Wheel loader production and truck loading", true},
    {"grade", "Grading", "Dozer cut-and-fill to grade, precision blade work", true},
    {"drill", "Drilling", "Drilling blast-hole patterns on the benches", true},
    {"blast", "Blasting", "Charging, tying in and firing shots safely", true},
    {"roads", "Road Building", "Haul road construction and maintenance", true},
    {"rail", "Rail Haulage", "Laying track and running ore carts", false},
    {"conv", "Conveyors", "Running the processing plant: crushers, screens and belt lines", true},
    {"survey", "Surveying", "Setting out benches, grades and blast patterns", true},
    {"safety", "Safety", "Safe digging, exits, berms and blast clearance", true},
    {"tunnel", "Tunnelling", "Driving tunnels and mining underground", true},
};

// XP needed for each level. Paced for ~4,000 XP an hour of hands-on work at level 1 (manual x5 included):
// level 5 ~7 min, 10 ~30 min, 30 ~7 h, 50 ~20 h, 70 ~45 h, 99 ~100 h of one skill. Levels keep coming steadily
// (no exponential wall at the top) and per-level bonuses and better tools speed play up as you go.
// The page's skill guide uses the same formula (web/ui.js xpFor).
static double g_xpTable[100];
static void buildTable() {
    for (int l = 1; l <= 99; ++l)
        g_xpTable[l] = std::floor((double)g_tune.curveLinear * (l - 1) + (double)g_tune.curveCoef * std::pow(l - 1.0, (double)g_tune.curvePower));
}
void rebuildXpTable() { buildTable(); }
double xpForLevel(int lvl) { return g_xpTable[std::clamp(lvl, 1, 99)]; }
int levelForXp(double xp) {
    int l = 1;
    while (l < 99 && xp >= g_xpTable[l + 1]) ++l;
    return l;
}

std::vector<Tool> kTools = {
    {"shovel", "Round-point Shovel", S_HAND_DIG, 1, 1.00f, 1, "Digs topsoil, dirt, gravel and rubble"},
    {"spade", "Forged Trench Spade", S_HAND_DIG, 15, 1.30f, 1, "+30% hand-dig speed"},
    {"pickaxe", "Pick & Mattock", S_HAND_DIG, 30, 1.45f, 2, "Can break limestone by hand"},
    {"jackhammer", "Pneumatic Jackhammer", S_HAND_DIG, 55, 2.10f, 3, "Breaks granite; +110% speed"},
    {"breaker", "Hydraulic Hand Breaker", S_HAND_DIG, 80, 3.00f, 3, "+200% speed in any rock"},
};
std::vector<Cosmetic> kCosmetics = {
    {"skin_factory", "Factory Yellow", 0, S_HAND_DIG, 1, {1, 1, 1, 1}},
    {"skin_orange", "Safety Orange", 0, S_HAULING, 15, {1.1f, 0.62f, 0.32f, 1}},
    {"skin_white", "Fleet White", 0, S_EXCAVATION, 30, {1.25f, 1.15f, 1.05f, 1}},
    {"skin_granite", "Granite Grey", 0, S_GRADING, 45, {0.55f, 0.55f, 0.58f, 1}},
    {"skin_green", "Quarry Green", 0, S_LOADING, 60, {0.45f, 0.75f, 0.35f, 1}},
    {"skin_midnight", "Midnight Blue", 0, S_BLASTING, 75, {0.28f, 0.36f, 0.7f, 1}},
    {"skin_gold", "Ninety-Nine Gold", 0, S_EXCAVATION, 99, {1.35f, 1.0f, 0.35f, 1}},
    // clothing colours are no longer here: vest / trim schemes are set in web/admin.html and unlock by overall level
};
std::vector<Gate> kGates = {
    {"a_helper", S_HAND_DIG, 4},
    {"2nd_helper", S_HAND_DIG, 8},
    {"3rd_helper", S_HAND_DIG, 13},
    {"skid_loader", S_HAND_DIG, 10, {{S_HAULING, 8}, {S_SAFETY, 4}}},
    {"tunnel", S_HAND_DIG, 22, {{S_SAFETY, 10}}},
    {"haul_truck", S_HAULING, 14, {{S_HAND_DIG, 12}, {S_LOADING, 8}}},
    {"excavator", S_HAND_DIG, 30, {{S_LOADING, 20}, {S_SAFETY, 15}}},
    {"wheel_loader", S_LOADING, 15, {{S_HAND_DIG, 15}, {S_HAULING, 18}}},
    {"bulldozer", S_EXCAVATION, 25, {{S_HAND_DIG, 30}, {S_HAULING, 25}}},
    {"drill_rig", S_HAND_DIG, 40, {{S_EXCAVATION, 20}, {S_SURVEYING, 10}}},
    {"blasting", S_DRILLING, 12, {{S_SAFETY, 25}, {S_SURVEYING, 12}}},
    {"laser_level", S_GRADING, 25, {{S_SURVEYING, 15}}},
};

namespace {
struct Ach { const char* id; const char* name; const char* desc; std::function<bool(const Progress&)> test; };
const std::vector<Ach>& achievements() {
    static std::vector<Ach> a = {
        {"first_dig", "Break Ground", "Dig your first cell by hand", [](auto& p) { return p.counters[C_HAND_M3] > 0; }},
        {"first_lift", "One Lift at a Time", "Finish a full lift before going deeper", [](auto& p) { return p.counters[C_LIFTS_DONE] >= 1; }},
        {"safe_exit", "Way Out", "Complete a benched hand-dig plot with its exit steps", [](auto& p) { return p.counters[C_PLOTS_DONE] >= 1; }},
        {"hand100", "Blisters", "Move 100 m³ by hand", [](auto& p) { return p.counters[C_HAND_M3] >= 100; }},
        {"exc_first", "Bucket List", "Excavate your first bucket", [](auto& p) { return p.counters[C_EXC_M3] > 0; }},
        {"exc_1000", "Pit Boss", "Excavate 1,000 m³", [](auto& p) { return p.counters[C_EXC_M3] >= 1000; }},
        {"haul_first", "Payload", "Deliver a truckload to the dump", [](auto& p) { return p.counters[C_LOADS_MANUAL] + p.counters[C_LOADS_AUTO] >= 1; }},
        {"haul_manual10", "Hands on the Wheel", "Hand-drive 10 loads to the dump", [](auto& p) { return p.counters[C_LOADS_MANUAL] >= 10; }},
        {"haul_10k", "Mountain Mover", "Haul 10,000 m³", [](auto& p) { return p.counters[C_HAUL_M3] >= 10000; }},
        {"grade_200", "Smooth Operator", "Grade 200 m³ with the dozer", [](auto& p) { return p.counters[C_GRADE_M3] >= 200; }},
        {"drill_10", "Pattern Recognition", "Drill 10 blast holes", [](auto& p) { return p.counters[C_HOLES] >= 10; }},
        {"blast_first", "Fire in the Hole", "Fire your first shot", [](auto& p) { return p.counters[C_BLASTS] >= 1; }},
        {"blast_500", "Big Shot", "Break 500 m³ of rock with explosives", [](auto& p) { return p.counters[C_BLAST_M3] >= 500; }},
        {"lvl10", "Apprentice", "Reach level 10 in any skill", [](auto& p) { for (int s = 0; s < SKILL_N; ++s) if (p.level((Skill)s) >= 10) return true; return false; }},
        {"lvl50", "Journeyman", "Reach level 50 in any skill", [](auto& p) { for (int s = 0; s < SKILL_N; ++s) if (p.level((Skill)s) >= 50) return true; return false; }},
        {"lvl99", "Master of the Pit", "Reach level 99 in any skill", [](auto& p) { for (int s = 0; s < SKILL_N; ++s) if (p.level((Skill)s) >= 99) return true; return false; }},
        {"total100", "All-Rounder", "Reach total level 100", [](auto& p) { return p.totalLevel() >= 100; }},
        {"idle_hour", "Night Shift", "Spend an hour on repeating tasks", [](auto& p) { return p.counters[C_IDLE_SECONDS] >= 3600; }},
    };
    return a;
}
struct GoalKind { Counter c; Skill s; const char* fmt; double lo, hi; };
const GoalKind kGoalKinds[] = {
    {C_HAND_M3, S_HAND_DIG, "Hand-dig %.0f m³", 6, 30},
    {C_LOADS_MANUAL, S_HAULING, "Hand-drive %.0f loads to the dump", 2, 6},
    {C_EXC_M3, S_EXCAVATION, "Excavate %.0f m³", 30, 150},
    {C_GRADE_M3, S_GRADING, "Grade %.0f m³ with the dozer", 20, 100},
    {C_HOLES, S_DRILLING, "Drill %.0f blast holes", 3, 9},
    {C_LIFTS_DONE, S_SAFETY, "Complete %.0f benched lifts", 2, 6},
};
std::string esc(const std::string& s) {
    std::string o;
    for (char c : s) { if (c == '"' || c == '\\') o += '\\'; o += c; }
    return o;
}
}  // namespace

void Progress::init() {
    buildTable();
    achieved.assign(achievements().size(), false);
    dev = EM_ASM_INT({ return location.search.indexOf('dev') >= 0 ? 1 : 0; }) != 0;
    load();
    rollDaily();
}

int Progress::totalLevel() const { int t = 0; for (int s = 0; s < SKILL_N; ++s) t += level((Skill)s); return t; }

void Progress::toast(const std::string& s, const char* kind) {
    events.push_back(std::string("{\"t\":\"") + kind + "\",\"m\":\"" + esc(s) + "\"}");
}

void Progress::award(Skill s, double base, Src src, const char* why) {
    if (base <= 0) return;
    std::vector<bool> wasOpen;
    for (auto& g : kGates) wasOpen.push_back(gateOpen(g));
    double gain = base * g_tune.xpGlobal * g_tune.skillMul[s] * (src == Src::Manual ? g_tune.xpManual : g_tune.xpAuto);
    if (gain <= 0) return;
    int before = levelForXp(xp[s]);
    xp[s] = std::min(xp[s] + gain, 200000000.0);
    int after = levelForXp(xp[s]);
    char buf[256];
    std::snprintf(buf, sizeof buf, "{\"t\":\"xp\",\"s\":%d,\"v\":%.1f,\"m\":%s,\"w\":\"%s\"}", (int)s, gain,
                  src == Src::Manual ? "true" : "false", why ? why : "");
    events.push_back(buf);
    if (after > before) {
        std::snprintf(buf, sizeof buf, "{\"t\":\"level\",\"s\":%d,\"l\":%d}", (int)s, after);
        events.push_back(buf);
        for (size_t i = 0; i < kGates.size(); ++i) if (!wasOpen[i] && gateOpen(kGates[i])) toast(std::string("Unlocked: ") + kGates[i].what, "unlock");
        for (auto& t : kTools) if (t.skill == s && t.level > before && t.level <= after) toast(std::string("New equipment: ") + t.name, "unlock");
        for (auto& c : kCosmetics) if (c.skill == s && c.level > before && c.level <= after) toast(std::string("New ") + (c.type ? "outfit: " : "vehicle skin: ") + c.name, "unlock");
    }
}

bool Progress::gateOpen(const Gate& g) const {
    if (level(g.skill) < g.level) return false;
    for (auto& n : g.needs) if (level(n.skill) < n.level) return false;
    return true;
}

bool Progress::gate(const char* what, std::string* msg) const {
    for (auto& g : kGates)
        if (!std::strcmp(g.what, what) && !gateOpen(g)) {
            if (msg) {
                std::string m;
                auto add = [&](Skill s, int l) { if (level(s) < l) m += (m.empty() ? "" : ", ") + std::string(kSkills[s].name) + " level " + std::to_string(l); };
                add(g.skill, g.level);
                for (auto& n : g.needs) add(n.skill, n.level);
                *msg = "Requires " + m;
            }
            return false;
        }
    return true;
}

void Progress::rollDaily() {
    int day = EM_ASM_INT({ return Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 86400000); });
    if (day == dayKey) return;
    dayKey = day;
    uint32_t h = (uint32_t)day * 2654435761u;
    int used = -1;
    for (int i = 0; i < 3; ++i) {
        h ^= h >> 13; h *= 0x5bd1e995; h ^= h >> 15;
        int k = (int)(h % 6);
        while (k == used || (i == 2 && k == goals[0].kind)) k = (k + 1) % 6;
        used = k;
        const auto& gk = kGoalKinds[k];
        double t = std::round(gk.lo + (gk.hi - gk.lo) * ((h >> 8) % 1000) / 1000.0);
        goals[i] = {k, t, counters[gk.c], false};
    }
}

void Progress::tick(float dt) {
    checkTimer_ += dt; saveTimer_ += dt;
    if (checkTimer_ > 0.5f) {
        checkTimer_ = 0;
        auto& a = achievements();
        for (size_t i = 0; i < a.size(); ++i)
            if (!achieved[i] && a[i].test(*this)) { achieved[i] = true; toast(std::string("Achievement: ") + a[i].name + " — " + a[i].desc, "ach"); }
        rollDaily();
        for (auto& g : goals) {
            const auto& gk = kGoalKinds[g.kind];
            if (!g.done && counters[gk.c] - g.base >= g.target) {
                g.done = true;
                int l = level(gk.s);
                double bonus = std::max((double)g_tune.dailyMin, (xpForLevel(l + 1) - xpForLevel(l)) * g_tune.dailyShare);
                xp[gk.s] += bonus;
                char b[160]; std::snprintf(b, sizeof b, gk.fmt, g.target);
                toast(std::string("Daily goal complete: ") + b + " (+" + std::to_string((int)bonus) + " " + kSkills[gk.s].name + " XP)", "goal");
            }
        }
    }
    if (saveTimer_ > 10.f) { saveTimer_ = 0; save(); }
}

void Progress::save() {
    std::ostringstream o;
    o << "q3 " << SKILL_N;
    for (double v : xp) o << ' ' << v;
    for (double v : counters) o << ' ' << v;
    o << ' ' << tool << ' ' << skin << ' ' << outfit << ' ' << dayKey;
    for (auto& g : goals) o << ' ' << g.kind << ' ' << g.target << ' ' << g.base << ' ' << (int)g.done;
    o << ' ' << achieved.size();
    for (bool b : achieved) o << ' ' << (int)b;
    o << ' ' << hired;
    std::string s = o.str();
    // the page keeps it: on the site, in the signed-in account (Module.qSaveProgress); standalone, in this browser
    EM_ASM({ const t = UTF8ToString($0); if (Module.qSaveProgress) Module.qSaveProgress(t); else try { localStorage.setItem('quarry.save', t); } catch (e) {} }, s.c_str());
}

void Progress::load() {
    char* p = (char*)EM_ASM_PTR({
        let s = '';
        if (Module.qSaveProgress) s = Module.qProfile?.progress || '';
        else try { s = localStorage.getItem('quarry.save') || ''; } catch (e) {}
        return stringToNewUTF8(s);
    });
    std::istringstream in(p ? p : "");
    std::free(p);
    std::string tag;
    if (!(in >> tag) || (tag != "q2" && tag != "q3")) return;
    int skills = 12;
    if (tag == "q3") { in >> skills; skills = std::clamp(skills, 0, 64); }
    for (int i = 0; i < skills; ++i) { double v = 0; in >> v; if (i < SKILL_N) xp[i] = v; }
    for (double& v : counters) in >> v;
    in >> tool >> skin >> outfit >> dayKey;
    for (auto& g : goals) { int d; in >> g.kind >> g.target >> g.base >> d; g.done = d; }
    size_t n = 0; in >> n;
    for (size_t i = 0; i < n; ++i) { int b; in >> b; if (i < achieved.size()) achieved[i] = b; }
    int h = 0;
    if (in >> h) hired = std::clamp(h, 0, 2);
    tool = std::clamp(tool, 0, (int)kTools.size() - 1);
}

std::string Progress::json() const {
    std::ostringstream o;
    o << "{\"skills\":[";
    for (int s = 0; s < SKILL_N; ++s) {
        int l = level((Skill)s);
        if (s) o << ',';
        o << "{\"n\":\"" << kSkills[s].name << "\",\"l\":" << l << ",\"xp\":" << (long long)xp[s]
          << ",\"next\":" << (long long)xpForLevel(std::min(l + 1, 99)) << ",\"cur\":" << (long long)xpForLevel(l)
          << ",\"live\":" << (kSkills[s].live ? "true" : "false") << ",\"d\":\"" << kSkills[s].desc << "\"}";
    }
    o << "],\"total\":" << totalLevel() << ",\"goals\":[";
    for (int i = 0; i < 3; ++i) {
        const auto& g = goals[i]; const auto& gk = kGoalKinds[g.kind];
        char b[160]; std::snprintf(b, sizeof b, gk.fmt, g.target);
        double prog = std::min(counters[gk.c] - g.base, g.target);
        if (i) o << ',';
        o << "{\"d\":\"" << esc(b) << "\",\"p\":" << prog << ",\"t\":" << g.target << ",\"done\":" << (g.done ? "true" : "false") << "}";
    }
    o << "],\"ach\":[";
    auto& a = achievements();
    for (size_t i = 0; i < a.size(); ++i) {
        if (i) o << ',';
        o << "{\"n\":\"" << esc(a[i].name) << "\",\"d\":\"" << esc(a[i].desc) << "\",\"ok\":" << (achieved[i] ? "true" : "false") << "}";
    }
    o << "],\"tools\":[";
    for (size_t i = 0; i < kTools.size(); ++i) {
        auto& t = kTools[i];
        if (i) o << ',';
        o << "{\"n\":\"" << t.name << "\",\"s\":\"" << kSkills[t.skill].name << "\",\"l\":" << t.level
          << ",\"p\":\"" << t.perk << "\",\"ok\":" << (level(t.skill) >= t.level ? "true" : "false") << ",\"eq\":" << ((int)i == tool ? "true" : "false") << "}";
    }
    o << "],\"cos\":[";
    for (size_t i = 0; i < kCosmetics.size(); ++i) {
        auto& c = kCosmetics[i];
        if (i) o << ',';
        bool eq = c.type == 0 ? (int)i == skin : (int)i == outfit;
        o << "{\"n\":\"" << c.name << "\",\"type\":" << c.type << ",\"s\":\"" << kSkills[c.skill].name << "\",\"l\":" << c.level
          << ",\"ok\":" << (level(c.skill) >= c.level ? "true" : "false") << ",\"eq\":" << (eq ? "true" : "false") << "}";
    }
    o << "],\"gates\":[";
    for (size_t i = 0; i < kGates.size(); ++i) {
        auto& g = kGates[i];
        if (i) o << ',';
        o << "{\"n\":\"" << g.what << "\",\"s\":\"" << kSkills[g.skill].name << "\",\"l\":" << g.level << ",\"ok\":" << (gateOpen(g) ? "true" : "false") << ",\"req\":[";
        auto req = [&](Skill s, int l, bool first) { o << (first ? "" : ",") << "{\"s\":\"" << kSkills[s].name << "\",\"l\":" << l << ",\"ok\":" << (level(s) >= l ? "true" : "false") << "}"; };
        req(g.skill, g.level, true);
        for (auto& n : g.needs) req(n.skill, n.level, false);
        o << "]}";
    }
    o << "]}";
    return o.str();
}
