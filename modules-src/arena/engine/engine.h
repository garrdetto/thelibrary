#pragma once
#include "base.h"
#include "gl.h"

IMPORT(hostLog) void hostLog(const char* text, int length);
inline void logText(const char* text) { hostLog(text, textLength(text)); }

enum EventType : i32 {
  EV_SHOT = 1,
  EV_LOCAL_HIT = 2,
  EV_GRENADE_THROW = 3,
  EV_GRENADE_BLAST = 4,
  EV_PLAYER_HURT = 5,
  EV_RAIDER_KILLED = 6,
  EV_TARGET_DROPPED = 7,
  EV_TARGET_MISSED = 8,
  EV_SOUND = 9,
  EV_BLAST_HIT = 10,
};

enum SoundId : i32 {
  SND_FIRE = 1, SND_RELOAD = 2, SND_SWITCH = 3, SND_EMPTY = 4, SND_IMPACT = 5, SND_EXPLOSION = 6, SND_THROW = 7,
  SND_BOUNCE = 8, SND_SWING = 9, SND_MELT = 10, SND_LAND = 11, SND_STEP = 12, SND_JUMP = 13, SND_ZOOM = 14,
  SND_TARGET_UP = 15, SND_FLESH = 16, SND_REMOTE_FIRE = 17, SND_PIN = 18,
};

struct Event {
  i32 type, a, b, c;
  float f[10];
};
void pushEvent(i32 type, i32 a, i32 b, i32 c, const float* values, int count);
void playSound(i32 id, i32 variant, const Vec3& at, float volume);

constexpr int MAX_CONTACTS = 64;
struct HostState {
  float feetX, feetY, feetZ, yaw, pitch;
  float eyeX, eyeY, eyeZ;
  i32 alive, grounded;
  float moving, speed;
  i32 weapon, ammo, magazine, reserve;
  i32 reloading;
  float reloadProgress, spread, zoom;
  i32 scoped, grenades, action, ready;
  i32 width, height, frame;
  float fps;
  float viewProj[16];
  i32 contactCount;
  float contacts[MAX_CONTACTS * 4];
};
extern HostState host;

struct Vertex {
  float px, py, pz;
  float nx, ny, nz;
  float u, v;
  float tx, ty, tz, tw;
};

struct GpuMesh {
  u32 vao, vbo, ibo;
  int indexCount;
  Vec3 min, max;
  Vec3 tip;
};
extern Array<GpuMesh> meshes;

struct MeshBuilder {
  Array<Vertex> vertices;
  Array<u32> indices;
  void clear() { vertices.clear(); indices.clear(); }
  void quad(const Vec3& a, const Vec3& b, const Vec3& c, const Vec3& d, const Vec3& n, const Vec3& t, float u0, float v0, float u1, float v1);
  void box(const Mat4& m, const Vec3& size, float uvTile, float bevel);
  void cylinder(const Mat4& m, float radius, float height, int segments, float uvTile, bool caps);
  void sphere(const Mat4& m, float radius, int segments, int rings);
  void capsule(const Mat4& m, float radius, float height, int segments);
  void torus(const Mat4& m, float radius, float tube, int segments, int sides);
  void disc(const Mat4& m, float radius, int segments, float wobble);
  void append(const MeshBuilder& other, const Mat4& m);
  void computeTangents();
  int upload();
};

enum MaterialKind : i32 { MK_WORLD = 0, MK_MODEL = 1, MK_TERRAIN = 2, MK_GLASS = 3 };
enum MaterialId : i32 {
  M_FLOOR, M_HULL, M_PANEL, M_COVER, M_TRIM, M_MARK_WHITE, M_MARK_BLUE, M_MARK_RED,
  M_ENERGY_BLUE, M_ENERGY_RED, M_ENERGY_WHITE, M_ARMOR_BLUE, M_ARMOR_RED, M_UNDERSUIT, M_VISOR, M_GUNMETAL,
  M_TARGET_BODY, M_TARGET_HEAD, M_TARGET_POST, M_PUDDLE, M_TERRAIN, M_TEAM_LIGHT_BLUE, M_TEAM_LIGHT_RED,
  M_BUILTIN_COUNT,
};
enum TextureLayer : i32 {
  L_DECK, L_PLATES, L_RIBS, L_CRATE, L_BRUSHED, L_PAINT, L_ARMOR, L_GRASS, L_ROCK, L_DIRT, L_SNOW, L_SUIT, L_LAYER_COUNT,
};
struct Material {
  i32 kind;
  i32 layer;
  Vec3 tint;
  float roughness;
  float metallic;
  float specular;
  Vec3 emissive;
  float normalScale;
  float uvScale;
  u32 albedoTex, normalTex, ormTex;
  i32 doubleSided;
  float glossShare;
};
extern Array<Material> materials;
float ruledRoughness(float rough);

