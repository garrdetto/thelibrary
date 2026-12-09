// The processing plant beside the deposit yard (included by game.cpp after game_tunnel.inl): a feed hopper over the jaw
// crusher, an inclined belt up to the screen tower and three radial stackers over their product piles. What it processes
// and sells is the server's (src/lib/quarry-plant.ts, the Plant pane); this is the building, built from boxes in code
// so it needs no model files. It stands on a graded pad made before the world records edits, so every page builds the
// same one.

glm::vec3 g_plantC{0};
float g_plantYaw = 0;

// a straight member from a to b with its cross-section half sizes (x across, y up), as an oriented box
void beamInto(std::vector<float>& v, std::vector<uint32_t>& ix, glm::vec3 a, glm::vec3 b, glm::vec2 half) {
    glm::vec3 z = b - a;
    float L = glm::length(z);
    if (L < 1e-3f) return;
    z /= L;
    glm::vec3 x = std::fabs(z.y) > 0.95f ? glm::vec3(1, 0, 0) : glm::normalize(glm::cross(glm::vec3(0, 1, 0), z));
    glm::vec3 y = glm::cross(z, x);
    boxInto(v, ix, (a + b) * 0.5f, {half.x, half.y, L * 0.5f}, glm::mat3(x, y, z));
}

struct PlantMesh { std::vector<float> v; std::vector<uint32_t> ix; };
// an inclined belt conveyor from a to b: two side rails, the belt, idler frames and legs down to the pad every 4 m
void conveyorInto(PlantMesh& steel, PlantMesh& belt, glm::vec3 a, glm::vec3 b, float w) {
    glm::vec3 d = b - a; float L = glm::length(d);
    glm::vec3 side = glm::normalize(glm::cross(glm::vec3(0, 1, 0), d / L));
    for (float s : {-1.f, 1.f}) beamInto(steel.v, steel.ix, a + side * (w * 0.5f * s), b + side * (w * 0.5f * s), {0.06f, 0.16f});
    beamInto(belt.v, belt.ix, a + glm::vec3(0, 0.12f, 0), b + glm::vec3(0, 0.12f, 0), {w * 0.45f, 0.03f});
    int n = std::max(1, (int)(L / 4.f));
    for (int k = 1; k <= n; ++k) {
        glm::vec3 p = a + d * ((float)k / (n + 1));
        beamInto(steel.v, steel.ix, p - side * (w * 0.55f), p + side * (w * 0.55f), {0.05f, 0.05f});   // idler frame
        if (p.y > 1.2f)
            for (float s : {-1.f, 1.f}) beamInto(steel.v, steel.ix, glm::vec3(p.x, 0, p.z) + side * (w * 0.5f * s), p + side * (w * 0.5f * s) - glm::vec3(0, 0.15f, 0), {0.07f, 0.07f});
    }
}
void towerInto(PlantMesh& steel, glm::vec3 c, glm::vec2 half, float h) {
    for (int k = 0; k < 4; ++k) {
        glm::vec3 p = c + glm::vec3(k & 1 ? half.x : -half.x, 0, k & 2 ? half.y : -half.y);
        beamInto(steel.v, steel.ix, p, p + glm::vec3(0, h, 0), {0.12f, 0.12f});
    }
    for (float y : {h * 0.45f, h}) {   // ring beams
        glm::vec3 a(c.x - half.x, y, c.z - half.y), b(c.x + half.x, y, c.z - half.y), cc(c.x + half.x, y, c.z + half.y), d(c.x - half.x, y, c.z + half.y);
        beamInto(steel.v, steel.ix, a, b, {0.08f, 0.08f}); beamInto(steel.v, steel.ix, b, cc, {0.08f, 0.08f});
        beamInto(steel.v, steel.ix, cc, d, {0.08f, 0.08f}); beamInto(steel.v, steel.ix, d, a, {0.08f, 0.08f});
    }
}

