// Shared world (included by game.cpp, inside namespace game).
//
// The page (web/net.js) relays text lines between this client and the site's QuarryWorld server, which forwards
// them to everyone else in the world and keeps the authoritative list of accounts, machine owners and the host.
//
// Authority: every client simulates every machine, but only one client's simulation of a machine counts. That is
// whoever drives it; for an empty machine, its owner while they're online; for the crew's machines, unclaimed ones
// and machines whose owner is offline, the host (the server picks one, and a new one when the host leaves). The
// host also runs the crew. Everyone else follows the authority's body states with dead reckoning, so a remote
// truck still collides properly with the local player. Terrain edits travel as 8x8x8-voxel bricks (Terrain::record).
//
// Lines from the engine (qc_net_state):           Lines into the engine (qc_net_apply), <a> = account index here:
//   P x y z yaw veh plot                             A <a> <online> <offlineSeconds> <name>   roster entry
//   L skin hair hairCol vest trim female             S <a> <line>                            a P or L line from <a>
//   M i <body 13> swing boom stick bucket blade      M i ... (from the machine's authority)
//     lift drill payload loadMat dirt autopilot      N k ... (from the host)
//     fill driverCode                                O i <a|-1>                              owner of machine i
//   N k x y z yaw machine plot                       H <0|1>                                 this client is the host
//   E claim i | E release i (events)                 X <a>                                   account <a> left the world
//                                                    T i <body 13> payload loadMat dirt      restore a saved machine pose

bool g_net = false;     // joined (or joining) a shared world
bool g_host = false;    // this client runs the crew and the unclaimed machines
std::vector<std::string> g_netEvents;

struct NetMachine { phys::BodyState body; float joints[7] = {}; float fill = 0; float age = 0; bool have = false; };
std::vector<NetMachine> g_netM;
struct NetNpc { glm::vec3 feet{0}; float yaw = 0; int plot = -1; bool have = false; };
std::vector<NetNpc> g_netN;

bool simLocal(const Machine& m) {
    if (!g_net) return true;
    if (m.driver == PLAYER) return true;
    if (m.netDriver >= 0) return false;
    if (m.driver > 0) return g_host;
    if (m.acct == 0) return true;
    if (m.acct < 0 || m.acct >= (int)g_accts.size() || !g_accts[m.acct].online) return g_host;
    return false;
}

void netEvent(const char* kind, int machine) { if (g_net) g_netEvents.push_back(std::string(kind) + " " + std::to_string(machine)); }

// a remote machine: steer the local body toward the authority's dead-reckoned pose
void netFollow(Machine& m, int i, float dt) {
    if (i >= (int)g_netM.size() || !g_netM[i].have) return;
    NetMachine& n = g_netM[i];
    n.age += dt;
    float lead = std::min(n.age, 0.5f);
    phys::BodyState cur = phys::vehicleBodyState(m.phys), want = n.body;
    want.pos += n.body.lin * lead;
    float k = std::min(1.f, dt * 8.f);
    glm::vec3 err = want.pos - cur.pos;
    phys::BodyState s = want;
    if (glm::length(err) < 6.f) s.pos = cur.pos + err * k;   // farther than that: snap
    glm::quat qc(cur.rot.w, cur.rot.x, cur.rot.y, cur.rot.z), qw(want.rot.w, want.rot.x, want.rot.y, want.rot.z);
    glm::quat q = glm::slerp(qc, qw, k);
    s.rot = {q.x, q.y, q.z, q.w};
    phys::setVehicleBodyState(m.phys, s);
    m.swing = n.joints[0]; m.boom = n.joints[1]; m.stick = n.joints[2]; m.bucket = n.joints[3];
    m.blade = n.joints[4]; m.lift = n.joints[5]; m.drillT = n.joints[6]; m.fill = n.fill;
}

Account& acctAt(int a) {
    while ((int)g_accts.size() <= a) g_accts.push_back({"", false, 0});
    return g_accts[a];
}

