// Hand-crew hauling on open land (included by game.cpp): the player's wheelbarrow, helpers who wheel half of the
// spoil to the deposit, and later a skid loader the worker shovels into, which tips into a dump truck.
// All of this is local to each player's page; the piles it leaves are terrain edits, so everyone sees those.

#define kBarrowCap (g_tune.barrowCap)
#define kSkidCap (g_tune.skidCap)
#define kTruckCap (g_tune.truckCap)
constexpr int kMaxHelpers = 3;
constexpr float kStrokeBulk = 0.125f;   // one shovel stroke, bulked (kStrokeSlice x 1 m2 x 1.25)
// full = can't take another shovelful (or, for the truck, another skid bucket)
bool barrowFull(float load) { return load + kStrokeBulk > kBarrowCap * 1.05f; }
bool skidFull(float load) { return load + kStrokeBulk > kSkidCap * 1.05f; }
bool truckFull(float load) { return load + kSkidCap > kTruckCap * 1.05f; }

// carried: M is its model matrix for this frame (tilted back on its wheel so the grips meet the hands, set by
// holdBarrow); tip >= 0 is the time into tipping it out at the deposit (handles up, wheel rolling forward)
struct Barrow {
    glm::vec3 pos{0}; float yaw = 0, load = 0; uint8_t mat = M_DIRT; int carrier = -1;
    float tip = -1.f, gripH = 0.9f;
    bool held = false; glm::mat4 M{1}, prevM{1}; bool drawn = false;
};
std::vector<Barrow> g_barrows;   // [0] is the player's; helper k pushes g_barrows[k]
enum HelperState { H_FOLLOW, H_TO_DIG, H_WAIT, H_TO_DEPOSIT, H_TIPPING };
struct Helper { std::string name; Look look; bool female = false; Person p; int barrow = -1; int state = H_FOLLOW; std::string task = "Starting"; glm::vec3 dumpAt{0}; };
constexpr float kTipDump = 0.62f, kTipEnd = 1.45f;   // tipping a barrow: the load leaves at kTipDump s, done at kTipEnd
std::vector<Helper> g_helpers;
const char* kHelperNames[kMaxHelpers] = {"Bubba", "Darlene", "Cletus"};
const Look kHelperLooks[kMaxHelpers] = {{2, 2, 1}, {2, 4, 5}, {3, 2, 3}};

enum KinState { K_HOME, K_TO_DIG, K_AT_DIG, K_TO_TRUCK, K_TIPPING, K_TO_DEPOSIT, K_RETURN };
struct Kin {
    glm::vec3 pos{0}; uint8_t mat = M_DIRT; float yaw = 0, load = 0, t = 0; int state = K_HOME; glm::vec3 home{0}, dumpAt{0}; float homeYaw = 0; glm::mat4 prevM{1}; bool drawn = false;
    glm::vec3 wheel[4]{}; float wheelTravel[4] = {}; bool wheelHave = false;   // last printed tyre positions
};
Kin g_skid, g_dumpTruck;

// where the player is digging this frame (set by playerOnFoot)
struct DigSite { bool on = false, tunnel = false; glm::vec3 stand{0}, fwd{0, 0, 1}, side{1, 0, 0}; };
DigSite g_dig;
int g_stowTurn = 0;

// a haul trip the player is on: fetch the barrow, wheel it to the deposit, then walk back to the dig
struct Trip { int stage = 0; bool dump = false, resume = false; glm::vec3 dumpAt{0}, digTarget{0}, digFwd{0, 0, 1}; };
Trip g_trip;
float g_tipHold = -1.f;   // test (offscreen pages): hold the player's barrow at this time into tipping
enum { T_NONE, T_TO_BARROW, T_TO_DEPOSIT, T_TIPPING };