// handrail round a rectangle at height y (posts every 1.2 m, top and knee rails)
void railInto(PlantMesh& steel, glm::vec3 c, glm::vec2 half, float y) {
    glm::vec3 k[4] = {{c.x - half.x, y, c.z - half.y}, {c.x + half.x, y, c.z - half.y}, {c.x + half.x, y, c.z + half.y}, {c.x - half.x, y, c.z + half.y}};
    for (int e = 0; e < 4; ++e) {
        glm::vec3 a = k[e], b = k[(e + 1) % 4];
        for (float h : {0.55f, 1.05f}) beamInto(steel.v, steel.ix, a + glm::vec3(0, h, 0), b + glm::vec3(0, h, 0), {0.025f, 0.025f});
        int n = std::max(1, (int)(glm::length(b - a) / 1.2f));
        for (int i = 0; i < n; ++i) { glm::vec3 p = a + (b - a) * ((float)i / n); beamInto(steel.v, steel.ix, p, p + glm::vec3(0, 1.05f, 0), {0.025f, 0.025f}); }
    }
}
void ladderInto(PlantMesh& steel, glm::vec3 a, float h) {
    for (float s : {-0.25f, 0.25f}) beamInto(steel.v, steel.ix, a + glm::vec3(s, 0, 0), a + glm::vec3(s, h, 0), {0.025f, 0.025f});
    for (float y = 0.3f; y < h; y += 0.3f) beamInto(steel.v, steel.ix, a + glm::vec3(-0.25f, y, 0), a + glm::vec3(0.25f, y, 0), {0.015f, 0.015f});
}

int g_plantModels[5] = {-1, -1, -1, -1, -1};
int g_plantProp = -1;   // first of the plant's five props in g_propList
void plantRetint() {
    if (g_plantProp < 0 || g_plantProp + 5 > (int)g_propList.size()) return;
    for (int i = 0; i < 5; ++i) g_propList[g_plantProp + i].tint = g_tune.plant[i];
}   // painted units, steelwork, belts, cabin, glass
std::vector<glm::vec3> g_plantStackEnds;
const float kStackAng[3] = {-0.85f, 0.f, 0.85f};

