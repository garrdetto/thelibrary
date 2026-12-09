// Underground mining (Tunnelling; included by game.cpp after game_haul.inl). The worker drives a hand-mined drive into a
// rock face (level heading) or down from open ground (decline): every round of pick and shovel advances the face and goes
// into the barrows like any other spoil. Every 2 m of new roof needs a steel support arch before the face may advance,
// and every other arch carries a mine lamp. The drive itself is a terrain edit (synced as bricks); arches and lamps are
// fixtures (`U` lines) that the server keeps for everyone. Drives (where a face is and which way it goes) are local:
// anyone can start a new drive at any face, including the end of someone else's tunnel.

void stopDig();
constexpr float kTunHalfW = 1.1f, kTunWall = 1.9f;                 // 2.2 m wide, 3 m to the crown
constexpr float kTunLevelGrade = 0.02f, kTunDeclineGrade = 0.25f;   // drains toward the portal / 1 in 4 down
#define kTunRound (g_tune.tunnelRound)                                 // solid m3 one round of pick and shovel brings down
#define kSupportEvery (g_tune.archEvery)
#define kArchTime (g_tune.archTime)
const float kTunArea = 2.f * kTunHalfW * kTunWall + 0.5f * 3.14159265f * kTunHalfW * kTunHalfW;

struct Drive { glm::vec3 portal{0}; float yaw = 0, grade = 0, driven = 0, supported = 0; int arches = 0; uint32_t seed = 1; };
std::vector<Drive> g_drives;
int g_tun = -1;            // the drive the player works (-1: not tunnelling)
bool g_tunWork = false;    // at (or walking to) the face
float g_tunT = 0, g_archT = -1.f;
bool g_tunOreNoted = false;
std::string g_tunPrompt;

struct Fixture { int kind; glm::vec3 pos; float yaw; };   // 0 support arch, 1 arch with a lamp
std::vector<Fixture> g_fixtures;
std::vector<std::string> g_fixOut;
int g_archModel = -1, g_lampModel = -1, g_lensModel = -1;

glm::vec3 dFwd(const Drive& d) { return {std::sin(d.yaw), 0, std::cos(d.yaw)}; }
glm::vec3 dSide(const Drive& d) { glm::vec3 f = dFwd(d); return {f.z, 0, -f.x}; }
glm::vec3 dAt(const Drive& d, float t) { glm::vec3 p = d.portal + dFwd(d) * t; p.y = d.portal.y - d.grade * t; return p; }

bool inDrive(const Drive& d, glm::vec3 p) {
    glm::vec3 q = p - d.portal, f = dFwd(d), s = dSide(d);
    float t = q.x * f.x + q.z * f.z, u = q.x * s.x + q.z * s.z;
    if (t < -0.2f || t > d.driven + 0.6f || std::fabs(u) > kTunHalfW + 0.4f) return false;
    float floorY = d.portal.y - d.grade * t;
    return p.y > floorY - 1.2f && p.y < floorY + kTunWall + kTunHalfW;
}
int driveAt(glm::vec3 p) {
    for (int i = (int)g_drives.size() - 1; i >= 0; --i) if (inDrive(g_drives[i], p)) return i;
    return -1;
}
glm::vec3 driveMouth(const Drive& d) { return onGround(d.portal - dFwd(d) * 2.2f + glm::vec3(0, 1.5f, 0)); }

// people walk in and out of a drive through its portal, never across the ground over it
glm::vec3 routeVia(glm::vec3 from, glm::vec3 to) {
    int dt = driveAt(to), df = driveAt(from);
    if (dt == df) return to;
    const Drive& d = g_drives[dt >= 0 ? dt : df];
    glm::vec3 mouth = driveMouth(d);
    if (hdist(from, mouth) < 1.4f) return to;
    if (df >= 0) {   // leaving: walk back out along the drive first
        glm::vec3 q = from - d.portal; float t = q.x * dFwd(d).x + q.z * dFwd(d).z;
        if (t < 0.6f) return to;
    }
    return mouth;
}