enum DrawFlags : u32 { DF_SHADOW = 1, DF_VIEW = 2, DF_NO_PREPASS = 4 };
void submit(int mesh, int material, const Mat4& world, const Vec4& param, u32 flags);

struct ModelNode {
  i32 parent;
  Mat4 local;
  Vec3 t, s;
  Vec4 q;
  u32 name;
  i32 primStart, primCount;
};
struct ModelPrim { i32 mesh, material; };
constexpr int MAX_MODELS = 8;
enum ModelSlot : i32 { MODEL_ASSAULT = 0, MODEL_BATTLE = 1, MODEL_PISTOL = 2, MODEL_SNIPER = 3, MODEL_GRENADE = 4, MODEL_RAIDER = 5 };
struct Model {
  Array<ModelNode> nodes;
  Array<ModelPrim> prims;
  Vec3 min, max;
  Vec3 muzzle;
  i32 ready;
};
extern Model models[MAX_MODELS];
struct NodePose { u32 name; Mat4 local; };
void drawModel(int slot, const Mat4& root, const Vec4& param, u32 flags, const NodePose* poses, int poseCount, int materialOverride = -1);
void modelBounds(int slot, Vec3& min, Vec3& max);
Mat4 nodeLocalTRS(const ModelNode& node);

enum CollisionMask : u32 { COL_MOVE = 1, COL_SHOT = 2, COL_ALL = 3 };
struct Tri { Vec3 a, b, c, n; u32 mask; };
struct RayHit { float t; Vec3 point, normal; int tri; };
void collisionAddBox(const Mat4& m, const Vec3& size, u32 mask);
void collisionBuild();
bool raycastWorld(const Vec3& origin, const Vec3& dir, float maxT, u32 mask, RayHit& hit);
bool resolveCapsule(Vec3& feet, float radius, float height, Vec3& velocity, bool& grounded, Vec3* groundNormal);
bool resolveSphere(Vec3& center, float radius, Vec3& normal);

struct Camera {
  Vec3 eye, forward, right, up;
  float yaw, pitch, roll;
  float fov, aspect, nearZ, farZ;
  Mat4 view, proj, viewProj, invView;
  float viewFov;
  Mat4 viewProjVm;
};
extern Camera camera;

struct Quality {
  i32 level;
  i32 shadowSize;
  i32 textureSize;
  i32 ssao;
  i32 shafts;
  i32 maxParticles;
  float scale;
};
extern Quality quality;

struct PointLight { Vec3 position; float radius; Vec3 color; float life, maxLife; };
void addLight(const Vec3& position, float radius, const Vec3& color, float life);

void rendererInit();
void rendererResize(int width, int height);
void rendererFrame(float time, float dt);
extern Vec3 sunDirection;
extern Vec3 sunColor;

void worldBuild();
void worldAnimate(float time, float dt);
void worldSubmit();
extern float arenaHalfWidth, arenaHalfLength;
Vec3 arenaSpawn(int team, float* yaw);
bool lineOfSight(const Vec3& a, const Vec3& b);

enum FireMode : i32 { FIRE_AUTO = 0, FIRE_BURST = 1, FIRE_SEMI = 2 };
constexpr int WEAPON_COUNT = 4;
struct WeaponSpec {
  i32 mode;
  float damage, headMultiplier, roundInterval;
  i32 burst;
  float burstDelay, spread, moveSpread;
  i32 magazine;
  float reload, range, zoom, zoom2, zoomSpread;
  float recoilPitch, recoilYaw, recoilRecover;
  float viewLength, viewX, viewY, viewZ, kick;
};
extern WeaponSpec weaponSpecs[WEAPON_COUNT];
struct GrenadeSpec { float fuse, radius, innerRadius, damage, speed, lift; };
extern GrenadeSpec grenadeSpec;