void buildPlantModels() {
    PlantMesh unit, steel, belt, cabin, glass;
    glm::mat3 I(1.f);
    // feed hopper on four legs over the jaw crusher (the feed side faces the deposit, -z)
    towerInto(steel, {0, 0, 0}, {1.9f, 1.9f}, 4.2f);
    boxInto(unit.v, unit.ix, {0, 5.4f, 0}, {2.2f, 1.2f, 2.2f}, I);
    boxInto(unit.v, unit.ix, {0, 6.75f, 0}, {2.5f, 0.15f, 2.5f}, I);
    boxInto(unit.v, unit.ix, {0, 1.6f, 0.4f}, {1.3f, 1.6f, 1.6f}, I);        // jaw crusher
    boxInto(steel.v, steel.ix, {1.45f, 2.1f, 0.4f}, {0.12f, 0.9f, 0.9f}, I); // flywheel guards
    boxInto(steel.v, steel.ix, {-1.45f, 2.1f, 0.4f}, {0.12f, 0.9f, 0.9f}, I);
    // main belt up to the screen tower
    conveyorInto(steel, belt, {0, 1.0f, 2.2f}, {0, 9.2f, 16.6f}, 1.2f);
    // screen tower and the inclined screen deck on it
    towerInto(steel, {0, 0, 18.5f}, {2.2f, 2.6f}, 7.6f);
    {
        glm::mat3 tilt = glm::mat3(glm::rotate(glm::mat4(1), -0.26f, {1, 0, 0}));
        boxInto(unit.v, unit.ix, {0, 8.6f, 18.5f}, {1.9f, 0.7f, 3.0f}, tilt);
        boxInto(steel.v, steel.ix, {0, 7.75f, 18.5f}, {2.3f, 0.12f, 2.8f}, I);   // walkway deck
        railInto(steel, {0, 0, 18.5f}, {2.3f, 2.8f}, 7.85f);
        ladderInto(steel, {2.5f, 0, 16.2f}, 7.7f);
        railInto(steel, {0, 0, 0}, {2.5f, 2.5f}, 6.9f);   // round the hopper top
        ladderInto(steel, {-2.2f, 0, -2.2f}, 6.9f);
    }
    boxInto(unit.v, unit.ix, {0, 3.2f, 18.5f}, {1.4f, 1.2f, 1.6f}, I);          // product chutes
    // radial stackers out to the product piles
    g_plantStackEnds.clear();
    for (float a : kStackAng) {
        glm::vec3 dir(std::sin(a), 0, std::cos(a));
        glm::vec3 from = glm::vec3(0, 2.2f, 18.5f) + dir * 2.4f, to = glm::vec3(0, 7.2f, 18.5f) + dir * 15.f;
        conveyorInto(steel, belt, from, to, 0.9f);
        g_plantStackEnds.push_back(glm::vec3(to.x, 0, to.z) + dir * 1.5f);
    }
    // control cabin beside the crusher, with a stair
    boxInto(cabin.v, cabin.ix, {5.5f, 3.4f, 3.f}, {1.6f, 1.2f, 1.4f}, I);
    boxInto(cabin.v, cabin.ix, {5.5f, 4.68f, 3.f}, {1.75f, 0.08f, 1.55f}, I);   // roof
    boxInto(glass.v, glass.ix, {3.88f, 3.6f, 3.f}, {0.03f, 0.55f, 1.1f}, I);    // windows facing the crusher
    boxInto(glass.v, glass.ix, {5.5f, 3.6f, 1.58f}, {1.2f, 0.55f, 0.03f}, I);
    railInto(steel, {5.5f, 0, 3.f}, {1.6f, 1.4f}, 2.2f);
    towerInto(steel, {5.5f, 0, 3.f}, {1.4f, 1.2f}, 2.2f);
    beamInto(steel.v, steel.ix, {7.4f, 0, 1.2f}, {7.4f, 2.2f, 3.4f}, {0.4f, 0.05f});
    g_plantModels[0] = R->meshModel("code_plant_units", unit.v, unit.ix);
    g_plantModels[1] = R->meshModel("code_plant_steel", steel.v, steel.ix);
    g_plantModels[2] = R->meshModel("code_plant_belts", belt.v, belt.ix);
    g_plantModels[3] = R->meshModel("code_plant_cabin", cabin.v, cabin.ix);
    g_plantModels[4] = R->meshModel("code_plant_glass", glass.v, glass.ix);
}

// beyond the deposit yard, on the side away from the compound, on a graded pad with three seeded product piles
void buildPlant() {
    const auto& S = Terrain::site();
    glm::vec3 C = Terrain::depositCentre(), away = flatDir(C - g_kiosk, glm::vec3(-1, 0, 0));
    glm::vec3 side(away.z, 0, -away.x);
    g_plantYaw = std::atan2(away.x, away.z);
    glm::vec3 origin = C + away * (Terrain::kDepositR + 8.f) + side * 6.f;
    float y = T->naturalHeight(origin.x, origin.z);
    (void)S;
    for (int k = 0; k <= 4; ++k) T->flattenDisk(origin + away * (k * 6.f), 13.f, y, 4.f);
    g_plantC = onGround(origin);
    buildPlantModels();
    glm::mat4 base = Tr(g_plantC) * Ry(g_plantYaw);
    g_plantProp = (int)g_propList.size();
    for (int i = 0; i < 5; ++i) g_propList.push_back({g_plantModels[i], base, g_tune.plant[i], i == 2 ? 0.4f : 0.25f});
    auto W = [&](glm::vec3 l) { return glm::vec3(base * glm::vec4(l, 1)); };
    addBoxCollider(W({0, 3.4f, 0.2f}), {2.3f, 3.4f, 2.3f}, g_plantYaw);
    addBoxCollider(W({0, 3.9f, 18.5f}), {2.3f, 3.9f, 2.8f}, g_plantYaw);
    addBoxCollider(W({5.5f, 2.3f, 3.f}), {1.6f, 2.3f, 1.4f}, g_plantYaw);
    const uint8_t mats[3] = {M_GRAVEL, M_RUBBLE, M_LIMESTONE};
    for (int i = 0; i < 3; ++i) T->fillPile(onGround(W(g_plantStackEnds[i])), 45.f, mats[i], 9100u + i, 34.f);
}