glm::vec3 flatDir(glm::vec3 v, glm::vec3 fallback = glm::vec3(0, 0, 1)) { v.y = 0; return glm::length(v) > 1e-3f ? glm::normalize(v) : fallback; }
bool inDeposit(glm::vec3 p) { return hdist(p, Terrain::depositCentre()) < Terrain::kDepositR; }
// a tipping spot just inside the deposit on the side facing `from`, spread out so the loads build a bank, not a tower
glm::vec3 depositPoint(glm::vec3 from) {
    glm::vec3 c = Terrain::depositCentre();
    glm::vec3 d = flatDir(from - c, glm::vec3(1, 0, 0)), t(-d.z, 0, d.x);
    return onGround(c + d * (Terrain::kDepositR - 5.f - frand() * 6.f) + t * frand(-7.f, 7.f));
}
// a load tipped in the deposit goes on the player's (or their company's) stockpile for the processing plant
void deliverLoad(uint8_t mat, float vol) {
    if (vol < 0.01f || mat >= M_COUNT) return;
    char b[64]; std::snprintf(b, sizeof b, "{\"t\":\"dlv\",\"m\":%d,\"v\":%.3f}", (int)mat, vol);
    g_prog.events.push_back(b);
}
void dumpLoad(glm::vec3 at, float vol, uint8_t mat) {
    if (vol < 0.01f) return;
    if (inDeposit(at)) deliverLoad(mat, vol);
    safePile(onGround(at), vol, spoilMat(mat), (uint32_t)(frand() * 1e9f), 34.f);
}
// where barrow k waits at the dig: the player's on the right of where they stand, helpers' on the left
glm::vec3 barrowSpot(int k) {
    if (g_dig.tunnel) return onGround(g_dig.stand - g_dig.fwd * (1.25f + k * 1.05f) + g_dig.side * (k % 2 ? -0.35f : 0.35f));   // in a line back down the drive
    if (k == 0) return onGround(g_dig.stand + g_dig.side * 1.15f + g_dig.fwd * 0.15f);
    return onGround(g_dig.stand - g_dig.side * (1.2f + (k - 1) * 1.25f) - g_dig.fwd * 0.2f);
}
bool barrowAtDig(int k) {
    const Barrow& b = g_barrows[k];
    if (b.carrier != -1 || !g_dig.on) return false;
    return hdist(b.pos, g_dig.stand) < (g_dig.tunnel ? 5.f : 4.5f);   // within a shovel's throw of where the worker stands
}

bool helperAllowed(int n) {   // the n-th helper (1..3) is open at this level
    static const char* gate[kMaxHelpers] = {"a_helper", "2nd_helper", "3rd_helper"};
    return n >= 1 && n <= kMaxHelpers && g_prog.gate(gate[n - 1]);
}
int helpersWanted() { return (helperAllowed(1) ? 1 : 0) + std::min(g_prog.hired, (helperAllowed(2) ? 1 : 0) + (helperAllowed(3) ? 1 : 0)); }
bool canHire() { return helperAllowed(1) && (int)g_helpers.size() < kMaxHelpers && 1 + g_prog.hired < 1 + (helperAllowed(2) ? 1 : 0) + (helperAllowed(3) ? 1 : 0); }

void spawnHelper() {
    int k = (int)g_helpers.size();
    Helper h;
    h.name = kHelperNames[k]; h.look = kHelperLooks[k]; h.female = k == 1;
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    glm::vec3 at = onGround(feet + glm::vec3(std::cos(k * 2.1f), 0, std::sin(k * 2.1f)) * 3.f);
    h.p.ch = phys::createCharacter(at + glm::vec3(0, 0.3f, 0));
    Barrow b; b.pos = onGround(at + glm::vec3(0.9f, 0, 0)); b.carrier = k + 1;
    g_barrows.push_back(b);
    h.barrow = (int)g_barrows.size() - 1;
    g_helpers.push_back(h);
}

// Shovel spoil from one stroke goes into the skid loader if it's waiting at the dig, otherwise into the barrows parked
// there in turn, so with one helper each barrow takes every other stroke.
bool canStow(float bulk) {
    if (!g_dig.tunnel && g_skid.state == K_AT_DIG && g_skid.load + bulk <= kSkidCap * 1.05f) return true;
    for (size_t k = 0; k < g_barrows.size(); ++k)
        if (barrowAtDig((int)k) && g_barrows[k].load + bulk <= kBarrowCap * 1.05f) return true;
    return false;
}
void stowSpoil(float bulk, uint8_t mat) {
    if (!g_dig.tunnel && g_skid.state == K_AT_DIG && g_skid.load + bulk <= kSkidCap * 1.05f) { g_skid.load += bulk; g_skid.mat = mat; return; }
    std::vector<int> open;
    for (size_t k = 0; k < g_barrows.size(); ++k)
        if (barrowAtDig((int)k) && g_barrows[k].load + bulk <= kBarrowCap * 1.05f) open.push_back((int)k);
    if (open.empty()) return;
    Barrow& b = g_barrows[open[g_stowTurn++ % open.size()]];
    b.load += bulk; b.mat = mat;
}

// ---- kinematic small plant: drives straight over the ground, turning toward its target
bool kinDrive(Kin& k, glm::vec3 target, float speed, float dt, float arriveR = 0.8f) {
    glm::vec3 d(target.x - k.pos.x, 0, target.z - k.pos.z);
    float L = glm::length(d);
    if (L < arriveR) return true;
    float want = std::atan2(d.x, d.z), diff = std::remainder(want - k.yaw, 6.2831853f);
    k.yaw += std::clamp(diff, -1.5f * dt, 1.5f * dt);
    float fwd = std::max(0.15f, std::cos(diff));
    k.pos += glm::vec3(std::sin(k.yaw), 0, std::cos(k.yaw)) * std::min(speed * fwd * dt, L);
    k.pos = onGround(k.pos);
    return false;
}

