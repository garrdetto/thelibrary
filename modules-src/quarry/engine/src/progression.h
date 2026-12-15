// Skills (1-99), XP sources (manual 5x / automated 1x / NPC 3x), achievements, daily goals,
// unlockable vehicle skins, outfits and handheld equipment. Persisted in localStorage.
#pragma once
#include <glm/glm.hpp>
#include <string>
#include <vector>

enum Skill {
    S_HAND_DIG, S_EXCAVATION, S_HAULING, S_LOADING, S_GRADING, S_DRILLING, S_BLASTING,
    S_ROADS, S_RAIL, S_CONVEYORS, S_SURVEYING, S_SAFETY, S_TUNNEL, SKILL_N
};
enum class Src { Manual, Auto };   // manual work earns 5x the automated rate

struct SkillInfo { const char* id; const char* name; const char* desc; bool live; };
extern const SkillInfo kSkills[SKILL_N];

int levelForXp(double xp);
double xpForLevel(int lvl);
void rebuildXpTable();      // after the owner's curve changes (tuning.cpp)   // xp needed to reach lvl (1..99); 99 ~ 13.0M

enum Counter {
    C_HAND_M3, C_PLOTS_DONE, C_LIFTS_DONE, C_EXC_M3, C_LOADS_MANUAL, C_LOADS_AUTO, C_HAUL_M3,
    C_GRADE_M3, C_HOLES, C_BLASTS, C_BLAST_M3, C_LOADER_M3, C_IDLE_SECONDS, C_ROAD_FIX, COUNTER_N
};

// Handheld equipment: improves hand-digging speed and the materials you can work by hand.
struct Tool { const char* id; const char* name; Skill skill; int level; float speed; int maxHardness; const char* perk; };
extern std::vector<Tool> kTools;
// Cosmetics
struct Cosmetic { const char* id; const char* name; int type; Skill skill; int level; glm::vec4 tint; };  // type 0 skin, 1 outfit
extern std::vector<Cosmetic> kCosmetics;

struct Need { Skill skill; int level; };
struct Gate { const char* what; Skill skill; int level; std::vector<Need> needs = {}; };
extern std::vector<Gate> kGates;   // machine / method unlocks: the main skill and level plus every other skill it builds on

struct Progress {
    double xp[SKILL_N] = {};
    double counters[COUNTER_N] = {};
    std::vector<bool> achieved;
    int tool = 0, skin = 0, outfit = 0;
    int hired = 0;   // extra helpers taken on (the first helper comes on his own)
    // daily goals
    int dayKey = -1;
    struct Goal { int kind; double target, base; bool done; } goals[3];
    bool dev = false;

    void init();
    void load();
    void save();
    int level(Skill s) const { return dev ? 99 : levelForXp(xp[s]); }
    int totalLevel() const;
    void award(Skill s, double base, Src src, const char* why = nullptr);   // base = automated-rate XP
    void count(Counter c, double v) { counters[c] += v; }
    bool unlocked(Skill s, int lvl) const { return level(s) >= lvl; }
    bool gate(const char* what, std::string* msg = nullptr) const;
    bool gateOpen(const Gate& g) const;
    const Tool& currentTool() const { return kTools[tool]; }
    void tick(float dt);           // achievements + goals + periodic save
    std::string json() const;      // HUD panel data
    // events for the HUD (xp drops, level ups, achievements, toasts)
    std::vector<std::string> events;
    void toast(const std::string& s, const char* kind = "info");
private:
    float saveTimer_ = 0, checkTimer_ = 0;
    void rollDaily();
};
extern Progress g_prog;