// ---- fixtures: built meshes (steel set along the drive profile, lamp housing, glowing lens)
void boxInto(std::vector<float>& v, std::vector<uint32_t>& ix, glm::vec3 c, glm::vec3 h, glm::mat3 r) {
    static const glm::vec3 N[6] = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}};
    for (int f = 0; f < 6; ++f) {
        glm::vec3 n = N[f], a = std::fabs(n.y) > 0.5f ? glm::vec3(1, 0, 0) : glm::vec3(0, 1, 0), b = glm::cross(n, a);
        uint32_t base = (uint32_t)(v.size() / 12);
        for (int k = 0; k < 4; ++k) {
            float sa = (k == 1 || k == 2) ? 1.f : -1.f, sb = k >= 2 ? 1.f : -1.f;
            glm::vec3 p = c + r * ((n + a * sa + b * sb) * h);
            glm::vec3 wn = r * n, wt = r * a;
            v.insert(v.end(), {p.x, p.y, p.z, wn.x, wn.y, wn.z, wt.x, wt.y, wt.z, 1.f, sa * 0.5f + 0.5f, sb * 0.5f + 0.5f});
        }
        bool flip = glm::dot(glm::cross(a, b), n) < 0;
        if (flip) ix.insert(ix.end(), {base, base + 2, base + 1, base, base + 3, base + 2});
        else ix.insert(ix.end(), {base, base + 1, base + 2, base, base + 2, base + 3});
    }
}
void buildFixtureModels() {
    if (g_archModel >= 0) return;
    std::vector<float> v; std::vector<uint32_t> ix;
    const float hw = kTunHalfW - 0.1f, wall = kTunWall;
    glm::mat3 I(1.f);
    for (int s = -1; s <= 1; s += 2) {
        boxInto(v, ix, {s * hw, wall * 0.5f, 0}, {0.07f, wall * 0.5f, 0.09f}, I);              // legs
        boxInto(v, ix, {s * hw, 0.03f, 0}, {0.16f, 0.03f, 0.16f}, I);                           // foot plates
        boxInto(v, ix, {s * (hw - 0.12f), wall - 0.25f, 0}, {0.05f, 0.18f, 0.02f}, I);          // knee braces
    }
    const int segs = 9;
    for (int k = 0; k < segs; ++k) {   // the crown: straight pieces round the arch
        float a0 = 3.14159265f * k / segs, a1 = 3.14159265f * (k + 1) / segs, am = (a0 + a1) * 0.5f;
        glm::vec3 c(std::cos(am) * hw, wall + std::sin(am) * hw, 0);
        float len = 2.f * hw * std::sin((a1 - a0) * 0.5f) * 0.5f + 0.02f;
        glm::mat3 r = glm::mat3(glm::rotate(glm::mat4(1), am + 1.5707963f, {0, 0, 1}));
        boxInto(v, ix, c, {len, 0.07f, 0.09f}, r);
    }
    for (int s = -1; s <= 1; s += 2) boxInto(v, ix, {s * hw * 0.6f, wall + hw * 0.78f, 0.55f}, {0.02f, 0.02f, 0.55f}, I);   // tie rods to the next set
    g_archModel = R->meshModel("code_arch", v, ix);
    v.clear(); ix.clear();
    boxInto(v, ix, {0, wall + hw - 0.24f, 0.0f}, {0.1f, 0.07f, 0.16f}, I);   // lamp housing under the crown
    boxInto(v, ix, {0, wall + hw - 0.12f, 0.0f}, {0.02f, 0.06f, 0.02f}, I);  // hanger
    g_lampModel = R->meshModel("code_lamp", v, ix);
    v.clear(); ix.clear();
    boxInto(v, ix, {0, wall + hw - 0.32f, 0.0f}, {0.08f, 0.012f, 0.13f}, I); // lens
    g_lensModel = R->meshModel("code_lamp_lens", v, ix);
}

void addFixture(int kind, glm::vec3 pos, float yaw, bool send) {
    for (auto& f : g_fixtures)
        if (glm::length(f.pos - pos) < 0.5f) { f.kind = std::max(f.kind, kind); f.yaw = yaw; return; }
    g_fixtures.push_back({kind, pos, yaw});
    if (send && g_net) {
        char b[96]; std::snprintf(b, sizeof b, "U %d %.2f %.2f %.2f %.3f", kind, pos.x, pos.y, pos.z, yaw);
        g_fixOut.push_back(b);
    }
}