// The crew's skid loader and dump truck drive kinematically, so their four tyres are printed from the pose. The skid
// loader's tyres always point along the body: when it turns on the spot they scrub sideways, smear and churn the soil.
void stampKin(Kin& k, imprint::Pattern pat, float halfTrack, float halfBase, float width, float depth) {
    glm::vec3 fwd(std::sin(k.yaw), 0, std::cos(k.yaw)), right(std::cos(k.yaw), 0, -std::sin(k.yaw));
    for (int i = 0; i < 4; ++i) {
        glm::vec3 w = k.pos + right * ((i & 1) ? halfTrack : -halfTrack) + fwd * ((i & 2) ? halfBase : -halfBase);
        if (!k.wheelHave) { k.wheel[i] = w; continue; }
        float dist = glm::length(glm::vec2(w.x - k.wheel[i].x, w.z - k.wheel[i].z));
        if (dist > 3.f) { k.wheel[i] = w; continue; }
        if (dist < 0.08f) continue;
        imprint::stamp(k.wheel[i], w, width, depth, pat, k.wheelTravel[i], glm::vec2(fwd.x, fwd.z), 1.f, true);
        k.wheelTravel[i] += dist;
        k.wheel[i] = w;
    }
    k.wheelHave = true;
}

void startHaulTrip(glm::vec3 dumpAt, bool dumpHere) {
    Barrow& b = g_barrows[0];
    if (b.load < 0.02f) { g_prog.toast("Your wheelbarrow is empty", "info"); return; }
    g_trip = Trip{};
    g_trip.dump = true;
    g_trip.dumpAt = dumpHere ? onGround(dumpAt) : depositPoint(b.pos);
    if (g_player.plot >= 0) {
        Plot& pl = g_plots[g_player.plot];
        int ci = PLOT_N / 2, cj = 0;
        plotFind(pl, ci, cj);
        g_trip.resume = true; g_trip.digTarget = plotCell(pl, ci, cj); g_trip.digFwd = glm::vec3(std::sin(pl.yaw), 0, std::cos(pl.yaw));
    }
    if (b.carrier == 0) { g_trip.stage = T_TO_DEPOSIT; goalTo(A_WALK, g_trip.dumpAt, g_trip.dumpAt); }
    else { g_trip.stage = T_TO_BARROW; goalTo(A_WALK, b.pos - flatDir(b.pos - phys::characterFeet(g_player.ch)) * 0.9f, b.pos); }
}
// walk to the barrow, take it, then dig at `target` (the worker brings the barrow to every new dig)
void fetchBarrowThenDig(glm::vec3 target, glm::vec3 fwd) {
    Barrow& b = g_barrows[0];
    g_trip = Trip{};
    g_trip.resume = true; g_trip.digTarget = target; g_trip.digFwd = fwd;
    g_trip.stage = T_TO_BARROW;
    goalTo(A_WALK, b.pos - flatDir(b.pos - phys::characterFeet(g_player.ch)) * 0.9f, b.pos);
}
// start digging at `target`: anywhere on the map, bringing the worker's own barrow along when it was left elsewhere
void digAt(glm::vec3 target, glm::vec3 fwd) {
    const Barrow* b = Terrain::kOpenLand && !g_barrows.empty() ? &g_barrows[0] : nullptr;
    if (b && b->carrier != 0 && hdist(b->pos, target) > 3.5f && !g_prog.gate("skid_loader")) { fetchBarrowThenDig(target, fwd); return; }
    goalTo(A_DIG, target - fwd * 1.05f, target);
    g_goal.face = fwd;
}
void resumeDigAfterTrip() {
    if (!g_trip.resume) return;
    glm::vec3 t = g_trip.digTarget;
    goalTo(A_DIG, t - g_trip.digFwd * 1.05f, t);
    g_goal.face = g_trip.digFwd;
}

