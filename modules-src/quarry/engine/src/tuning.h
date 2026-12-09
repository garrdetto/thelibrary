// Owner-set tuning from the site's admin console (Quarry Works → Settings): XP rates and curve, unlock levels,
// equipment, vehicle skins, work rates, world and plant colours and lights. The page sends it as text lines
// ("key values…") before the engine starts (Module.qTuneText) and again with the "tune" command.
#pragma once
#include <glm/glm.hpp>
#include <string>

enum XpSrc {
    X_HAND_DIG, X_EXC_BUCKET, X_EXC_LOAD, X_LIFT, X_PLOT, X_BLAST_ROCK, X_HAUL_MANUAL, X_HAUL_AUTO, X_CORE, X_CORE_ORE,
    X_CORE_MARBLE, X_HOLE_CHARGED, X_BLAST_CLEAR, X_TIP_DUMP, X_TIP_OFFSITE, X_GRADE, X_LOADER_BUCKET, X_LOADER_TRUCK,
    X_DRILL_HOLE, X_PLANT_OUTPUT, X_SALE, X_SALE_CAP, X_BARROW_TIPPED, X_HELPER_BARROW, X_TRUCK_TIPPED, X_SKID_LOAD,
    X_ARCH_SAFETY, X_ARCH_TUNNEL, X_TUNNEL_ROUND, X_TUNNEL_HAND, X_N
};

struct Tuning {
    float xpGlobal = 1, xpManual = 5, xpAuto = 1;
    float curveLinear = 60, curveCoef = 7, curvePower = 2.47f;
    float skillMul[16] = {1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1};
    float src[X_N] = {};
    float dailyShare = 0.15f, dailyMin = 250;

    float handSpeed = 1, tunnelSpeed = 1, levelBonus = 0.015f, excSkill = 0.004f;
    float barrowCap = 0.45f, skidCap = 1.f, truckCap = 6.f;
    float archEvery = 2.f, archTime = 5.f, roundTime = 1.6f, tunnelRound = 0.16f;
    float coreDepth = 36.f, coreTime = 3.2f, drillTime = 14.f;

    glm::vec4 plant[5] = {{0.86f, 0.6f, 0.12f, 2.f}, {0.3f, 0.31f, 0.33f, 2.f}, {0.05f, 0.05f, 0.05f, 1.f}, {0.9f, 0.9f, 0.86f, 2.f}, {0.08f, 0.11f, 0.13f, 2.f}};
    glm::vec3 arch{0.32f, 0.2f, 0.12f}, lampBody{0.16f, 0.17f, 0.18f}, lens{1.f, 0.85f, 0.6f};
    glm::vec4 headlamp{1.f, 0.95f, 0.85f, 3.f}, mineLamp{1.f, 0.82f, 0.6f, 5.f};
    float headlampRange = 16.f, mineLampRange = 13.f;
    float sunStrength = 1.f, fog = 1.f;
    glm::vec3 sunTint{1.f};

    int version = 0;   // bumped on every change, so the plant and HUD pick colours up again
};
extern Tuning g_tune;

float xs(XpSrc s);                       // XP for one source (the base, automated-rate amount)
void applyTuning(const std::string& text);
void loadTuningFromPage();               // reads Module.qTuneText