void netApplyLine(const char* ln) {
    int a = 0, i = 0, on = 0;
    float f[32];
    char name[80] = {};
    switch (ln[0]) {
        case 'H': if (std::sscanf(ln, "H %d", &on) == 1) g_host = on != 0; break;
        case 'A':
            if (std::sscanf(ln, "A %d %d %f %79s", &a, &on, &f[0], name) == 4 && a > 0 && a < 256) {
                Account& ac = acctAt(a);
                ac.name = name; ac.online = on != 0; ac.offlineFor = f[0];
                if (!ac.online && ac.peer.ch >= 0) phys::teleportCharacter(ac.peer.ch, glm::vec3(0, -500.f, 0));
            }
            break;
        case 'X':
            if (std::sscanf(ln, "X %d", &a) == 1 && a > 0 && a < (int)g_accts.size()) {
                Account& ac = g_accts[a];
                ac.here = false;
                if (ac.peer.ch >= 0) phys::teleportCharacter(ac.peer.ch, glm::vec3(0, -500.f, 0));
                for (auto& m : g_m) if (m.netDriver == a) m.netDriver = -1;
            }
            break;
        case 'O':
            if (std::sscanf(ln, "O %d %d", &i, &a) == 2 && i >= 0 && i < (int)g_m.size() && a >= -1 && a < 256) {
                Machine& m = g_m[i];
                if (a > 0) acctAt(a);
                if (a != 0 && g_player.vehicle == i) {
                    exitMachine();
                    g_prog.toast(m.name + " was claimed by " + (a > 0 ? g_accts[a].name : std::string("another worker")) + " first", "warn");
                }
                m.acct = a;
            }
            break;
        case 'S': {
            int n = 0;
            if (std::sscanf(ln, "S %d %n", &a, &n) < 1 || a <= 0 || a >= 256) break;
            Account& ac = acctAt(a);
            const char* rest = ln + n;
            int veh = -1, plot = -1, female = 0;
            if (rest[0] == 'P' && std::sscanf(rest, "P %f %f %f %f %d %d", &f[0], &f[1], &f[2], &f[3], &veh, &plot) == 6) {
                if (ac.peer.ch < 0) ac.peer.ch = phys::createCharacter(glm::vec3(f[0], f[1] + 0.2f, f[2]));
                ac.here = true;
                ac.feet = {f[0], f[1], f[2]}; ac.peer.yaw = f[3]; ac.peer.plot = plot;
                for (auto& m : g_m) if (m.netDriver == a) m.netDriver = -1;
                ac.peer.vehicle = veh >= 0 && veh < (int)g_m.size() ? veh : -1;
                if (ac.peer.vehicle >= 0) g_m[ac.peer.vehicle].netDriver = a;
                phys::teleportCharacter(ac.peer.ch, ac.peer.vehicle >= 0 ? ac.feet + glm::vec3(0, 40.f, 0) : ac.feet);
            } else if (rest[0] == 'L' && std::sscanf(rest, "L %d %d %d %f %f %d", &ac.look.skin, &ac.look.hair, &ac.look.hairCol, &f[0], &f[1], &female) == 6) {
                ac.outfit = {f[0], f[1]}; ac.female = female != 0;
            }
            break;
        }
        case 'M': {
            if (std::sscanf(ln, "M %d %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f",
                            &i, &f[0], &f[1], &f[2], &f[3], &f[4], &f[5], &f[6], &f[7], &f[8], &f[9], &f[10], &f[11], &f[12],
                            &f[13], &f[14], &f[15], &f[16], &f[17], &f[18], &f[19], &f[20], &f[21], &f[22], &f[23], &f[24], &f[25]) != 27) break;
            if (i < 0 || i >= (int)g_m.size()) break;
            Machine& m = g_m[i];
            if (simLocal(m)) break;   // ours: ignore stale copies
            if ((int)g_netM.size() < (int)g_m.size()) g_netM.resize(g_m.size());
            NetMachine& n = g_netM[i];
            n.body.pos = {f[0], f[1], f[2]}; n.body.rot = {f[3], f[4], f[5], f[6]};
            n.body.lin = {f[7], f[8], f[9]}; n.body.ang = {f[10], f[11], f[12]};
            for (int j = 0; j < 7; ++j) n.joints[j] = f[13 + j];
            n.age = 0; n.have = true;
            float payload = f[20];
            if (std::fabs(payload - m.payload) > 0.01f) { m.payload = payload; phys::setVehiclePayload(m.phys, payload * 1800.f); }
            m.loadMat = (uint8_t)f[21]; m.dirt = f[22]; m.autopilot = f[23] != 0; n.fill = f[24];
            break;
        }
        case 'T': {
            if (std::sscanf(ln, "T %d %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f %f", &i, &f[0], &f[1], &f[2], &f[3], &f[4], &f[5], &f[6],
                            &f[7], &f[8], &f[9], &f[10], &f[11], &f[12], &f[13], &f[14], &f[15]) != 17) break;
            if (i < 0 || i >= (int)g_m.size() || g_m[i].driver != -1 || i == g_player.vehicle) break;
            Machine& m = g_m[i];
            phys::BodyState b;
            b.pos = {f[0], f[1], f[2]}; b.rot = {f[3], f[4], f[5], f[6]};
            phys::setVehicleBodyState(m.phys, b);
            m.payload = f[13]; phys::setVehiclePayload(m.phys, m.payload * 1800.f);
            m.loadMat = (uint8_t)f[14]; m.dirt = f[15]; m.lastWheels.clear(); m.havePrev = false;
            break;
        }
        case 'U': {
            if (std::sscanf(ln, "U %d %f %f %f %f", &i, &f[0], &f[1], &f[2], &f[3]) == 5 && (i == 0 || i == 1)) netFixture(i, {f[0], f[1], f[2]}, f[3]);
            break;
        }
        case 'N': {
            int machine = -1, plot = -1;
            if (std::sscanf(ln, "N %d %f %f %f %f %d %d", &i, &f[0], &f[1], &f[2], &f[3], &machine, &plot) != 7) break;
            if (g_host || i < 0 || i >= (int)g_npc.size()) break;
            if ((int)g_netN.size() < (int)g_npc.size()) g_netN.resize(g_npc.size());
            g_netN[i] = {{f[0], f[1], f[2]}, f[3], plot, true};
            break;
        }
    }
}