// where a barrow's load lands when it is tipped: just beyond the wheel
glm::vec3 tipPoint(const Person& p) { return phys::characterFeet(p.ch) + glm::vec3(std::sin(p.yaw), 0, std::cos(p.yaw)) * 1.75f; }
void updateTrip(float dt) {
    Barrow& b = g_barrows[0];
    if (g_trip.stage == T_TIPPING) {
        if (b.carrier != 0 || g_player.vehicle >= 0) { b.tip = -1.f; g_trip.stage = T_NONE; return; }
        if (g_tipHold >= 0.f) { b.tip = g_tipHold; return; }
        float was = b.tip;
        b.tip += dt;
        if (was < kTipDump && b.tip >= kTipDump) {
            dumpLoad(tipPoint(g_player), b.load, b.mat);
            g_prog.award(S_HAULING, b.load * xs(X_BARROW_TIPPED), Src::Manual, "barrow tipped");
            g_prog.count(C_HAUL_M3, b.load);
            b.load = 0;
        }
        if (b.tip >= kTipEnd) { b.tip = -1.f; g_trip.stage = T_NONE; if (g_goal.act == A_NONE) resumeDigAfterTrip(); }
        return;
    }
    if (g_trip.stage == T_NONE || g_goal.act != A_NONE || g_player.vehicle >= 0) return;
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    if (g_trip.stage == T_TO_BARROW) {
        if (hdist(feet, b.pos) > 2.2f) { g_trip.stage = T_NONE; return; }   // gave up on the way
        b.carrier = 0;
        if (g_trip.dump) { g_trip.stage = T_TO_DEPOSIT; goalTo(A_WALK, g_trip.dumpAt, g_trip.dumpAt); }
        else { g_trip.stage = T_NONE; resumeDigAfterTrip(); }
    } else if (g_trip.stage == T_TO_DEPOSIT) {
        g_trip.stage = T_NONE;
        if (hdist(feet, g_trip.dumpAt) > 2.5f || b.carrier != 0) return;
        g_trip.stage = T_TIPPING; b.tip = 0;   // stops, lifts the handles and tips it out over the wheel
        phys::moveCharacter(g_player.ch, glm::vec3(0), false, 0);
    }
}

void updatePlayerBarrow(bool atDig) {
    Barrow& b = g_barrows[0];
    if (g_player.vehicle >= 0) { if (b.carrier == 0) b.carrier = -1; return; }
    glm::vec3 feet = phys::characterFeet(g_player.ch), fw(std::sin(g_player.yaw), 0, std::cos(g_player.yaw));
    if (b.carrier == 0) {
        if (atDig && g_dig.on) { b.carrier = -1; b.pos = barrowSpot(0); b.yaw = std::atan2(g_dig.fwd.x, g_dig.fwd.z); }
        else { b.pos = onGround(feet + fw * 0.95f); b.yaw = g_player.yaw; }
    } else if (b.carrier == -1 && !g_dig.on && g_trip.stage == T_NONE) {
        // walking off from a dig takes the barrow along
        if (hdist(feet, b.pos) < 1.7f && glm::length(glm::vec2(phys::characterVelocity(g_player.ch).x, phys::characterVelocity(g_player.ch).z)) > 0.5f) b.carrier = 0;
    }
}

void updateHelpers(float dt) {
    while ((int)g_helpers.size() < helpersWanted()) {
        spawnHelper();
        g_prog.toast(g_helpers.back().name + " has come to help: they'll wheel every other shovelful to the deposit.", "unlock");
    }
    glm::vec3 pf = phys::characterFeet(g_player.ch), pfw(std::sin(g_player.yaw), 0, std::cos(g_player.yaw));
    for (size_t i = 0; i < g_helpers.size(); ++i) {
        Helper& h = g_helpers[i];
        int k = (int)i + 1;
        Barrow& b = g_barrows[h.barrow];
        glm::vec3 feet = phys::characterFeet(h.p.ch);
        bool pushing = true;
        if (h.state != H_TO_DEPOSIT && h.state != H_TIPPING && (barrowFull(b.load) || (!g_dig.on && b.load > 0.05f))) {
            h.state = H_TO_DEPOSIT; h.dumpAt = depositPoint(feet);
        }
        switch (h.state) {
            case H_TO_DEPOSIT:
                walkTo(h.p, h.dumpAt, 2.4f);
                h.task = "Wheeling a load to the deposit";
                if (arrived(h.p, h.dumpAt, 1.3f)) { h.state = H_TIPPING; b.tip = 0; }
                break;
            case H_TIPPING: {
                phys::moveCharacter(h.p.ch, glm::vec3(0), false, 0);
                h.task = "Tipping a load at the deposit";
                float was = std::max(b.tip, 0.f);
                b.tip = was + dt;
                if (was < kTipDump && b.tip >= kTipDump) {
                    dumpLoad(tipPoint(h.p), b.load, b.mat);
                    g_prog.award(S_HAULING, b.load * xs(X_HELPER_BARROW), Src::Auto);
                    g_prog.count(C_HAUL_M3, b.load);
                    b.load = 0;
                }
                if (b.tip >= kTipEnd) { b.tip = -1.f; h.state = g_dig.on ? H_TO_DIG : H_FOLLOW; }
                break;
            }
            case H_WAIT:
                if (!g_dig.on || hdist(b.pos, g_dig.stand) > 4.5f) { h.state = g_dig.on ? H_TO_DIG : H_FOLLOW; break; }
                pushing = false;
                phys::moveCharacter(h.p.ch, glm::vec3(0), false, 0);
                h.p.yaw = std::atan2(g_dig.fwd.x, g_dig.fwd.z);
                { char t[64]; std::snprintf(t, sizeof t, "Waiting at the dig (barrow %d%%)", (int)(b.load / kBarrowCap * 100.f)); h.task = t; }
                break;
            case H_TO_DIG: {
                if (!g_dig.on) { h.state = H_FOLLOW; break; }
                glm::vec3 spot = barrowSpot(k), stand = spot - g_dig.fwd * 0.95f;
                walkTo(h.p, stand, 2.6f);
                h.task = "Bringing a barrow to the dig";
                if (arrived(h.p, stand, 0.9f)) {
                    b.carrier = -1; b.pos = spot; b.yaw = std::atan2(g_dig.fwd.x, g_dig.fwd.z);
                    h.state = H_WAIT; pushing = false;
                }
                break;
            }
            default: {   // follow the player around, a few paces behind
                if (g_dig.on) { h.state = H_TO_DIG; break; }
                glm::vec3 side(pfw.z, 0, -pfw.x);
                glm::vec3 t = pf - pfw * (2.6f + 0.6f * k) + side * ((k % 2) ? 1.6f : -1.6f) * (float)((k + 1) / 2);
                if (hdist(feet, t) > 2.5f) walkTo(h.p, t, hdist(feet, t) > 12.f ? 4.f : 2.4f);
                else phys::moveCharacter(h.p.ch, glm::vec3(0), false, 0);
                h.task = "Standing by";
            }
        }
        if (pushing) { b.carrier = k; b.pos = onGround(feet + glm::vec3(std::sin(h.p.yaw), 0, std::cos(h.p.yaw)) * 0.95f); b.yaw = h.p.yaw; }
    }
}