// ---- starting a drive from a right-click
bool faceAhead(glm::vec3 feet, glm::vec3 dir, float& dist) {
    glm::vec3 hit;
    if (!T->raycast(feet + glm::vec3(0, 1.0f, 0), dir, 6.f, hit)) return false;
    dist = hdist(hit, feet);
    return true;
}
void startTunnel(glm::vec3 p, bool decline) {
    std::string why;
    if (!g_prog.gate("tunnel", &why)) { g_prog.toast("Tunnelling: " + why, "warn"); return; }
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    glm::vec3 dir = flatDir(p - feet, glm::vec3(std::sin(g_player.yaw), 0, std::cos(g_player.yaw)));
    float yaw = std::atan2(dir.x, dir.z);
    // the end of a drive already being worked here: carry on with it
    for (int i = (int)g_drives.size() - 1; i >= 0; --i) {
        Drive& d = g_drives[i];
        if (hdist(dAt(d, d.driven), p) < 3.f && std::fabs(std::remainder(d.yaw - yaw, 6.2831853f)) < 0.5f) {
            stopDig(); g_goal.act = A_NONE;
            g_tun = i; g_tunWork = true; g_tunT = 0;
            return;
        }
    }
    Drive d;
    d.yaw = yaw; d.seed = (uint32_t)(frand() * 1e9f) | 1u;
    if (decline) {
        d.grade = kTunDeclineGrade;
        d.portal = onGround(p);
    } else {
        float dist = 0;
        glm::vec3 from = hdist(p, feet) < 5.f ? feet : p - dir * 1.5f;
        if (!faceAhead(onGround(from), dir, dist)) { g_prog.toast("Stand in front of a rock face to drive a level tunnel, or drive a decline down from open ground.", "warn"); return; }
        glm::vec3 base = onGround(from);
        d.grade = kTunLevelGrade;
        d.portal = base + dir * std::max(0.f, dist - 0.35f);
        d.portal.y = base.y;
    }
    if (d.portal.y < T->origin.y + 6.f) { g_prog.toast("Too close to the bottom of the diggable ground to start a drive here.", "warn"); return; }
    g_drives.push_back(d);
    if (g_drives.size() > 24) g_drives.erase(g_drives.begin());
    stopDig(); g_goal.act = A_NONE;
    g_tun = (int)g_drives.size() - 1; g_tunWork = true; g_tunT = 0;
    g_prog.toast(decline ? "Decline pegged out: dig down at 1 in 4. Set a support arch every 2 m (right-click → Set a support arch, or G)."
                         : "Heading pegged out on the face. Set a support arch every 2 m of new roof (right-click → Set a support arch, or G).", "info");
}
void stopTunnel() { g_tunWork = false; g_archT = -1.f; }

bool tunnelNeedsArch() {
    if (g_tun < 0 || g_tun >= (int)g_drives.size()) return false;
    const Drive& d = g_drives[g_tun];
    return d.driven - d.supported >= kSupportEvery;
}
void setArch() {
    Drive& d = g_drives[g_tun];
    float t = std::max(d.supported + kSupportEvery, d.driven - 0.25f);
    if (d.driven - d.supported < 0.6f) { g_prog.toast("The last arch is right here: drive on before setting another.", "info"); return; }
    t = std::min(t, d.driven - 0.25f);
    int kind = (d.arches % 2 == 0) ? 1 : 0;
    addFixture(kind, dAt(d, t), d.yaw, true);
    d.supported = t; ++d.arches;
    g_prog.award(S_SAFETY, xs(X_ARCH_SAFETY), Src::Manual, "support arch set");
    g_prog.award(S_TUNNEL, xs(X_ARCH_TUNNEL), Src::Manual, kind ? "arch and mine lamp set" : "support arch set");
}

