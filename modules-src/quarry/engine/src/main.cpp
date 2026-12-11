// Quarry — entry point, frame loop, input.
#include "gpu.h"
#include "renderer.h"
#include "terrain.h"
#include "game.h"
#include "physics.h"
#include <emscripten/emscripten.h>
#include <emscripten/html5.h>
#include <glm/gtc/matrix_transform.hpp>
#include <cmath>
#include <cstdio>
#include <algorithm>
#include <cstring>
#include <string>

extern "C" {
void qjs_hud(const char* json);
double qjs_now();
}

namespace {
Terrain g_terrain;
Renderer g_renderer;
Camera g_cam;
bool g_keys[256] = {}, g_prevKeys[256] = {};
bool g_mouse[3] = {}, g_prevMouse[3] = {};
glm::vec2 g_mouseD(0), g_mouseFrame(0);
float g_wheel = 0, g_wheelFrame = 0;
bool g_locked = false;
double g_last = 0, g_start = 0;
int g_frames = 0; double g_fpsT = 0, g_hudT = 0; float g_fps = 0;
bool g_initialMeshDone = false;

struct Placed { int model; glm::mat4 m; float dirt; };
std::vector<Placed> g_props;

int keyIndex(const char* code) {
    if (std::strlen(code) == 4 && std::strncmp(code, "Key", 3) == 0) return (unsigned char)code[3];
    if (std::strlen(code) == 6 && std::strncmp(code, "Digit", 5) == 0) return (unsigned char)code[5];
    if (!std::strcmp(code, "ShiftLeft") || !std::strcmp(code, "ShiftRight")) return input::SHIFT;
    if (!std::strcmp(code, "Space")) return input::SPACE;
    if (!std::strcmp(code, "ControlLeft")) return input::CTRL;
    if (!std::strcmp(code, "Tab")) return input::TAB;
    if (!std::strcmp(code, "ArrowUp")) return input::UP;
    if (!std::strcmp(code, "ArrowDown")) return input::DOWN;
    if (!std::strcmp(code, "ArrowLeft")) return input::LEFT;
    if (!std::strcmp(code, "ArrowRight")) return input::RIGHT;
    return 0;
}

EM_BOOL onKey(int type, const EmscriptenKeyboardEvent* e, void*) {
    int k = keyIndex(e->code);
    if (k) g_keys[k] = type == EMSCRIPTEN_EVENT_KEYDOWN;
    return k != 0 && k != input::TAB;
}
EM_BOOL onMouseMove(int, const EmscriptenMouseEvent* e, void*) {
    if (g_locked) g_mouseD += glm::vec2(e->movementX, e->movementY);
    return true;
}
EM_BOOL onMouseDown(int, const EmscriptenMouseEvent* e, void*) {
    if (e->button < 3) g_mouse[e->button] = true;
    return true;
}
EM_BOOL onMouseUp(int, const EmscriptenMouseEvent* e, void*) { if (e->button < 3) g_mouse[e->button] = false; return true; }
EM_BOOL onWheel(int, const EmscriptenWheelEvent* e, void*) { g_wheel += (float)e->deltaY; return true; }
EM_BOOL onPointerLock(int, const EmscriptenPointerlockChangeEvent* e, void*) { g_locked = e->isActive; return true; }

glm::mat4 placeOnGround(float x, float z, float yaw, float sink = 0.05f) {
    float y = g_terrain.groundHeight(x, z);
    glm::vec3 n = g_terrain.normalAt({x, y - 0.25f, z});
    glm::mat4 m = glm::translate(glm::mat4(1), {x, y - sink, z});
    glm::vec3 up(0, 1, 0);
    float ang = std::acos(glm::clamp(glm::dot(up, n), -1.f, 1.f));
    if (ang > 1e-3f && ang < 0.35f) m = glm::rotate(m, ang, glm::normalize(glm::cross(up, n)));
    return glm::rotate(m, yaw, {0, 1, 0});
}

void buildScene() {
    auto& r = g_renderer;
    auto add = [&](const char* name, float x, float z, float yaw, float dirt = 0.3f, float sink = 0.05f) {
        g_props.push_back({r.model(name), placeOnGround(x, z, yaw, sink), dirt});
    };
    if (Terrain::kOpenLand) return;
    add("wheelbarrow", 23.f, 2.f, glm::radians(40.f), 0.2f, 0.f);
    add("boulder", 40.f, -12.f, 0.7f, 0.f, 0.4f);
    add("boulder", -2.f, -32.f, 2.1f, 0.f, 0.5f);
    // site compound up on the rim
    add("site_office", -62.f, 38.f, glm::radians(20.f), 0.1f);
    add("fuel_tank", -54.f, 45.f, glm::radians(110.f), 0.2f);
}

void freeCamera(float dt) {
    const float sens = 0.0022f;
    g_cam.yaw -= g_mouseFrame.x * sens;
    g_cam.pitch = glm::clamp(g_cam.pitch - g_mouseFrame.y * sens, -1.5f, 1.5f);
    glm::vec3 f = g_cam.forward(), r = glm::normalize(glm::cross(f, glm::vec3(0, 1, 0)));
    float sp = g_keys[input::SHIFT] ? 40.f : 10.f;
    glm::vec3 mv(0);
    if (g_keys['W']) mv += f;
    if (g_keys['S']) mv -= f;
    if (g_keys['D']) mv += r;
    if (g_keys['A']) mv -= r;
    if (g_keys[input::SPACE] || g_keys['E']) mv.y += 1;
    if (g_keys[input::CTRL] || g_keys['Q']) mv.y -= 1;
    if (glm::length(mv) > 0) g_cam.pos += glm::normalize(mv) * sp * dt;
    float gy = g_terrain.groundHeight(g_cam.pos.x, g_cam.pos.z, g_cam.pos.y + 50.f);
    g_cam.pos.y = std::max(g_cam.pos.y, gy + 1.7f);
}

bool g_paused = false;   // pause menu open: simulation and physics stop, rendering continues

void frame() {
    double now = qjs_now();
    float dt = (float)std::min(0.1, (now - g_last) / 1000.0);
    g_last = now;
    float t = (float)((now - g_start) / 1000.0);
    g_mouseFrame = g_mouseD; g_mouseD = glm::vec2(0);
    g_wheelFrame = g_wheel; g_wheel = 0;
    if (!g_initialMeshDone) {
        int n = g_terrain.remesh(160);
        if (n == 0) g_initialMeshDone = true;
    } else {
        g_terrain.remesh(24);
    }
    g_terrain.upload();
    phys::syncTerrain(g_terrain, g_initialMeshDone ? 64 : 0);
    if (g_keys['V'] && !g_prevKeys['V']) game::command("freecam");
    if (phys::terrainSynced() && !g_paused) {
        game::update(dt, t);
        phys::step(dt);
    } else if (phys::terrainSynced()) game::editorTick(dt);
    if (game::freeCam() || !phys::terrainSynced()) freeCamera(dt);
    else game::camera(g_cam, dt);
    for (auto& p : g_props) g_renderer.draw(p.model, p.m, p.m, glm::vec4(1), p.dirt);
    if (phys::terrainSynced()) game::draw(t);
    g_renderer.render(g_cam, dt, t);
    std::memcpy(g_prevKeys, g_keys, sizeof g_keys);
    std::memcpy(g_prevMouse, g_mouse, sizeof g_mouse);
    ++g_frames;
    if (now - g_fpsT > 500) { g_fps = g_frames * 1000.f / (float)(now - g_fpsT); g_frames = 0; g_fpsT = now; }
    if (now - g_hudT > 100) {
        g_hudT = now;
        auto rs = g_renderer.renderSize();
        char buf[512];
        std::snprintf(buf, sizeof buf,
            "{\"fps\":%.1f,\"tris\":%zu,\"draws\":%d,\"res\":\"%ux%u\",\"pending\":%d,\"ready\":%s,\"meshed\":%s,\"physics\":%s,"
            "\"cam\":[%.1f,%.1f,%.1f,%.3f,%.3f],",
            g_fps, g_terrain.triangleCount(), g_renderer.drawCalls(), rs.x, rs.y, gpu::pendingLoads(),
            g_renderer.assetsReady() ? "true" : "false", g_initialMeshDone ? "true" : "false", phys::terrainSynced() ? "true" : "false",
            g_cam.pos.x, g_cam.pos.y, g_cam.pos.z, g_cam.yaw, g_cam.pitch);
        std::string j = std::string(buf) + (phys::terrainSynced() ? game::hudJson() : std::string("\"mode\":\"loading\"")) + "}";
        qjs_hud(j.c_str());
    }
}
}  // namespace