// the skid loader waits beside the worker; full, it tips into the dump truck, which takes full loads to the deposit
void updateSkid(float dt) {
    bool ok = g_prog.gate("skid_loader");
    static bool announced = false;
    if (ok && !announced) {
        announced = true;
        if (g_prog.level(S_HAND_DIG) > 1) g_prog.toast("Skid loader unlocked: shovel into its bucket at the dig; it tips into the dump truck.", "unlock");
    }
    if (!ok) return;
    Kin& s = g_skid; Kin& tr = g_dumpTruck;
    const bool digOn = g_dig.on && !g_dig.tunnel;   // the skid loader and truck don't fit a hand-driven drive
    glm::vec3 truckSpot = g_dig.stand - g_dig.fwd * 9.f + g_dig.side * 4.5f;
    glm::vec3 skidSpot = g_dig.stand + g_dig.side * 4.3f + g_dig.fwd * 0.2f;   // bucket lip about a shovel's throw from the worker
    // dump truck
    switch (tr.state) {
        case K_HOME: case K_RETURN:
            if (digOn) { if (kinDrive(tr, truckSpot, 5.f, dt, 1.2f)) { tr.state = K_AT_DIG; tr.yaw = std::atan2(g_dig.fwd.x, g_dig.fwd.z); } }
            else if (tr.state == K_RETURN && kinDrive(tr, tr.home, 5.f, dt, 1.2f)) { tr.state = K_HOME; tr.yaw = tr.homeYaw; }
            break;
        case K_AT_DIG:
            if (truckFull(tr.load) || (!digOn && tr.load > 0.3f && s.state != K_TO_TRUCK)) { tr.state = K_TO_DEPOSIT; tr.dumpAt = depositPoint(tr.pos); }
            else if (digOn && hdist(tr.pos, g_dig.stand) > 18.f) tr.state = K_RETURN;
            break;
        case K_TO_DEPOSIT:
            if (kinDrive(tr, tr.dumpAt, 6.f, dt, 1.5f)) { tr.state = K_TIPPING; tr.t = 0; }
            break;
        case K_TIPPING:
            tr.t += dt;
            if (tr.t > 2.5f) {
                glm::vec3 back = tr.pos - glm::vec3(std::sin(tr.yaw), 0, std::cos(tr.yaw)) * 4.f;
                dumpLoad(back, tr.load, tr.mat);
                g_prog.award(S_HAULING, tr.load * xs(X_TRUCK_TIPPED), Src::Auto, "truck tipped at the deposit");
                g_prog.count(C_HAUL_M3, tr.load);
                tr.load = 0; tr.state = K_RETURN;
            }
            break;
    }
    // skid loader
    switch (s.state) {
        case K_HOME: case K_RETURN:
            if (digOn && !skidFull(s.load)) { s.state = K_TO_DIG; }
            else if (s.load > 0.05f && tr.state == K_AT_DIG) s.state = K_TO_TRUCK;
            else if (s.state == K_RETURN && kinDrive(s, s.home, 3.5f, dt, 1.f)) { s.state = K_HOME; s.yaw = s.homeYaw; }
            break;
        case K_TO_DIG:
            if (!digOn) { s.state = K_RETURN; break; }
            if (kinDrive(s, skidSpot, 3.5f, dt, 0.6f)) { s.state = K_AT_DIG; s.yaw = std::atan2(-g_dig.side.x, -g_dig.side.z); }
            break;
        case K_AT_DIG:
            if ((skidFull(s.load) || (!digOn && s.load > 0.05f)) && tr.state == K_AT_DIG) s.state = K_TO_TRUCK;
            else if (digOn && hdist(s.pos, g_dig.stand) > 5.f) s.state = K_TO_DIG;
            break;
        case K_TO_TRUCK: {
            if (tr.state != K_AT_DIG) break;
            glm::vec3 tside(std::cos(tr.yaw), 0, -std::sin(tr.yaw));
            glm::vec3 at = tr.pos + tside * 3.4f;
            if (kinDrive(s, at, 3.5f, dt, 0.8f)) { s.state = K_TIPPING; s.t = 0; s.yaw = std::atan2(-tside.x, -tside.z); }
            break;
        }
        case K_TIPPING:
            s.t += dt;
            if (s.t > 1.4f) {
                tr.load += s.load; tr.mat = s.mat;
                g_prog.award(S_LOADING, s.load * xs(X_SKID_LOAD), Src::Auto);
                s.load = 0; s.state = digOn ? K_TO_DIG : K_RETURN;
            }
            break;
        default: s.state = K_RETURN;
    }
    stampKin(s, imprint::SKID_BAR, 0.55f, 0.5f, 0.3f, 0.04f + 0.012f * s.load / kSkidCap);
    stampKin(tr, imprint::HAUL_CHEVRON, 1.0f, 1.1f, 0.42f, 0.05f + 0.025f * std::min(tr.load / kTruckCap, 1.f));
}