// one round at the face: returns the solid volume brought down (0: waiting, -1: blocked)
float tunnelRound(Drive& d) {
    glm::vec3 face = dAt(d, d.driven), f = dFwd(d);
    if (d.portal.y - d.grade * (d.driven + 1.f) < T->origin.y + 2.f) { g_prog.toast("This drive has reached the bottom of the diggable ground.", "warn"); return -1; }
    glm::vec3 probe = face + f * 0.35f + glm::vec3(0, 1.2f, 0);
    uint8_t mat = T->sdfAt(probe) < 0 ? T->materialAt(probe) : M_DIRT;
    if (hardness(mat) > g_prog.currentTool().maxHardness) {
        g_prog.toast(std::string("The face is ") + matName(mat) + (hardness(mat) == 2 ? " — needs a pick (Hand Digging 20)" : " — needs a jackhammer (Hand Digging 40)"), "warn");
        return -1;
    }
    float adv = kTunRound / kTunArea;
    auto e = T->digDrive(d.portal, f, d.grade, std::max(0.f, d.driven - 0.3f), d.driven + adv, kTunHalfW, kTunWall, d.seed);
    d.driven += adv;
    float solid = std::max(e.removedM3, 0.f);
    if (solid > 0.005f) stowSpoil(solid * 1.25f, mat);
    if (mat == M_ORE && !g_tunOreNoted) { g_tunOreNoted = true; g_prog.toast("Copper ore in the face! Every barrow of it is worth ten of fill at the plant.", "goal"); }
    return solid;
}

// the player's work at the face (called from playerOnFoot instead of the plot branch)
void tunnelOnFoot(float dt, glm::vec3 feet, glm::vec3& mv, float& speed, bool& atDig) {
    Drive& d = g_drives[g_tun];
    glm::vec3 f = dFwd(d), face = dAt(d, d.driven);
    glm::vec3 stand = dAt(d, d.driven - 0.95f);
    g_dig.on = true; g_dig.tunnel = true; g_dig.stand = stand; g_dig.fwd = f; g_dig.side = dSide(d);
    glm::vec3 go = routeVia(feet, stand);
    glm::vec3 dd(go.x - feet.x, 0, go.z - feet.z);
    float L = glm::length(dd);
    if (L > 0.3f || std::fabs(feet.y - stand.y) > 1.4f) {
        if (L > 0.05f) { dd /= L; mv = dd; speed = std::min(L > 10.f ? 4.f : 2.2f, L * 2.5f + 0.4f); g_player.yaw = std::atan2(dd.x, dd.z); }
        g_tunPrompt = "Walking to the tunnel face";
        return;
    }
    atDig = true;
    g_player.yaw = std::atan2(f.x, f.z);
    char b[200];
    if (g_archT >= 0.f) {
        g_archT += dt;
        if (g_archT >= kArchTime) { g_archT = -1.f; setArch(); }
        std::snprintf(b, sizeof b, "Setting a support arch… %d%%", (int)(std::max(g_archT, 0.f) / kArchTime * 100.f));
        g_tunPrompt = b;
        return;
    }
    if (tunnelNeedsArch()) {
        g_tunPrompt = "Unsupported roof: set a support arch before you drive on — [G] or right-click → Set a support arch";
        if (input::pressed('G')) g_archT = 0;
        return;
    }
    if (input::pressed('G') && d.driven - d.supported >= 0.6f) { g_archT = 0; return; }
    if (!canStow(kTunRound * 1.25f)) {
        g_tunT = 0;
        g_tunPrompt = barrowFull(g_barrows[0].load) ? "Wheelbarrow full — [H] wheel it out to the deposit" + std::string(g_helpers.empty() ? "" : " or wait for a helper's barrow")
                                                 : "Nothing to shovel into — bring your wheelbarrow to the face (right-click it → Push wheelbarrow)";
        return;
    }
    glm::vec3 probe = face + f * 0.35f + glm::vec3(0, 1.2f, 0);
    int hard = T->sdfAt(probe) < 0 ? hardness(T->materialAt(probe)) : 1;
    float roundT = g_tune.roundTime * (1.f + 0.5f * (hard - 1)) / g_prog.currentTool().speed / g_tune.tunnelSpeed / (1.f + g_tune.levelBonus * g_prog.level(S_TUNNEL));
    g_tunT += dt;
    g_prog.count(C_IDLE_SECONDS, dt);
    if (g_tunT >= roundT) {
        g_tunT = 0;
        float v = tunnelRound(d);
        if (v < 0) { stopTunnel(); return; }
        if (v > 0) { g_prog.award(S_TUNNEL, v * xs(X_TUNNEL_ROUND), Src::Manual); g_prog.award(S_HAND_DIG, v * xs(X_TUNNEL_HAND), Src::Manual); g_prog.count(C_HAND_M3, v); }
    }
    float depth = std::max(0.f, T->groundHeight(face.x, face.z, face.y + 60.f) - face.y);
    std::snprintf(b, sizeof b, "Tunnelling — %.1f m driven, %.0f m of cover, arch in %.1f m%s  [F] stop", d.driven, depth,
                  std::max(0.f, kSupportEvery - (d.driven - d.supported)), haulStatus().c_str());
    g_tunPrompt = b;
}