// crew on a client that isn't the host: placed where the host's crew are
void followNpcs() {
    for (size_t i = 0; i < g_npc.size() && i < g_netN.size(); ++i) {
        if (!g_netN[i].have) continue;
        Npc& n = g_npc[i];
        n.p.yaw = g_netN[i].yaw; n.p.plot = g_netN[i].plot;
        glm::vec3 at = n.machine >= 0 ? glm::vec3(g_m[n.machine].xform()[3]) + glm::vec3(0, 40.f, 0) : g_netN[i].feet;
        phys::teleportCharacter(n.p.ch, at);
    }
}

std::string netState() {
    std::ostringstream o;
    o.setf(std::ios::fixed);
    glm::vec3 feet = phys::characterFeet(g_player.ch);
    o.precision(3);
    o << "P " << feet.x << ' ' << feet.y << ' ' << feet.z << ' ' << g_player.yaw << ' ' << g_player.vehicle << ' ' << g_player.plot << '\n';
    o.precision(0);
    o << "L " << g_look.skin << ' ' << g_look.hair << ' ' << g_look.hairCol << ' ' << g_outfit.x << ' ' << g_outfit.y << " 0\n";
    static int tick = 0; ++tick;
    for (size_t i = 0; i < g_m.size(); ++i) {
        Machine& m = g_m[i];
        if (!simLocal(m)) continue;
        phys::BodyState b = phys::vehicleBodyState(m.phys);
        bool moving = glm::length(b.lin) > 0.05f || glm::length(b.ang) > 0.02f || m.driver >= 0;
        if (!moving && (tick + (int)i) % 20) continue;
        int driverCode = m.driver == PLAYER ? 1 : m.driver > 0 ? 2 : 0;
        char buf[512];
        std::snprintf(buf, sizeof buf, "M %d %.3f %.3f %.3f %.5f %.5f %.5f %.5f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.3f %.2f %d %.3f %d %.3f %d\n",
                      (int)i, b.pos.x, b.pos.y, b.pos.z, b.rot.x, b.rot.y, b.rot.z, b.rot.w, b.lin.x, b.lin.y, b.lin.z, b.ang.x, b.ang.y, b.ang.z,
                      m.swing, m.boom, m.stick, m.bucket, m.blade, m.lift, m.drillT, m.payload, (int)m.loadMat, m.dirt, m.autopilot ? 1 : 0, m.fill, driverCode);
        o << buf;
    }
    if (g_host)
        for (size_t i = 0; i < g_npc.size(); ++i) {
            glm::vec3 p = phys::characterFeet(g_npc[i].p.ch);
            char buf[160];
            std::snprintf(buf, sizeof buf, "N %d %.3f %.3f %.3f %.3f %d %d\n", (int)i, p.x, p.y, p.z, g_npc[i].p.yaw, g_npc[i].machine, g_npc[i].p.plot);
            o << buf;
        }
    for (auto& e : g_netEvents) o << "E " << e << '\n';
    g_netEvents.clear();
    netFixtureLines(o);
    return o.str();
}

std::string g_lineBacklog;   // lines that arrived before the site was built

// bricks received before the site layout is built are applied right after it (they hold the final contents)
std::vector<uint8_t> g_brickBacklog;
std::vector<uint8_t> g_brickOut;

// a received brick clears the imprints under it here too, but that clearing isn't this client's news to send
bool g_remoteEdit = false;

void applyBricks(const uint8_t* p, int count) {
    g_remoteEdit = true;
    for (int k = 0; k < count; ++k) {
        const uint8_t* r = p + (size_t)k * (4 + Terrain::kBrickBytes);
        int idx; std::memcpy(&idx, r, 4);
        T->putBrick(idx, r + 4);
    }
    g_remoteEdit = false;
}

// imprint tiles: the page applies them after the bricks they lie on, so an older brick can't wipe newer ruts
std::vector<uint8_t> g_imprintBacklog;
std::vector<uint8_t> g_imprintOut;

void applyImprints(const uint8_t* p, int count) {
    for (int k = 0; k < count; ++k) {
        const uint8_t* r = p + (size_t)k * imprint::TILE_RECORD;
        int idx; std::memcpy(&idx, r, 4);
        imprint::putTile(idx, r + 4);
    }
}