void initHaul() {
    const auto& S = Terrain::site();
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    Barrow b; b.pos = onGround(feet + S.side * 1.4f); b.yaw = yawOf(S.dir);
    g_barrows.clear(); g_barrows.push_back(b);
    g_skid.home = g_skid.pos = onGround(S.at(12.f, -12.f)); g_skid.homeYaw = g_skid.yaw = yawOf(S.side);
    g_dumpTruck.home = g_dumpTruck.pos = onGround(S.at(12.f, -26.f)); g_dumpTruck.homeYaw = g_dumpTruck.yaw = yawOf(S.side);
}

void updateHaul(float dt, bool atDig) {
    if (!Terrain::kOpenLand || g_barrows.empty()) return;
    updatePlayerBarrow(atDig);
    updateTrip(dt);
    updateHelpers(dt);
    updateSkid(dt);
}

// crew-panel lines for the skid loader and dump truck once they're unlocked
std::vector<std::string> plantTasks() {
    std::vector<std::string> v;
    if (!Terrain::kOpenLand || !g_prog.gate("skid_loader")) return v;
    static const char* kSkid[] = {"Parked", "Driving to the dig", "Waiting at the dig", "Driving to the dump truck", "Tipping into the truck", "", "Heading back"};
    static const char* kTruck[] = {"Parked", "", "Waiting behind the dig", "", "Tipping at the deposit", "Hauling to the deposit", "Returning"};
    char b[128];
    std::snprintf(b, sizeof b, "Skid loader: %s (%d%%)", kSkid[g_skid.state], (int)(g_skid.load / kSkidCap * 100.f)); v.push_back(b);
    std::snprintf(b, sizeof b, "Dump truck: %s (%d%%)", kTruck[g_dumpTruck.state], (int)(g_dumpTruck.load / kTruckCap * 100.f)); v.push_back(b);
    return v;
}

std::string haulStatus() {
    const Barrow& b = g_barrows.empty() ? Barrow{} : g_barrows[0];
    char t[96];
    if (g_skid.state == K_AT_DIG) std::snprintf(t, sizeof t, " · skid loader %d%%", (int)(g_skid.load / kSkidCap * 100.f));
    else std::snprintf(t, sizeof t, " · barrow %d%%", (int)(b.load / kBarrowCap * 100.f));
    return t;
}

// ---- the worker's hands on the barrow
// Wheelbarrow model (data/models/wheelbarrow): axle at kAxle, grips at (±kGripX, kGripY, kGripZ), handles along Z.
// Pushing, the barrow pivots on its wheel until the grips sit where the worker's hands hang with the arms nearly
// straight and a little ahead of the hips, the back bent forward; the hands are then laid on the grips (two-bone IK)
// and closed round them. Tipping, the handles go up toward chest height and the load slides out over the wheel.
constexpr glm::vec3 kAxle(0, 0.225f, 0.4875f);
constexpr float kWheelR = 0.222f, kGripX = 0.195f, kGripY = 0.605f, kGripZ = -0.68f;
float tipShare(float t) { return t < 0 ? 0.f : glm::smoothstep(0.f, 0.5f, t) * (1.f - glm::smoothstep(0.95f, kTipEnd, t)); }