// mine lamps near the camera and headlamps on anyone underground
void tunnelLights(const glm::vec3& camPos) {
    static std::vector<std::pair<float, int>> near;
    near.clear();
    for (int i = 0; i < (int)g_fixtures.size(); ++i)
        if (g_fixtures[i].kind == 1) { float d = glm::length(g_fixtures[i].pos - camPos); if (d < 60.f) near.push_back({d, i}); }
    std::sort(near.begin(), near.end());
    std::vector<glm::vec4> pos, col;
    auto head = [&](glm::vec3 feet, float yaw) {
        if (cover::coverAt(feet + glm::vec3(0, 1.0f, 0)) < 0.05f) return;
        glm::vec3 f(std::sin(yaw), 0, std::cos(yaw));
        pos.push_back(glm::vec4(feet + glm::vec3(0, 1.75f, 0) + f * 0.5f, g_tune.headlampRange));
        col.push_back(g_tune.headlamp);
    };
    if (g_player.vehicle < 0) head(phys::characterFeet(g_player.ch), g_player.yaw);
    for (size_t a = 1; a < g_accts.size() && pos.size() < 4; ++a) {
        auto& ac = g_accts[a];
        if (ac.here && ac.online && ac.peer.ch >= 0 && ac.peer.vehicle < 0) head(ac.feet, ac.peer.yaw);
    }
    for (auto& [dist, i] : near) {
        if ((int)pos.size() >= Renderer::kMaxLights) break;
        const Fixture& fx = g_fixtures[i];
        pos.push_back(glm::vec4(fx.pos + glm::vec3(0, kTunWall + kTunHalfW - 0.45f, 0), g_tune.mineLampRange));
        col.push_back(g_tune.mineLamp);
    }
    R->setLights(pos, col);
}

void drawFixtures(const glm::vec3& camPos) {
    if (g_fixtures.empty()) return;
    buildFixtureModels();
    for (auto& fx : g_fixtures) {
        if (glm::length(fx.pos - camPos) > 160.f) continue;
        if (hdist(fx.pos, camPos) < 1.1f && camPos.y > fx.pos.y - 0.5f && camPos.y < fx.pos.y + 3.5f) continue;   // the camera is inside this set's steelwork
        glm::mat4 m = Tr(fx.pos) * Ry(fx.yaw);
        R->draw(g_archModel, m, m, glm::vec4(g_tune.arch, 2.f), 0.35f);
        if (fx.kind == 1) {
            R->draw(g_lampModel, m, m, glm::vec4(g_tune.lampBody, 2.f), 0.2f);
            R->draw(g_lensModel, m, m, glm::vec4(g_tune.lens, 1.f), 0.f, 0.f, glm::vec2(0), glm::ivec2(-1), 1.f);
        }
    }
}

std::string tunnelJson() {
    std::ostringstream o;
    o << "[";
    for (size_t i = 0; i < g_drives.size(); ++i) {
        const Drive& d = g_drives[i];
        glm::vec3 a = d.portal, b = dAt(d, d.driven);
        char t[128]; std::snprintf(t, sizeof t, "%s[%.1f,%.1f,%.1f,%.1f,%.1f]", i ? "," : "", a.x, a.z, b.x, b.z, d.driven);
        o << t;
    }
    o << "]";
    return o.str();
}
