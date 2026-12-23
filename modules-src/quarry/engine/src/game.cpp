#include "anim.h"
#include "game.h"
#include "physics.h"
#include "progression.h"
#include "tuning.h"
#include "imprint.h"
#include "cover.h"
#include "renderer.h"
#include "terrain.h"

#include <emscripten/emscripten.h>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <sstream>
#include <string>
#include <vector>

namespace game {
namespace {
constexpr float PI = 3.14159265f;
Terrain* T = nullptr;
Renderer* R = nullptr;

uint32_t g_rng = 0x9e3779b9u;
float frand() { g_rng ^= g_rng << 13; g_rng ^= g_rng >> 17; g_rng ^= g_rng << 5; return (g_rng & 0xffffff) / 16777216.f; }
float frand(float a, float b) { return a + (b - a) * frand(); }

glm::mat4 Tr(glm::vec3 v) { return glm::translate(glm::mat4(1), v); }
glm::mat4 Ry(float a) { return glm::rotate(glm::mat4(1), a, {0, 1, 0}); }
glm::mat4 Rz(float a) { return glm::rotate(glm::mat4(1), a, {0, 0, 1}); }
glm::vec3 xf(const glm::mat4& m, glm::vec3 p) { return glm::vec3(m * glm::vec4(p, 1)); }
float wrapPi(float a) { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; }
float approach(float v, float t, float rate) { return v + std::clamp(t - v, -rate, rate); }
glm::vec3 polar(float deg, float r) {
    glm::vec2 c = Terrain::pitCentre();
    float a = glm::radians(deg);
    return {c.x + std::cos(a) * r, Terrain::pitFloorY(), c.y + std::sin(a) * r};
}
// under a tunnel roof, the floor below the point (not the ground surface over the drive)
glm::vec3 onGround(glm::vec3 p) { p.y = T->groundHeight(p.x, p.z, cover::roofAt(p.x, p.z) - p.y > 0.75f ? p.y + 1.6f : p.y + 30.f); return p; }
float hdist(glm::vec3 a, glm::vec3 b) { return glm::length(glm::vec2(a.x - b.x, a.z - b.z)); }

// ------------------------------------------------------------------ actors
enum class VK { Truck, Excavator, Dozer, Loader, Drill };
constexpr int PLAYER = 0;   // actor id 0 = the player; 1..10 = NPC crew

struct NpcXp { double xp[SKILL_N] = {}; };

struct Machine {
    VK kind;
    std::string name;
    std::string holdFor;
    float tiltT = 0;
    int acct = 0;               // owning player account (only that player may drive it)
    int stall = -1;             // home stall in the equipment lot
    float dirt = 0.35f;         // mud / dust caked on the machine (0 clean .. 1 filthy)          // AI: seconds spent leaning past 30 deg      // AI: what the truck last slowed down for (debug readout)
    int phys = -1, model = -1, model2 = -1;
    int driver = -1;            // -1 empty, 0 player, k npc
    int netDriver = -1;         // shared world: account index of another player driving it
    int owner = 0;              // whose XP the automation earns
    bool autopilot = false;
    float payload = 0, cap = 0; // truck m3
    uint8_t loadMat = M_RUBBLE;
    // excavator
    float swing = 0, boom = 0.35f, stick = -1.5f, bucket = -1.6f, fill = 0, bucketCap = 2.2f, digCd = 0, spill = 0;
    float prevBucket = -1.6f;
    // dozer
    float blade = 0.2f, carry = 0, gradeCd = 0, laserRef = NAN;
    // loader
    float lift = 0.2f;
    // drill
    float drillT = -1, drillDur = 0;
    // AI
    int wp = 0, aiState = 0, dumpCount = 0;
    float aiT = 0, stuckT = 0;
    glm::vec3 aiTarget{0}, lastPos{0};
    float bayWait = 0;
    // ground imprints
    std::vector<phys::WheelContact> lastWheels;
    std::vector<float> wheelTravel;
    float trackTravel[2] = {0, 0};
    glm::vec3 trackRear[2]{};
    bool haveTrackRear[2] = {false, false};
    // swept bucket cutting
    glm::mat4 lastCut{1.f};
    bool haveCut = false;
    float cutT = 0;
    float massKg = 30000;
    // render
    glm::mat4 prev[5], cur[5];
    int parts = 1;
    bool havePrev = false;
    glm::mat4 cabM{1};          // the part the cab rides on (excavator: the slewing upper), for the seated operator
    glm::mat4 xform() const { return phys::vehicleTransform(phys); }
    glm::vec3 pos() const { return glm::vec3(xform()[3]); }
};
std::vector<Machine> g_m;

// ---- hand-dig plots: 5x5 one-metre cells, dug in 0.5 m lifts with a stepped exit and safety batter ----
constexpr int PLOT_N = 5, PLOT_LIFTS = 5;
constexpr float LIFT = 0.5f;
struct Plot {
    glm::vec2 org;              // min corner (world xz)
    float top = 0;              // reference surface
    float yaw = 0;              // plot orientation (the exit steps run along local -Z row)
    int lift = 0;
    bool done = false;
    int worker = -1;
    float progress = 0;
    glm::vec3 spoil;
    std::string blocked;
};
std::vector<Plot> g_plots;
glm::vec3 plotCell(const Plot& p, int i, int j) {
    glm::vec2 l((i + 0.5f) - PLOT_N * 0.5f, (j + 0.5f) - PLOT_N * 0.5f);
    float c = std::cos(p.yaw), s = std::sin(p.yaw);
    glm::vec2 w(p.org.x + c * l.x + s * l.y, p.org.y - s * l.x + c * l.y);
    return {w.x, p.top, w.y};
}
// how deep the cell may go: exit stair row j==0 steps down 0.5 m per cell; outer cells stop at 1.5 m (batter)
float cellMaxDepth(int i, int j) {
    if (j == 0) return LIFT * (i + 1);
    bool border = i == 0 || i == PLOT_N - 1 || j == PLOT_N - 1;
    return border ? 3 * LIFT : PLOT_LIFTS * LIFT;
}

// the next cell a digger works at the current lift (snake order), without digging it
bool plotFind(const struct Plot& pl, int& ci, int& cj);

struct Hole { glm::vec3 pos; float depth = 6.f; bool charged = false; int owner = 0; };
std::vector<Hole> g_holes;
struct Spill { glm::vec3 pos; float vol; uint8_t mat = M_RUBBLE; };
std::vector<Spill> g_spills;

struct Person {
    int ch = -1;
    float yaw = 0;
    float anim = 0;
    int vehicle = -1;
    int plot = -1;
    float taskT = 0;
    glm::vec3 lastFeet{0};
    anim::Animator an;       // skeletal animation (anim.h): walk / run from ground speed, plus the current action
    int toolKind = -1;       // tool in both hands this frame: -1 none, 0 shovel, 1 pickaxe (holdTool)
    glm::mat4 tool{1};       // its model matrix in the person's model space
    glm::vec3 toolDir{0, -1, 0};
    glm::mat4 drawM{1}, prevM{1};
    bool drawn = false;
};

// operator's seat per machine kind (Truck, Excavator upper, Dozer, Loader, Drill): cab floor under the seat, in the
// cab part's model space, and the yaw the operator faces; "seatpos k x y z yaw" tunes it
glm::vec4 g_seat[5] = {{1.25f, 3.05f, 2.95f, 0.f}, {0.95f, 1.45f, 0.75f, 0.f}, {0.f, 1.55f, -0.35f, 0.f},
                       {0.f, 1.75f, -0.2f, 0.f}, {0.45f, 2.0f, 0.5f, 0.f}};

// ---- appearance: skin tone, hairstyle, hair colour (player picks in the character editor; crew have their own)
// Hair pieces are fitted offline to each body's head and hard hat (tools/fit_attachments.py) and baked in that
// body's model space as <body>__<piece>, so they're drawn with the body's own transform.
struct Look { int skin = 3, hair = 2, hairCol = 1; };
const char* kHairModel[] = {nullptr, "hair_short", "hair_mullet", "hair_long", "hair_ponytail"};
const float kHairLumRef[] = {1.f, 0.198f, 0.235f, 0.417f, 0.274f};   // mean linear luminance of each piece's texture
const glm::vec3 kHairCol[] = {{0.06f, 0.05f, 0.045f}, {0.23f, 0.15f, 0.09f}, {0.40f, 0.26f, 0.15f}, {0.50f, 0.22f, 0.10f},
                              {0.76f, 0.38f, 0.16f}, {0.78f, 0.64f, 0.40f}, {0.93f, 0.86f, 0.66f}, {0.62f, 0.62f, 0.60f}};   // sRGB
Look g_look;
bool g_editLook = false;
float g_editCamYaw = 0;
// player outfit: vest and reflective-trim colours as packed sRGB (r*65536 + g*256 + b + 1, see mesh.wgsl).
// The page picks them from the admin-defined schemes the player has unlocked by overall level; default is
// safety yellow with silver trim.
float packRGB(unsigned rgb) { return (float)(rgb & 0xffffffu) + 1.f; }
glm::vec2 g_outfit{packRGB(0xCCF21Au), packRGB(0xC8CBCFu)};

enum Role { R_DIGGER, R_DRIVER, R_EXCAVATOR, R_DOZER, R_DRILLER, R_ROADS, R_PIT };
struct Npc {
    std::string name;
    Look look;
    bool female = false;
    Role role;
    Person p;
    NpcXp xp;
    int machine = -1;
    int state = 0;
    float t = 0;
    glm::vec3 target{0};
    int site = 0;
    float retry = 0;          // excavator: time spent re-aiming a held load
    glm::vec4 bite{0.55f, 1.6f, 3.f, 0.f};   // excavator: this pass's bite depth, crowd length, duration, side drift
    std::string task = "Starting shift";
};
std::vector<Npc> g_npc;
Person g_player;
bool g_freeCam = false;
int g_follow = -1;
bool g_noAi = false;
int g_traceVeh = -1, g_traceFrames = 0;   // debug: per-frame vehicle trace   // test: AI trucks hold still   // debug: orbit camera follows this machine
float g_camYaw = 0.4f, g_camPitch = -0.25f, g_camDist = 6.f;
Camera g_lastCam;
// click-to-move: walk to a spot, then do what the right-click menu asked for there
enum GoalAct { A_NONE, A_WALK, A_DIG, A_OPERATE, A_KIOSK_OUT, A_KIOSK_RETURN, A_CORE };
struct Goal { int act = A_NONE; glm::vec3 pos{0}, target{0}, face{0, 0, 1}; int arg = -1; float stuckT = 0; glm::vec3 lastFeet{0}; };
Goal g_goal;
char g_kioskVirt = 0;
int g_operateReq = -1;
std::string g_prompt;
std::vector<std::string> g_events;
int g_playersOnline = 1;
float g_shake = 0;
// the player's camera options (page Options tab, "opt <name> <value>"): turn and tilt speed, inverted keys, wheel zoom
// speed, field of view, camera shake and how far out the camera may pull
struct CamOpts { float turn = 1, tilt = 1, zoom = 1, fov = 55, shake = 1, maxDist = 40; bool invTurn = false, invTilt = false; };
CamOpts g_camOpt;
float g_optValue = 0;
bool g_needBlast = false;
float g_blastCountdown = -1;
int g_blastOwner = -1;

// haul loop for trucks
std::vector<glm::vec3> g_loop;      // closed loop of lane waypoints
std::vector<float> g_loopY;         // as-built road height at each waypoint (for maintenance)
std::vector<char> g_loopRoad;       // waypoint lies on the ramp road
int g_bayIdx = 0, g_dumpIdx = 0;
glm::vec3 g_bay, g_dump, g_dumpSide, g_pad;
float g_padY = 0;

// --------------------------------------------------------------- helpers
void npcAward(int who, Skill s, double base) {
    if (who == PLAYER) return;
    g_npc[who - 1].xp.xp[s] += base * 3.0;   // NPC XP x3 always; never on highscores
}
void award(int who, Skill s, double base, Src src, const char* why = nullptr) {
    if (who == PLAYER) g_prog.award(s, base, src, why);
    else npcAward(who, s, base);
}
int npcLevel(const Npc& n, Skill s) { return levelForXp(n.xp.xp[s]); }
float workRate(int who) { return who == PLAYER ? 1.f : 0.25f; }   // NPC crews do 1/4 of the work
bool expandAllowed() { return g_playersOnline > 0; }

int hardness(uint8_t m) {
    switch (m) {
        case M_GRANITE: case M_ORE: return 3;
        case M_LIMESTONE: case M_MARBLE: return 2;
        default: return 1;
    }
}
const char* matName(uint8_t m) {
    static const char* n[] = {"topsoil", "dirt", "limestone", "granite", "gravel", "blasted rock", "marble", "copper ore"};
    return m < M_COUNT ? n[m] : "?";
}

// ------------------------------------------------------------------ machines
phys::VehicleDesc truckDesc() {
    phys::VehicleDesc d;
    d.drive = phys::Drive::Wheeled;
    d.mass = 32000; d.halfExtents = {2.0f, 1.1f, 4.6f}; d.boxCenter = {0, 2.3f, 0}; d.comDrop = 0.9f;
    d.wheelRadius = 0.9f; d.wheelWidth = 0.9f;
    float x = 1.65f, y = 0.9f;
    d.wheels = {{{x, y, 2.55f}, true, false}, {{-x, y, 2.55f}, true, false},
                {{x, y, -1.25f}, false, true}, {{-x, y, -1.25f}, false, true},
                {{x, y, -3.2f}, false, true}, {{-x, y, -3.2f}, false, true}};
    // hydro-pneumatic struts. Jolt sizes each spring as if that one wheel carried the whole truck, so the frequency
    // is set low: 0.8 Hz here gives ~0.12 m static sag on six wheels, leaving the strut mid-travel loaded or empty.
    d.suspMin = 0.1f; d.suspMax = 0.38f; d.suspFreq = 0.8f; d.suspDamping = 0.8f;
    d.maxSteer = 0.62f; d.engineTorque = 3000; d.maxRPM = 2100; d.minRPM = 650;
    d.gears = {4.6f, 3.0f, 2.0f, 1.4f, 1.0f}; d.reverseGear = -4.6f; d.tireFriction = 1.2f;
    return d;
}
phys::VehicleDesc trackedDesc(float mass, glm::vec3 half, float halfLen, float halfW, float torque) {
    phys::VehicleDesc d;
    d.drive = phys::Drive::Tracked;
    d.mass = mass; d.halfExtents = half; d.boxCenter = {0, half.y + 0.45f, 0}; d.comDrop = half.y * 0.6f;
    d.wheelRadius = 0.38f; d.wheelWidth = 0.6f;
    for (int t = 0; t < 2; ++t)
        for (int k = 0; k < 6; ++k)
            d.wheels.push_back({{t == 0 ? halfW : -halfW, 0.38f, halfLen - k * (2 * halfLen / 5)}, false, true});
    d.suspMin = 0.08f; d.suspMax = 0.22f; d.suspFreq = 2.2f; d.suspDamping = 0.8f;
    d.engineTorque = torque; d.maxRPM = 2000; d.minRPM = 700;
    d.gears = {2.5f, 1.6f}; d.reverseGear = -2.5f; d.tireFriction = 1.0f;
    return d;
}
phys::VehicleDesc loaderDesc() {
    phys::VehicleDesc d;
    d.mass = 24000; d.halfExtents = {1.5f, 1.0f, 3.6f}; d.boxCenter = {0, 2.0f, 0.3f}; d.comDrop = 0.8f;
    d.wheelRadius = 0.85f; d.wheelWidth = 0.75f;
    float x = 1.15f;
    d.wheels = {{{x, 0.85f, 1.75f}, true, true}, {{-x, 0.85f, 1.75f}, true, true},
                {{x, 0.85f, -1.65f}, false, true}, {{-x, 0.85f, -1.65f}, false, true}};
    d.suspMin = 0.05f; d.suspMax = 0.22f; d.suspFreq = 0.95f; d.suspDamping = 0.8f;   // no struts: tyre carcass compliance only
    d.maxSteer = 0.7f; d.engineTorque = 2600; d.gears = {3.8f, 2.2f, 1.4f, 1.0f}; d.reverseGear = -3.8f;
    return d;
}

int addMachine(VK k, const char* name, glm::vec3 at, float yawDeg, int owner = PLAYER) {
    Machine m;
    m.kind = k; m.name = name; m.owner = owner;
    phys::VehicleDesc d;
    switch (k) {
        case VK::Truck: d = truckDesc(); m.model = R->model("haul_truck"); m.cap = 22.f; break;
        case VK::Excavator:
            d = trackedDesc(30000, {1.7f, 0.55f, 2.4f}, 2.1f, 1.45f, 2600);
            m.model = R->model("excavator_tracks"); m.model2 = R->model("excavator_upper"); m.parts = 5; break;
        case VK::Dozer: d = trackedDesc(26000, {1.7f, 0.7f, 2.9f}, 2.5f, 1.55f, 3200); m.model = R->model("bulldozer"); break;
        case VK::Loader: d = loaderDesc(); m.model = R->model("wheel_loader"); m.cap = 4.f; break;
        case VK::Drill: d = trackedDesc(20000, {1.3f, 0.8f, 3.2f}, 2.6f, 1.15f, 2200); m.model = R->model("drill_rig"); break;
    }
    glm::vec3 g = onGround(at);
    m.phys = phys::createVehicle(d, g, glm::radians(yawDeg));
    m.massKg = d.mass;
    m.lastPos = g;
    g_m.push_back(m);
    return (int)g_m.size() - 1;
}

// ---- excavator kinematics ----
const glm::vec3 kMount(0.03f, 1.75f, 1.09f);
constexpr float kBoomL = 5.7f, kStickL = 2.9f, kTipR = 1.15f;
void excParts(const Machine& m, glm::mat4 out[5]) {
    glm::mat4 base = m.xform();
    glm::mat4 up = base * Ry(m.swing);
    glm::mat4 b = up * Tr(kMount) * Ry(-PI / 2) * Rz(m.boom);
    glm::mat4 s = b * Tr({kBoomL, 0, 0}) * Rz(m.stick);
    glm::mat4 k = s * Tr({kStickL, 0, 0}) * Rz(m.bucket) * Ry(PI / 2);
    out[0] = base; out[1] = up; out[2] = b; out[3] = s; out[4] = k;
}
glm::vec3 excTip(const Machine& m) { glm::mat4 p[5]; excParts(m, p); return xf(p[4], {0, -kTipR, 0}); }

// 2-link IK in the boom plane: returns false when out of reach (still sets the nearest pose)
bool excSolve(const Machine& m, glm::vec3 target, float bucketAngle, float& swing, float& boom, float& stick) {
    glm::mat4 inv = glm::inverse(m.xform());
    glm::vec3 lb = xf(inv, target);
    swing = std::atan2(lb.x, lb.z);
    glm::vec3 lu = glm::vec3(Ry(-swing) * glm::vec4(lb, 1));
    float d = lu.z - kMount.z, h = lu.y - kMount.y;
    glm::vec2 q(kStickL + kTipR * std::sin(bucketAngle), -kTipR * std::cos(bucketAngle));
    float L1 = kBoomL, L2 = glm::length(q), phi = std::atan2(q.y, q.x);
    float D = std::sqrt(d * d + h * h);
    bool ok = D < L1 + L2 - 0.05f && D > std::fabs(L1 - L2) + 0.05f;
    D = std::clamp(D, std::fabs(L1 - L2) + 0.05f, L1 + L2 - 0.05f);
    float c2 = std::clamp((D * D - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1.f, 1.f);
    float a2 = -std::acos(c2);
    float a1 = std::atan2(h, d) - std::atan2(L2 * std::sin(a2), L1 + L2 * std::cos(a2));
    boom = std::clamp(a1, -0.7f, 1.15f);
    stick = std::clamp(a2 - phi, -2.7f, -0.25f);
    return ok;
}

// Footprint radius of a machine (plan view), for keeping new heaps of material out from under it.
float machineRadius(const Machine& m) {
    switch (m.kind) {
        case VK::Truck: return 5.1f;
        case VK::Excavator: return 3.1f;
        case VK::Dozer: return 3.4f;
        case VK::Loader: return 4.3f;
        case VK::Drill: return 3.5f;
    }
    return 4.f;
}

// Every heap the game creates goes through here: a pile that would form under a machine is slid clear
// of it first (a 30 t body buried by a terrain edit gets ejected violently by the solver).
EditResult safePile(glm::vec3 g, float vol, uint8_t mat, uint32_t seed, float repose = 36.f) {
    float pr = std::cbrt(3.f * vol / (3.14159f * std::tan(glm::radians(repose)))) * 1.3f + 0.4f;
    for (int it = 0; it < 4; ++it) {
        bool moved = false;
        for (auto& m : g_m) {
            glm::vec3 c = m.pos();
            float need = pr + machineRadius(m) + 0.3f, d = hdist(g, c);
            if (d >= need) continue;
            glm::vec3 dir = d > 0.05f ? glm::normalize(glm::vec3(g.x - c.x, 0, g.z - c.z)) : glm::vec3(1, 0, 0);
            g = onGround(c + dir * need);
            moved = true;
        }
        if (!moved) break;
    }
    // Loose material settles at its angle of repose: a heap tipped where another already stands spreads it wider
    // rather than stacking a cone on the old peak. Find the ground level round the spot, count what is already heaped
    // above it, and lay one cone holding both (the union keeps whatever was there).
    const float tanA = std::tan(glm::radians(repose));
    auto coneR = [&](float v) { return std::cbrt(3.f * v / (3.14159f * tanA)); };
    float total = vol, base = g.y;
    for (int it = 0; it < 3; ++it) {
        float r = coneR(total);
        base = g.y;
        for (int k = 0; k < 12; ++k) {
            float a2 = k * 0.5235988f;
            glm::vec3 q = g + glm::vec3(std::cos(a2), 0, std::sin(a2)) * (r * 1.15f + 0.5f);
            base = std::min(base, T->groundHeight(q.x, q.z, g.y + 4.f));
        }
        float heaped = 0, cell = std::max(0.5f, r / 5.f);
        for (float dz = -r; dz <= r; dz += cell)
            for (float dx = -r; dx <= r; dx += cell) {
                if (dx * dx + dz * dz > r * r) continue;
                heaped += std::max(0.f, T->groundHeight(g.x + dx, g.z + dz, g.y + 4.f) - base) * cell * cell;
            }
        total = vol + heaped;
    }
    // keep the settled heap's foot clear of machines: a smaller cone at repose can never grow into a column
    float rMax = 1e9f;
    for (auto& m : g_m) rMax = std::min(rMax, (hdist(g, m.pos()) - machineRadius(m) - 0.3f) / 1.3f);
    if (rMax < 0.4f) return EditResult{};
    if (coneR(total) > rMax) total = 3.14159f * tanA * rMax * rMax * rMax / 3.f;
    return T->fillPile(glm::vec3(g.x, base, g.z), total, mat, seed, repose);
}

int truckBedAt(glm::vec3 p) {
    for (size_t i = 0; i < g_m.size(); ++i) {
        if (g_m[i].kind != VK::Truck) continue;
        glm::vec3 l = xf(glm::inverse(g_m[i].xform()), p);
        if (std::fabs(l.x) < 2.4f && l.z > -4.9f && l.z < 1.4f && l.y > 1.0f && l.y < 7.5f) return (int)i;
    }
    return -1;
}

void loadTruck(int ti, float m3, uint8_t mat) {
    auto& t = g_m[ti];
    float add = std::min(m3, t.cap * 1.08f - t.payload);
    if (add <= 0) return;
    t.payload += add;
    t.loadMat = mat;
    phys::setVehiclePayload(t.phys, t.payload * 1800.f);
}

void spillAt(glm::vec3 p, float m3, uint8_t mat) {
    glm::vec3 g = onGround(p);
    uint8_t sm = mat == M_TOPSOIL ? M_DIRT : (mat == M_LIMESTONE || mat == M_GRANITE ? M_RUBBLE : mat);
    safePile(g, m3 * 1.2f, sm, (uint32_t)(frand() * 1e9f));
    g_spills.push_back({g, m3, sm});
}

// Bucket cutting: the bucket's actual cavity (an oriented box in bucket space) is swept through the ground
// along its real motion since the last cut, with noisy breakout, so every pass leaves a different face.
const glm::vec3 kBucketCavC(0, -0.72f, 0.05f), kBucketCavH(0.62f, 0.48f, 0.56f);
float sweepCut(const glm::mat4& from, const glm::mat4& to, glm::vec3 cavC, glm::vec3 cavH, float budget, uint8_t& matOut) {
    glm::vec3 c0 = xf(from, cavC), c1 = xf(to, cavC);
    int n = std::clamp((int)std::ceil(glm::length(c1 - c0) / 0.22f), 1, 8);
    float got = 0;
    float matVol[M_COUNT] = {};
    for (int k = 1; k <= n && got < budget; ++k) {
        float t = (float)k / n;
        glm::mat3 R0(from), R1(to);
        glm::mat3 R;
        for (int i = 0; i < 3; ++i) R[i] = glm::normalize(glm::mix(R0[i], R1[i], t));
        glm::vec3 c = glm::mix(c0, c1, t);
        if (T->sdfAt(c) > glm::length(cavH)) continue;   // nowhere near the ground
        auto e = T->digBox(c, cavH, R, 0.16f, (uint32_t)(frand() * 1e9f));
        got += e.removedM3;
        matVol[e.dominantMat] += e.removedM3;
    }
    matOut = (uint8_t)(std::max_element(matVol, matVol + M_COUNT) - matVol);
    return got;
}

uint8_t spoilMat(uint8_t mat) { return mat == M_TOPSOIL ? M_DIRT : (mat == M_LIMESTONE || mat == M_GRANITE ? M_RUBBLE : mat); }

void excWork(Machine& m, int who, float dt, bool curling) {
    (void)curling;
    glm::mat4 parts[5];
    excParts(m, parts);
    glm::mat4 bk = parts[4];
    glm::vec3 tip = xf(bk, {0, -kTipR, 0});
    float rate = workRate(who);
    m.cutT += dt;
    if (!m.haveCut) { m.lastCut = bk; m.haveCut = true; }
    if (m.cutT >= 0.06f) {
        m.cutT = 0;
        glm::vec3 moved = xf(bk, kBucketCavC) - xf(m.lastCut, kBucketCavC);
        bool inGround = T->sdfAt(xf(bk, kBucketCavC)) < 0.7f;
        if (m.fill < m.bucketCap && inGround && glm::length(moved) > 0.01f) {
            uint8_t mat = T->materialAt(tip - glm::vec3(0, 0.2f, 0));
            int hard = hardness(mat);
            int lvl = who == PLAYER ? g_prog.level(S_EXCAVATION) : npcLevel(g_npc[who - 1], S_EXCAVATION);
            float scale = std::cbrt(rate) * (1.f + lvl * 0.002f);
            bool ok = true;
            if (hard == 2) {
                if (lvl < 25) { ok = false; if (who == PLAYER) g_prompt = "Solid limestone \u2014 rip it at Excavation 25, or drill & blast"; }
                else scale *= 0.6f;   // ripping
            } else if (hard == 3) { ok = false; if (who == PLAYER) g_prompt = "Granite \u2014 too hard for the bucket. Drill & blast it."; }
            if (ok) {
                uint8_t got_mat = mat;
                float got = sweepCut(m.lastCut, bk, kBucketCavC, kBucketCavH * scale, m.bucketCap * 1.1f - m.fill, got_mat);
                got = std::min(got, m.bucketCap * 1.15f - m.fill);
                if (got > 0) {
                    m.fill += got;
                    m.loadMat = got_mat;
                    award(who, S_EXCAVATION, got * xs(X_EXC_BUCKET), Src::Manual);
                    if (who == PLAYER) g_prog.count(C_EXC_M3, got);
                }
            }
        }
        m.lastCut = bk;
    }
    // dumping: bucket opened past -0.15 rad releases the load
    if (m.fill > 0.f && m.bucket > -0.15f) {
        float out = std::min(m.fill, 3.5f * dt);
        m.fill -= out;
        int ti = truckBedAt(tip);
        if (ti >= 0) {
            loadTruck(ti, out, m.loadMat);
            award(who, S_LOADING, out * xs(X_EXC_LOAD), Src::Manual);
        } else {
            m.spill += out;
            if (m.fill <= 0.001f && m.spill > 0) {
                glm::vec3 g = onGround(tip);
                safePile(g, m.spill, spoilMat(m.loadMat), (uint32_t)(frand() * 1e9f));
                g_spills.push_back({g, m.spill, spoilMat(m.loadMat)});
                m.spill = 0;
            }
        }
    }
}

bool simLocal(const Machine& m);

// Every wheel / road wheel in ground contact presses its tread into soft ground.
void stampImprints(Machine& m) {
    const bool own = simLocal(m);
    static std::vector<phys::WheelContact> wc;
    phys::wheelContacts(m.phys, wc);
    float loadKg = m.massKg + m.payload * 1800.f;
    if (m.wheelTravel.size() != wc.size()) m.wheelTravel.assign(wc.size(), 0.f);
    if (phys::isTracked(m.phys)) {
        // each track lays a continuous grouser pattern between its rearmost and frontmost contacting road wheels
        glm::mat4 x = m.xform();
        glm::vec3 fwd = glm::normalize(glm::vec3(x[2]));
        float depth = std::clamp(loadKg / 30000.f * 0.055f, 0.03f, 0.08f);   // ~5.5 cm for a 30 t excavator
        for (int t = 0; t < 2; ++t) {
            glm::vec3 rear(0), front(0); float rd = 1e9f, fd = -1e9f; float width = 0.6f; int cnt = 0;
            for (auto& w : wc) {
                if (w.track != t || !w.contact) continue;
                float s = glm::dot(w.pos, fwd);
                if (s < rd) { rd = s; rear = w.pos; }
                if (s > fd) { fd = s; front = w.pos; }
                width = w.width; ++cnt;
            }
            if (cnt < 2) { m.haveTrackRear[t] = false; continue; }
            glm::vec2 hd(fwd.x, fwd.z);
            float pass = 1.f;
            if (m.haveTrackRear[t]) {
                glm::vec3 dm = rear - m.trackRear[t];
                float moved = glm::dot(dm, fwd);
                float lat = glm::dot(dm, glm::normalize(glm::vec3(x[0])));
                if (std::fabs(moved) < 0.004f && std::fabs(lat) < 0.004f) continue;
                m.trackTravel[t] += moved;
                // the whole track is swept every frame, so each sweep is only the share of a pass it rolled
                pass = std::fabs(moved) / std::max(0.5f, fd - rd + 0.7f);
                // pivot / counter-rotation: the track is dragged sideways and bulldozes its grousers into a smear
                float skew = std::clamp(std::atan2(lat, std::fabs(moved) + 0.01f), -0.6f, 0.6f);
                hd = glm::vec2(fwd.x * std::cos(skew) - fwd.z * std::sin(skew), fwd.x * std::sin(skew) + fwd.z * std::cos(skew));
            }
            m.trackRear[t] = rear; m.haveTrackRear[t] = true;
            // the sweep runs along the track; a skewed heading tells the stamp how hard it scrubbed
            imprint::Pattern pat = m.kind == VK::Excavator ? imprint::TRACK_TRIPLE : imprint::TRACK_SINGLE;
            imprint::stamp(rear - fwd * 0.35f, front + fwd * 0.35f, width + 0.1f, depth, pat, m.trackTravel[t] - 0.35f, hd, pass, own);
        }
    } else {
        // per-tyre load sets the rut depth: an empty 32 t truck (~5.3 t a tyre) cuts ~6.5 cm, loaded it bottoms out
        float perTyreT = loadKg / (float)std::max<size_t>(wc.size(), 1) / 1000.f;
        float depth = std::clamp(0.035f + 0.006f * perTyreT, 0.03f, 0.095f);
        // each tyre lays its tread from where it last printed to where it is now, oriented by its own (steered) heading
        if (m.lastWheels.size() != wc.size()) m.lastWheels = wc;
        for (size_t i = 0; i < wc.size(); ++i) {
            auto& last = m.lastWheels[i];
            if (!wc[i].contact) { last.contact = false; continue; }
            if (!last.contact) { last = wc[i]; continue; }       // touchdown: start a fresh print here
            float dist = glm::length(wc[i].pos - last.pos);
            if (dist > 3.f) { last = wc[i]; continue; }         // teleported or restored: start a fresh print
            if (dist < 0.08f) continue;                          // let it roll a little: longer, smoother segments
            glm::vec3 hd = glm::normalize(last.fwd + wc[i].fwd);
            imprint::Pattern pat = m.kind == VK::Loader ? imprint::LOADER_BLOCK : imprint::HAUL_CHEVRON;
            imprint::stamp(last.pos, wc[i].pos, wc[i].width, depth, pat, m.wheelTravel[i], glm::vec2(hd.x, hd.z), 1.f, own);
            m.wheelTravel[i] += dist;
            last = wc[i];
        }
        return;
    }
    m.lastWheels = wc;
}

// ------------------------------------------------------------------ plots
bool plotContains(const Plot& pl, glm::vec3 p) {
    glm::vec2 d(p.x - pl.org.x, p.z - pl.org.y);
    float c = std::cos(pl.yaw), s = std::sin(pl.yaw);
    glm::vec2 l(c * d.x - s * d.y, s * d.x + c * d.y);
    float h = PLOT_N * 0.5f;
    return std::fabs(l.x) < h && std::fabs(l.y) < h;
}
int plotAt(glm::vec3 p) {
    for (int i = (int)g_plots.size() - 1; i >= 0; --i)
        if (!g_plots[i].done && plotContains(g_plots[i], p)) return i;
    return -1;
}
int createPlot(glm::vec3 centre, float yaw, const glm::vec3* surfaceAt = nullptr) {
    Plot pl;
    pl.org = {centre.x, centre.z};
    pl.yaw = yaw;
    glm::vec3 s = surfaceAt ? *surfaceAt : centre;
    pl.top = T->groundHeight(s.x, s.z, std::max(s.y, centre.y) + 10.f) - 0.05f;
    // spoil pile sits beside the plot opposite the exit steps
    glm::vec3 far = plotCell(pl, PLOT_N / 2, PLOT_N - 1);
    glm::vec3 c = plotCell(pl, PLOT_N / 2, PLOT_N / 2);
    pl.spoil = far + glm::normalize(far - c) * 2.6f;
    g_plots.push_back(pl);
    return (int)g_plots.size() - 1;
}
// one dig action: returns volume moved, or -1 when blocked
bool canStow(float bulk);
void stowSpoil(float bulk, uint8_t mat);
constexpr float kStrokeSlice = 0.1f;   // m of ground one shovel stroke takes off a cell
float plotStep(Plot& pl, int who) {
    if (pl.done) return -1;
    for (;;) {
        float target = pl.top - LIFT * (pl.lift + 1);
        // snake order across the lift: the whole lift is levelled before the next one starts
        for (int j = 0; j < PLOT_N; ++j)
            for (int ii = 0; ii < PLOT_N; ++ii) {
                int i = (j & 1) ? PLOT_N - 1 - ii : ii;
                float cellTarget = std::max(target, pl.top - cellMaxDepth(i, j));
                glm::vec3 c = plotCell(pl, i, j);
                float gh = T->groundHeight(c.x, c.z, pl.top + 6.f);
                if (gh <= cellTarget + 0.12f) continue;
                uint8_t mat = T->materialAt({c.x, gh - 0.2f, c.z});
                int hard = hardness(mat);
                int toolHard = who == PLAYER ? g_prog.currentTool().maxHardness : 1 + (npcLevel(g_npc[who - 1], S_HAND_DIG) >= 20);
                if (hard > toolHard) {
                    pl.blocked = std::string("Hit ") + matName(mat) + (hard == 2 ? " — needs a pick (Hand Digging 20)" : " — needs a jackhammer (Hand Digging 40)");
                    return -1;
                }
                pl.blocked.clear();
                float topY = gh + 0.3f;
                bool stroke = who == PLAYER && Terrain::kOpenLand;
                float botY = stroke ? std::max(cellTarget, gh - kStrokeSlice) : cellTarget;
                glm::vec3 bc(c.x, (topY + botY) * 0.5f, c.z);
                glm::mat3 rot = glm::mat3(Ry(pl.yaw));
                auto e = T->digBox(bc, {0.5f, (topY - botY) * 0.5f, 0.5f}, rot, 0.05f, (uint32_t)(frand() * 1e9f));
                if (stroke && e.removedM3 < 0.004f && botY > cellTarget) {   // a sliver the voxels can't resolve: finish the cell to its target
                    glm::vec3 bc2(c.x, (topY + cellTarget) * 0.5f, c.z);
                    e = T->digBox(bc2, {0.5f, (topY - cellTarget) * 0.5f, 0.5f}, rot, 0.05f, (uint32_t)(frand() * 1e9f));
                }
                // spoil: bulked volume heaped beside the plot (open land: shovelled into a barrow or the skid loader)
                float bulk = e.removedM3 * 1.25f;
                if (stroke) { stowSpoil(bulk, mat == M_DIRT ? M_DIRT : mat == M_GRAVEL ? M_GRAVEL : mat); return std::max(e.removedM3, 0.f); }
                glm::vec3 sp = pl.spoil + glm::vec3(frand(-1.2f, 1.2f), 0, frand(-0.8f, 0.8f));
                sp = onGround(sp);
                safePile(sp, bulk, mat == M_TOPSOIL ? M_DIRT : M_RUBBLE, (uint32_t)(frand() * 1e9f), 34.f);
                return e.removedM3;
            }
        // lift finished
        ++pl.lift;
        if (who == PLAYER) { g_prog.count(C_LIFTS_DONE, 1); g_prog.award(S_SAFETY, xs(X_LIFT), Src::Manual, "lift levelled"); }
        else npcAward(who, S_SAFETY, 12);
        if (pl.lift >= PLOT_LIFTS) {
            pl.done = true;
            if (who == PLAYER) { g_prog.count(C_PLOTS_DONE, 1); g_prog.award(S_SAFETY, xs(X_PLOT), Src::Manual, "plot complete with exit steps"); g_prog.toast("Plot complete — benched sides and a stepped exit. Safe work!", "goal"); }
            return -1;
        }
    }
}
float plotDepth(const Plot& pl) { return LIFT * pl.lift; }
bool plotFind(const Plot& pl, int& ci, int& cj) {
    if (pl.done) return false;
    float target = pl.top - LIFT * (pl.lift + 1);
    for (int j = 0; j < PLOT_N; ++j)
        for (int ii = 0; ii < PLOT_N; ++ii) {
            int i = (j & 1) ? PLOT_N - 1 - ii : ii;
            float cellTarget = std::max(target, pl.top - cellMaxDepth(i, j));
            glm::vec3 c = plotCell(pl, i, j);
            if (T->groundHeight(c.x, c.z, pl.top + 6.f) <= cellTarget + 0.12f) continue;
            ci = i; cj = j;
            return true;
        }
    return false;
}
// an unfinished plot whose next cell is the clicked spot (so carrying on digs exactly there), else -1
int plotResumeAt(glm::vec3 p) {
    for (int i = (int)g_plots.size() - 1; i >= 0; --i) {
        int ci, cj;
        if (!g_plots[i].done && plotFind(g_plots[i], ci, cj) && hdist(plotCell(g_plots[i], ci, cj), p) < 1.f) return i;
    }
    return -1;
}
// a new plot laid out so its first cell is `first`, running away from the digger along `yaw`
int createPlotAt(glm::vec3 first, float yaw) {
    Plot tmp; tmp.org = {0, 0}; tmp.yaw = yaw;
    glm::vec3 c0 = plotCell(tmp, 0, 0);
    return createPlot(glm::vec3(first.x - c0.x, first.y, first.z - c0.z), yaw, &first);
}

// ------------------------------------------------------------------ blasting
void fireShot(int owner) {
    std::vector<Hole> fired;
    for (auto it = g_holes.begin(); it != g_holes.end();) {
        if (it->owner == owner && it->charged) { fired.push_back(*it); it = g_holes.erase(it); } else ++it;
    }
    if (fired.empty()) return;
    float broken = 0;
    glm::vec3 cen(0);
    for (auto& h : fired) {
        cen += h.pos;
        for (int k = 0; k < 3; ++k) broken += T->digSphere(h.pos - glm::vec3(0, 0.8f + k * 2.0f, 0), 2.3f).removedM3;
    }
    cen /= (float)fired.size();
    // swell: broken rock occupies ~30% more volume, heaped where it fell
    float target = broken * 1.3f, added = 0;
    for (int it = 0; it < 12 && added < target; ++it) {
        float a = frand(0, 2 * PI), r = frand(0, 2.5f + fired.size() * 0.5f);
        glm::vec3 p = onGround(cen + glm::vec3(std::cos(a) * r, 0, std::sin(a) * r));
        added += safePile(p, std::max(target - added, 4.f) * 0.45f, M_RUBBLE, (uint32_t)(frand() * 1e9f), 38.f).addedM3;
    }
    g_shake = 1.2f;
    char b[160];
    std::snprintf(b, sizeof b, "BLAST! %d holes broke %.0f m³ of rock", (int)fired.size(), broken);
    g_prog.toast(b, "blast");
    award(owner, S_BLASTING, broken * xs(X_BLAST_ROCK), Src::Manual);
    if (owner == PLAYER) { g_prog.count(C_BLASTS, 1); g_prog.count(C_BLAST_M3, broken); }
    g_needBlast = false;
}

// ------------------------------------------------------------------ AI driving
// pure-pursuit steering toward a point; returns distance
// is a point on the haul road (within a lane width of the loop)?
bool onHaulRoad(glm::vec3 p) {
    for (auto& w : g_loop) if (hdist(p, w) < 4.5f && std::fabs(p.y - w.y) < 3.f) return true;
    return false;
}
float steerTo(Machine& m, glm::vec3 target, float speedKmh, bool stopAt) {
    glm::mat4 x = m.xform();
    glm::vec3 l = xf(glm::inverse(x), target);
    float dist = glm::length(glm::vec2(l.x, l.z));
    float ang = std::atan2(-l.x, l.z);     // + = target to the right
    float v = phys::vehicleSpeedKmh(m.phys);
    float want = speedKmh;
    if (stopAt) want = std::min(want, std::max(0.f, (dist - 1.0f) * 2.2f));
    // keep distance from machines ahead
    for (auto& o : g_m) {
        if (&o == &m) continue;
        glm::vec3 lo = xf(glm::inverse(x), o.pos());
        // widening cone: on a curve the machine ahead sits off to the side long before it is dead ahead
        if (o.kind != VK::Truck || !onHaulRoad(o.pos())) continue;   // parked / off-road machines: checked against the planned path (truckAI)
        if (lo.z > 0 && lo.z < 18.f && std::fabs(lo.x) < 3.6f + lo.z * 0.3f) { want = std::min(want, std::max(0.f, (lo.z - 10.5f) * 1.5f)); m.holdFor = "truck " + o.name; }
    }
    // people in the path: stop short (forward or, when reversing, behind)
    auto person = [&](glm::vec3 feet) {
        glm::vec3 lo = xf(glm::inverse(x), feet);
        float dir = v < -0.5f ? -1.f : 1.f;
        float ahead = lo.z * dir;
        if (ahead > 0 && ahead < 14.f && std::fabs(lo.x) < 2.3f && std::fabs(lo.y) < 5.f) { want = std::min(want, std::max(0.f, (ahead - 6.f) * 1.2f)); return true; }
        return false;
    };
    for (auto& n : g_npc) if (n.machine < 0 && person(phys::characterFeet(n.p.ch))) m.holdFor = "person " + n.name;
    if (g_player.vehicle < 0 && person(phys::characterFeet(g_player.ch))) m.holdFor = "player";
    if (m.kind == VK::Truck || m.kind == VK::Loader) {
        // pure pursuit from the rear axle: the wheel angle that puts the truck on the arc through the target
        glm::vec3 sg = phys::steerGeometry(m.phys);
        glm::vec2 lr(l.x, l.z - sg.y);
        float ld = std::max(glm::length(lr), 2.f);
        float alpha = std::atan2(-lr.x, lr.y);
        if (v < -0.5f) alpha = -alpha;   // reversing: steer the other way
        float delta = std::atan(2.f * sg.x * std::sin(alpha) / ld);
        float steer = std::clamp(delta / std::max(sg.z, 0.1f), -1.f, 1.f);
        float fwd = 0, brake = 0;
        if (want < 0.5f) { brake = 1; }
        else if (v < want) fwd = std::clamp((want - v) / 6.f + 0.25f, 0.f, 1.f);
        else if (v > want + 3) brake = std::clamp((v - want) / 10.f, 0.f, 1.f);
        phys::driveWheeled(m.phys, fwd, steer, brake, want < 0.5f ? 1.f : 0.f);
    } else {
        float fwd = 0, left = 1, right = 1, brake = 0;
        if (std::fabs(ang) > 0.5f) { fwd = 0.8f; left = ang > 0 ? 1.f : -1.f; right = -left; }   // pivot turn
        else {
            float k = std::clamp(ang * 2.f, -1.f, 1.f);
            left = std::clamp(1.f + k, -1.f, 1.f); right = std::clamp(1.f - k, -1.f, 1.f);
            if (want < 0.4f) { brake = 1; fwd = 0; }
            else fwd = v < want ? 0.9f : 0.f;
        }
        if (want < 0.4f && std::fabs(ang) <= 0.5f) brake = 1;
        phys::driveTracked(m.phys, fwd, left, right, brake);
    }
    return dist;
}

static float g_footAng = 0;
static std::vector<glm::vec3> g_turn;
static int g_ringEndIdx = -1;   // last ring waypoint before the entry curve
void buildLoop() {
    std::vector<glm::vec3> route, out;
    T->haulRoute(route, out);
    if (route.size() < 4) { std::printf("haul route missing!\n"); return; }
    const float lane = 2.4f;
    std::vector<glm::vec3> loop;
    std::vector<char> road;
    // floor loop: from the ramp foot onto a ring road (r=10) round to the loading bay and back
    const float ringR = 12.f;
    glm::vec3 foot = route.front();
    float footAng = glm::degrees(std::atan2(foot.z - Terrain::pitCentre().y, foot.x - Terrain::pitCentre().x));
    g_footAng = footAng;
    // Geometry at the ramp foot. The spiral ramp climbs counter-clockwise, cut into the wall: loaded trucks
    // enter it heading CCW, empties come off it heading CW. So the floor has
    //   * an entry curve that spirals out from the ring and meets the up lane tangentially, and
    //   * a turnaround loop that swings descending trucks back round onto the (CCW) ring.
    // Both are carved to floor level so the corners of the ramp cut never catch a truck.
    const glm::vec2 pc = Terrain::pitCentre();
    auto flat = [](glm::vec3 v) { v.y = 0; return glm::length(v) > 1e-4f ? glm::normalize(v) : glm::vec3(1, 0, 0); };
    glm::vec3 rampDir = flat(route[std::min<size_t>(3, route.size() - 1)] - route[0]);
    glm::vec3 upStart = route[0] + out[0] * lane, downEnd = route[0] - out[0] * lane;
    // turnaround: 180 deg arc of radius 10 that starts on the down lane heading CW and ends heading CCW
    const float turnR = 10.f;
    glm::vec3 inward = flat(glm::vec3(pc.x, 0, pc.y) - downEnd);
    glm::vec3 turnC = downEnd + inward * turnR;
    std::vector<glm::vec3> turn;
    for (int k = 1; k <= 9; ++k) {
        float th = PI * k / 9.f;
        turn.push_back(onGround(turnC + turnR * (std::cos(th) * -inward + std::sin(th) * -rampDir)));
    }
    glm::vec3 turnEnd = turn.back();
    float joinA = glm::degrees(std::atan2(turnEnd.z - pc.y, turnEnd.x - pc.x)) + 10.f;
    float bayA = 225.f + 360.f * (225.f < joinA), exitA = footAng - 40.f + 360.f;
    if (bayA < joinA + 9.f) bayA = joinA + 9.f;
    // ring road, CCW, from just after the turnaround to the exit towards the ramp (passes the bay)
    for (float a = joinA; a <= exitA; a += 9.f) {
        loop.push_back(polar(a, ringR)); road.push_back(0);
        if (std::fabs(a - bayA) < 4.5f) g_bayIdx = (int)loop.size() - 1;
    }
    g_bay = polar(bayA, ringR);
    loop[g_bayIdx] = g_bay;
    g_ringEndIdx = (int)loop.size() - 1;
    // entry curve: cubic Hermite from the ring exit (heading CCW) to the up lane (heading up the ramp)
    glm::vec3 E = loop.back();
    float ea = glm::radians(exitA);
    glm::vec3 tE(-std::sin(ea), 0, std::cos(ea));
    float L = glm::length(flat(upStart - E) * 0.f + glm::vec3(upStart.x - E.x, 0, upStart.z - E.z));
    std::vector<glm::vec3> entry;
    for (int k = 1; k < 8; ++k) {
        float t = k / 8.f, t2 = t * t, t3 = t2 * t;
        glm::vec3 q = (2 * t3 - 3 * t2 + 1) * E + (t3 - 2 * t2 + t) * L * tE + (-2 * t3 + 3 * t2) * upStart + (t3 - t2) * L * rampDir;
        entry.push_back(onGround(q));
    }
    for (auto& q : entry) { loop.push_back(q); road.push_back(0); }
    // carve both curves (and the mouth of the ramp cut) down to the floor
    float floorY = Terrain::pitFloorY();
    auto carve = [&](const std::vector<glm::vec3>& pts) {
        for (size_t k = 0; k + 1 < pts.size(); ++k)
            for (float u = 0; u < 1.f; u += 0.34f) {
                glm::vec3 q = glm::mix(pts[k], pts[k + 1], u);
                float topY = T->groundHeight(q.x, q.z, floorY + 40.f);   // probe from well above: q may sit inside the wall
                if (topY > floorY + 0.25f) T->flattenDisk(glm::vec3(q.x, topY, q.z), 6.f, floorY, 50.f, 1, M_GRAVEL);
            }
    };
    std::vector<glm::vec3> e2 = entry; e2.insert(e2.begin(), E); e2.push_back(upStart);
    std::vector<glm::vec3> t2 = turn; t2.insert(t2.begin(), downEnd);
    carve(e2); carve(t2);
    for (auto& q : loop) q = onGround(q);
    g_turn = turn;
    // climb: up lane
    for (size_t i = 0; i < route.size(); ++i) { loop.push_back(route[i] + out[i] * lane); road.push_back(1); }
    // run out to the dump and turn around on a 12 m loop
    glm::vec3 top = route.back(), dir = glm::normalize(glm::vec3(top.x - route[route.size() - 3].x, 0, top.z - route[route.size() - 3].z));
    glm::vec3 side = out.back();
    for (float s = 8; s <= 24; s += 8) { loop.push_back(onGround(top + dir * s + side * lane)); road.push_back(0); }
    g_dump = onGround(top + dir * 26.f + side * lane);
    loop.push_back(g_dump); road.push_back(0);
    g_dumpIdx = (int)loop.size() - 1;
    g_dumpSide = side;
    glm::vec3 C = top + dir * 38.f;
    for (float th = PI - 0.5f; th > -PI + 0.5f; th -= 0.45f) { loop.push_back(onGround(C + 12.f * (std::cos(th) * dir + std::sin(th) * side))); road.push_back(0); }
    for (float s = 24; s >= 8; s -= 8) { loop.push_back(onGround(top + dir * s - side * lane)); road.push_back(0); }
    for (int i = (int)route.size() - 1; i >= 0; --i) { loop.push_back(route[i] - out[i] * lane); road.push_back(1); }
    for (auto& q : g_turn) { loop.push_back(onGround(q)); road.push_back(0); }
    g_loop = loop;
    g_loopRoad = road;
    g_loopY.resize(loop.size());
    for (size_t i = 0; i < loop.size(); ++i) g_loopY[i] = T->groundHeight(loop[i].x, loop[i].z, loop[i].y + 10.f);
    g_pad = onGround(Terrain::site().at(16.f, -34.f));
    g_padY = g_pad.y;
    std::printf("haul loop %zu pts; ramp foot (%.1f %.1f %.1f) top (%.1f %.1f %.1f) dump (%.1f %.1f)\n", loop.size(),
                foot.x, foot.y, foot.z, top.x, top.y, top.z, g_dump.x, g_dump.z);
}

int nearestLoop(glm::vec3 p) {
    int best = 0; float bd = 1e9f;
    for (size_t i = 0; i < g_loop.size(); ++i) { float d = glm::length(g_loop[i] - p); if (d < bd) { bd = d; best = (int)i; } }
    return best;
}

// truck autopilot along the loop: wait at bay until loaded, dump at the dump point
int dumpWp(const Machine& m);
void tipInYard(int b, float vol, uint32_t seed);
int bayFor(uint8_t mat);
void truckAI(Machine& m, int who, float dt) {
    if (g_loop.empty()) return;
    int n = (int)g_loop.size();
    glm::vec3 p = m.pos();
    // advance waypoint
    for (int k = 0; k < 3; ++k) {
        glm::vec3 w = g_loop[m.wp];
        if (hdist(p, w) < 6.f && m.wp != g_bayIdx && m.wp != dumpWp(m)) m.wp = (m.wp + 1) % n; else break;
    }
    bool atBay = m.wp == g_bayIdx, atDump = m.wp == dumpWp(m);
    bool empty = m.payload < 0.5f;
    if (atBay && !empty && m.payload >= m.cap * 0.95f) { m.wp = (m.wp + 1) % n; atBay = false; }
    if (atBay && empty == false && m.payload < m.cap * 0.95f) {}
    if (atDump && empty) { m.wp = (m.wp + 1) % n; atDump = false; }
    if (atBay && m.payload >= m.cap * 0.95f) { m.wp = (m.wp + 1) % n; atBay = false; }
    // skip the bay entirely when already loaded; skip the dump when empty
    if (m.wp == g_bayIdx && m.payload >= m.cap * 0.95f) m.wp = (m.wp + 1) % n;
    // empty trucks never climb to the dump: at the end of the ring they carry on round it to the bay
    if (empty && m.wp == g_ringEndIdx + 1 && hdist(p, g_loop[g_ringEndIdx]) < 8.f) m.wp = 0;
    glm::vec3 w = g_loop[m.wp];
    // lookahead target
    glm::vec3 look = w;
    if (m.wp != g_bayIdx && m.wp != dumpWp(m)) look = glm::mix(w, g_loop[(m.wp + 1) % n], 0.4f);
    // bay queue: only one truck under the shovel; the next waits well back until the bay is clear
    bool queued = false;
    if (m.wp == g_bayIdx)
        for (auto& o : g_m)
            if (&o != &m && o.kind == VK::Truck && hdist(o.pos(), g_bay) < 7.f && hdist(p, g_bay) > hdist(o.pos(), g_bay)) queued = true;
    if (queued && hdist(p, g_bay) < 17.f) {
        phys::driveWheeled(m.phys, 0, 0, 1, 1);
        m.stuckT = 0; m.lastPos = p;
        return;
    }
    bool onRamp = g_loopRoad[m.wp];
    float speed = onRamp ? (m.payload > 1 ? 13.f : 22.f) : 18.f;
    // a loaded truck climbs in a held low gear, like a driver would: no hunting, no wheelspin in top gear
    phys::holdGear(m.phys, onRamp && m.payload > 1 && phys::vehicleSpeedKmh(m.phys) > -0.5f ? 1 : 0);
    // machines (other than trucks) whose footprint intrudes on the next ~20 m of road: stop short of them
    {
        glm::vec3 prev = p; float along = 0;
        for (int k = 0; k < 8 && along < 22.f; ++k) {
            glm::vec3 w2 = g_loop[(m.wp + k) % n];
            glm::vec2 a(prev.x, prev.z), b(w2.x, w2.z), ab = b - a;
            float L = glm::length(ab);
            if (L < 0.01f) continue;
            for (auto& o : g_m) {
                if (&o == &m || (o.kind == VK::Truck && onHaulRoad(o.pos()))) continue;
                glm::vec2 c(o.pos().x, o.pos().z);
                float t = std::clamp(glm::dot(c - a, ab) / (L * L), 0.f, 1.f);
                float dist = glm::length(a + ab * t - c);
                if (dist < 2.1f + machineRadius(o) * 0.6f) { speed = std::min(speed, std::max(0.f, (along + t * L - 9.f) * 1.5f)); m.holdFor = "path " + o.name; }
            }
            along += L; prev = w2;
        }
    }
    float d = steerTo(m, look, speed, m.wp == g_bayIdx || m.wp == dumpWp(m));
    if (m.wp == g_bayIdx && d < 2.5f) { m.bayWait += dt; }
    if (m.wp == dumpWp(m) && d < 3.0f && std::fabs(phys::vehicleSpeedKmh(m.phys)) < 2.f) {
        // tip the load into its material bay in the stockpile yard
        float vol = m.payload;
        tipInYard(bayFor(m.loadMat), vol, (uint32_t)(frand() * 1e9f));
        bool manual = m.driver == PLAYER;
        award(m.owner, S_HAULING, vol * (manual ? xs(X_HAUL_MANUAL) : xs(X_HAUL_AUTO)), manual ? Src::Manual : Src::Auto, manual ? "manual haul" : "auto haul");
        if (m.owner == PLAYER) { g_prog.count(manual ? C_LOADS_MANUAL : C_LOADS_AUTO, 1); g_prog.count(C_HAUL_M3, vol); }
        ++m.dumpCount;
        m.payload = 0;
        phys::setVehiclePayload(m.phys, 0);
        m.wp = (m.wp + 1) % n;
    }
    // road wear is the imprint map's job: loaded tyres rut the surface (see stampImprints), the road crew re-grades it
    // stuck recovery
    if (glm::length(p - m.lastPos) < 0.02f && m.wp != g_bayIdx && m.wp != dumpWp(m)) m.stuckT += dt; else m.stuckT = 0;
    m.lastPos = p;
    // rolled onto its side (or wedged against a wall at a dangerous lean): stop and get recovered
    if (m.xform()[1].y < 0.87f) m.tiltT += dt; else m.tiltT = 0;
    if (m.tiltT > 2.f) { m.stuckT = 99.f; m.tiltT = 0; }
    if (m.stuckT > 12.f) {
        glm::vec3 w0 = g_loop[m.wp], w1 = g_loop[(m.wp + 1) % n];
        bool occupied = false;   // never drop a truck onto a spot another machine is using
        for (auto& o : g_m) if (&o != &m && hdist(o.pos(), w0) < 8.f) occupied = true;
        if (occupied) { m.stuckT = 0; return; }
        phys::resetVehicle(m.phys, onGround(w0), std::atan2(w1.x - w0.x, w1.z - w0.z));
        m.stuckT = 0;
    }
}


// ------------------------------------------------------------------ rim site: stockpile yard, equipment lot, wash bay
// Nothing dug leaves the site: every truck load is tipped in the stockpile yard on the rim, segregated by material
// into bays round the truck turnaround, and the piles grow outward as ridges at the angle of repose.
enum { Y_TOPSOIL, Y_DIRT, Y_GRAVEL, Y_ROCK, Y_N };
const char* kBayName[Y_N] = {"Topsoil", "Fill dirt", "Gravel", "Rock"};
struct YardBay { int wp = -1; glm::vec3 stop{0}, out{1, 0, 0}, tan{0, 0, 1}; float m3 = 0; int dumps = 0; };
YardBay g_bays[Y_N];
int bayFor(uint8_t mat) {
    switch (mat) { case M_TOPSOIL: return Y_TOPSOIL; case M_DIRT: return Y_DIRT; case M_GRAVEL: return Y_GRAVEL; default: return Y_ROCK; }
}
uint8_t bayMat(int b) { const uint8_t mm[Y_N] = {M_TOPSOIL, M_DIRT, M_GRAVEL, M_RUBBLE}; return mm[b]; }
// where the k-th load in a bay goes: three heaps side by side, each new row a little further out
glm::vec3 bayTipPoint(int b, int k) {
    const YardBay& y = g_bays[b];
    const auto& S = Terrain::site();
    float along = ((k % 3) - 1) * 3.4f + frand(-0.6f, 0.6f), radial = 6.5f + ((k / 3) % 3) * 3.0f + frand(-0.5f, 0.5f);   // ridges stop short of the pad edge
    glm::vec3 c = S.yardC, q = y.stop + y.out * radial + y.tan * along;
    (void)c;
    return onGround(q);
}
void tipInYard(int b, float vol, uint32_t seed) {
    YardBay& y = g_bays[b];
    glm::vec3 g = bayTipPoint(b, y.dumps);
    uint8_t mat = bayMat(b);
    float repose = b == Y_ROCK ? 38.f : b == Y_GRAVEL ? 34.f : 33.f;
    safePile(g, vol * 0.85f, mat, seed, repose);
    safePile(onGround(g + y.tan * frand(-1.5f, 1.5f) + y.out * frand(0.3f, 1.6f)), vol * 0.3f, mat, seed * 7u + 1u, repose - 4.f);
    y.m3 += vol; ++y.dumps;
}

// accounts: who owns which machine. Account 0 is this player. A machine left out on site by an owner who has
// disconnected stays exactly where it was for an hour, then is recovered to its stall in the equipment lot.
// In a shared world, account 0 is still this player; the others come from the server (their avatars are `peer`),
// and a machine with acct -1 belongs to no one: it's free to take out at the dispatch station.
struct Account {
    std::string name; bool online = true; double offlineFor = 0;
    bool here = false; Person peer; glm::vec3 feet{0}; Look look; glm::vec2 outfit{0}; bool female = false;
};
std::vector<Account> g_accts = {{"You", true, 0}};
extern bool g_net, g_host;
bool simLocal(const Machine& m);
void netEvent(const char* kind, int machine);
constexpr double kReturnAfter = 3600.0;
struct Stall { glm::vec3 pos; float yaw; int machine = -1; };
std::vector<Stall> g_stalls;
glm::vec3 g_kiosk{0}, g_pickup{0}, g_wash{0};
float g_kioskYaw = 0, g_pickupYaw = 0, g_washYaw = 0;
struct Prop { int model; glm::mat4 x; glm::vec4 tint{1}; float dirt = 0; };
std::vector<Prop> g_propList;
int g_dispatchNext = 0;

float yawOf(glm::vec3 f) { return std::atan2(f.x, f.z); }
void addBoxCollider(glm::vec3 c, glm::vec3 half, float yaw) {
    glm::mat3 R = glm::mat3(Ry(yaw));
    std::vector<glm::vec3> v;
    for (int i = 0; i < 8; ++i) v.push_back(c + R * glm::vec3(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z));
    std::vector<uint32_t> idx = {0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5};
    phys::addStaticMesh(v, idx);
}
bool inStall(const Machine& m) { return m.stall >= 0 && hdist(m.pos(), g_stalls[m.stall].pos) < 3.f; }
bool stallBlocked(glm::vec3 p, const Machine* except) {
    for (auto& o : g_m) if (&o != except && hdist(o.pos(), p) < 6.f) return true;
    return false;
}
void parkInStall(Machine& m) {
    if (m.stall < 0) return;
    Stall& st = g_stalls[m.stall];
    phys::resetVehicle(m.phys, onGround(st.pos), st.yaw);
    m.autopilot = false;
    m.lastWheels.clear();
}
void buildPlant();
void buildSite() {
    const auto& S = Terrain::site();
    if (!S.valid) { std::printf("site layout missing!\n"); return; }
    // stockpile bays: at alternate turnaround waypoints on the outer (away-from-pit) side of the loop
    if (!g_loop.empty()) {
        glm::vec3 C = S.yardC;
        const float th[Y_N] = {2.19f, 1.29f, 0.39f, -0.51f};
        for (int b = 0; b < Y_N; ++b) {
            int best = -1; float bd = 1e9f;
            glm::vec3 want = C + 12.f * (std::cos(th[b]) * S.dir + std::sin(th[b]) * S.side);
            for (size_t i = 0; i < g_loop.size(); ++i) { float d = hdist(g_loop[i], want); if (d < bd) { bd = d; best = (int)i; } }
            YardBay& y = g_bays[b];
            y.wp = best; y.stop = g_loop[best];
            y.out = glm::normalize(glm::vec3(y.stop.x - C.x, 0, y.stop.z - C.z));
            y.tan = glm::cross(glm::vec3(0, 1, 0), y.out);
        }
    }
    // equipment lot: two rows of stalls nose-out to a 14 m aisle; vehicles reverse up to the wheel stops
    const glm::vec3 U = S.side, V = S.dir;
    auto P = [&](float u, float v) { return S.at(u, v); };
    for (int row = 0; row < 2; ++row)
        for (int k = 0; k < 6; ++k) {
            float v = -9.f - k * 7.f;
            float uc = row == 0 ? 29.f : 55.f;
            glm::vec3 nose = row == 0 ? U : -U;
            g_stalls.push_back({onGround(P(uc, v)), yawOf(nose), -1});
            float ur = row == 0 ? 22.9f : 61.1f;   // wheel stops at the back of the stall
            for (float o : {-1.65f, 1.65f}) {
                glm::vec3 w = onGround(P(ur, v + o));
                g_propList.push_back({R->model("wheel_stop"), Tr(w) * Ry(yawOf(V)), glm::vec4(0.95f, 0.93f, 0.86f, 1), 0.2f});
                addBoxCollider(w + glm::vec3(0, 0.19f, 0), {0.17f, 0.19f, 0.9f}, yawOf(V));
            }
        }
    // lights: down the aisle, along the entry road and round the yard
    std::vector<glm::vec3> poles = {P(42, -6), P(42, -26), P(42, -46), P(4, 12.5f), P(30, 12.5f), P(56, 12.5f)};
    for (float a : {2.64f, 1.74f, 0.84f, -0.06f, -0.96f}) poles.push_back(S.yardC + 29.f * (std::cos(a) * V + std::sin(a) * U));   // between the bays
    for (auto p : poles) {
        glm::vec3 g = onGround(p);
        g_propList.push_back({R->model("light_pole"), Tr(g) * Ry(yawOf(S.yardC - g)), glm::vec4(1), 0.1f});
        addBoxCollider(g + glm::vec3(0, 5.5f, 0), {0.22f, 5.5f, 0.22f}, 0);
    }
    // drive-through wash bay on the entry road; vehicles pass along +/-U
    g_wash = onGround(P(14, 4)); g_washYaw = yawOf(U);
    g_propList.push_back({R->model("wash_bay"), Tr(g_wash) * Ry(g_washYaw), glm::vec4(1), 0.15f});
    for (float sgn : {-1.f, 1.f}) addBoxCollider(g_wash + V * (6.7f * sgn) + glm::vec3(0, 2.f, 0), {0.3f, 2.f, 7.5f}, g_washYaw);
    // dispatch station at the lot corner, its pickup spot in the aisle mouth facing the way out
    g_kiosk = onGround(P(33, 9)); g_kioskYaw = yawOf(-V);
    g_propList.push_back({R->model("dispatch_kiosk"), Tr(g_kiosk) * Ry(g_kioskYaw), glm::vec4(1, 1, 1, 2), 0.1f});
    addBoxCollider(g_kiosk + glm::vec3(0, 1.5f, 0), {1.25f, 1.5f, 1.7f}, g_kioskYaw);
    g_pickup = onGround(P(44, 4)); g_pickupYaw = yawOf(-U);
    // site office and fuel bowser beside the entry road
    g_propList.push_back({R->model("site_office"), Tr(onGround(P(4, 20.f))) * Ry(yawOf(-V)), glm::vec4(1, 1, 1, 2), 0.1f});
    addBoxCollider(onGround(P(4, 20.f)) + glm::vec3(0, 1.4f, 0), {3.f, 1.4f, 1.5f}, yawOf(-V));
    g_propList.push_back({R->model("fuel_tank"), Tr(onGround(P(20, 17.f))) * Ry(yawOf(U)), glm::vec4(1, 1, 1, 2), 0.2f});
    addBoxCollider(onGround(P(20, 17.f)) + glm::vec3(0, 1.f, 0), {0.9f, 1.f, 1.4f}, yawOf(U));
    if (Terrain::kOpenLand) buildPlant();
    std::printf("site: yard (%.1f %.1f) lot %zu stalls, wash bay (%.1f %.1f), kiosk (%.1f %.1f)\n", S.yardC.x, S.yardC.z, g_stalls.size(),
                g_wash.x, g_wash.z, g_kiosk.x, g_kiosk.z);
}
// an already-working yard: the quarry has been running for a while before the player arrives
void seedYard() {
    const float seed[Y_N] = {120.f, 160.f, 90.f, 200.f};
    for (int b = 0; b < Y_N; ++b)
        for (float v = 0; v < seed[b]; v += 22.f) tipInYard(b, 22.f, (uint32_t)(frand() * 1e9f));
}
int dumpWp(const Machine& m) { return m.payload > 0.5f ? g_bays[bayFor(m.loadMat)].wp : -1; }
bool inWashBay(glm::vec3 p) {
    glm::vec3 d = p - g_wash; const auto& S = Terrain::site();
    return std::fabs(glm::dot(d, S.side)) < 8.f && std::fabs(glm::dot(d, S.dir)) < 6.f;
}
void updateSite(float dt) {
    for (auto& a : g_accts) if (!a.online) a.offlineFor += dt;
    for (size_t mi = 0; mi < g_m.size(); ++mi) {
        Machine& m = g_m[mi];
        if (!simLocal(m)) continue;
        // dirt: picked up working in the pit and on haul roads, washed off in the wash bay
        float kmh = std::fabs(phys::vehicleSpeedKmh(m.phys));
        bool inPit = m.pos().y < Terrain::site().padY - 2.f;
        if (inPit) m.dirt = std::min(0.95f, m.dirt + dt * (0.0006f + kmh * 0.00012f + (m.kind == VK::Excavator ? 0.0008f : 0.f)));
        else if (kmh > 1.f) m.dirt = std::min(0.95f, m.dirt + dt * kmh * 0.00003f);
        if (inWashBay(m.pos()) && kmh < 14.f) {
            m.dirt = std::max(0.02f, m.dirt - dt * 0.22f);
            if (g_player.vehicle >= 0 && &g_m[g_player.vehicle] == &m) {
                char b[96]; std::snprintf(b, sizeof b, "Wash bay: high-pressure rinse — %.0f%% clean (keep under 14 km/h)", (1.f - m.dirt) * 100.f);
                g_prompt = b;
            }
        }
        // recovery: an owner offline for an hour gets their machine taken back to its stall
        if (m.acct > 0 && m.acct < (int)g_accts.size() && !g_accts[m.acct].online && g_accts[m.acct].offlineFor >= kReturnAfter &&
            m.driver < 0 && m.stall >= 0 && !inStall(m) && !stallBlocked(g_stalls[m.stall].pos, &m)) {
            parkInStall(m);
            if (g_net) { m.acct = -1; netEvent("release", (int)mi); }
            std::printf("recovered %s to stall %d (owner %s offline %.0f min)\n", m.name.c_str(), m.stall, g_accts[m.acct].name.c_str(), g_accts[m.acct].offlineFor / 60.0);
            if (m.acct == 0) g_prog.toast(m.name + " was returned to the equipment lot", "info");
        }
    }
}
// on foot at the dispatch station
bool kioskInteract(glm::vec3 feet) {
    if (hdist(feet, g_kiosk) > 4.5f) return false;
    std::vector<int> parked, out;
    for (size_t i = 0; i < g_m.size(); ++i) {
        auto& m = g_m[i];
        if (m.stall < 0 || m.driver >= 0 || m.netDriver >= 0) continue;
        if (m.acct == 0 && !inStall(m)) { if (!m.autopilot) out.push_back((int)i); continue; }
        if ((m.acct == 0 || m.acct == -1) && inStall(m)) parked.push_back((int)i);
    }
    std::string next = parked.empty() ? "" : g_m[parked[g_dispatchNext % parked.size()]].name;
    g_prompt = "Dispatch station — " + (parked.empty() ? std::string("none of your machines are parked") : "[E] Bring out " + next) +
               (parked.size() > 1 ? "  [Q] Next" : "") + (out.empty() ? "" : "  [R] Return " + std::to_string(out.size()) + " idle machine(s) to the lot");
    if (input::pressed('Q') && !parked.empty()) ++g_dispatchNext;
    if ((input::pressed('E') || g_kioskVirt == 'E') && !parked.empty()) {
        int pi = parked[g_dispatchNext % parked.size()];
        Machine& m = g_m[pi];
        if (stallBlocked(g_pickup, &m)) g_prog.toast("The pickup bay is occupied — move that machine first", "warn");
        else {
            phys::resetVehicle(m.phys, g_pickup, g_pickupYaw);
            m.lastWheels.clear();
            if (m.acct == -1) { m.acct = 0; netEvent("claim", pi); }
            g_prog.toast(m.name + " is waiting for you at the pickup bay", "info");
        }
    }
    if (input::pressed('R') || g_kioskVirt == 'R')
        for (int i : out)
            if (!stallBlocked(g_stalls[g_m[i].stall].pos, &g_m[i])) {
                parkInStall(g_m[i]);
                if (g_net) { g_m[i].acct = -1; netEvent("release", i); }   // shared world: back in the pool for anyone
            }
    return true;
}

// ------------------------------------------------------------------ setup
const char* kNames[10] = {"Bubba", "Cletus", "Earl", "Billy Bob", "Jimmy Ray", "Darlene", "Bobby Joe", "Dwayne", "Tammy Lynn", "Cooter"};
int g_npcExc = -1, g_npcDozer = -1, g_npcDrill = -1, g_npcTruck[2] = {-1, -1};
int g_playerTruck = -1;

void spawnCrew() {
    Role roles[10] = {R_DIGGER, R_DIGGER, R_DIGGER, R_DRIVER, R_DRIVER, R_EXCAVATOR, R_DOZER, R_DRILLER, R_ROADS, R_PIT};
    for (int i = 0; i < 10; ++i) {
        Npc n;
        n.name = kNames[i];
        // the crew's own looks under their hard hats: skin tone, hairstyle, hair colour
        static const Look kCrewLook[10] = {{2, 2, 1}, {3, 2, 3}, {1, 1, 7}, {6, 2, 0}, {4, 3, 2},
                                           {2, 4, 5}, {7, 2, 4}, {3, 1, 1}, {5, 3, 6}, {2, 2, 2}};
        n.look = kCrewLook[i];
        n.female = i == 5 || i == 8;   // Darlene, Tammy Lynn
        n.role = roles[i];
        glm::vec3 at = onGround(polar(250.f + i * 6.f, 16.f));
        n.p.ch = phys::createCharacter(at + glm::vec3(0, 0.2f, 0));
        n.site = i;
        // a little seniority so the crew isn't all level 1
        for (int s = 0; s < SKILL_N; ++s) n.xp.xp[s] = xpForLevel(1 + (int)(frand() * 12));
        g_npc.push_back(n);
    }
    int di = 0;
    for (int i = 0; i < 10; ++i) {
        auto& n = g_npc[i];
        int id = i + 1;
        switch (n.role) {
            case R_DRIVER: n.machine = g_npcTruck[di++]; g_m[n.machine].driver = id; g_m[n.machine].owner = id; break;
            case R_EXCAVATOR: n.machine = g_npcExc; g_m[n.machine].driver = id; g_m[n.machine].owner = id; break;
            case R_DOZER: n.machine = g_npcDozer; g_m[n.machine].driver = id; g_m[n.machine].owner = id; break;
            case R_DRILLER: n.machine = g_npcDrill; g_m[n.machine].driver = id; g_m[n.machine].owner = id; break;
            default: break;
        }
    }
}

// ------------------------------------------------------------------ NPC behaviour
glm::vec3 routeVia(glm::vec3 from, glm::vec3 to);
void walkTo(Person& p, glm::vec3 target, float speed) {
    glm::vec3 f = phys::characterFeet(p.ch);
    target = routeVia(f, target);
    glm::vec3 d(target.x - f.x, 0, target.z - f.z);
    float L = glm::length(d);
    if (L < 0.6f) { phys::moveCharacter(p.ch, glm::vec3(0), false, 0); return; }
    d /= L;
    phys::moveCharacter(p.ch, d * std::min(speed, L * 1.5f), false, 0);
    p.yaw = std::atan2(d.x, d.z);
}
bool arrived(const Person& p, glm::vec3 t, float r = 1.2f) { glm::vec3 f = phys::characterFeet(p.ch); return hdist(f, t) < r && std::fabs(f.y - t.y) < 2.2f; }

void npcDigger(Npc& n, int id, float dt) {
    // dig sites spread around the south-west floor
    if (n.p.plot < 0 || g_plots[n.p.plot].done) {
        if (!expandAllowed()) { n.task = "Tidying tools (no players online)"; walkTo(n.p, phys::characterFeet(n.p.ch), 0); return; }
        float ang = 257.f + n.site * 14.f + (float)(n.state * 7 % 12);
        glm::vec3 c = onGround(polar(ang, 22.f - (n.state % 3) * 1.5f));
        int ex = plotAt(c);
        n.p.plot = ex >= 0 && !g_plots[ex].done && (g_plots[ex].worker < 0 || g_plots[ex].worker == id) ? ex : createPlot(c, glm::radians(ang + 90.f));
        g_plots[n.p.plot].worker = id;
        n.state++;
    }
    Plot& pl = g_plots[n.p.plot];
    glm::vec3 stand = plotCell(pl, PLOT_N / 2, PLOT_N / 2);
    stand.y = pl.top - plotDepth(pl);
    if (!arrived(n.p, stand, 2.5f)) { walkTo(n.p, stand, 1.4f); n.task = "Walking to dig plot"; return; }
    walkTo(n.p, phys::characterFeet(n.p.ch), 0);
    if (!expandAllowed()) { n.task = "Waiting for a player to come online"; return; }
    n.p.taskT += dt;
    float cellTime = 5.5f / (1.f + 0.015f * npcLevel(n, S_HAND_DIG)) / workRate(id);
    pl.progress = n.p.taskT / cellTime;
    char b[96]; std::snprintf(b, sizeof b, "Hand digging lift %d/%d", pl.lift + 1, PLOT_LIFTS); n.task = b;
    if (n.p.taskT >= cellTime) {
        n.p.taskT = 0;
        float v = plotStep(pl, id);
        if (v > 0) npcAward(id, S_HAND_DIG, v * 8.f);
        else if (!pl.blocked.empty()) { pl.done = true; n.task = "Hit rock, moving on"; }
    }
}

void npcExcavator(Npc& n, int id, float dt) {
    Machine& m = g_m[n.machine];
    phys::driveTracked(m.phys, 0, 1, 1, 1);
    float rate = dt * 0.75f;
    float tSw = m.swing, tBo = m.boom, tSt = m.stick, tBu = m.bucket;
    auto moveJoints = [&](float bucketT) {
        m.swing = m.swing + std::clamp(wrapPi(tSw - m.swing), -0.6f * rate, 0.6f * rate);
        m.boom = approach(m.boom, tBo, 0.5f * rate);
        m.stick = approach(m.stick, tSt, 0.7f * rate);
        m.bucket = approach(m.bucket, bucketT, 1.2f * rate);
        return std::fabs(wrapPi(tSw - m.swing)) < 0.03f && std::fabs(tBo - m.boom) < 0.03f && std::fabs(tSt - m.stick) < 0.04f &&
               std::fabs(bucketT - m.bucket) < 0.05f;
    };
    n.t += dt;
    switch (n.state) {
        case 0: {   // find something diggable in reach
            glm::mat4 x = m.xform();
            glm::vec3 best(0); float bestH = -1e9f;
            for (float a = -1.2f; a <= 1.21f; a += 0.15f)
                for (float r = 5.5f; r <= 8.6f; r += 0.7f) {
                    glm::vec3 q = xf(x, {std::sin(a) * r, 0, std::cos(a) * r});
                    q = onGround(q);
                    uint8_t mt = T->materialAt(q - glm::vec3(0, 0.3f, 0));
                    bool soft = hardness(mt) == 1;
                    if (!soft) continue;
                    bool insitu = mt != M_RUBBLE;
                    if (insitu && !expandAllowed()) continue;   // offline: only clear existing piles
                    float score = q.y + (mt == M_RUBBLE ? 0.6f : 0.f) + frand() * 0.35f;   // operators don't pick the same spot twice
                    if (score > bestH) { bestH = score; best = q; }
                }
            if (bestH < -1e8f || best.y < m.pos().y - 1.2f) {
                n.task = expandAllowed() ? "Face is clean — waiting on drill & blast" : "Idle (no players online)";
                g_needBlast = expandAllowed();
                excSolve(m, xf(x, {0, 3.f, 6.f}), -1.6f, tSw, tBo, tSt);
                moveJoints(-1.6f);
                n.t = 0;
                if (n.t > 4.f) n.t = 0;
                return;
            }
            n.target = best; n.state = 1; n.t = 0;
            // every pass is its own bite: depth, crowd length, speed and a slight sideways drift of the stick
            n.bite = {0.35f + frand() * 0.45f, 1.1f + frand() * 1.1f, 2.5f + frand() * 1.4f, (frand() - 0.5f) * 0.9f};
            n.task = "Loading trucks";
            break;
        }
        case 1:   // position above the dig point, bucket open
            excSolve(m, n.target + glm::vec3(0, 1.4f, 0), 0.1f, tSw, tBo, tSt);
            if (moveJoints(0.1f) || n.t > 8.f) { n.state = 2; n.t = 0; }
            break;
        case 2: {  // crowd in and curl: the cut
            glm::vec3 toM = glm::normalize(glm::vec3(m.pos().x - n.target.x, 0, m.pos().z - n.target.z));
            glm::vec3 side(-toM.z, 0, toM.x);
            float k = std::min(n.t / n.bite.z, 1.f);
            float ke = k * k * (3.f - 2.f * k);                       // ease in/out like a hand on the levers
            float dip = n.bite.x * std::sin(std::min(k * 1.25f, 1.f) * 1.5708f) * (1.f - 0.35f * k);   // bucket dives, then rides up
            float curl = 0.1f - std::pow(k, 1.4f) * 1.9f;
            excSolve(m, n.target - glm::vec3(0, dip, 0) + toM * (ke * n.bite.y) + side * (ke * n.bite.w), curl, tSw, tBo, tSt);
            moveJoints(curl);
            excWork(m, id, dt, true);
            if (n.t > n.bite.z + 0.2f) { n.state = 3; n.t = 0; }
            break;
        }
        case 3: {  // lift clear and swing to the truck (or wait)
            int ti = -1;
            for (size_t i = 0; i < g_m.size(); ++i)
                if (g_m[i].kind == VK::Truck && hdist(g_m[i].pos(), g_bay) < 3.5f && std::fabs(phys::vehicleSpeedKmh(g_m[i].phys)) < 1.5f &&
                    g_m[i].payload < g_m[i].cap * 0.95f) ti = (int)i;
            glm::vec3 above = excTip(m) + glm::vec3(0, 2.f, 0);
            if (ti < 0) {
                excSolve(m, n.target + glm::vec3(0, 3.f, 0), -1.8f, tSw, tBo, tSt);
                moveJoints(-1.8f);
                n.task = "Waiting for a truck";
                break;
            }
            glm::vec3 bed = xf(g_m[ti].xform(), {0, 5.4f, -1.6f});
            excSolve(m, bed, -1.8f, tSw, tBo, tSt);
            (void)above;
            n.task = "Loading trucks";
            if (moveJoints(-1.8f) || n.t > 9.f) { n.state = 4; n.t = 0; }
            break;
        }
        case 4: {  // dump: only ever open the bucket over a truck bed (or, after a long wait, back over the face)
            bool overBed = truckBedAt(excTip(m)) >= 0;
            bool giveUp = n.t > 20.f;
            if (!overBed && !giveUp && m.fill > 0.01f) {
                // truck moved or the swing fell short: hold the load and re-aim at the bay truck
                n.state = 3;
                n.retry += dt;
                if (n.retry > 20.f) { n.state = 5; n.t = 0; n.retry = 0; }
                break;
            }
            moveJoints(0.35f);
            excWork(m, id, dt, false);
            if (m.fill <= 0.01f && n.t > 1.2f) { n.state = 0; n.t = 0; n.retry = 0; }
            break;
        }
        case 5:    // no truck could be loaded: swing back and tip the bucket onto the face it came from
            excSolve(m, n.target + glm::vec3(0, 2.5f, 0), -1.6f, tSw, tBo, tSt);
            if (moveJoints(-1.6f) || n.t > 8.f) {
                m.bucket = approach(m.bucket, 0.35f, dt * 1.2f);
                excWork(m, id, dt, false);
                if (m.fill <= 0.01f) { n.state = 0; n.t = 0; }
            }
            break;
    }
}

void npcDozer(Npc& n, int id, float dt) {
    Machine& m = g_m[n.machine];
    // grade the waste dump pad: passes back and forth across the tipped piles
    // passes along the apron between the ramp cut and the lot, never closer than 12 m to the haul road below it
    const auto& S = Terrain::site();
    float u = 13.f + (float)((n.state / 2) % 3) * 3.2f;
    glm::vec3 a = S.at(u, -42.f), b = S.at(u, -12.f);
    glm::vec3 tgt = (n.state & 1) ? a : b;
    tgt = onGround(tgt);
    float d = steerTo(m, tgt, 6.f, false);
    if (d < 3.f) n.state++;
    n.task = "Grading the yard apron";
    // blade at pad level
    glm::mat4 x = m.xform();
    glm::vec3 bl = xf(x, {0, 0, 3.6f});
    m.blade = g_padY - (x[3].y) + 0.05f;
    float spd = phys::vehicleSpeedKmh(m.phys);
    m.gradeCd -= dt;
    if (spd > 1.f && m.gradeCd <= 0) {
        m.gradeCd = 0.15f;
        auto e = T->flattenDisk(bl + glm::vec3(0, 0, 0), 1.7f, g_padY, 0.12f * workRate(id), 1);
        m.carry += e.removedM3;
        if (m.carry > 0.2f) {
            auto f = T->flattenDisk(bl, 1.7f, g_padY, 0.12f * workRate(id), 2, M_DIRT);
            m.carry -= f.addedM3;
        }
        if (m.carry > 5.f) { T->fillSphere(onGround(xf(x, {0, 0, 5.2f})), 1.3f, M_DIRT); m.carry -= 3.f; }
        npcAward(id, S_GRADING, (e.removedM3) * 1.2f);
    }
    (void)dt;
}

void npcDriller(Npc& n, int id, float dt) {
    Machine& m = g_m[n.machine];
    glm::vec3 park = onGround(polar(312.f, 24.f));
    n.t += dt;
    // pattern centred on the NPC excavator's face
    glm::mat4 ex = g_m[g_npcExc].xform();
    if (g_blastCountdown > 0 && g_blastOwner == id) {
        g_blastCountdown -= dt;
        n.task = "Blast clearance — siren sounding";
        steerTo(m, park, 6.f, true);
        if (g_blastCountdown <= 0) { fireShot(id); n.state = 0; g_blastCountdown = -1; }
        return;
    }
    if (n.state == 0) {
        if (!(g_needBlast && expandAllowed())) { steerTo(m, park, 6.f, true); n.task = expandAllowed() ? "Parked — standing by" : "Parked (no players online)"; return; }
        n.state = 1; n.target = glm::vec3(0); n.site = 0;
    }
    if (n.state == 1) {
        const glm::vec2 pat[6] = {{-3, 6.5f}, {0, 6.5f}, {3, 6.5f}, {-3, 9.5f}, {0, 9.5f}, {3, 9.5f}};
        if (n.site >= 6) { n.state = 2; n.t = 0; return; }
        glm::vec3 hp = onGround(xf(ex, {pat[n.site].x, 0, pat[n.site].y}));
        // drive so the mast (front) sits over the hole
        glm::vec3 mast = xf(m.xform(), {-0.3f, 0, 3.4f});
        if (hdist(mast, hp) > 1.0f && m.drillT < 0) {
            glm::vec3 aim = hp - glm::normalize(glm::vec3(hp.x - m.pos().x, 0, hp.z - m.pos().z)) * 3.4f;
            steerTo(m, aim, 4.f, true);
            n.task = "Tramming to the next hole";
            if (n.t > 25.f) { n.site++; n.t = 0; }
            return;
        }
        phys::driveTracked(m.phys, 0, 1, 1, 1);
        if (m.drillT < 0) { m.drillT = 0; m.drillDur = 14.f / workRate(id) / (1.f + npcLevel(n, S_DRILLING) * 0.02f); }
        m.drillT += dt;
        char b[64]; std::snprintf(b, sizeof b, "Drilling hole %d/6", n.site + 1); n.task = b;
        if (m.drillT >= m.drillDur) {
            g_holes.push_back({mast, 6.f, true, id});
            npcAward(id, S_DRILLING, 30);
            npcAward(id, S_BLASTING, 10);
            m.drillT = -1; n.site++; n.t = 0;
        }
    } else if (n.state == 2) {
        steerTo(m, park, 6.f, true);
        n.task = "Clearing the blast zone";
        if (hdist(m.pos(), park) < 4.f || n.t > 30.f) {
            g_blastCountdown = 10.f; g_blastOwner = id;
            g_prog.toast(n.name + " is firing a shot on the pit floor in 10 s — clear the area!", "warn");
            n.state = 3;
        }
    }
}

void npcRoads(Npc& n, int id, float dt) {
    // patrol the ramp, fix ruts and bumps back to the as-built road level
    if (g_loop.empty()) return;
    int N = (int)g_loop.size();
    int i = n.site % N;
    if (!g_loopRoad[i]) { n.site = (n.site + 1) % N; return; }
    glm::vec3 w = g_loop[i];
    float gh = T->groundHeight(w.x, w.z, w.y + 5.f);
    float dev = gh - g_loopY[i];
    // walk the shoulder, not the lane: outer edge of the up lane, inner edge of the down lane
    glm::vec2 pc = Terrain::pitCentre();
    glm::vec3 out = glm::normalize(glm::vec3(w.x - pc.x, 0, w.z - pc.y));
    glm::vec3 shoulder = onGround(w + out * (i < g_dumpIdx ? 2.5f : -2.5f));
    if (!arrived(n.p, shoulder, 1.5f)) { walkTo(n.p, shoulder, 1.5f); n.task = "Inspecting the haul road"; return; }
    walkTo(n.p, phys::characterFeet(n.p.ch), 0);
    if (std::fabs(dev) > 0.12f) {
        n.t += dt;
        n.task = dev < 0 ? "Filling a rut with gravel" : "Cutting a bump";
        if (n.t > 3.f / workRate(id) * 0.5f) {
            n.t = 0;
            auto e = T->flattenDisk(w, 1.4f, g_loopY[i], 0.25f, 0, M_GRAVEL);
            npcAward(id, S_ROADS, (e.addedM3 + e.removedM3) * 10.f + 2.f);
        }
        return;
    }
    n.site = (n.site + 1) % N;
}

void npcPit(Npc& n, int id, float dt) {
    // clean up spillage on the pit floor (missed bucket dumps)
    for (auto it = g_spills.begin(); it != g_spills.end(); ++it)
        if (it->pos.y < Terrain::pitFloorY() + 3.f || true) {
            glm::vec3 s = it->pos;
            if (!arrived(n.p, s, 1.8f)) { walkTo(n.p, s, 1.5f); n.task = "Cleaning up spillage"; return; }
            walkTo(n.p, phys::characterFeet(n.p.ch), 0);
            n.t += dt;
            n.task = "Shovelling spillage";
            if (n.t > 2.f / workRate(id) * 0.5f) {
                n.t = 0;
                float floorY = T->groundHeight(s.x + 3.f, s.z + 3.f, s.y + 4.f);
                auto e = T->flattenDisk(s, 1.3f, std::min(floorY, s.y), 0.2f, 1);
                // shovelled onto the rehandle heap beside the loading bay: the crew excavator loads it out with the next truck
                if (e.removedM3 > 0.01f) safePile(onGround(polar(200.f, 21.f)), e.removedM3, it->mat, (uint32_t)(frand() * 1e9f), 34.f);
                it->vol -= e.removedM3 + 0.1f;
                npcAward(id, S_HAND_DIG, e.removedM3 * 8.f);
                if (it->vol <= 0) g_spills.erase(it);
            }
            return;
        }
    glm::vec3 home = onGround(polar(195.f, 18.f));
    walkTo(n.p, home, 1.2f);
    n.task = "Spotting at the loading bay";
}

void updateNpcs(float dt) {
    for (size_t i = 0; i < g_npc.size(); ++i) {
        Npc& n = g_npc[i];
        int id = (int)i + 1;
        switch (n.role) {
            case R_DIGGER: npcDigger(n, id, dt); break;
            case R_DRIVER: if (g_noAi) { phys::driveWheeled(g_m[n.machine].phys, 0, 0, 1, 1); break; } truckAI(g_m[n.machine], id, dt); n.task = g_m[n.machine].payload > 1 ? "Hauling to the stockpile yard" : "Returning to the loading bay"; break;
            case R_EXCAVATOR: npcExcavator(n, id, dt); break;
            case R_DOZER: npcDozer(n, id, dt); break;
            case R_DRILLER: npcDriller(n, id, dt); break;
            case R_ROADS: npcRoads(n, id, dt); break;
            case R_PIT: npcPit(n, id, dt); break;
        }
        // operators ride inside their machines
        if (n.machine >= 0) phys::teleportCharacter(n.p.ch, glm::vec3(g_m[n.machine].xform()[3]) + glm::vec3(0, 40.f, 0));
    }
}

// ------------------------------------------------------------------ player
int nearestMachine(glm::vec3 p, float maxD) {
    int best = -1; float bd = maxD;
    for (size_t i = 0; i < g_m.size(); ++i) { float d = hdist(g_m[i].pos(), p); if (d < bd) { bd = d; best = (int)i; } }
    return best;
}
const char* gateName(VK k) {
    switch (k) {
        case VK::Excavator: return "excavator";
        case VK::Loader: return "wheel_loader";
        case VK::Dozer: return "bulldozer";
        case VK::Drill: return "drill_rig";
        default: return "haul_truck";
    }
}

void exitMachine() {
    Machine& m = g_m[g_player.vehicle];
    m.driver = -1;
    glm::vec3 out = onGround(xf(m.xform(), {3.4f, 0, 0}));
    phys::teleportCharacter(g_player.ch, out + glm::vec3(0, 0.2f, 0));
    bool inLot = m.stall >= 0 && hdist(m.pos(), g_stalls[m.stall].pos) < 40.f && std::fabs(m.pos().y - Terrain::site().padY) < 2.f;
    if (m.kind == VK::Truck && !inLot) { m.autopilot = true; m.wp = nearestLoop(m.pos()); }
    else if (m.kind == VK::Truck) { m.autopilot = false; phys::driveWheeled(m.phys, 0, 0, 1, 1); }
    else if (m.kind == VK::Loader) phys::driveWheeled(m.phys, 0, 0, 1, 1);
    else phys::driveTracked(m.phys, 0, 1, 1, 1);
    g_player.vehicle = -1;
}

void netFixture(int kind, glm::vec3 p, float yaw);
void netFixtureLines(std::ostringstream& o);
#include "game_net.inl"
}  // namespace
void goalTo(int act, glm::vec3 pos, glm::vec3 target, int arg = -1);
namespace {
bool g_atDig = false;
#include "game_haul.inl"
#include "game_tunnel.inl"
#include "game_plant.inl"
void netFixture(int kind, glm::vec3 p, float yaw) { addFixture(kind, p, yaw, false); }
void netFixtureLines(std::ostringstream& o) { for (auto& l : g_fixOut) o << l << '\n'; g_fixOut.clear(); }

// ------------------------------------------------------------------ core samples (Surveying)
// The worker drives a hand core barrel at a spot and logs what lies below, down to 36 m: every layer with its depth
// from the surface. The log reads the ground as it is now, so dug-out ground and tunnels show as voids.
float g_coreT = -1.f;
glm::vec3 g_coreAt{0};
struct CoreLog { glm::vec3 at; std::vector<glm::vec3> layers; };   // (from m, to m, material; 255 = void)
std::vector<CoreLog> g_cores;
#define kCoreDepth (g_tune.coreDepth)
#define kCoreTime (g_tune.coreTime)
void finishCore() {
    glm::vec3 p = g_coreAt;
    float top = T->groundHeight(p.x, p.z, p.y + 3.f);
    CoreLog log; log.at = glm::vec3(p.x, top, p.z);
    int cur = -1; float from = 0;
    for (float d = 0.25f; d < kCoreDepth; d += 0.5f) {
        glm::vec3 q(p.x, top - d, p.z);
        if (q.y < T->origin.y + 0.6f) break;
        int m = T->sdfAt(q) < 0 ? T->materialAt(q) : 255;
        if (m != cur) { if (cur >= 0) log.layers.push_back({from, d - 0.25f, (float)cur}); cur = m; from = std::max(0.f, d - 0.25f); }
    }
    if (cur >= 0) log.layers.push_back({from, std::min(kCoreDepth, top - T->origin.y), (float)cur});
    bool ore = false, marble = false; float oreAt = 0, marbleAt = 0;
    for (auto& l : log.layers) {
        if ((int)l.z == M_ORE && !ore) { ore = true; oreAt = l.x; }
        if ((int)l.z == M_MARBLE && !marble) { marble = true; marbleAt = l.x; }
    }
    std::ostringstream o;
    char b[96]; std::snprintf(b, sizeof b, "{\"t\":\"core\",\"x\":%.1f,\"z\":%.1f,\"top\":%.1f,\"l\":[", p.x, p.z, top);
    o << b;
    for (size_t i = 0; i < log.layers.size(); ++i) {
        auto& l = log.layers[i];
        std::snprintf(b, sizeof b, "%s[%.1f,%.1f,%d]", i ? "," : "", l.x, l.y, (int)l.z);
        o << b;
    }
    o << "]}";
    g_prog.events.push_back(o.str());
    g_cores.push_back(std::move(log));
    if (g_cores.size() > 40) g_cores.erase(g_cores.begin());
    g_prog.award(S_SURVEYING, xs(X_CORE), Src::Manual, "core sample logged");
    if (ore) { g_prog.award(S_SURVEYING, xs(X_CORE_ORE), Src::Manual, "copper ore found"); g_prog.toast("Copper ore " + std::to_string((int)oreAt) + " m down! Mark it and dig or tunnel to it.", "goal"); }
    else if (marble) { g_prog.award(S_SURVEYING, xs(X_CORE_MARBLE), Src::Manual, "marble found"); g_prog.toast("Marble " + std::to_string((int)marbleAt) + " m down.", "goal"); }
}

void startDig(glm::vec3 spot, float yaw) {
    int ex = plotResumeAt(spot);   // any other spot starts a new plot right there, overlapping older ones, so a dig can grow any shape
    if (ex >= 0 && g_plots[ex].worker >= 0 && g_plots[ex].worker != PLAYER) { g_prog.toast("Someone is already digging there", "info"); return; }
    g_player.plot = ex >= 0 ? ex : createPlotAt(spot, yaw);
    g_plots[g_player.plot].worker = PLAYER;
    g_player.taskT = 0;
}
void stopDig() {
    if (g_player.plot >= 0) g_plots[g_player.plot].worker = -1;
    g_player.plot = -1;
}

void playerOnFoot(float dt, Camera* camForAim) {
    (void)camForAim;
    glm::vec3 f(-std::sin(g_camYaw), 0, -std::cos(g_camYaw)), r(std::cos(g_camYaw), 0, -std::sin(g_camYaw));
    glm::vec3 mv(0);
    if (input::down('W')) mv += f;
    if (input::down('S')) mv -= f;
    if (input::down('D')) mv += r;
    if (input::down('A')) mv -= r;
    bool keyMove = glm::length(mv) > 0;
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    float speed = input::down(input::SHIFT) ? 5.5f : 2.2f;
    bool atDig = false;
    g_dig.on = false; g_dig.tunnel = false;
    glm::vec3 digCell(0);
    if (keyMove) {
        mv = glm::normalize(mv); g_player.yaw = std::atan2(mv.x, mv.z);
        g_goal.act = A_NONE; g_trip.stage = T_NONE; g_coreT = -1.f;
        if (g_player.plot >= 0) { stopDig(); g_prog.toast("Stopped digging", "info"); }
        if (g_tunWork) { stopTunnel(); g_prog.toast("Stepped away from the face", "info"); }
    } else if (g_goal.act != A_NONE) {
        float reach = g_goal.act == A_OPERATE ? 3.4f : (g_goal.act == A_KIOSK_OUT || g_goal.act == A_KIOSK_RETURN) ? 3.f : 0.3f;
        glm::vec3 gp = routeVia(feet, g_goal.pos);
        bool via = hdist(gp, g_goal.pos) > 0.01f;
        glm::vec3 d(gp.x - feet.x, 0, gp.z - feet.z);
        float L = glm::length(d);
        if (L > reach || via) {
            d /= L; mv = d; g_player.yaw = std::atan2(d.x, d.z);
            if (L > 14.f) speed = 4.5f;
            speed = std::min(speed, L * 2.5f + 0.5f);
            g_goal.stuckT += dt;
            if (g_goal.stuckT > 1.5f) {
                if (hdist(feet, g_goal.lastFeet) < 0.25f) { g_prog.toast("Can't get any closer from here", "warn"); g_goal.act = A_NONE; mv = glm::vec3(0); }
                g_goal.stuckT = 0; g_goal.lastFeet = feet;
            }
        } else {
            int act = g_goal.act;
            g_goal.act = A_NONE;
            if (act == A_DIG) { g_player.yaw = std::atan2(g_goal.face.x, g_goal.face.z); startDig(g_goal.target, g_player.yaw); }
            else if (act == A_OPERATE) g_operateReq = g_goal.arg;
            else if (act == A_KIOSK_OUT) g_kioskVirt = 'E';
            else if (act == A_KIOSK_RETURN) g_kioskVirt = 'R';
            else if (act == A_CORE) { g_coreT = 0; g_coreAt = g_goal.target; glm::vec3 t(g_coreAt.x - feet.x, 0, g_coreAt.z - feet.z); if (glm::length(t) > 0.05f) g_player.yaw = std::atan2(t.x, t.z); }
        }
    } else if (g_tunWork && g_tun >= 0 && g_tun < (int)g_drives.size()) {
        g_tunPrompt.clear();
        tunnelOnFoot(dt, feet, mv, speed, atDig);
    } else if (g_player.plot >= 0) {
        // stand right behind the cell being dug, facing it, so the shovel works exactly in front of the worker
        Plot& pl = g_plots[g_player.plot];
        int ci = PLOT_N / 2, cj = 0;
        plotFind(pl, ci, cj);
        glm::vec3 fwP(std::sin(pl.yaw), 0, std::cos(pl.yaw));
        digCell = plotCell(pl, ci, cj);
        glm::vec3 stand = digCell - fwP * 1.05f;
        g_dig.on = true; g_dig.stand = onGround(stand); g_dig.fwd = fwP; g_dig.side = glm::vec3(fwP.z, 0, -fwP.x);
        glm::vec3 d(stand.x - feet.x, 0, stand.z - feet.z);
        float L = glm::length(d);
        if (L > 0.3f) { d /= L; mv = d; speed = std::min(2.2f, L * 2.5f + 0.4f); g_player.yaw = std::atan2(d.x, d.z); }
        else { atDig = true; glm::vec3 toCell(digCell.x - feet.x, 0, digCell.z - feet.z); if (glm::length(toCell) > 0.05f) g_player.yaw = std::atan2(toCell.x, toCell.z); }
    }
    if (g_coreT >= 0.f) {
        g_coreT += dt;
        if (g_coreT >= kCoreTime) { g_coreT = -1.f; finishCore(); }
    }
    bool moving = glm::length(mv) > 0;
    phys::moveCharacter(g_player.ch, mv * speed, input::pressed(input::SPACE), dt);
    g_player.anim += glm::length(glm::vec2(phys::characterVelocity(g_player.ch).x, phys::characterVelocity(g_player.ch).z)) * dt;

    int mi = nearestMachine(feet, 6.5f);
    g_prompt.clear();
    if (mi < 0 && kioskInteract(feet)) { g_kioskVirt = 0; return; }
    g_kioskVirt = 0;
    int req = g_operateReq; g_operateReq = -1;
    if (req >= 0 && req < (int)g_m.size() && hdist(g_m[req].pos(), feet) < 6.5f) mi = req;
    if (mi >= 0) {
        Machine& m = g_m[mi];
        std::string why;
        if (m.netDriver >= 0) g_prompt = m.name + " — driven by " + g_accts[m.netDriver].name;
        else if (m.acct > 0) g_prompt = m.name + " — owned by " + g_accts[m.acct].name + (g_accts[m.acct].online ? "" : " (offline)") + ". Only its owner can drive it.";
        else if (m.driver > 0) g_prompt = m.name + " — operated by " + g_npc[m.driver - 1].name;
        else if (!g_prog.gate(gateName(m.kind), &why)) g_prompt = m.name + " locked: " + why;
        else {
            g_prompt = "[E] Operate " + m.name;
            if (input::pressed('E') || req == mi) {
                stopDig();
                g_player.vehicle = mi; m.driver = PLAYER; m.autopilot = false;
                if (m.acct == -1) { m.acct = 0; netEvent("claim", mi); }
                g_camDist = m.kind == VK::Truck ? 15.f : 12.f;
                return;
            }
        }
        if (req == mi) g_prog.toast(g_prompt, "warn");
    }
    if (input::pressed('F') && g_tunWork) { stopTunnel(); g_prog.toast("Stopped tunnelling", "info"); }
    else if (input::pressed('F')) {
        if (g_player.plot >= 0) { stopDig(); g_prog.toast("Stopped digging", "info"); }
        else { glm::vec3 fw(std::sin(g_player.yaw), 0, std::cos(g_player.yaw)); digAt(feet + fw * 1.05f, fw); }
    }
    int pi = g_player.plot;
    if (pi >= 0) {
        Plot& pl = g_plots[pi];
        bool room = !Terrain::kOpenLand || canStow(kStrokeSlice * 1.25f);
        if (atDig && !room && !g_barrows.empty() && g_barrows[0].carrier == -1 && !barrowAtDig(0) && !barrowFull(g_barrows[0].load)
            && g_trip.stage == T_NONE && !g_prog.gate("skid_loader")) {
            digAt(digCell, g_dig.fwd);
            g_prog.toast("Fetching your wheelbarrow for the new dig", "info");
            return;
        }
        if (atDig && !room) {
            pl.progress = 0;
            g_prompt = barrowFull(g_barrows[0].load) ? "Wheelbarrow full — [H] wheel it to the deposit" + std::string(g_helpers.empty() ? "" : " or wait for a helper's barrow")
                                                             : "Nothing to shovel into — bring your wheelbarrow over (right-click it → Push wheelbarrow)";
        } else if (atDig) {
            float cellTime = (Terrain::kOpenLand ? 5.f * kStrokeSlice / LIFT : 5.f) / g_prog.currentTool().speed / g_tune.handSpeed / (1.f + g_tune.levelBonus * g_prog.level(S_HAND_DIG));
            g_player.taskT += dt;
            g_prog.count(C_IDLE_SECONDS, dt);
            pl.progress = std::fmod(g_player.taskT, cellTime) / cellTime;
            if (g_player.taskT >= cellTime) {
                g_player.taskT = 0;
                float v = plotStep(pl, PLAYER);
                if (v > 0) { g_prog.award(S_HAND_DIG, v * xs(X_HAND_DIG), Src::Manual); g_prog.count(C_HAND_M3, v); }
                else if (v < 0) { stopDig(); if (!pl.blocked.empty()) g_prog.toast(pl.blocked, "warn"); }
            }
            char b[160];
            std::snprintf(b, sizeof b, "Hand digging — lift %d/%d (%.1f m deep)%s  [F] stop", std::min(pl.lift + 1, PLOT_LIFTS), PLOT_LIFTS, plotDepth(pl),
                          Terrain::kOpenLand ? haulStatus().c_str() : "");
            g_prompt = b;
        } else g_prompt = "Stepping up to the dig";
    } else if (g_tunWork) g_prompt = g_tunPrompt;
    else if (g_prompt.empty() && !moving) g_prompt = "[F] Dig in front · Click to walk · Right-click for actions";
    g_atDig = atDig;
    if (Terrain::kOpenLand && input::pressed('H')) startHaulTrip(glm::vec3(0), false);
    // blasting
    for (auto& h : g_holes) {
        if (h.owner != PLAYER || h.charged || hdist(h.pos, feet) > 3.f) continue;
        std::string why;
        if (!g_prog.gate("blasting", &why)) { g_prompt = "Blast hole — " + why; break; }
        g_prompt = "[B] Charge blast hole";
        if (input::pressed('B')) { h.charged = true; g_prog.award(S_BLASTING, xs(X_HOLE_CHARGED), Src::Manual, "hole charged"); }
        break;
    }
    if (input::pressed('X')) {
        bool any = false; float nearest = 1e9f;
        for (auto& h : g_holes) if (h.owner == PLAYER && h.charged) { any = true; nearest = std::min(nearest, hdist(h.pos, feet)); }
        if (!any) g_prog.toast("No charged holes to fire", "info");
        else if (nearest < 40.f) g_prog.toast("Too close! Get 40 m clear of the shot before firing.", "warn");
        else { g_prog.award(S_SAFETY, xs(X_BLAST_CLEAR), Src::Manual, "blast clearance"); fireShot(PLAYER); }
    }
    for (int k = 0; k < (int)kTools.size(); ++k)
        if (input::pressed('1' + k)) {
            if (g_prog.level(kTools[k].skill) >= kTools[k].level) { g_prog.tool = k; g_prog.toast(std::string("Equipped ") + kTools[k].name, "info"); }
            else g_prog.toast(std::string(kTools[k].name) + " needs " + kSkills[kTools[k].skill].name + " " + std::to_string(kTools[k].level), "warn");
        }
}

void playerDrive(float dt) {
    Machine& m = g_m[g_player.vehicle];
    float fwd = (input::down('W') ? 1.f : 0.f) - (input::down('S') ? 1.f : 0.f);
    float steer = (input::down('D') ? 1.f : 0.f) - (input::down('A') ? 1.f : 0.f);
    float brake = input::down(input::SPACE) ? 1.f : 0.f;
    if (input::pressed('E')) { exitMachine(); return; }
    if (input::pressed('Z')) { glm::vec3 p = m.pos(); phys::resetVehicle(m.phys, onGround(p), std::atan2(m.xform()[2].x, m.xform()[2].z)); }
    char b[256];
    if (m.kind == VK::Truck || m.kind == VK::Loader) {
        float v = phys::vehicleSpeedKmh(m.phys);
        // automatic box: pressing S while stopped selects reverse
        phys::driveWheeled(m.phys, fwd, steer, brake, fwd == 0 && std::fabs(v) < 1.f ? 1.f : 0.f);
    } else {
        float left = 1, right = 1;
        if (steer != 0 && fwd == 0) { fwd = 1; left = steer; right = -steer; }
        else if (steer != 0) { left = 1.f + steer * 0.6f; right = 1.f - steer * 0.6f; }
        phys::driveTracked(m.phys, fwd * 0.9f, std::clamp(left, -1.f, 1.f), std::clamp(right, -1.f, 1.f), brake + (fwd == 0 && steer == 0 ? 1.f : 0.f));
    }
    switch (m.kind) {
        case VK::Truck: {
            bool atDump = hdist(m.pos(), Terrain::site().yardC) < 32.f;
            std::snprintf(b, sizeof b, "%s  payload %.1f/%.0f m³%s",
                          m.name.c_str(), m.payload, m.cap, atDump ? "  ·  IN STOCKPILE YARD — stop and tip" : "");
            g_prompt = b;
            if (input::pressed('P')) { exitMachine(); return; }
            if (input::pressed('G') && m.payload > 0.5f && std::fabs(phys::vehicleSpeedKmh(m.phys)) < 3.f) {
                glm::vec3 rear = xf(m.xform(), {0, 0, -7.5f});
                float vol = m.payload;
                uint8_t pm = m.loadMat == M_TOPSOIL ? M_TOPSOIL : spoilMat(m.loadMat);
                safePile(onGround(rear), vol * 0.85f, pm, (uint32_t)(frand() * 1e9f));
                safePile(onGround(rear + glm::vec3(frand(-1.8f, 1.8f), 0, frand(-1.8f, 1.8f))), vol * 0.3f, pm, (uint32_t)(frand() * 1e9f), 32.f);
                if (atDump) { g_bays[bayFor(m.loadMat)].m3 += vol; deliverLoad(m.loadMat, vol); }
                g_prog.award(S_HAULING, vol * (atDump ? xs(X_TIP_DUMP) : xs(X_TIP_OFFSITE)), Src::Manual, atDump ? "manual haul" : "off-site tip");
                if (atDump) { g_prog.count(C_LOADS_MANUAL, 1); g_prog.count(C_HAUL_M3, vol); }
                else g_prog.toast("Tipped outside the dump: only 30% Hauling XP", "warn");
                m.payload = 0; phys::setVehiclePayload(m.phys, 0);
            }
            break;
        }
        case VK::Excavator: {
            float r = dt;
            float sw = (input::down('L') ? 1.f : 0.f) - (input::down('J') ? 1.f : 0.f);
            float bo = (input::down('I') || input::down(input::UP) ? 1.f : 0.f) - (input::down('K') || input::down(input::DOWN) ? 1.f : 0.f);
            float st = (input::down('O') ? 1.f : 0.f) - (input::down('U') ? 1.f : 0.f);
            float bu = (input::down('H') ? 1.f : 0.f) - (input::down('Y') ? 1.f : 0.f);
            float skill = 1.f + g_prog.level(S_EXCAVATION) * g_tune.excSkill;
            m.swing = wrapPi(m.swing - sw * 0.75f * r * skill);
            m.boom = std::clamp(m.boom + bo * 0.45f * r * skill, -0.7f, 1.15f);
            m.stick = std::clamp(m.stick + st * 0.7f * r * skill, -2.7f, -0.25f);
            m.bucket = std::clamp(m.bucket + bu * 1.1f * r * skill, -2.4f, 0.6f);
            excWork(m, PLAYER, dt, bu < 0 || st < 0);
            std::snprintf(b, sizeof b, "Excavator  bucket %.1f/%.1f m³",
                          m.fill, m.bucketCap);
            if (g_prompt.empty() || g_prompt[0] == 'E' || g_prompt[0] == '[') g_prompt = b;
            break;
        }
        case VK::Dozer: {
            std::string why;
            if (input::down('R')) m.blade = std::min(m.blade + dt * 0.5f, 1.0f);
            if (input::down('F')) m.blade = std::max(m.blade - dt * 0.5f, -0.4f);
            glm::mat4 x = m.xform();
            glm::vec3 bl = xf(x, {0, m.blade, 3.6f});
            bool laser = g_prog.gate("laser_level");
            if (input::pressed('T') && laser) { m.laserRef = bl.y; g_prog.toast("Laser grade set", "info"); }
            float spd = phys::vehicleSpeedKmh(m.phys);
            m.gradeCd -= dt;
            if (std::fabs(spd) > 0.8f && m.gradeCd <= 0) {
                m.gradeCd = 0.1f;
                float target = std::isnan(m.laserRef) ? bl.y : bl.y * 0.3f + m.laserRef * 0.7f;
                auto e = T->flattenDisk(bl, 1.75f, target, 0.14f, 1);
                m.carry += e.removedM3;
                float moved = e.removedM3;
                if (m.carry > 0.1f) { auto f = T->flattenDisk(bl, 1.75f, target, 0.14f, 2, M_DIRT); m.carry -= f.addedM3; moved += f.addedM3; }
                if (m.carry > 6.f) { T->fillSphere(onGround(xf(x, {0, 0, 5.4f})), 1.3f, M_DIRT); m.carry -= 3.f; }
                if (moved > 0) { g_prog.award(S_GRADING, moved * xs(X_GRADE), Src::Manual); g_prog.count(C_GRADE_M3, moved); }
            }
            float gh = T->groundHeight(bl.x, bl.z, bl.y + 4.f);
            std::snprintf(b, sizeof b, "Dozer  blade %+.2f m vs ground%s  carrying %.1f m³%s",
                          bl.y - gh, std::isnan(m.laserRef) ? "" : (std::string("  grade ") + (bl.y - m.laserRef >= 0 ? "+" : "") + std::to_string(bl.y - m.laserRef).substr(0, 5)).c_str(),
                          m.carry, laser ? "" : "  ·  laser grade unlocks at Grading 15");
            g_prompt = b;
            break;
        }
        case VK::Loader: {
            if (input::down('R')) m.lift = std::min(m.lift + dt * 0.6f, 4.2f);
            if (input::down('F')) m.lift = std::max(m.lift - dt * 0.6f, -0.1f);
            glm::mat4 x = m.xform();
            glm::vec3 bk = xf(x, {0, m.lift + 0.4f, 4.4f});
            m.digCd -= dt;
            if (m.lift < 0.7f && phys::vehicleSpeedKmh(m.phys) > 0.5f && m.payload < m.cap && m.digCd <= 0 && T->sdfAt(bk) < 0.3f) {
                m.digCd = 0.12f;
                uint8_t mat = T->materialAt(bk - glm::vec3(0, 0.3f, 0));
                if (hardness(mat) == 1) {
                    auto e = T->digSphere(bk, 0.75f);
                    float got = std::min(e.removedM3, m.cap * 1.1f - m.payload);
                    m.payload += got; m.loadMat = e.dominantMat;
                    g_prog.award(S_LOADING, got * xs(X_LOADER_BUCKET), Src::Manual); g_prog.count(C_LOADER_M3, got);
                } else g_prompt = "Too hard for the loader — blast it first";
            }
            if (input::pressed('G') && m.payload > 0) {
                int ti = truckBedAt(xf(x, {0, m.lift + 1.0f, 5.0f}));
                if (ti >= 0 && m.lift > 2.8f) { loadTruck(ti, m.payload, m.loadMat); g_prog.award(S_LOADING, m.payload * xs(X_LOADER_TRUCK), Src::Manual, "truck loaded"); }
                else spillAt(xf(x, {0, 0, 5.2f}), m.payload, m.loadMat);
                m.payload = 0;
            }
            std::snprintf(b, sizeof b, "Wheel loader  bucket height %.1f m  load %.1f/%.0f m³", m.lift, m.payload, m.cap);
            g_prompt = b;
            break;
        }
        case VK::Drill: {
            glm::vec3 mast = xf(m.xform(), {-0.3f, 0, 3.4f});
            if (m.drillT >= 0) {
                phys::driveTracked(m.phys, 0, 1, 1, 1);
                m.drillT += dt;
                std::snprintf(b, sizeof b, "Drilling… %.0f%%", 100.f * m.drillT / m.drillDur);
                if (m.drillT >= m.drillDur) {
                    g_holes.push_back({onGround(mast), 6.f, false, PLAYER});
                    g_prog.award(S_DRILLING, xs(X_DRILL_HOLE), Src::Manual, "blast hole"); g_prog.count(C_HOLES, 1);
                    m.drillT = -1;
                }
            } else {
                int mine = 0; for (auto& h : g_holes) mine += h.owner == PLAYER;
                std::snprintf(b, sizeof b, "Drill rig  %d holes in your pattern  ·  charge them on foot, fire from 40 m clear", mine);
                if (input::pressed('F')) {
                    bool clash = false; for (auto& h : g_holes) clash |= hdist(h.pos, mast) < 2.5f;
                    if (clash) g_prog.toast("Too close to another hole (keep 2.5 m burden/spacing)", "warn");
                    else { m.drillT = 0; m.drillDur = g_tune.drillTime / (1.f + g_prog.level(S_DRILLING) * 0.02f); }
                }
            }
            g_prompt = b;
            break;
        }
    }
}

std::string escj(const std::string& s) {
    std::string o;
    for (char c : s) { if (c == '"' || c == '\\') o += '\\'; o += c; }
    return o;
}
std::string jsonStr(const std::string& s) { return "\"" + escj(s) + "\""; }
}  // namespace

// ================================================================== public
void init(Terrain* t, Renderer* r) {
    T = t; R = r;
    Terrain::onEdit = [](glm::vec3 lo, glm::vec3 hi) { imprint::clear({lo.x, lo.z}, {hi.x, hi.z}, !g_remoteEdit); cover::update(*T, lo, hi); };
    loadTuningFromPage();
    R->setWorld(g_tune.sunStrength, g_tune.fog, g_tune.sunTint);
    g_prog.init();
    g_net = EM_ASM_INT({ return Module.qNet ? 1 : 0; }) != 0;
    if (Terrain::kOpenLand) {
        const auto& S = Terrain::site();
        addMachine(VK::Excavator, "Excavator", S.at(30.f, -12.f), 0);
        g_playerTruck = addMachine(VK::Truck, "Haul truck 1", S.at(30.f, -26.f), 0);
        addMachine(VK::Loader, "Wheel loader", S.at(30.f, -40.f), 0);
        addMachine(VK::Dozer, "Dozer", S.at(55.f, -12.f), 0);
        addMachine(VK::Drill, "Drill rig", S.at(55.f, -26.f), 0);
        g_player.ch = phys::createCharacter(onGround(S.at(33.f, 13.f)) + glm::vec3(0, 0.2f, 0));
        g_player.yaw = 0;
        g_camYaw = glm::radians(200.f);
        return;
    }
    // player machines around the north-east floor, NPC fleet at the loading face
    float ang1 = 225.f;   // muck pile 1 direction
    g_npcExc = addMachine(VK::Excavator, "Excavator (crew)", polar(ang1, 17.3f), 90.f - ang1, 1);
    g_m[g_npcExc].swing = 0;
    g_npcTruck[0] = addMachine(VK::Truck, "Haul truck 2", polar(240.f, 12.f), -240.f, 1);
    g_npcTruck[1] = addMachine(VK::Truck, "Haul truck 3", polar(300.f, 12.f), -300.f, 1);
    g_npcDozer = addMachine(VK::Dozer, "Dozer (crew)", polar(280.f, 4.f), 0, 1);
    g_npcDrill = addMachine(VK::Drill, "Drill rig (crew)", polar(312.f, 24.f), 90.f - 312.f, 1);
    addMachine(VK::Excavator, "Excavator", polar(20.f, 17.3f), 90.f - 20.f);        // at the toe of muck pile 2, clear of the ring road
    g_playerTruck = addMachine(VK::Truck, "Haul truck 1", polar(346.f, 22.f), glm::degrees(std::atan2(-std::cos(glm::radians(346.f)), -std::sin(glm::radians(346.f)))));   // nose to the pit centre: open floor ahead
    addMachine(VK::Loader, "Wheel loader", polar(50.f, 20.f), 180.f - 50.f);
    addMachine(VK::Dozer, "Dozer", polar(80.f, 20.f), 180.f - 80.f);
    addMachine(VK::Drill, "Drill rig", polar(329.f, 23.f), 180.f - 329.f);
    g_player.ch = phys::createCharacter(onGround(polar(35.f, 21.f)) + glm::vec3(0, 0.2f, 0));
    // sanity: report machines whose footprints overlap at spawn (overlap = physics explosion)
    for (size_t i = 0; i < g_m.size(); ++i)
        for (size_t j = i + 1; j < g_m.size(); ++j)
            if (hdist(g_m[i].pos(), g_m[j].pos()) < 6.5f) std::printf("WARNING spawn overlap: %s / %s (%.1f m)\n", g_m[i].name.c_str(), g_m[j].name.c_str(), hdist(g_m[i].pos(), g_m[j].pos()));
    g_player.yaw = 0;
    g_camYaw = glm::radians(200.f);
    spawnCrew();
}

static bool g_started = false;
void qc_net_apply_text(const std::string& all);
static double g_simT = 0; static long g_simFrames = 0;
std::string mapInfoJson();
void mapTick();

void animatePeople(float dt);
void update(float dt, float time) {
    (void)time; g_simT += dt; ++g_simFrames;
    if (!phys::terrainSynced()) return;
    mapTick();
    if (!g_started) {
        g_started = true;
        if (EM_ASM_INT({ return location.search.indexOf('trace') >= 0; })) phys::traceContacts(60);
        if (Terrain::kOpenLand) { buildSite(); goto openPark; }
        buildLoop();
        // trucks join the loop at their nearest waypoint; the NPC dozer heads to the dump pad
        // NPC trucks start ON the loop, facing along it, well apart: truck 2 pulls into the bay,
        // truck 3 starts on the far side of the ring and arrives once the first is loaded
        {
            int n = (int)g_loop.size();
            auto place = [&](int mi, int idx) {
                idx = (idx + n) % n;
                glm::vec3 a = g_loop[idx], b = g_loop[(idx + 2) % n];
                phys::resetVehicle(g_m[mi].phys, onGround(a), std::atan2(b.x - a.x, b.z - a.z));
                g_m[mi].wp = (idx + 1) % n; g_m[mi].lastPos = a;
            };
            place(g_npcTruck[0], g_bayIdx - 3);
            place(g_npcTruck[1], nearestLoop(polar(g_footAng + 150.f, 12.f)));
        }
        // the crew dozer works the waste dump pad up on the rim
        {
            phys::resetVehicle(g_m[g_npcDozer].phys, onGround(Terrain::site().at(16.f, -30.f)), std::atan2(Terrain::site().dir.x, Terrain::site().dir.z));
        }
        g_m[g_npcTruck[0]].autopilot = g_m[g_npcTruck[1]].autopilot = true;
        // rim site: lot stalls for the fleet, a working stockpile yard, other players' parked machines
        buildSite();
        seedYard();
    openPark:
        {
            int k = 0;
            auto park = [&](int mi) { if (mi < 0 || k >= (int)g_stalls.size()) return; g_m[mi].stall = k; g_stalls[k].machine = mi; g_m[mi].dirt = 0.12f + frand() * 0.1f; parkInStall(g_m[mi]); ++k; };
            for (size_t i = 0; i < g_m.size(); ++i) {
                auto& m = g_m[i];
                bool crew = (int)i == g_npcExc || (int)i == g_npcDozer || (int)i == g_npcDrill || (int)i == g_npcTruck[0] || (int)i == g_npcTruck[1];
                if (crew) { m.stall = -1; continue; }
                if (m.kind == VK::Excavator && !Terrain::kOpenLand) continue;   // the player's excavator stays at its face (open land: it parks in the lot like the rest)
                park((int)i);
            }
            if (g_net) {
                // shared world: the whole fleet starts free in the lot (the server's owner list then says who has what)
                for (size_t i = 0; i < g_m.size(); ++i) {
                    auto& m = g_m[i];
                    m.acct = -1;
                    if (m.stall < 0 && m.driver <= 0) m.dirt = 0.55f;
                }
                goto fleetDone;
            }
            // other players' machines (they're offline): one in its stall, one left out on the yard apron 58.5 min ago
            g_accts.push_back({"rockhound", false, 2.0 * 3600.0});
            g_accts.push_back({"MuckMover", false, kReturnAfter - 90.0});
            int a = addMachine(VK::Truck, "Haul truck 4", g_stalls[k].pos, 0); g_m[a].acct = 1; park(a);
            int b = addMachine(VK::Loader, "Wheel loader 2", onGround(Terrain::site().at(14.f, -18.f)), 0); g_m[b].acct = 2;
            g_m[b].stall = k; g_stalls[k].machine = b; ++k; g_m[b].dirt = 0.6f;
            phys::resetVehicle(g_m[b].phys, onGround(Terrain::site().at(14.f, -18.f)), yawOf(Terrain::site().dir));
            int c = addMachine(VK::Truck, "Haul truck 5", g_stalls[k].pos, 0); g_m[c].acct = 2; park(c);
            for (auto& m : g_m) if (m.stall < 0) m.dirt = 0.55f;
        }
    fleetDone:
        // re-seat the player and crew on the final collision surface
        phys::teleportCharacter(g_player.ch, onGround(Terrain::site().valid ? g_kiosk + Terrain::site().dir * 3.5f : polar(35.f, 21.f)) + glm::vec3(0, 0.3f, 0));
        for (size_t i = 0; i < g_npc.size(); ++i) phys::teleportCharacter(g_npc[i].p.ch, onGround(polar(250.f + i * 6.f, 16.f)) + glm::vec3(0, 0.3f, 0));
        if (!g_brickBacklog.empty()) { applyBricks(g_brickBacklog.data(), (int)(g_brickBacklog.size() / (4 + Terrain::kBrickBytes))); g_brickBacklog.clear(); }
        if (!g_imprintBacklog.empty()) { applyImprints(g_imprintBacklog.data(), (int)(g_imprintBacklog.size() / imprint::TILE_RECORD)); g_imprintBacklog.clear(); }
        T->record = g_net;
        if (!g_lineBacklog.empty()) { std::string b; b.swap(g_lineBacklog); qc_net_apply_text(b); }
        if (Terrain::kOpenLand) {
            initHaul();
            g_prog.toast("Welcome to the new quarry site: it's all still open ground. Dig with your shovel (right-click the ground → Dig here) and wheel the spoil to the deposit yard. Level up Hand Digging for helpers, a skid loader and then the excavator.", "info");
        } else
        g_prog.toast("Welcome to the quarry. Your machines are in the equipment lot: use the dispatch station to bring one out. [F] hand dig, [Tab] skills.", "info");
    }
    { static int fc = 0; ++fc; if (EM_ASM_INT({ return location.search.indexOf('trace') >= 0; }) && (fc == 1 || fc == 3 || fc == 8 || fc == 20)) { std::printf("--- frame %d\n", fc); command("dbg"); } }
    if (g_player.vehicle >= 0) { g_dig.on = false; g_atDig = false; playerDrive(dt); } else playerOnFoot(dt, nullptr);
    if (g_started) updateHaul(dt, g_atDig);
    if (g_traceFrames > 0 && g_traceVeh >= 0) {
        --g_traceFrames;
        static std::vector<phys::WheelContact> tw;
        phys::wheelContacts(g_m[g_traceVeh].phys, tw);
        glm::vec3 vv = phys::vehicleVelocity(g_m[g_traceVeh].phys), p = g_m[g_traceVeh].pos();
        char c[16]; for (size_t i = 0; i < tw.size() && i < 15; ++i) c[i] = tw[i].contact ? '#' : '.'; c[std::min<size_t>(tw.size(), 15)] = 0;
        glm::vec3 av = phys::vehicleAngular(g_m[g_traceVeh].phys); std::printf("T %.3f p(%.2f %.2f %.2f) vy %+.2f up %.3f g%d rpm %.0f kmh %.1f av(%.2f %.2f %.2f) gh %.2f wheels %s\n", g_simT, p.x, p.y, p.z, vv.y, g_m[g_traceVeh].xform()[1].y, phys::vehicleGear(g_m[g_traceVeh].phys), phys::vehicleRPM(g_m[g_traceVeh].phys), phys::vehicleSpeedKmh(g_m[g_traceVeh].phys), av.x, av.y, av.z,
                    T->groundHeight(p.x, p.z, p.y + 5.f), c);
        phys::debugWheelLine(g_m[g_traceVeh].phys);
    }
    for (size_t i = 0; i < g_m.size(); ++i) {
        auto& m = g_m[i];
        if (!simLocal(m)) { netFollow(m, (int)i, dt); continue; }
        if (m.kind == VK::Truck && m.driver < 0 && m.autopilot && !g_noAi) truckAI(m, m.owner, dt);
        else if (m.driver < 0) {   // parked: service brake + park brake
            if (phys::isTracked(m.phys)) phys::driveTracked(m.phys, 0, 1, 1, 1);
            else phys::driveWheeled(m.phys, 0, 0, 1, 1);
        }
    }
    if (!g_net || g_host) updateNpcs(dt); else followNpcs();
    animatePeople(dt);
    if (g_started) updateSite(dt);
    for (auto& m : g_m) stampImprints(m);
    g_prog.tick(dt);
    g_shake = std::max(0.f, g_shake - dt);
}

// ---- people animation: pick the action from what each person is doing, then advance their animator
anim::Act npcAct(const Npc& n) {
    const std::string& t = n.task;
    auto has = [&](const char* k) { return t.find(k) != std::string::npos; };
    if (has("digging")) return anim::Act::Dig;
    if (has("Shovelling")) return anim::Act::Shovel;
    if (has("Tidying")) return anim::Act::Gather;
    if (has("Inspecting")) return anim::Act::Inspect;
    if (has("Spotting")) return anim::Act::Wave;
    if (has("Waiting")) return anim::Act::Chat;
    if (has("blast") || has("Blast")) return anim::Act::LookAround;
    return anim::Act::Auto;
}

// Both hands on the tool. The clips were captured without a prop, so the line through the two fists is where the
// actor held the handle: the shovel's D-handle is in the right hand with the blade beyond the left; the pick's handle
// end is in the left hand with the head beyond the right. The tool is laid along that line, kept out of the ground
// (the pick bites the ground at the end of the swing), and both hands are then closed round it at their places.
void holdTool(Person& p, const anim::Set& S, int kind, glm::vec3 feet) {
    anim::Animator& a = p.an;
    glm::mat4 toWorld = Tr(feet) * Ry(p.yaw);
    auto groundAt = [&](glm::vec3 local) {
        glm::vec3 w = glm::vec3(toWorld * glm::vec4(local, 1));
        return T->groundHeight(w.x, w.z, feet.y + 2.5f) - feet.y;
    };
    const glm::vec3 side(1, 0, 0), up(0, 1, 0);
    glm::vec3 L = a.fist(S, 0), Rf = a.fist(S, 1);
    glm::vec3 pivot = kind ? L : Rf;                       // the hand at the end of the handle
    glm::vec3 d = kind ? Rf - L : L - Rf;                  // along the handle, toward the head / blade
    float span = glm::length(d);
    d = span > 0.08f ? d / span : p.toolDir;
    // turn the handle about the end hand (in its swing plane) by ang
    auto turned = [&](float ang) {
        glm::vec3 ax = glm::cross(d, up);
        if (glm::length(ax) < 1e-4f) ax = side;
        return glm::normalize(glm::angleAxis(ang, glm::normalize(ax)) * d);
    };
    auto frame = [&](glm::vec3 dir, glm::vec3& X, glm::vec3& Y, glm::vec3& Z) {
        if (kind) {   // pick: handle +Y toward the head, head along Z in the swing plane, thin across (X)
            Y = dir;
            X = side - Y * glm::dot(side, Y); X = glm::length(X) > 1e-3f ? glm::normalize(X) : glm::normalize(glm::cross(Y, glm::vec3(0, 0, 1)));
            Z = glm::cross(X, Y);
        } else {      // shovel: +Y from the blade to the D-handle; blade and D-handle bar across the body (Z)
            Y = -dir;
            Z = side - Y * glm::dot(side, Y); Z = glm::length(Z) > 1e-3f ? glm::normalize(Z) : glm::normalize(glm::cross(glm::vec3(0, 0, 1), Y));
            X = glm::cross(Y, Z);
        }
    };
    glm::vec3 X, Y, Z;
    auto lowest = [&](glm::vec3 dir, glm::vec3& at) {   // lowest working point: the pick's lower tip, the shovel's blade edge
        frame(dir, X, Y, Z);
        if (kind) {
            glm::vec3 o = pivot - Y * 0.06f, h = o + Y * 0.83f, t1 = h + Z * 0.27f, t2 = h - Z * 0.27f;
            at = t1.y < t2.y ? t1 : t2;
        } else {
            glm::vec3 o = pivot - Y * 1.15f, e1 = o + Z * 0.11f + Y * 0.02f, e2 = o - Z * 0.11f + Y * 0.02f;
            at = e1.y < e2.y ? e1 : e2; if (o.y < at.y) at = o;
        }
        return at.y - groundAt(at);
    };
    glm::vec3 tip;
    float clear = lowest(d, tip);
    // how far below the surface it may go: the pick bites in at the strike, the shovel blade cuts in
    float bite = kind ? -0.05f : -0.10f, want = clear;
    if (kind) {
        float t = a.shownTime();
        float w = glm::smoothstep(1.38f, 1.58f, t) * (1.f - glm::smoothstep(1.78f, 1.86f, t));
        if (w > 0) want = glm::mix(clear, bite, w);
    }
    if (clear < bite) want = bite;
    if (std::fabs(want - clear) > 0.005f) {
        float lo = -1.2f, hi = 1.2f;   // the handle swings up (positive) or down; find the angle that puts the point at `want`
        float f0 = lowest(turned(0), tip) - want;
        float up1 = lowest(turned(0.05f), tip) - want;
        bool upRaises = up1 > f0;
        for (int i = 0; i < 18; ++i) {
            float mid = (lo + hi) * 0.5f;
            float v = lowest(turned(mid), tip) - want;
            if ((v > 0) == upRaises) hi = mid; else lo = mid;
        }
        d = turned((lo + hi) * 0.5f);
    }
    p.toolDir = d;
    frame(d, X, Y, Z);
    glm::vec3 O;
    glm::vec3 endT, otherT, endAx, otherAx;
    if (kind) {
        O = pivot - Y * 0.06f;
        float s2 = std::clamp(glm::dot(Rf - O, Y), 0.22f, 0.62f);   // the right hand slides on the handle
        endT = O + Y * 0.06f; otherT = O + Y * s2; endAx = Y; otherAx = Y;
    } else {
        O = pivot - Y * 1.15f;
        float s2 = std::clamp(glm::dot(L - O, Y), 0.40f, 0.86f);    // the left hand on the shaft, above the blade
        endT = O + Y * 1.15f; otherT = O + Y * s2; endAx = Z; otherAx = Y;
    }
    p.tool = glm::mat4(glm::vec4(X, 0), glm::vec4(Y, 0), glm::vec4(Z, 0), glm::vec4(O, 1));
    p.toolKind = kind;
    int endSide = kind ? 0 : 1;
    a.reach(S, endSide, endT, endAx);
    a.reach(S, 1 - endSide, otherT, otherAx);
    a.grip(S, 0, 1.f); a.grip(S, 1, 1.f);
}

// ---- operators' hands on the controls
// In the seat's frame (the seated person's model space): wheeled machines (haul truck, wheel loader) have a steering
// wheel in front of the chest, tilted toward the driver; tracked ones (excavator, dozer, drill rig) a joystick by each
// thigh. The captured sit clip shifts about on the seat, so the hips are held where the seat is first, then the hands
// are laid on the controls (two-bone IK) and closed round them. The controls are drawn with the operator.
const glm::vec3 kWheelC(0, 0.86f, 0.43f), kWheelN = glm::normalize(glm::vec3(0, 0.55f, -0.83f));
constexpr float kWheelRad = 0.19f;
const glm::vec3 kStick[2] = {{0.3f, 0.72f, 0.2f}, {-0.3f, 0.72f, 0.2f}};
bool wheeledKind(int kind) { return kind == (int)VK::Truck || kind == (int)VK::Loader; }
void holdControls(Person& p, const anim::Set& S, int kind) {
    anim::Animator& a = p.an;
    const anim::Rig& rg = anim::rigOf(S);
    if (!rg.built || rg.hips < 0) return;
    glm::vec3 h = a.jointPos(rg.hips), shift(0.f - h.x, 0, -0.05f - h.z);
    for (auto& g : a.global) g[3] += glm::vec4(shift, 0);
    if (rg.arm[0] >= 0 && rg.arm[1] >= 0)
        for (int it = 0; it < 2; ++it) {   // sit up: never more than about 11 degrees forward of the hips
            glm::vec3 d = (a.jointPos(rg.arm[0]) + a.jointPos(rg.arm[1])) * 0.5f - a.jointPos(rg.hips);
            float lean = std::atan2(d.z, d.y);
            if (lean > 0.2f) a.lean(S, 0.2f - lean);
        }
    glm::vec3 up = glm::normalize(glm::vec3(0, 1, 0) - kWheelN * glm::dot(kWheelN, glm::vec3(0, 1, 0)));
    for (int side = 0; side < 2; ++side) {
        float sx = side ? -1.f : 1.f;
        glm::vec3 at, axis;
        if (wheeledKind(kind)) {   // ten to two on the rim
            glm::vec3 r = glm::vec3(sx * 0.866f, 0, 0) + up * 0.5f;
            at = kWheelC + r * kWheelRad;
            axis = glm::normalize(glm::cross(kWheelN, r));
        } else { at = kStick[side] + glm::vec3(0, 0.07f, 0); axis = glm::vec3(0, 1, 0); }
        a.reach(S, side, at, axis);
        a.grip(S, side, 1.f);
    }
}
int controlsModel(int kind) {
    static int ids[2] = {-1, -1};
    int w = wheeledKind(kind) ? 0 : 1;
    if (ids[w] >= 0) return ids[w];
    std::vector<float> v; std::vector<uint32_t> ix;
    if (!w) {
        glm::vec3 up = glm::normalize(glm::vec3(0, 1, 0) - kWheelN * glm::dot(kWheelN, glm::vec3(0, 1, 0))), right(1, 0, 0);
        const int segs = 18;
        for (int k = 0; k < segs; ++k) {   // the rim
            float an = 6.2831853f * (k + 0.5f) / segs;
            glm::vec3 radial = right * std::sin(an) + up * std::cos(an), tan = glm::cross(kWheelN, radial);
            glm::mat3 r(tan, kWheelN, radial);
            boxInto(v, ix, kWheelC + radial * kWheelRad, {kWheelRad * 3.1416f / segs + 0.004f, 0.014f, 0.015f}, r);
        }
        glm::mat3 r(right, kWheelN, up);
        boxInto(v, ix, kWheelC, {0.05f, 0.03f, 0.05f}, r);                                             // hub
        for (int k = 0; k < 3; ++k) {                                                                     // spokes
            float an = 6.2831853f * k / 3 + 3.1416f;
            glm::vec3 radial = right * std::sin(an) + up * std::cos(an);
            boxInto(v, ix, kWheelC + radial * kWheelRad * 0.5f, {0.012f, 0.01f, kWheelRad * 0.5f}, glm::mat3(glm::cross(kWheelN, radial), kWheelN, radial));
        }
        boxInto(v, ix, kWheelC - kWheelN * 0.16f, {0.035f, 0.14f, 0.035f}, r);                          // column
    } else {
        glm::mat3 I(1.f);
        for (int side = 0; side < 2; ++side) {
            glm::vec3 b = kStick[side];
            boxInto(v, ix, b - glm::vec3(0, 0.05f, 0), {0.07f, 0.04f, 0.11f}, I);                       // pod on the armrest
            boxInto(v, ix, b + glm::vec3(0, 0.04f, 0), {0.012f, 0.06f, 0.012f}, I);                    // stick
            boxInto(v, ix, b + glm::vec3(0, 0.1f, 0), {0.022f, 0.045f, 0.025f}, I);                    // grip
        }
    }
    return ids[w] = R->meshModel(w ? "code_joysticks" : "code_steering", v, ix);
}

void animatePerson(Person& p, const char* body, anim::Act act, int seed, float dt, bool seated = false, int seatKind = -1) {
    if (p.ch < 0) return;
    glm::vec3 f = phys::characterFeet(p.ch);
    float sp = dt > 0 && p.drawn ? glm::length(glm::vec2(f.x - p.lastFeet.x, f.z - p.lastFeet.z)) / dt : 0.f;
    if (sp > 12.f || seated) sp = 0;   // teleported (net snap, entering a cab) or riding
    p.lastFeet = f;
    p.an.seed = seed; p.an.act = act;
    p.toolKind = -1;
    const anim::Set* S = anim::get(body);
    if (!S) return;
    p.an.update(*S, dt, sp);
    int c = p.an.shownClip();
    if (c >= 0 && !seated) {
        const std::string& cn = S->clips[c].name;
        if (cn == "pick_swing") holdTool(p, *S, 1, f);
        else if (cn == "shovel_toss" || cn == "gather") holdTool(p, *S, 0, f);
    }
    if (seated && seatKind >= 0) holdControls(p, *S, seatKind);
    p.an.finish(*S);
}

void editorTick(float dt) {
    if (g_editLook && g_player.vehicle < 0) animatePerson(g_player, "worker", anim::Act::Auto, 7, dt);
}

glm::vec3 machinePos(int i) { return i >= 0 && i < (int)g_m.size() ? g_m[i].pos() : glm::vec3(0); }

glm::vec3 playerSeatView() {
    if (g_player.vehicle < 0 || g_player.vehicle >= (int)g_m.size()) return g_player.ch >= 0 ? phys::characterFeet(g_player.ch) : glm::vec3(0);
    const Machine& mc = g_m[g_player.vehicle];
    return glm::vec3(mc.cabM * Tr(glm::vec3(g_seat[(int)mc.kind])) * glm::vec4(0, 0.4f, 0, 1));
}
glm::vec3 personFeet(int i) {
    Person& p = i >= 0 && i < (int)g_npc.size() ? g_npc[i].p : g_player;
    return p.ch >= 0 ? phys::characterFeet(p.ch) : glm::vec3(0);
}

void animatePeople(float dt) {
    for (size_t i = 0; i < g_helpers.size(); ++i)
        animatePerson(g_helpers[i].p, g_helpers[i].female ? "worker_orange_f" : "worker_orange", anim::Act::Auto, 31 + (int)i * 7, dt);
    bool pv = g_player.vehicle >= 0;
    animatePerson(g_player, "worker", pv ? anim::Act::Sit : (g_player.plot >= 0 || (g_tunWork && g_atDig && g_archT < 0.f)) ? anim::Act::Dig : (g_coreT >= 0.f || (g_tunWork && g_archT >= 0.f)) ? anim::Act::Inspect : anim::Act::Auto, 7, dt, pv,
                  pv ? (int)g_m[g_player.vehicle].kind : -1);
    for (size_t i = 0; i < g_npc.size(); ++i) {
        Npc& n = g_npc[i];
        bool sv = n.machine >= 0;
        animatePerson(n.p, n.female ? "worker_orange_f" : "worker_orange", sv ? anim::Act::Sit : npcAct(n), (int)i * 5 + 1, dt, sv, sv ? (int)g_m[n.machine].kind : -1);
    }
    for (size_t a = 1; a < g_accts.size(); ++a) {
        auto& ac = g_accts[a];
        if (!ac.here || !ac.online || ac.peer.ch < 0) continue;
        bool sv = ac.peer.vehicle >= 0;
        bool okV = sv && ac.peer.vehicle < (int)g_m.size();
        animatePerson(ac.peer, "worker", sv ? anim::Act::Sit : ac.peer.plot >= 0 ? anim::Act::Dig : anim::Act::Auto, (int)a * 3 + 2, dt, sv, okV ? (int)g_m[ac.peer.vehicle].kind : -1);
    }
    if (!Terrain::kOpenLand) return;
    for (auto& b : g_barrows) {   // whoever pushes a barrow has both hands on its grips
        bool was = b.held;
        b.held = false;
        if (b.carrier < 0 || b.carrier > (int)g_helpers.size()) continue;
        Person& p = b.carrier == 0 ? g_player : g_helpers[b.carrier - 1].p;
        const char* body = b.carrier == 0 ? "worker" : g_helpers[b.carrier - 1].female ? "worker_orange_f" : "worker_orange";
        const anim::Set* S = anim::get(body);
        if (!S || p.ch < 0 || p.toolKind >= 0 || (b.carrier == 0 && g_player.vehicle >= 0)) continue;
        b.held = was;
        holdBarrow(p, *S, b, dt);
        p.an.finish(*S);
    }
}

bool g_hideCab = false;
void draw(float time) {
    (void)time;
    const auto& skinTint = kCosmetics[g_prog.skin].tint;
    for (auto& m : g_m) {
        glm::mat4 cur[5];
        int ids[5];
        int n = 1;
        if (m.kind == VK::Excavator) {
            excParts(m, cur);
            ids[0] = m.model; ids[1] = m.model2;
            ids[2] = R->model("excavator_boom"); ids[3] = R->model("excavator_stick"); ids[4] = R->model("excavator_bucket");
            n = 5;
        } else { cur[0] = m.xform(); ids[0] = m.model; }
        glm::vec4 tint = m.owner == PLAYER ? skinTint : glm::vec4(1);
        tint.a = 2.f;   // painted bodywork: keeps 15 % gloss (gloss rule, mesh.wgsl)
        bool hide = g_hideCab && &m - g_m.data() == g_player.vehicle;
        for (int i = 0; i < n && !hide; ++i) R->draw(ids[i], cur[i], m.havePrev ? m.prev[i] : cur[i], tint, m.dirt);
        for (int i = 0; i < n; ++i) m.prev[i] = cur[i];
        m.havePrev = true;
        m.cabM = m.kind == VK::Excavator ? cur[1] : cur[0];
        // payload heap in the truck bed
        if (m.kind == VK::Truck && m.payload > 0.3f) {
            float f = std::min(m.payload / m.cap, 1.1f);
            glm::mat4 heap = cur[0] * Tr({0, 2.55f + f * 0.4f, -1.7f}) * glm::scale(glm::mat4(1), {1.55f * (0.6f + 0.4f * f), 0.75f * f + 0.1f, 1.95f * (0.6f + 0.4f * f)});
            R->draw(R->model("boulder"), heap, heap, glm::vec4(0.9f, 0.82f, 0.72f, 1), 0.8f);
        }
    }
    for (auto& pr : g_propList) R->draw(pr.model, pr.x, pr.x, pr.tint, pr.dirt);
    drawFixtures(g_lastCam.pos);
    tunnelLights(g_lastCam.pos);
    // people
    auto drawPerson = [&](Person& p, const std::string& body, glm::vec4 tint, const Look& lk, bool skin, glm::vec2 outfit = g_outfit,
                          int seatIn = -1) {
        const anim::Set* S = anim::get(body);
        if (!S || p.an.pal.empty()) return;   // skeleton and clips still loading
        glm::mat4 m;
        if (seatIn >= 0) {   // operator in the cab
            const Machine& mc = g_m[seatIn];
            glm::vec4 st = g_seat[(int)mc.kind];
            m = mc.cabM * Tr(glm::vec3(st)) * Ry(glm::radians(st.w));
        } else m = Tr(phys::characterFeet(p.ch)) * Ry(p.yaw);
        if (!p.drawn) p.prevM = m;
        p.drawn = true;
        int cur = R->bones(p.an.pal.data(), (int)p.an.pal.size());
        int prv = R->bones(p.an.prevPal.data(), (int)p.an.prevPal.size());
        // mean linear luminance of each body's masked skin texels (measured by tools/blender_export.py)
        float ref = body == "worker_orange_f" ? 0.333f : 0.215f;
        if (cur >= 0)
            R->draw(R->model(body), m, p.prevM, tint, 0.15f, lk.skin >= 1 ? (float)std::clamp(lk.skin, 1, 8) + ref : 0.f,
                    skin ? outfit : glm::vec2(0), glm::ivec2(cur, prv));   // only the player body carries vest / trim masks
        // rigid attachments ride their joint: hair on the head, the tool in the right hand
        auto attach = [&](const char* joint) {
            int j = S->joint(joint);
            return j < 0 ? m : m * p.an.global[j] * S->invBind[j];
        };
        if (lk.hair > 0 && lk.hair < 5) {
            glm::vec4 hc(kHairCol[std::clamp(lk.hairCol, 0, 7)], 1);
            glm::mat4 hm = attach("Head");
            R->draw(R->model(body + "__" + kHairModel[lk.hair]), hm, hm, hc, 0.f, -kHairLumRef[lk.hair]);
        }
        if (seatIn >= 0) R->draw(controlsModel((int)g_m[seatIn].kind), m, p.prevM, glm::vec4(0.09f, 0.09f, 0.1f, 2.f), 0.f);
        if (p.toolKind >= 0) {
            glm::mat4 tm = m * p.tool;
            R->draw(R->model(p.toolKind ? "pickaxe" : "shovel"), tm, tm, glm::vec4(1), 0.3f);
        }
        p.prevM = m;
    };
    drawPerson(g_player, "worker", glm::vec4(1), g_look, true, g_outfit, g_player.vehicle);
    drawHaul(drawPerson);
    for (auto& n : g_npc) drawPerson(n.p, n.female ? "worker_orange_f" : "worker_orange", glm::vec4(1), n.look, false, g_outfit, n.machine);
    // other players in the shared world
    for (size_t a = 1; a < g_accts.size(); ++a) {
        auto& ac = g_accts[a];
        if (!ac.here || !ac.online || ac.peer.ch < 0) continue;
        int v = ac.peer.vehicle >= 0 && ac.peer.vehicle < (int)g_m.size() ? ac.peer.vehicle : -1;
        drawPerson(ac.peer, "worker", glm::vec4(1), ac.look, true, ac.outfit.x > 0 ? ac.outfit : glm::vec2(packRGB(0xCCF21Au), packRGB(0xC8CBCFu)), v);
    }
}

void camera(Camera& cam, float dt) {
    if (g_freeCam) return;
    // arrow keys orbit the camera: Left swings the view right, Right swings it left, Up tilts it down over the worker
    float turn = (input::down(input::RIGHT) ? 1.f : 0.f) - (input::down(input::LEFT) ? 1.f : 0.f);
    float tilt = (input::down(input::UP) ? 1.f : 0.f) - (input::down(input::DOWN) ? 1.f : 0.f);
    if (g_camOpt.invTurn) turn = -turn;
    if (g_camOpt.invTilt) tilt = -tilt;
    g_camYaw += turn * 1.8f * g_camOpt.turn * dt;
    g_camPitch = std::clamp(g_camPitch - tilt * 1.1f * g_camOpt.tilt * dt, -1.35f, 0.3f);
    g_camDist = std::clamp(g_camDist * std::pow(1.1f, input::wheel() * 0.01f * g_camOpt.zoom), 2.5f, g_camOpt.maxDist);
    cam.fovY = glm::radians(g_camOpt.fov);
    glm::vec3 pivot;
    if (g_follow >= 0 && g_follow < (int)g_m.size()) {
        pivot = g_m[g_follow].pos() + glm::vec3(0, 3.f, 0);
        glm::vec3 fw = glm::vec3(g_m[g_follow].xform()[2]);
        g_camYaw = std::atan2(fw.x, fw.z) + 2.4f; g_camPitch = -0.45f; g_camDist = 22.f;   // three-quarter view from behind-left
    }
    else if (g_editLook && g_player.vehicle < 0) {
        // character editor: portrait framing of the player's face; the editor spins the character, not the camera
        g_camYaw = g_editCamYaw; g_camPitch = -0.08f; g_camDist = 2.4f;
        pivot = phys::characterFeet(g_player.ch) + glm::vec3(0, 1.3f, 0) - glm::vec3(std::cos(g_camYaw), 0, -std::sin(g_camYaw)) * 0.55f;
        glm::vec3 f(-std::sin(g_camYaw) * std::cos(g_camPitch), std::sin(g_camPitch), -std::cos(g_camYaw) * std::cos(g_camPitch));
        cam.pos = pivot - f * g_camDist; cam.yaw = g_camYaw; cam.pitch = g_camPitch;
        g_lastCam = cam;
        return;
    }
    else if (g_player.vehicle >= 0) pivot = g_m[g_player.vehicle].pos() + glm::vec3(0, 3.f, 0);
    else pivot = phys::characterFeet(g_player.ch) + glm::vec3(0, 1.65f, 0);
    // underground the view drops behind the worker's shoulder so the roof never fills the screen
    static float under = 0.f;
    float wantUnder = g_player.vehicle < 0 && cover::coverAt(pivot) > 0.3f ? 1.f : 0.f;
    under += (wantUnder - under) * std::min(1.f, dt * 3.f);
    float pitch = glm::mix(g_camPitch, std::clamp(g_camPitch, -0.22f, 0.12f), under);
    glm::vec3 f(-std::sin(g_camYaw) * std::cos(pitch), std::sin(pitch), -std::cos(g_camYaw) * std::cos(pitch));
    float dist = glm::mix(g_camDist, std::min(g_camDist, 4.2f), under);
    glm::vec3 hit;
    if (T->raycast(pivot, -f, dist + 0.5f, hit)) dist = std::max(0.8f, glm::length(hit - pivot) - 0.5f);
    cam.pos = pivot - f * dist;
    if (g_shake > 0) cam.pos += glm::vec3(frand(-1, 1), frand(-1, 1), frand(-1, 1)) * g_shake * 0.25f * g_camOpt.shake;
    cam.yaw = g_camYaw; cam.pitch = pitch;
    g_lastCam = cam;
}

bool freeCam() { return g_freeCam; }

// the ground point under the cursor (nx, ny in -1..1, y up) and the machine the ray passes closest to
bool cursorHit(float nx, float ny, float aspect, glm::vec3& hit, int* machine = nullptr) {
    const Camera& c = g_lastCam;
    glm::vec3 f = c.forward(), rt = glm::normalize(glm::cross(f, glm::vec3(0, 1, 0))), up = glm::cross(rt, f);
    float ty = std::tan(c.fovY * 0.5f);
    glm::vec3 d = glm::normalize(f + rt * (nx * ty * aspect) + up * (ny * ty));
    bool ok = T->raycast(c.pos, d, 600.f, hit);
    if (machine) {
        *machine = -1;
        float best = 3.2f, far = ok ? glm::length(hit - c.pos) + 4.f : 600.f;
        for (size_t i = 0; i < g_m.size(); ++i) {
            glm::vec3 p = g_m[i].pos() + glm::vec3(0, 1.5f, 0);
            float t = glm::dot(p - c.pos, d);
            if (t < 0 || t > far) continue;
            float dist = glm::length(p - (c.pos + d * t));
            if (dist < best) { best = dist; *machine = (int)i; }
        }
        if (*machine >= 0 && !ok) { hit = g_m[*machine].pos(); ok = true; }
    }
    return ok;
}
void goalTo(int act, glm::vec3 pos, glm::vec3 target, int arg) {
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    stopDig();
    stopTunnel();
    g_goal = Goal{};
    g_goal.act = act; g_goal.pos = pos; g_goal.target = target; g_goal.arg = arg; g_goal.lastFeet = feet;
    glm::vec3 d(target.x - feet.x, 0, target.z - feet.z);
    g_goal.face = glm::length(d) > 0.05f ? glm::normalize(d) : glm::vec3(std::sin(g_player.yaw), 0, std::cos(g_player.yaw));
}
void command(const char* cmd) {
    int a;
    float cx, cy, ca, px, py, pz;
    char id[48];
    if (std::sscanf(cmd, "goto %f %f %f", &cx, &cy, &ca) == 3) {
        glm::vec3 h;
        if (g_player.vehicle < 0 && !g_editLook && cursorHit(cx, cy, ca, h)) { g_trip.stage = T_NONE; goalTo(A_WALK, h, h); }
        return;
    }
    if (std::sscanf(cmd, "ctx %f %f %f", &cx, &cy, &ca) == 3) {
        glm::vec3 h; int mi = -1;
        std::ostringstream o;
        o << "{\"o\":[";
        if (g_player.vehicle < 0 && !g_editLook && cursorHit(cx, cy, ca, h, &mi)) {
            std::vector<std::pair<std::string, std::string>> opts;   // id, label ("!" prefix = unavailable, label is the reason)
            if (mi >= 0) {
                Machine& m = g_m[mi];
                std::string why;
                if (m.netDriver >= 0 || m.acct > 0) opts.push_back({"!", m.name + " belongs to another player"});
                else if (m.driver > 0) opts.push_back({"!", m.name + " is operated by " + g_npc[m.driver - 1].name});
                else if (!g_prog.gate(gateName(m.kind), &why)) opts.push_back({"!", m.name + " — " + why});
                else opts.push_back({"op:" + std::to_string(mi), "Operate " + m.name});
            }
            if (hdist(h, g_kiosk) < 6.f) {
                opts.push_back({"kout", "Dispatch: bring out a machine"});
                opts.push_back({"kret", "Dispatch: return idle machines"});
            }
            if (Terrain::kOpenLand && !g_barrows.empty()) {
                const Barrow& b = g_barrows[0];
                if (b.load > 0.02f) opts.push_back({"haul", (inDeposit(h) ? "Tip wheelbarrow here (" : "Wheel the barrow to the deposit (") + std::to_string((int)(b.load / kBarrowCap * 100.f)) + "% full)"});
                if (b.carrier != 0 && hdist(h, b.pos) < 1.6f) opts.push_back({"barrow", "Push wheelbarrow"});
                if (canHire()) opts.push_back({"hire", "Hire a helper (" + std::to_string(g_helpers.size()) + " of " + std::to_string(kMaxHelpers) + ")"});
            }
            if (mi < 0) {
                int ex = plotResumeAt(h);
                if (ex >= 0 && g_plots[ex].worker >= 0 && g_plots[ex].worker != PLAYER) opts.push_back({"!", "Someone is digging this plot"});
                else opts.push_back({"dig", ex >= 0 ? "Keep digging this plot" : "Dig here (" + std::string(g_prog.currentTool().name) + ")"});
                opts.push_back({"core", "Take a core sample here (Surveying)"});
                if (Terrain::kOpenLand) {
                    std::string why;
                    bool face = std::fabs(T->normalAt(h).y) < 0.6f;
                    if (g_tunWork && tunnelNeedsArch()) opts.push_back({"arch", "Set a support arch"});
                    if (!g_prog.gate("tunnel", &why)) { if (face) opts.push_back({"!", "Tunnelling — " + why}); }
                    else {
                        if (face) opts.push_back({"tun", "Drive a tunnel into this face (Tunnelling)"});
                        opts.push_back({"dec", "Drive a decline down from here (Tunnelling)"});
                    }
                }
                opts.push_back({"walk", "Walk here"});
            }
            for (size_t i = 0; i < opts.size(); ++i)
                o << (i ? "," : "") << "{\"id\":" << jsonStr(opts[i].first) << ",\"t\":" << jsonStr(opts[i].second) << "}";
            char b[96]; std::snprintf(b, sizeof b, "],\"p\":[%.2f,%.2f,%.2f]}", h.x, h.y, h.z);
            o << b;
        } else o << "]}";
        std::string j = o.str();
        EM_ASM({ window.ui && window.ui.context && window.ui.context(UTF8ToString($0)); }, j.c_str());
        return;
    }
    if (std::sscanf(cmd, "act %47s %f %f %f", id, &px, &py, &pz) == 4) {
        if (g_player.vehicle >= 0) return;
        glm::vec3 p(px, py, pz), feet = phys::characterFeet(g_player.ch);
        g_trip.stage = T_NONE;
        if (!std::strcmp(id, "walk")) goalTo(A_WALK, p, p);
        else if (!std::strcmp(id, "haul")) startHaulTrip(p, inDeposit(p));
        else if (!std::strcmp(id, "barrow")) { g_trip = Trip{}; g_trip.stage = T_TO_BARROW; goalTo(A_WALK, g_barrows[0].pos - flatDir(g_barrows[0].pos - feet) * 0.9f, g_barrows[0].pos); }
        else if (!std::strcmp(id, "hire")) {
            if (canHire()) { ++g_prog.hired; g_prog.save(); }
        }
        else if (!std::strcmp(id, "dig")) {
            glm::vec3 d(p.x - feet.x, 0, p.z - feet.z);
            glm::vec3 dir = glm::length(d) > 0.05f ? glm::normalize(d) : glm::vec3(std::sin(g_player.yaw), 0, std::cos(g_player.yaw));
            digAt(p, dir);
        } else if (!std::strncmp(id, "op:", 3)) { int m = std::atoi(id + 3); if (m >= 0 && m < (int)g_m.size()) goalTo(A_OPERATE, g_m[m].pos(), g_m[m].pos(), m); }
        else if (!std::strcmp(id, "kout")) goalTo(A_KIOSK_OUT, g_kiosk, g_kiosk);
        else if (!std::strcmp(id, "kret")) goalTo(A_KIOSK_RETURN, g_kiosk, g_kiosk);
        else if (!std::strcmp(id, "tun") || !std::strcmp(id, "dec")) startTunnel(p, id[0] == 'd');
        else if (!std::strcmp(id, "arch")) { if (g_tunWork && tunnelNeedsArch()) g_archT = 0; }
        else if (!std::strcmp(id, "core")) { glm::vec3 d = flatDir(p - feet, glm::vec3(std::sin(g_player.yaw), 0, std::cos(g_player.yaw))); goalTo(A_CORE, p - d * 0.9f, p); }
        return;
    }
    if (!std::strcmp(cmd, "freecam")) g_freeCam = !g_freeCam;
    else if (!std::strncmp(cmd, "appearance ", 11)) {
        Look l; if (std::sscanf(cmd + 11, "%d %d %d", &l.skin, &l.hair, &l.hairCol) == 3) {
            l.skin = std::clamp(l.skin, 1, 8); l.hair = std::clamp(l.hair, 0, 4); l.hairCol = std::clamp(l.hairCol, 0, 7);
            g_look = l;
        }
    }
    else if (std::sscanf(cmd, "editlook %d", &a) == 1) {
        if (a && !g_editLook) g_editCamYaw = g_player.yaw + 0.35f;
        g_editLook = a != 0; if (!g_editLook) g_camDist = 6.f;
    }
    else if (!std::strncmp(cmd, "spin ", 5)) g_player.yaw += (float)std::atof(cmd + 5);
    else if (!std::strncmp(cmd, "outfit ", 7)) {   // "outfit RRGGBB RRGGBB": vest and trim colour (hex sRGB)
        unsigned v, t2;
        if (std::sscanf(cmd + 7, "%x %x", &v, &t2) == 2) g_outfit = {packRGB(v), packRGB(t2)};
    }
    else if (!std::strncmp(cmd, "tune ", 5)) {   // owner tuning lines (tuning.cpp), applied live
        applyTuning(cmd + 5);
        R->setWorld(g_tune.sunStrength, g_tune.fog, g_tune.sunTint);
        plantRetint();
    }
    else if (!std::strcmp(cmd, "mapinfo")) { std::string j = mapInfoJson(); EM_ASM({ Module.onMapInfo && Module.onMapInfo(UTF8ToString($0)); }, j.c_str()); }

    else if (!std::strncmp(cmd, "follow ", 7)) { g_follow = std::atoi(cmd + 7); g_freeCam = false; }
    else if (std::sscanf(cmd, "online %d", &a) == 1) { g_playersOnline = a; g_prog.toast(a ? "Players online: crew fully active" : "No players online: crew on maintenance only", "info"); }
    else if (std::sscanf(cmd, "tool %d", &a) == 1) { if (a >= 0 && a < (int)kTools.size() && g_prog.level(kTools[a].skill) >= kTools[a].level) g_prog.tool = a; }
    else if (std::sscanf(cmd, "cosmetic %d", &a) == 1) {
        if (a >= 0 && a < (int)kCosmetics.size() && g_prog.level(kCosmetics[a].skill) >= kCosmetics[a].level) (kCosmetics[a].type ? g_prog.outfit : g_prog.skin) = a;
    } else if (!std::strcmp(cmd, "panel")) {
        std::string j = g_prog.json();
        // append the crew (NPC skills are shown but never ranked)
        std::ostringstream o;
        o << j.substr(0, j.size() - 1) << ",\"crew\":[";
        for (size_t i = 0; i < g_npc.size(); ++i) {
            auto& n = g_npc[i];
            static const char* rn[] = {"Hand digger", "Truck driver", "Excavator operator", "Dozer operator", "Driller / blaster", "Road crew", "Pit crew"};
            int tot = 0; for (int s = 0; s < SKILL_N; ++s) tot += npcLevel(n, (Skill)s);
            if (i) o << ',';
            o << "{\"n\":\"" << n.name << "\",\"r\":\"" << rn[n.role] << "\",\"t\":\"" << escj(n.task) << "\",\"tot\":" << tot << "}";
        }
        o << "]}";
        std::string s = o.str();
        EM_ASM({ Module.onPanel && Module.onPanel(UTF8ToString($0)); }, s.c_str());
    } else if (float pv; std::sscanf(cmd, "plantxp %f", &pv) == 1) {   // the plant processed pv m3 of this player's (share of the) stockpile
        if (pv > 0 && pv < 200) g_prog.award(S_CONVEYORS, pv * xs(X_PLANT_OUTPUT), Src::Auto, "plant output");
    } else if (float sv; std::sscanf(cmd, "sold %f", &sv) == 1) {
        if (sv > 0 && sv < 1e7) g_prog.award(S_CONVEYORS, std::min((double)xs(X_SALE_CAP), sv * (double)xs(X_SALE)), Src::Auto, "sale");
    } else if (!std::strcmp(cmd, "geostat")) {   // test: share of each material in the untouched ground below 8 m
        long n[M_COUNT + 1] = {};
        for (float x = -250; x < 250; x += 3.f) for (float z = -250; z < 250; z += 3.f)
            for (float d = 8; d < 40; d += 1.f) { float y = T->naturalHeight(x, z) - d; if (y < T->origin.y + 1) break; uint8_t m = T->geology({x, y, z}); ++n[m < M_COUNT ? m : M_COUNT]; }
        long tot = 0; for (long v : n) tot += v;
        std::printf("geostat");
        for (int i = 0; i < M_COUNT; ++i) std::printf(" %s=%.2f%%", matName(i), 100.0 * n[i] / std::max(1L, tot));
        std::printf("\n");
    } else if (int n; std::sscanf(cmd, "tuntest %d %d", &n, &a) == 2 && EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        // test (offscreen pages only): start a drive ahead of the player (a: 1 decline, 0 level), drive n rounds with
        // arches as needed and empty barrows, then stand the worker at the face
        g_prog.xp[S_HAND_DIG] = std::max(g_prog.xp[S_HAND_DIG], (double)xpForLevel(40));
        for (int k = 0; k < (int)kTools.size(); ++k) if (g_prog.level(kTools[k].skill) >= kTools[k].level) g_prog.tool = k;
        glm::vec3 feet = phys::characterFeet(g_player.ch), fw(std::sin(g_player.yaw), 0, std::cos(g_player.yaw));
        if (g_tun < 0) startTunnel(feet + fw * (a ? 2.f : 1.5f), a != 0);
        if (g_tun >= 0) {
            Drive& d = g_drives[g_tun];
            for (int k = 0; k < n; ++k) {
                if (tunnelNeedsArch()) setArch();
                for (auto& b : g_barrows) b.load = 0;
                g_skid.load = 0;
                if (tunnelRound(d) < 0) break;
            }
            phys::teleportCharacter(g_player.ch, dAt(d, d.driven - 1.f) + glm::vec3(0, 0.3f, 0));
            g_player.yaw = d.yaw; g_camYaw = d.yaw + 3.14159f;
            std::printf("tuntest driven %.2f arches %d fixtures %d portal %.1f %.1f %.1f\n", d.driven, d.arches, (int)g_fixtures.size(), d.portal.x, d.portal.y, d.portal.z);
        }
    } else if (float tv[2]; std::sscanf(cmd, "tp %f %f", &tv[0], &tv[1]) == 2 && EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        phys::teleportCharacter(g_player.ch, onGround({tv[0], 40.f, tv[1]}) + glm::vec3(0, 0.3f, 0));   // test: put the worker somewhere
    } else if (float pv2[2]; std::sscanf(cmd, "testpush %f %f", &pv2[0], &pv2[1]) == 2 && Terrain::kOpenLand && !g_barrows.empty() &&
               EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        // test: take the barrow and walk n metres along heading (degrees); a load of a in m3 goes in it first
        glm::vec3 feet = phys::characterFeet(g_player.ch), dir(std::sin(glm::radians(pv2[1])), 0, std::cos(glm::radians(pv2[1])));
        g_trip = Trip{}; g_barrows[0].carrier = 0; g_barrows[0].load = kBarrowCap * 0.8f;
        g_player.yaw = glm::radians(pv2[1]);
        goalTo(A_WALK, onGround(feet + dir * pv2[0]), onGround(feet + dir * pv2[0]));
    } else if (!std::strcmp(cmd, "testtip") && Terrain::kOpenLand && !g_barrows.empty() && EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        // test: tip the carried barrow out where the player stands
        g_trip = Trip{}; g_barrows[0].carrier = 0; g_barrows[0].load = kBarrowCap * 0.8f;
        g_trip.stage = T_TIPPING; g_barrows[0].tip = 0; g_tipHold = -1.f;
    } else if (float th; std::sscanf(cmd, "tiphold %f", &th) == 1 && EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        g_tipHold = th;   // test: freeze the tipping barrow at th seconds (negative lets it run)
    } else if (int hc; std::sscanf(cmd, "hidecab %d", &hc) == 1 && EM_ASM_INT({ return location.search.indexOf('offscreen') >= 0; })) {
        g_hideCab = hc != 0;   // test: leave the player's machine out of the picture to see the operator's hands
    } else if (char on[16]; std::sscanf(cmd, "opt %15s %f", on, &g_optValue) == 2) {
        CamOpts& o = g_camOpt;
        float fv = g_optValue;
        if (!std::strcmp(on, "turn")) o.turn = std::clamp(fv, 0.25f, 3.f);
        else if (!std::strcmp(on, "tilt")) o.tilt = std::clamp(fv, 0.25f, 3.f);
        else if (!std::strcmp(on, "zoom")) o.zoom = std::clamp(fv, 0.25f, 3.f);
        else if (!std::strcmp(on, "fov")) o.fov = std::clamp(fv, 40.f, 85.f);
        else if (!std::strcmp(on, "shake")) o.shake = std::clamp(fv, 0.f, 1.f);
        else if (!std::strcmp(on, "maxdist")) { o.maxDist = std::clamp(fv, 10.f, 60.f); g_camDist = std::min(g_camDist, o.maxDist); }
        else if (!std::strcmp(on, "invturn")) o.invTurn = fv != 0;
        else if (!std::strcmp(on, "invtilt")) o.invTilt = fv != 0;
    } else if (!std::strcmp(cmd, "plantat")) {
        std::printf("plant at %.1f %.1f yaw %.2f\n", g_plantC.x, g_plantC.z, g_plantYaw);
    } else if (!std::strcmp(cmd, "save")) g_prog.save();
    else if (!std::strcmp(cmd, "blast")) g_needBlast = true;
    else if (float sv[4]; std::sscanf(cmd, "seatpos %d %f %f %f %f", &a, &sv[0], &sv[1], &sv[2], &sv[3]) == 5 && a >= 0 && a < 5)
        g_seat[a] = glm::vec4(sv[0], sv[1], sv[2], sv[3]);   // test: operator seat for machine kind a
    else if (std::sscanf(cmd, "seat %d", &a) == 1 && a >= 0 && a < (int)g_m.size() && g_m[a].driver < 0) {
        if (g_player.vehicle >= 0) exitMachine();
        g_player.vehicle = a; g_m[a].driver = PLAYER; g_m[a].autopilot = false; g_player.plot = -1;
        g_freeCam = false; g_camDist = 13.f;
    } else if (std::sscanf(cmd, "camorbit %d", &a) == 1) { g_camYaw = glm::radians((float)a); }
    else if (std::sscanf(cmd, "tracec %d", &a) == 1) phys::traceContacts(a);
    else if (std::sscanf(cmd, "nochar %d", &a) == 1) phys::disableCharacters(a != 0);
    else if (std::sscanf(cmd, "freezeterrain %d", &a) == 1) phys::freezeTerrain(a != 0);
    else if (std::sscanf(cmd, "nopayload %d", &a) == 1) phys::disablePayload(a != 0);
    else if (!std::strcmp(cmd, "phfloor")) {   // physics collision height minus terrain field height
        for (int r = 4; r <= 22; r += 2) {
            std::printf("r=%2d:", r);
            for (int a = 0; a < 360; a += 15) {
                glm::vec3 q = polar((float)a, (float)r), hit;
                float th = T->groundHeight(q.x, q.z, 10.f);
                float ph = phys::raycast(q + glm::vec3(0, 30, 0), {0, -1, 0}, 80.f, hit) ? hit.y : -99.f;
                std::printf(" %5.1f", ph - th);
            }
            std::printf("\n");
        }
    }
    else if (!std::strcmp(cmd, "imprints") && imprint::texels.empty()) std::printf("imprints: no map (renderer not started)\n");
    else if (!std::strcmp(cmd, "imprints")) {   // how much of the map has been pressed, and the deepest rut
        size_t n = 0, packed = 0; int mn = 255, mx = 0, cmax = 0; double sx = 0, sz = 0;
        for (int y = 0; y < imprint::N; ++y)
            for (int x = 0; x < imprint::N; ++x) {
                int v = imprint::heightAt(x, y), c = imprint::compactionAt(x, y);
                if (v != 128) { ++n; mn = std::min(mn, v); mx = std::max(mx, v); sx += x; sz += y; }
                if (c > 128) ++packed;
                cmax = std::max(cmax, c);
            }
        std::printf("imprints: %zu texels pressed, min %d max %d (depth %.3f m of %.3f, berm %.3f m), centroid (%.1f %.1f), "
                    "compaction max %d, %zu texels past half, %d tiles to send\n", n, mn, mx,
                    (128 - mn) / 127.f * imprint::RANGE, imprint::maxDepth(), (mx - 128) / 127.f * imprint::RANGE,
                    n ? imprint::ORIGIN + sx / n * imprint::TEXEL : 0.0, n ? imprint::ORIGIN + sz / n * imprint::TEXEL : 0.0,
                    cmax, packed, imprint::pendingTiles());
    }
    else if (!std::strncmp(cmd, "wps", 3)) {   // waypoint table: index, xz, planned y, ground y, road flag, grade to next
        int a = 0, b = 0; std::sscanf(cmd + 3, "%d %d", &a, &b);
        for (int i = a; i <= b && i < (int)g_loop.size(); ++i) {
            glm::vec3 w = g_loop[i], nx = g_loop[(i + 1) % g_loop.size()];
            float gh = T->groundHeight(w.x, w.z, w.y + 20.f);
            float run = hdist(w, nx);
            std::printf("wp %3d (%6.1f %6.1f) y %6.2f ground %6.2f road %d grade %+.2f\n", i, w.x, w.z, w.y, gh, (int)g_loopRoad[i], run > 0.01f ? (T->groundHeight(nx.x, nx.z, nx.y + 20.f) - gh) / run : 0.f);
        }
    }
    else if (!std::strcmp(cmd, "noai")) g_noAi = !g_noAi;
    else if (!std::strncmp(cmd, "acctoffline ", 12)) { int k; double t = 0; if (std::sscanf(cmd + 12, "%d %lf", &k, &t) >= 1 && k >= 0 && k < (int)g_accts.size()) { g_accts[k].online = false; g_accts[k].offlineFor = t; } }
    else if (!std::strncmp(cmd, "acctonline ", 11)) { int k; if (std::sscanf(cmd + 11, "%d", &k) == 1 && k >= 0 && k < (int)g_accts.size()) { g_accts[k].online = true; g_accts[k].offlineFor = 0; } }
    else if (!std::strcmp(cmd, "siteprobe")) {
        const auto& S = Terrain::site();
        std::printf("site valid %d top (%.1f %.1f %.1f) dir (%.2f %.2f) side (%.2f %.2f) padY %.2f\n", S.valid, S.top.x, S.top.y, S.top.z, S.dir.x, S.dir.z, S.side.x, S.side.z, S.padY);
        for (glm::vec2 uv : {glm::vec2(33, 9), glm::vec2(14, 4), glm::vec2(42, -30), glm::vec2(6, -16), glm::vec2(0, 38), glm::vec2(15, 50)}) {
            glm::vec3 q = S.at(uv.x, uv.y); uint8_t mt = 0;
            float dh = T->designHeight(q.x, q.z, &mt);
            std::printf("  u%.0f v%.0f (%.1f %.1f) nat %.2f design %.2f mat %d ground %.2f matAt %d\n", uv.x, uv.y, q.x, q.z, T->naturalHeight(q.x, q.z), dh, mt,
                        T->groundHeight(q.x, q.z, 40.f), T->materialAt({q.x, T->groundHeight(q.x, q.z, 40.f) - 0.2f, q.z}));
        }
    }
    else if (!std::strcmp(cmd, "yard")) {
        for (int b = 0; b < Y_N; ++b) std::printf("bay %s wp %d (%.1f %.1f) %.0f m3 in %d loads\n", kBayName[b], g_bays[b].wp, g_bays[b].stop.x, g_bays[b].stop.z, g_bays[b].m3, g_bays[b].dumps);
        for (auto& m : g_m) std::printf("  %-16s acct %d stall %d inStall %d dirt %.2f pos (%.1f %.1f %.1f)\n", m.name.c_str(), m.acct, m.stall, inStall(m), m.dirt, m.pos().x, m.pos().y, m.pos().z);
    }
    else if (!std::strncmp(cmd, "vtrace ", 7)) std::sscanf(cmd + 7, "%d %d", &g_traceVeh, &g_traceFrames);
    else if (!std::strcmp(cmd, "raywheels")) phys::useRayWheels();
    else if (!std::strncmp(cmd, "payload ", 8)) {   // test: payload N m3
        int i; float v;
        if (std::sscanf(cmd + 8, "%d %f", &i, &v) == 2 && i >= 0 && i < (int)g_m.size()) { g_m[i].payload = v; g_m[i].loadMat = M_RUBBLE; phys::setVehiclePayload(g_m[i].phys, v * 1800.f); }
    }
    else if (!std::strncmp(cmd, "place ", 6)) {   // test: place N x z yawDeg
        int i; float x, z, yd;
        if (std::sscanf(cmd + 6, "%d %f %f %f", &i, &x, &z, &yd) == 4 && i >= 0 && i < (int)g_m.size())
            phys::resetVehicle(g_m[i].phys, onGround(glm::vec3(x, 0, z)), glm::radians(yd));
    }
    else if (!std::strncmp(cmd, "overlaps ", 9)) {   // what machine N's chassis and wheels are touching
        int i = std::atoi(cmd + 9);
        if (i >= 0 && i < (int)g_m.size()) phys::debugOverlaps(g_m[i].phys);
    }
    else if (!std::strncmp(cmd, "phline ", 7)) {   // physics vs SDF surface along a line: phline x0 z0 x1 z1
        float x0, z0, x1, z1;
        if (std::sscanf(cmd + 7, "%f %f %f %f", &x0, &z0, &x1, &z1) == 4) {
            std::string row;
            for (int k = 0; k <= 40; ++k) {
                float t = k / 40.f; glm::vec3 q(x0 + (x1 - x0) * t, 0, z0 + (z1 - z0) * t);
                float gh = T->groundHeight(q.x, q.z, 40.f);
                glm::vec3 hit; float ph = -999;
                if (phys::raycast(glm::vec3(q.x, gh + 5.f, q.z), glm::vec3(0, -1, 0), 20.f, hit)) ph = hit.y;
                char b[48]; std::snprintf(b, sizeof b, "%.2f/%+.2f ", gh, ph - gh); row += b;
                if (k % 8 == 7) { std::printf("%s\n", row.c_str()); row.clear(); }
            }
            std::printf("%s\n", row.c_str());
        }
    }
    else if (!std::strcmp(cmd, "sitemap")) {   // ground height over the whole site, 8 m cells (rounded metres)
        for (float z = -124; z <= 124; z += 8) {
            std::string row;
            for (float x = -124; x <= 124; x += 8) {
                char b[8]; std::snprintf(b, sizeof b, "%4d", (int)std::lround(T->groundHeight(x, z, 80.f)));
                row += b;
            }
            std::printf("z%5d:%s\n", (int)z, row.c_str());
        }
    }
    else if (!std::strcmp(cmd, "impmap") && !imprint::texels.empty()) {   // ASCII map of rut depth over the pit floor, 1.5 m cells
        glm::vec2 c = Terrain::pitCentre();
        const char* ramp = " .:-=+*#%@";
        for (float z = c.y - 30; z <= c.y + 30; z += 1.5f) {
            std::string row;
            for (float x = c.x - 30; x <= c.x + 30; x += 1.5f) {
                int mn = 128;
                int x0 = (int)((x - imprint::ORIGIN) / imprint::TEXEL), z0 = (int)((z - imprint::ORIGIN) / imprint::TEXEL);
                for (int dz = 0; dz < 24; ++dz) for (int dx = 0; dx < 24; ++dx) mn = std::min<int>(mn, imprint::heightAt(x0 + dx, z0 + dz));
                int lvl = std::clamp((128 - mn) / 6, 0, 9);
                row += ramp[lvl];
            }
            std::printf("|%s|\n", row.c_str());
        }
    }
    else if (!std::strcmp(cmd, "footmap")) {   // heights above the floor around the ramp foot
        std::printf("   r:");
        for (int r = 16; r <= 42; r += 2) std::printf(" %5d", r);
        std::printf("\n");
        for (int a = (int)g_footAng - 30; a <= (int)g_footAng + 50; a += 5) {
            std::printf("a=%3d", a);
            for (int r = 16; r <= 42; r += 2) { glm::vec3 q = polar((float)a, (float)r); std::printf(" %5.1f", T->groundHeight(q.x, q.z, 40.f) - Terrain::pitFloorY()); }
            std::printf("\n");
        }
    }
    else if (!std::strcmp(cmd, "floor")) {
        for (int r = 8; r <= 22; r += 2) {
            std::printf("r=%2d:", r);
            for (int a = 0; a < 360; a += 15) std::printf(" %5.1f", T->groundHeight(polar((float)a, (float)r).x, polar((float)a, (float)r).z, 10.f) - Terrain::pitFloorY());
            std::printf("\n");
        }
    }
    else if (float gv[3]; std::sscanf(cmd, "groundat %f %f", &gv[0], &gv[1]) == 2) {   // test: ground height -> Module.onProbe
        float h = T->groundHeight(gv[0], gv[1], 60.f);
        EM_ASM({ Module.onProbe && Module.onProbe($0); }, h);
    }
    else if (float gv[3]; std::sscanf(cmd, "digat %f %f %f", &gv[0], &gv[1], &gv[2]) == 3) {   // test: dig a sphere into the ground
        float h = T->groundHeight(gv[0], gv[1], 60.f);
        T->digSphere({gv[0], h, gv[1]}, gv[2]);
    }
    else if (!std::strcmp(cmd, "claimtest")) {   // test: claim the first free machine, as taking it out would
        for (size_t i = 0; i < g_m.size(); ++i)
            if (g_m[i].acct == -1 && g_m[i].driver < 0) { g_m[i].acct = 0; netEvent("claim", (int)i); break; }
    }
    else if (!std::strcmp(cmd, "animdbg")) {   // test: each person's animation state
        auto line = [](const char* who, Person& p, const char* body, int veh) {
            const anim::Set* S = anim::get(body);
            glm::vec3 f = p.ch >= 0 ? phys::characterFeet(p.ch) : glm::vec3(0);
            char b[256]; std::snprintf(b, sizeof b, "%s %s set=%d pal=%d clip=%s speed=%.2f feet=%.1f,%.1f,%.1f drawn=%d veh=%d", who, body, S ? S->n : -1,
                (int)p.an.pal.size(), S && p.an.cur >= 0 ? S->clips[p.an.cur].name.c_str() : "loco", p.an.speed, f.x, f.y, f.z, (int)p.drawn, veh);
            EM_ASM({ console.log('animdbg ' + UTF8ToString($0)); }, b);
        };
        line("player", g_player, "worker", g_player.vehicle);
        for (auto& n : g_npc) line(n.name.c_str(), n.p, n.female ? "worker_orange_f" : "worker_orange", n.machine);
    }
    else if (!std::strcmp(cmd, "dbg")) {
        for (auto& m : g_m) {
            glm::vec3 p = m.pos(); glm::mat4 x = m.xform();
            std::printf("%-18s pos(%.1f %.1f %.1f) up.y %.2f wp %d/%zu kmh %.1f gear %d rpm %.0f payload %.1f fill %.2f driver %d auto %d\n", m.name.c_str(), p.x, p.y, p.z,
                        x[1].y, m.wp, g_loop.size(), phys::vehicleSpeedKmh(m.phys), phys::vehicleGear(m.phys), phys::vehicleRPM(m.phys), m.payload, m.fill, m.driver, (int)m.autopilot);
            if (!m.holdFor.empty()) std::printf("    last held for: %s\n", m.holdFor.c_str());
            { glm::vec2 st = phys::vehicleSteer(m.phys); std::printf("    steer %.2f wheel %.1f deg\n", st.x, glm::degrees(st.y)); }
        }
        std::printf("sim %.1f s over %ld frames\n", g_simT, g_simFrames);
        std::printf("bay idx %d (%.1f %.1f) dump idx %d\n", g_bayIdx, g_bay.x, g_bay.z, g_dumpIdx);
    }
}

// ---- minimap: 1 m/px aerial relief of the whole 512 x 512 m site, rebuilt in slices so digging shows up live
constexpr int kMapN = 512;
constexpr float kMapX0 = -256.f, kMapZ0 = -256.f;
std::vector<float> g_mapH(kMapN * kMapN, 0.f);
std::vector<uint8_t> g_mapMat(kMapN * kMapN, 0);
std::vector<uint8_t> g_mapRGBA(kMapN * kMapN * 4, 0);
int g_mapRow = 0, g_mapVer = 0;
void mapTick() {
    // 12 rows a frame: a full refresh every ~0.35 s at 60 fps
    for (int k = 0; k < 24; ++k, ++g_mapRow) {
        if (g_mapRow == kMapN) {
            g_mapRow = 0;
            static const glm::vec3 kMatCol[M_COUNT] = {
                {0.40f, 0.43f, 0.27f},   // topsoil: dry grass
                {0.55f, 0.44f, 0.31f},   // dirt
                {0.74f, 0.72f, 0.66f},   // limestone
                {0.47f, 0.46f, 0.48f},   // granite
                {0.63f, 0.60f, 0.55f},   // gravel
                {0.60f, 0.56f, 0.49f},   // rubble
                {0.90f, 0.89f, 0.86f},   // marble
                {0.30f, 0.52f, 0.40f}};  // copper ore: malachite green
            const glm::vec3 L = glm::normalize(glm::vec3(-1.f, 1.6f, -1.f));   // sun from the north-west, as on printed maps
            for (int z = 0; z < kMapN; ++z)
                for (int x = 0; x < kMapN; ++x) {
                    auto H = [&](int i, int j) { return g_mapH[std::clamp(j, 0, kMapN - 1) * kMapN + std::clamp(i, 0, kMapN - 1)]; };
                    float h = H(x, z);
                    glm::vec3 n = glm::normalize(glm::vec3(H(x - 1, z) - H(x + 1, z), 2.f, H(x, z - 1) - H(x, z + 1)));
                    float shade = 0.55f + 0.65f * std::max(glm::dot(n, L), 0.f);
                    float slope = 1.f - n.y;
                    glm::vec3 c = kMatCol[g_mapMat[z * kMapN + x] % M_COUNT] * shade;
                    c = glm::mix(c, glm::vec3(0.36f, 0.34f, 0.32f), std::clamp(slope * 2.2f, 0.f, 0.45f));   // rock faces read darker
                    // ground too steep for machines (past the 32 deg slope-assist limit): cliff hachures
                    if (n.y < 0.848f && (x + z) % 3 == 0) c *= 0.62f;
                    // contours: 2 m interval, every fifth (10 m) an index contour
                    int b0 = (int)std::floor(h / 2.f);
                    bool cross = (int)std::floor(H(x + 1, z) / 2.f) != b0 || (int)std::floor(H(x, z + 1) / 2.f) != b0;
                    if (cross) {
                        int top = std::max({b0, (int)std::floor(H(x + 1, z) / 2.f), (int)std::floor(H(x, z + 1) / 2.f)});
                        c *= (top % 5 == 0) ? 0.55f : 0.78f;
                    }
                    uint8_t* px = &g_mapRGBA[(z * kMapN + x) * 4];
                    px[0] = (uint8_t)std::clamp(c.r * 255.f, 0.f, 255.f);
                    px[1] = (uint8_t)std::clamp(c.g * 255.f, 0.f, 255.f);
                    px[2] = (uint8_t)std::clamp(c.b * 255.f, 0.f, 255.f);
                    px[3] = 255;
                }
            ++g_mapVer;
            return;
        }
        float wz = kMapZ0 + g_mapRow + 0.5f;
        for (int x = 0; x < kMapN; ++x) {
            float wx = kMapX0 + x + 0.5f;
            float h = T->groundHeight(wx, wz, 34.f);
            g_mapH[g_mapRow * kMapN + x] = h;
            g_mapMat[g_mapRow * kMapN + x] = T->materialAt({wx, h - 0.3f, wz});
        }
    }
}

std::string mapInfoJson() {
    std::ostringstream o;
    o.setf(std::ios::fixed); o.precision(1);
    auto P = [&](glm::vec3 p) { o << '[' << p.x << ',' << p.z << ']'; };
    const auto& S = Terrain::site();
    o << "{\"n\":" << kMapN << ",\"x0\":" << kMapX0 << ",\"z0\":" << kMapZ0 << ",\"road\":[";
    for (size_t i = 0; i < g_loop.size(); ++i) { if (i) o << ','; P(g_loop[i]); }
    o << "],\"yard\":{\"c\":"; P(S.yardC); o << ",\"r\":" << Terrain::kYardR << ",\"bays\":[";
    if (!g_loop.empty())
    for (int b = 0; b < Y_N; ++b) { if (b) o << ','; o << "{\"n\":\"" << kBayName[b] << "\",\"p\":"; P(g_bays[b].stop + g_bays[b].out * 7.f); o << '}'; }
    o << "]},\"lot\":[";
    P(S.at(Terrain::kLotU0, Terrain::kLotV1)); o << ','; P(S.at(Terrain::kLotU1, Terrain::kLotV1)); o << ',';
    P(S.at(Terrain::kLotU1, Terrain::kLotV0)); o << ','; P(S.at(Terrain::kLotU0, Terrain::kLotV0));
    o << "],\"stalls\":[";
    for (size_t i = 0; i < g_stalls.size(); ++i) { if (i) o << ','; P(g_stalls[i].pos); }
    o << "],\"poi\":[";
    o << "{\"n\":\"Wash bay\",\"k\":\"wash\",\"p\":"; P(g_wash); o << "},";
    o << "{\"n\":\"Dispatch\",\"k\":\"kiosk\",\"p\":"; P(g_kiosk); o << "},";
    o << "{\"n\":\"Site office\",\"k\":\"office\",\"p\":"; P(S.at(4, 20)); o << "},";
    o << "{\"n\":\"Fuel\",\"k\":\"fuel\",\"p\":"; P(S.at(20, 17)); o << "}";
    if (Terrain::kOpenLand) {
        o << ",{\"n\":\"Deposit\",\"k\":\"bay\",\"p\":"; P(Terrain::depositCentre()); o << "}";
        o << ",{\"n\":\"Plant\",\"k\":\"plant\",\"p\":"; P(g_plantC + glm::vec3(std::sin(g_plantYaw), 0, std::cos(g_plantYaw)) * 9.f); o << "}";
    }
    else { o << ",{\"n\":\"Loading bay\",\"k\":\"bay\",\"p\":"; P(g_bay); o << "}"; }
    glm::vec2 pc = Terrain::pitCentre();
    o << "],\"pit\":[" << pc.x << ',' << pc.y << "]}";
    return o.str();
}

std::string hudJson() {
    std::ostringstream o;
    o << "\"mode\":\"" << (g_player.vehicle >= 0 ? g_m[g_player.vehicle].name : std::string("On foot")) << "\",\"prompt\":\"" << escj(g_prompt) << "\"";
    if (g_player.plot >= 0) {
        auto& pl = g_plots[g_player.plot];
        o << ",\"plot\":{\"lift\":" << pl.lift << ",\"lifts\":" << PLOT_LIFTS << ",\"p\":" << pl.progress << "}";
    }
    if (g_player.vehicle >= 0) {
        auto& m = g_m[g_player.vehicle];
        o << ",\"veh\":{\"kmh\":" << phys::vehicleSpeedKmh(m.phys) << ",\"rpm\":" << phys::vehicleRPM(m.phys) << ",\"gear\":" << phys::vehicleGear(m.phys)
          << ",\"load\":" << (m.kind == VK::Excavator ? m.fill : m.payload) << ",\"cap\":" << (m.kind == VK::Excavator ? m.bucketCap : m.cap) << "}";
    }
    {
        static const char* kKind[] = {"truck", "exc", "dozer", "loader", "drill"};
        std::string k = g_player.vehicle >= 0 ? kKind[(int)g_m[g_player.vehicle].kind] : "foot";
        if (g_player.vehicle < 0 && g_prompt.rfind("Dispatch station", 0) == 0) k = "kiosk";
        o << ",\"kind\":\"" << k << "\"";
        if (g_player.vehicle >= 0) {
            auto& m = g_m[g_player.vehicle];
            if (m.kind == VK::Dozer) o << ",\"laser\":" << (g_prog.gate("laser_level") ? "true" : "false");
            if (m.kind == VK::Drill) o << ",\"drilling\":" << (m.drillT >= 0 ? "true" : "false");
        } else {
            o << ",\"digging\":" << (g_player.plot >= 0 ? "true" : "false") << ",\"blastOk\":" << (g_prog.gate("blasting") ? "true" : "false");
        }
    }
    // minimap entities: heading h means forward = (sin h, cos h) in world xz
    {
        char b[96];
        glm::vec3 me = g_player.vehicle >= 0 ? g_m[g_player.vehicle].pos() : phys::characterFeet(g_player.ch);
        float mh = g_player.vehicle >= 0 ? std::atan2(g_m[g_player.vehicle].xform()[2].x, g_m[g_player.vehicle].xform()[2].z) : g_player.yaw;
        std::snprintf(b, sizeof b, ",\"map\":{\"v\":%d,\"me\":[%.1f,%.1f,%.3f],\"cam\":%.3f,\"m\":[", g_mapVer, me.x, me.z, mh, g_camYaw + 3.14159265f);
        o << b;
        for (size_t i = 0; i < g_m.size(); ++i) {
            auto& m = g_m[i];
            glm::vec3 p = m.pos();
            int flag = (int)i == g_player.vehicle ? 1 : (m.acct > 0 || m.netDriver >= 0) ? 3 : m.driver > 0 ? 2 : m.acct < 0 ? 4 : 0;
            std::snprintf(b, sizeof b, "%s[%.1f,%.1f,%.3f,%d,%d]", i ? "," : "", p.x, p.z, std::atan2(m.xform()[2].x, m.xform()[2].z), (int)m.kind, flag);
            o << b;
        }
        o << "],\"c\":[";
        bool first = true;
        for (auto& n : g_npc) {
            if (n.machine >= 0) continue;
            glm::vec3 p = phys::characterFeet(n.p.ch);
            std::snprintf(b, sizeof b, "%s[%.1f,%.1f]", first ? "" : ",", p.x, p.z); first = false;
            o << b;
        }
        o << "],\"p\":[";
        first = true;
        for (size_t a = 1; a < g_accts.size(); ++a) {
            auto& ac = g_accts[a];
            if (!ac.here || !ac.online) continue;
            glm::vec3 p = ac.peer.vehicle >= 0 ? g_m[ac.peer.vehicle].pos() : ac.feet;
            std::snprintf(b, sizeof b, "%s[%.1f,%.1f,\"", first ? "" : ",", p.x, p.z); first = false;
            o << b << escj(ac.name) << "\"]";
        }
        o << "]}";
    }
    o << ",\"yard\":[";
    for (int b = 0; b < Y_N; ++b) { if (b) o << ','; o << "[\"" << kBayName[b] << "\"," << (int)g_bays[b].m3 << "]"; }
    o << "]";
    o << ",\"net\":" << (g_net ? (g_host ? 2 : 1) : 0) << ",\"online\":" << g_playersOnline << ",\"blast\":" << (g_blastCountdown > 0 ? g_blastCountdown : -1);
    o << ",\"crewTasks\":[";
    for (size_t i = 0; i < g_npc.size(); ++i) { if (i) o << ','; o << "\"" << g_npc[i].name << ": " << escj(g_npc[i].task) << "\""; }
    for (size_t i = 0; i < g_helpers.size(); ++i) { if (i || !g_npc.empty()) o << ','; o << "\"" << g_helpers[i].name << ": " << escj(g_helpers[i].task) << "\""; }
    { bool any = !g_npc.empty() || !g_helpers.empty(); for (auto& t : plantTasks()) { if (any) o << ','; any = true; o << "\"" << escj(t) << "\""; } }
    o << "],\"ev\":[";
    for (size_t i = 0; i < g_prog.events.size(); ++i) { if (i) o << ','; o << g_prog.events[i]; }
    o << "],\"lv\":[";
    for (int s = 0; s < SKILL_N; ++s) { if (s) o << ','; o << g_prog.level((Skill)s); }
    o << "],\"total\":" << g_prog.totalLevel();
    g_prog.events.clear();
    return o.str();
}

void qc_net_apply_text(const std::string& all) {
    size_t a = 0;
    while (a < all.size()) {
        size_t b = all.find('\n', a);
        if (b == std::string::npos) b = all.size();
        if (b > a) netApplyLine(all.substr(a, b - a).c_str());
        a = b + 1;
    }
    int online = 1;
    for (size_t i = 1; i < g_accts.size(); ++i) online += g_accts[i].here && g_accts[i].online;
    g_playersOnline = online;
}

std::string tagsJson(const Camera& cam, float aspect) {
    glm::mat4 vp = glm::perspective(cam.fovY, std::max(aspect, 0.1f), 0.1f, 2000.f) * cam.view();
    std::string o = "[";
    char b[96];
    bool first = true;
    for (size_t a = 1; a < g_accts.size(); ++a) {
        auto& ac = g_accts[a];
        if (!ac.here || !ac.online) continue;
        glm::vec3 head;
        if (ac.peer.vehicle >= 0 && ac.peer.vehicle < (int)g_m.size()) head = g_m[ac.peer.vehicle].pos() + glm::vec3(0, 4.2f, 0);
        else head = (ac.peer.ch >= 0 ? phys::characterFeet(ac.peer.ch) : ac.feet) + glm::vec3(0, 2.15f, 0);
        glm::vec4 c = vp * glm::vec4(head, 1.f);
        if (c.w <= 0.2f) continue;
        float d = glm::length(head - cam.pos);
        if (d > 400.f) continue;
        std::snprintf(b, sizeof b, "%s[%.4f,%.4f,%.1f,\"", first ? "" : ",", c.x / c.w, c.y / c.w, d);
        first = false;
        o += b; o += escj(ac.name); o += "\"]";
    }
    return o + "]";
}

}  // namespace game

// minimap pixels for the page: kMapN x kMapN RGBA, row 0 = world z min
extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* qc_minimap() { return game::g_mapRGBA.data(); }

// shared world: state lines out, roster / remote state lines in, terrain bricks both ways (see game_net.inl)
extern "C" EMSCRIPTEN_KEEPALIVE const char* qc_net_state() {
    static std::string s;
    s = game::netState();
    return s.c_str();
}
extern "C" EMSCRIPTEN_KEEPALIVE void qc_net_apply(const char* text) {
    if (!game::g_started) { game::g_lineBacklog += text; game::g_lineBacklog += '\n'; return; }
    game::qc_net_apply_text(text);
}
extern "C" EMSCRIPTEN_KEEPALIVE int qc_bricks_take(int maxBricks) {
    game::g_brickOut.resize((size_t)maxBricks * (4 + Terrain::kBrickBytes));
    return game::T->takeBricks(game::g_brickOut.data(), maxBricks);
}
extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* qc_bricks_buf() { return game::g_brickOut.data(); }
extern "C" EMSCRIPTEN_KEEPALIVE void qc_bricks_put(const uint8_t* p, int count) {
    if (!game::g_started) { game::g_brickBacklog.insert(game::g_brickBacklog.end(), p, p + (size_t)count * (4 + Terrain::kBrickBytes)); return; }
    game::applyBricks(p, count);
}
// tyre and track imprints: 8 m tiles this client changed go out, the world's come in (see imprint.h)
extern "C" EMSCRIPTEN_KEEPALIVE int qc_imprints_take(int maxTiles) {
    game::g_imprintOut.resize((size_t)std::max(maxTiles, 1) * imprint::TILE_RECORD);
    return imprint::takeTiles(game::g_imprintOut.data(), maxTiles);
}
extern "C" EMSCRIPTEN_KEEPALIVE uint8_t* qc_imprints_buf() { return game::g_imprintOut.data(); }
extern "C" EMSCRIPTEN_KEEPALIVE void qc_imprints_put(const uint8_t* p, int count) {
    if (!game::g_started) { game::g_imprintBacklog.insert(game::g_imprintBacklog.end(), p, p + (size_t)count * imprint::TILE_RECORD); return; }
    game::applyImprints(p, count);
}