void holdBarrow(Person& p, const anim::Set& S, Barrow& b, float dt) {
    anim::Animator& a = p.an;
    const anim::Rig& rg = anim::rigOf(S);
    if (!rg.built || a.global.empty()) return;
    glm::vec3 feet = phys::characterFeet(p.ch);
    glm::mat4 toWorld = Tr(feet) * Ry(p.yaw);
    float s = tipShare(b.tip);
    a.lean(S, glm::mix(0.16f, 0.04f, s));
    glm::vec3 sh = (a.jointPos(rg.arm[0]) + a.jointPos(rg.arm[1])) * 0.5f;
    float reach = std::min(a.armReach(S, 0), a.armReach(S, 1));
    float gz = glm::mix(0.30f, 0.52f, s);
    float dz = gz - sh.z, r2 = reach * reach * 0.88f - dz * dz;
    float hPush = sh.y - std::sqrt(std::max(r2, 0.04f));
    if (!b.held) b.gripH = hPush;
    b.gripH += (hPush - b.gripH) * std::min(1.f, dt * 5.f);
    float h = glm::mix(b.gripH, sh.y - 0.17f, s);
    const glm::vec3 rel(0, kGripY - kAxle.y, kGripZ - kAxle.z);   // grip from the axle, centre line
    const float R = std::sqrt(rel.y * rel.y + rel.z * rel.z), phi0 = std::atan2(rel.y, -rel.z);
    float theta = 0, wg = 0;
    glm::vec3 axle(0);
    for (int it = 0; it < 3; ++it) {
        float sn = std::clamp((h - wg - kWheelR) / R, std::sin(phi0), std::sin(1.3f));
        theta = std::asin(sn) - phi0;
        axle = glm::vec3(0, wg + kWheelR, gz + R * std::cos(theta + phi0));
        glm::vec3 w = glm::vec3(toWorld * glm::vec4(axle, 1));
        wg = T->groundHeight(w.x, w.z, feet.y + 1.5f) - feet.y;
    }
    axle.y = wg + kWheelR;
    glm::mat4 Mb = Tr(axle) * glm::rotate(glm::mat4(1), theta, glm::vec3(1, 0, 0)) * Tr(-kAxle);
    b.M = toWorld * Mb;
    b.held = true;
    glm::vec3 along = glm::normalize(glm::vec3(Mb * glm::vec4(0, 0, 1, 0)));
    for (int side = 0; side < 2; ++side) {
        glm::vec3 g = glm::vec3(Mb * glm::vec4(side ? -kGripX : kGripX, kGripY, kGripZ, 1));
        a.reach(S, side, g, along);
        a.grip(S, side, 1.f);
    }
}

// a mound of spoil built at its true size (rx, rz: footprint radii, h: height), lumpy, for the barrow tray and the
// machines' bodies; true size rather than a scaled unit mound so its normals (and so its shading) stay right
int heapModel(const char* name, float rx, float h, float rz) {
    static std::map<std::string, int> built;
    if (auto it = built.find(name); it != built.end()) return it->second;
    const int rings = 10, segs = 28;
    auto hgt = [&](float x, float z) {   // x, z in -1..1
        float u = std::min(1.f, x * x + z * z);
        float lump = 0.16f * std::sin(x * 7.3f + 1.3f) * std::sin(z * 6.1f + 0.4f) + 0.09f * std::sin(x * 13.f - z * 11.f + 2.f) +
                     0.05f * std::sin(x * 23.f + z * 19.f) * std::sin(z * 17.f - 1.f);
        return h * std::pow(1.f - u, 0.45f) * (0.9f + lump);
    };
    std::vector<float> v; std::vector<uint32_t> ix;
    auto vert = [&](float x, float z) {
        float e = 0.01f;
        glm::vec3 dx(2.f * e * rx, hgt(x + e, z) - hgt(x - e, z), 0), dz(0, hgt(x, z + e) - hgt(x, z - e), 2.f * e * rz);
        glm::vec3 n = glm::normalize(glm::cross(dz, dx)), t = glm::normalize(dx);
        v.insert(v.end(), {x * rx, hgt(x, z), z * rz, n.x, n.y, n.z, t.x, t.y, t.z, 1.f, x * rx * 2.f, z * rz * 2.f});
    };
    vert(0, 0);
    for (int r = 1; r <= rings; ++r)
        for (int k = 0; k < segs; ++k) {
            float rr = (float)r / rings, an = 6.2831853f * k / segs;
            vert(std::sin(an) * rr, std::cos(an) * rr);
        }
    for (int k = 0; k < segs; ++k) ix.insert(ix.end(), {0u, (uint32_t)(1 + k), (uint32_t)(1 + (k + 1) % segs)});
    for (int r = 1; r < rings; ++r)
        for (int k = 0; k < segs; ++k) {
            uint32_t a0 = 1 + (r - 1) * segs + k, a1 = 1 + (r - 1) * segs + (k + 1) % segs, b0 = a0 + segs, b1 = a1 + segs;
            ix.insert(ix.end(), {a0, b0, b1, a0, b1, a1});
        }
    return built[name] = R->meshModel(name, v, ix);
}
// the barrow's load in six steps, from a skim on the tray floor to heaped above the rim
int barrowHeap(float f) {   // its edge runs into the tray's sides, so only the loose top shows
    static const char* names[6] = {"code_heap_b0", "code_heap_b1", "code_heap_b2", "code_heap_b3", "code_heap_b4", "code_heap_b5"};
    int i = std::clamp((int)std::lround(f * 5.f), 0, 5);
    float fs = glm::mix(0.72f, 1.f, i / 5.f);
    return heapModel(names[i], 0.34f * fs, 0.03f + 0.08f * i / 5.f, 0.46f * fs);
}
glm::vec4 spoilTint(uint8_t mat) {   // linear albedo
    switch (mat) {
        case M_TOPSOIL: return {0.11f, 0.075f, 0.05f, 1};
        case M_DIRT: return {0.2f, 0.13f, 0.08f, 1};
        case M_GRAVEL: return {0.27f, 0.25f, 0.22f, 1};
        case M_MARBLE: return {0.7f, 0.69f, 0.64f, 1};
        case M_ORE: return {0.12f, 0.1f, 0.085f, 1};
        case M_GRANITE: return {0.22f, 0.21f, 0.2f, 1};
        default: return {0.33f, 0.31f, 0.27f, 1};
    }
}