struct Player {
  Vec3 feet, velocity;
  float yaw, pitch;
  float recoilPitch, recoilYaw, recoilTarget;
  bool grounded, alive, sprinting;
  float moving, speed;
  float sinceGrounded, jumpBuffer;
  float landDip, bobPhase, stepClock;
  Vec3 spawn;
  float spawnYaw;
  float sensitivity;
  float lookDX, lookDY;
  float shake;
  u32 keys;
};
extern Player player;
enum Keys : u32 { K_FORWARD = 1, K_BACK = 2, K_LEFT = 4, K_RIGHT = 8, K_JUMP = 16, K_SPRINT = 32, K_FIRE = 64, K_AIM = 128 };
void playerInit();
void playerUpdate(float dt);
void playerRespawn(const Vec3& feet, float yaw);
void playerKick(float pitch, float yaw, float recover);
Vec3 playerEye();
void playerLook(float dx, float dy);

void weaponsInit();
void weaponsUpdate(float dt);
void weaponsSubmit(float time);
void weaponsSelect(int id);
void weaponsCycle(int step);
void weaponsReload();
void weaponsThrowGrenade();
void weaponsSetEnabled(bool enabled);
void weaponsRefill();
void weaponsSetReserve(int rounds);
int weaponsTotalAmmo();
void weaponsSetGrenades(int count, float regen);
void weaponsZoomStep();
extern bool weaponsEnabled;
extern int weaponsCurrent;
void setTracerColors(int count, const u32* colors);

void grenadesUpdate(float dt);
void grenadesSubmit();
int grenadeSpawn(const Vec3& origin, const Vec3& velocity, bool local, float fuse);
void grenadesClear();

struct ActorHit { int actor; int part; float t; Vec3 point; Vec3 normal; };
enum ActorKind : i32 { AK_NONE = 0, AK_SOLDIER = 1, AK_TARGET = 2, AK_RAIDER = 3 };
bool raycastActors(const Vec3& origin, const Vec3& dir, float maxT, ActorHit& hit);
bool actorDamage(int actor, int part, float damage, const Vec3& point, bool headshot);
void actorsUpdate(float dt, float time);
void actorsSubmit(float time);
Vec3 actorPosition(int actor, bool* exists);
void actorsBlast(const Vec3& at, float radius, float inner, float damage, bool local);
void actorsContacts();

int soldierCreate(int team);
void soldierRemove(int id);
void soldierPose(int id, const Vec3& feet, float yaw, float pitch, int action, int weapon);
void soldierAlive(int id, bool alive);
void soldierTeleport(int id, const Vec3& feet);
void soldiersClear();

void targetsSetup(int count);
void targetRaise(int slot, const Vec3& at, float facingYaw, float life, float slide);
void targetsClear();

void raidersClear();
void raiderSpawn(const Vec3& at, float speedScale);
void raidersConfigure(float speed, bool playerAlive, bool active);
int raidersAlive();
extern float raiderHealthMax, raiderBatDamage, raiderReach, raiderWindup, raiderSwing, raiderRecover;

void effectsInit();
void effectsUpdate(float dt);
void effectsMuzzle(const Vec3& at, const Vec3& dir, int weapon, bool local);
void effectsImpact(const Vec3& at, const Vec3& normal, bool flesh, u32 color);
void effectsTracer(const Vec3& from, const Vec3& to, u32 color, float width);
void effectsExplosion(const Vec3& at);
void effectsDecal(const Vec3& at, const Vec3& normal, float size, int kind);
void effectsHitMark(int actor, const Vec3& point, int kind);
void effectsUpgradeMark(bool kill, bool headshot);
void effectsClearMarks();
void effectsClear();
void effectsSmokePuff(const Vec3& at, const Vec3& velocity, float size, float life);
void effectsSparks(const Vec3& at, const Vec3& normal, int count, u32 color);

struct ParticleVertex { float x, y, z, size; float r, g, b, a; float vx, vy, vz, rotation; float kind, age, seed, pad; };
struct RibbonVertex { float x, y, z, side; float r, g, b, a; };
struct MarkVertex { float x, y, u, v, kind, alpha; };
extern Array<ParticleVertex> particleAdd, particleAlpha;
extern Array<RibbonVertex> ribbonVerts;
extern Array<MarkVertex> markVerts;
extern Array<PointLight> lights;
struct Decal { Vec3 position, normal, tangent; float size; float age; i32 kind; };
extern Array<Decal> decals;
struct ViewFlash { Vec3 position; float size, life, seed; };
extern ViewFlash viewFlash;
void effectsBuildDraw();

float terrainHeight(float x, float z);
int uploadMeshRaw(const Vertex* vertices, int vertexCount, const u32* indices, int indexCount);
void materialsInit();
float noiseFbm(float x, float y, int seed, int octaves);