// Commands from the page (settings, camera presets, automation for screenshots)
// hidden tab: requestAnimationFrame stops, so boot.js drives the simulation from a worker timer (no rendering)
extern "C" EMSCRIPTEN_KEEPALIVE const char* qc_tags(float aspect) {
    static std::string s;
    s = phys::terrainSynced() ? game::tagsJson(g_cam, aspect) : std::string("[]");
    return s.c_str();
}
extern "C" EMSCRIPTEN_KEEPALIVE void qc_bg_tick() {
    double now = qjs_now();
    double left = std::min(5.0, (now - g_last) / 1000.0);
    g_last = now;
    if (!phys::terrainSynced() || g_paused || !g_initialMeshDone) return;
    while (left > 1e-3) {
        float dt = (float)std::min(0.1, left);
        left -= dt;
        g_terrain.remesh(24);
        g_terrain.upload();
        phys::syncTerrain(g_terrain, 64);
        game::update(dt, (float)((now - g_start) / 1000.0));
        phys::step(dt);
    }
}

extern "C" EMSCRIPTEN_KEEPALIVE void qc_command(const char* cmd) {
    float a, b, c, d, e;
    float f6 = 0;
    if (std::sscanf(cmd, "look %f %f %f %f %f %f", &a, &b, &c, &d, &e, &f6) == 6) {   // look at (a,b,c) from dist d, elevation e deg, azimuth f deg
        if (!game::freeCam()) game::command("freecam");
        float el = glm::radians(e), az = glm::radians(f6);
        glm::vec3 off(std::sin(az) * std::cos(el), std::sin(el), std::cos(az) * std::cos(el));
        g_cam.pos = glm::vec3(a, b, c) + off * d;
        glm::vec3 f = -off;   // forward = (-sin yaw cos p, sin p, -cos yaw cos p)
        g_cam.pitch = std::asin(f.y); g_cam.yaw = std::atan2(-f.x, -f.z);
        return;
    }
    int ni;
    if (std::sscanf(cmd, "lookm %d %f %f %f", &ni, &d, &e, &f6) == 4) {   // look at machine ni
        glm::vec3 p = game::machinePos(ni) + glm::vec3(0, 1.5f, 0);
        char b[160]; std::snprintf(b, sizeof b, "look %f %f %f %f %f %f", p.x, p.y, p.z, d, e, f6);
        qc_command(b);
        return;
    }
    if (std::sscanf(cmd, "lookseat %f %f %f", &d, &e, &f6) == 3) {   // look at the seated player (offscreen tests)
        glm::vec3 p = game::playerSeatView() + glm::vec3(0, 0.5f, 0);
        char b[160]; std::snprintf(b, sizeof b, "look %f %f %f %f %f %f", p.x, p.y, p.z, d, e, f6);
        qc_command(b);
        return;
    }
    if (std::sscanf(cmd, "lookn %d %f %f %f", &ni, &d, &e, &f6) == 4) {   // look at crew member ni (-1 player) from d, elevation, azimuth
        glm::vec3 p = game::personFeet(ni) + glm::vec3(0, 1.0f, 0);
        char b[160]; std::snprintf(b, sizeof b, "look %f %f %f %f %f %f", p.x, p.y, p.z, d, e, f6);
        qc_command(b);
        return;
    }
    if (std::sscanf(cmd, "cam %f %f %f %f %f", &a, &b, &c, &d, &e) == 5) {
        if (!game::freeCam()) game::command("freecam");
        g_cam.pos = {a, b, c}; g_cam.yaw = d; g_cam.pitch = e;
        return;
    }
    if (std::sscanf(cmd, "pause %f", &a) == 1) { g_paused = a != 0; std::memset(g_keys, 0, sizeof g_keys); std::memset(g_mouse, 0, sizeof g_mouse); return; }
    if (std::sscanf(cmd, "scale %f", &a) == 1) { g_renderer.setRenderScale(std::clamp(a, 0.25f, 1.0f)); return; }
    if (!std::strncmp(cmd, "key ", 4)) {   // automation: "key W 1" / "key W 0"
        int k = (unsigned char)cmd[4]; int down = cmd[6] == '1';
        if (cmd[4] == '_') k = input::SPACE;
        g_keys[k] = down;
        return;
    }
    game::command(cmd);
}