template <class DrawPerson>
void drawHaul(DrawPerson& drawPerson) {
    if (!Terrain::kOpenLand) return;
    int barrowM = R->model("wheelbarrow");
    for (auto& b : g_barrows) {
        glm::mat4 m = b.held && b.carrier >= 0 ? b.M : Tr(b.pos) * Ry(b.yaw);
        if (!b.drawn) b.prevM = m;
        R->draw(barrowM, m, b.prevM, glm::vec4(1), 0.25f);
        float f = std::min(b.load / kBarrowCap, 1.1f) * (1.f - glm::smoothstep(0.3f, kTipDump, b.tip));
        if (f > 0.02f) {   // the load settles level in the tray and mounds above the rim as it fills
            float fc = std::min(f, 1.f), fs = glm::mix(0.6f, 1.f, fc), slide = 0.25f * glm::smoothstep(0.25f, kTipDump, b.tip);
            glm::mat4 hm = m * Tr({0, 0.31f + 0.26f * fc, 0.14f + 0.04f * (1.f - fs) + slide});
            R->draw(barrowHeap(fc), hm, hm, spoilTint(spoilMat(b.mat)), 0.3f);
        }
        b.prevM = m; b.drawn = true;
    }
    for (auto& h : g_helpers) drawPerson(h.p, h.female ? "worker_orange_f" : "worker_orange", glm::vec4(1), h.look, false);
    auto drawKin = [&](Kin& k, const char* model, const char* heapName, float scale, glm::vec3 heapAt, glm::vec3 heapSize, float cap) {
        glm::mat4 m = Tr(k.pos) * Ry(k.yaw) * glm::scale(glm::mat4(1), glm::vec3(scale));
        if (!k.drawn) k.prevM = m;
        glm::vec4 tint(1, 1, 1, 2);
        R->draw(R->model(model), m, k.prevM, tint, 0.35f);
        if (k.load > 0.05f) {
            float f = std::min(k.load / cap, 1.1f);
            glm::mat4 hm = m * Tr(heapAt - glm::vec3(0, heapSize.y * (0.9f - 0.6f * std::min(f, 1.f)), 0)) * glm::scale(glm::mat4(1), glm::vec3(0.7f + 0.3f * std::min(f, 1.f)));
            R->draw(heapModel(heapName, heapSize.x * 0.5f, heapSize.y, heapSize.z * 0.5f), hm, hm, spoilTint(spoilMat(k.mat)), 0.3f);
        }
        k.prevM = m; k.drawn = true;
    };
    drawKin(g_skid, "wheel_loader", "code_heap_skid", 0.45f, {0, 1.4f, 3.4f}, {1.2f, 0.6f, 0.8f}, kSkidCap);
    drawKin(g_dumpTruck, "haul_truck", "code_heap_truck", 0.5f, {0, 2.55f, -1.7f}, {1.55f, 0.85f, 1.95f}, kTruckCap);
}