static void start() {
    RenderSettings rs;
    rs.ultraTextures = EM_ASM_INT({ return Module.ultra ? 1 : 0; }) != 0;
    rs.shadowRes = EM_ASM_INT({ return Module.shadowRes || 4096; });
    rs.renderScale = (float)EM_ASM_DOUBLE({ return Module.renderScale || 1.0; });
    double t0 = qjs_now();
    g_terrain.generate(1337);
    std::printf("terrain generated in %.0f ms\n", qjs_now() - t0);
    g_renderer.init(&g_terrain, rs);
    phys::init();
    buildScene();
    game::init(&g_terrain, &g_renderer);
    g_cam.pos = {-48.f, 14.f, 46.f};
    g_cam.yaw = glm::radians(-50.f);
    g_cam.pitch = -0.28f;
    emscripten_set_keydown_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, true, onKey);
    emscripten_set_keyup_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, true, onKey);
    emscripten_set_mousemove_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, true, onMouseMove);
    emscripten_set_mousedown_callback("#canvas", nullptr, true, onMouseDown);
    emscripten_set_mouseup_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, true, onMouseUp);
    emscripten_set_wheel_callback("#canvas", nullptr, true, onWheel);
    emscripten_set_pointerlockchange_callback(EMSCRIPTEN_EVENT_TARGET_DOCUMENT, nullptr, true, onPointerLock);
    g_last = g_start = g_fpsT = qjs_now();
    emscripten_set_main_loop(frame, 0, false);
}

int main() {
    gpu::init(start);
    return 0;
}

namespace input {
bool down(int k) { return g_keys[k & 255]; }
bool pressed(int k) { return g_keys[k & 255] && !g_prevKeys[k & 255]; }
bool mousePressed(int b) { return g_mouse[b] && !g_prevMouse[b]; }
bool mouseDown(int b) { return g_mouse[b]; }
glm::vec2 mouseDelta() { return g_mouseFrame; }
float wheel() { return g_wheelFrame; }
bool locked() { return g_locked; }
}
