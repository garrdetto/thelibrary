#include "physics.h"
#ifndef PHYS_NATIVE_TEST
#include "terrain.h"
#endif

#include <Jolt/Jolt.h>
#include <Jolt/Core/Factory.h>
#include <Jolt/Core/JobSystemSingleThreaded.h>
#include <Jolt/Core/TempAllocator.h>
#include <Jolt/Physics/Body/BodyCreationSettings.h>
#include <Jolt/Physics/Body/BodyLock.h>
#include <Jolt/Physics/Character/CharacterVirtual.h>
#include <Jolt/Physics/Collision/CastResult.h>
#include <Jolt/Physics/Collision/RayCast.h>
#include <Jolt/Physics/Collision/Shape/BoxShape.h>
#include <Jolt/Physics/Collision/ContactListener.h>
#include <Jolt/Physics/Collision/CollideShape.h>
#include <Jolt/Physics/Collision/CollisionCollectorImpl.h>
#include <Jolt/Physics/Collision/Shape/CapsuleShape.h>
#include <Jolt/Physics/Collision/Shape/MeshShape.h>
#include <Jolt/Physics/Collision/Shape/OffsetCenterOfMassShape.h>
#include <Jolt/Physics/Collision/Shape/RotatedTranslatedShape.h>
#include <Jolt/Physics/PhysicsSystem.h>
#include <Jolt/Physics/Vehicle/TrackedVehicleController.h>
#include <Jolt/Physics/Vehicle/VehicleCollisionTester.h>
#include <Jolt/Physics/Vehicle/VehicleConstraint.h>
#include <Jolt/Physics/Vehicle/WheeledVehicleController.h>
#include <Jolt/RegisterTypes.h>

#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/quaternion.hpp>
#include <cstdio>
#include <memory>
#include <cstdlib>

using namespace JPH;

namespace phys {
namespace {
// PERSON: characters' inner bodies. They rest on the terrain only, so a 30 t truck never treats a worker as a
// solid post to climb (the truck AI brakes for people instead).
// WHEEL: the layer wheel / track ground probes query with. They see terrain only: a probe that starts inside a
// neighbouring machine would otherwise read it as ground at full compression and fling both machines apart.
namespace Layers { constexpr ObjectLayer STATIC = 0, MOVING = 1, PERSON = 2, WHEEL = 3, COUNT = 4; }
namespace BPL { constexpr BroadPhaseLayer STATIC(0), MOVING(1); constexpr uint COUNT = 2; }

class BPLayerIface final : public BroadPhaseLayerInterface {
public:
    uint GetNumBroadPhaseLayers() const override { return BPL::COUNT; }
    BroadPhaseLayer GetBroadPhaseLayer(ObjectLayer l) const override { return l == Layers::STATIC ? BPL::STATIC : BPL::MOVING; }
#if defined(JPH_EXTERNAL_PROFILE) || defined(JPH_PROFILE_ENABLED)
    const char* GetBroadPhaseLayerName(BroadPhaseLayer l) const override { return l == BPL::STATIC ? "static" : "moving"; }
#endif
};
class ObjVsBP final : public ObjectVsBroadPhaseLayerFilter {
public:
    bool ShouldCollide(ObjectLayer a, BroadPhaseLayer b) const override {
        if (a == Layers::PERSON || a == Layers::WHEEL) return b == BPL::STATIC;
        return a == Layers::MOVING || b == BPL::MOVING;
    }
};
class ObjPair final : public ObjectLayerPairFilter {
public:
    bool ShouldCollide(ObjectLayer a, ObjectLayer b) const override {
        if (a == Layers::PERSON || b == Layers::PERSON || a == Layers::WHEEL || b == Layers::WHEEL) return a == Layers::STATIC || b == Layers::STATIC;
        return a == Layers::MOVING || b == Layers::MOVING;
    }
};

BPLayerIface g_bpl;
ObjVsBP g_ovb;
ObjPair g_pair;
std::unique_ptr<TempAllocatorImpl> g_temp;
std::unique_ptr<JobSystemSingleThreaded> g_jobs;
std::unique_ptr<PhysicsSystem> g_sys;
std::vector<BodyID> g_chunkBodies;
bool g_synced = false;
float g_accum = 0;
constexpr float kStep = 1.f / 60.f;

struct Char {
    Ref<CharacterVirtual> cv;
    Vec3 vel = Vec3::sZero();
    bool jumpQueued = false;
};
std::vector<Char> g_chars;

struct Veh {
    Body* body = nullptr;
    Ref<VehicleConstraint> con;
    Drive drive;
    float emptyMass;
    RefConst<Shape> shape;
    // steering: the driver's input is a target; the hydraulic steer cylinder moves the wheels at a finite rate
    std::vector<Ref<WheelSettingsWV>> ws;   // mutable wheel settings (per-wheel lock angle for Ackermann geometry)
    std::vector<float> wheelX, wheelZ;
    float maxSteer = 0.6f, steerTarget = 0, steerCur = 0, fwdIn = 0, brakeIn = 0, hbIn = 0;
    float wheelbase = 4.f, rearZ = 0.f;
    float trkL = 0, trkR = 0, trkLT = 0, trkRT = 0;   // tracked: hydrostatic track speeds ramp toward the lever positions
};
std::vector<Veh> g_veh;
// debug: log new contacts that involve a vehicle chassis (trace mode only)
int g_traceContacts = 0;
bool g_noChars = false;
int vehOf(const Body& b) { for (size_t i = 0; i < g_veh.size(); ++i) if (g_veh[i].body == &b) return (int)i; return -1; }
class TraceListener final : public ContactListener {
public:
    void OnContactAdded(const Body& a, const Body& b, const ContactManifold& m, ContactSettings&) override {
        int va = vehOf(a), vb = vehOf(b);
        if (va < 0 && vb < 0) return;
        if (g_traceContacts <= 0) return;   // only while a trace was requested
        --g_traceContacts;
        RVec3 p = m.GetWorldSpaceContactPointOn1(0);
        std::printf("contact veh %d <-> %s %d at (%.1f %.1f %.1f) depth %.2f\n", va >= 0 ? va : vb, (va >= 0 && vb >= 0) ? "veh" : "static", va >= 0 && vb >= 0 ? vb : -1,
                    (float)p.GetX(), (float)p.GetY(), (float)p.GetZ(), m.mPenetrationDepth);
    }
    void OnContactPersisted(const Body& a, const Body& b, const ContactManifold& m, ContactSettings& cs) override {
        if (g_traceContacts <= 0) return;
        int va = vehOf(a), vb = vehOf(b);
        if (va < 0 && vb < 0) return;
        bool vv = va >= 0 && vb >= 0;
        if (m.mPenetrationDepth < (vv ? 0.05f : 0.3f)) return;
        static int budget = 300; if (budget-- <= 0) return;
        RVec3 p = m.GetWorldSpaceContactPointOn1(0);
        std::printf("persist veh %d <-> %s %d at (%.1f %.1f %.1f) depth %.2f n(%.2f %.2f %.2f)\n", va >= 0 ? va : vb, vv ? "veh" : "static", vv ? vb : -1,
                    (float)p.GetX(), (float)p.GetY(), (float)p.GetZ(), m.mPenetrationDepth, m.mWorldSpaceNormal.GetX(), m.mWorldSpaceNormal.GetY(), m.mWorldSpaceNormal.GetZ());
        (void)cs;
    }
};
TraceListener g_traceListener;

inline Vec3 J(glm::vec3 v) { return Vec3(v.x, v.y, v.z); }
inline glm::vec3 G(Vec3 v) { return {v.GetX(), v.GetY(), v.GetZ()}; }
inline Quat yawQ(float yaw) { return Quat::sRotation(Vec3::sAxisY(), yaw); }
glm::mat4 toGlm(const RMat44& m) {
    glm::mat4 r;
    for (int c = 0; c < 4; ++c) {
        Vec4 col = m.GetColumn4(c);
        r[c] = glm::vec4(col.GetX(), col.GetY(), col.GetZ(), col.GetW());
    }
    return r;
}
}  // namespace

void init() {
    RegisterDefaultAllocator();
    Factory::sInstance = new Factory();
    RegisterTypes();
    g_temp = std::make_unique<TempAllocatorImpl>(48 * 1024 * 1024);
    g_jobs = std::make_unique<JobSystemSingleThreaded>(cMaxPhysicsJobs);
    g_sys = std::make_unique<PhysicsSystem>();
    g_sys->Init(8192, 0, 8192, 8192, g_bpl, g_ovb, g_pair);
    g_sys->SetGravity(Vec3(0, -9.81f, 0));
    PhysicsSettings ps = g_sys->GetPhysicsSettings();
    ps.mNumVelocitySteps = 8;
    g_sys->SetPhysicsSettings(ps);
    g_sys->SetContactListener(&g_traceListener);
}
void traceContacts(int n) { g_traceContacts = n; }
void disableCharacters(bool b) { g_noChars = b; }

#ifndef PHYS_NATIVE_TEST
bool g_freezeTerrain = false;
void freezeTerrain(bool b) { g_freezeTerrain = b; }
int syncTerrain(Terrain& t, int maxChunks) {
    if (g_freezeTerrain && g_synced) return 0;
    auto& chunks = t.chunks();
    BodyInterface& bi = g_sys->GetBodyInterface();
    if (g_chunkBodies.empty()) g_chunkBodies.resize(chunks.size());
    int n = 0;
    bool remaining = false;
    for (size_t i = 0; i < chunks.size(); ++i) {
        auto& c = chunks[i];
        if (!c.physicsDirty || c.dirty) continue;   // wait for remesh to finish
        if (n >= maxChunks) { remaining = true; break; }
        c.physicsDirty = false;
        ++n;
        // build the new collision mesh first
        RefConst<Shape> shape;
        if (c.idx.size() >= 3) {
            VertexList verts;
            verts.reserve(c.verts.size());
            for (auto& v : c.verts) verts.push_back(Float3(v.pos.x, v.pos.y, v.pos.z));
            IndexedTriangleList tris;
            tris.reserve(c.idx.size() / 3);
            for (size_t k = 0; k + 2 < c.idx.size(); k += 3) {
                uint32_t a = c.idx[k], b = c.idx[k + 1], d = c.idx[k + 2];
                if (a == b || b == d || a == d) continue;
                tris.push_back(IndexedTriangle(a, b, d, 0));
            }
            MeshShapeSettings ms(std::move(verts), std::move(tris));
            ms.mActiveEdgeCosThresholdAngle = 0.996f;
            auto res = ms.Create();
            if (!res.HasError()) shape = res.Get();
        }
        BodyID& id = g_chunkBodies[i];
        if (!id.IsInvalid() && shape) {
            // Swap the shape on the SAME body. Destroying and re-creating it would leave every wheel standing on
            // this chunk holding a dangling ground body, which launches parked machines across the pit.
            bi.SetShape(id, shape, false, EActivation::DontActivate);
        } else if (!id.IsInvalid()) {
            bi.RemoveBody(id);
            bi.DestroyBody(id);
            id = BodyID();
        } else if (shape) {
            BodyCreationSettings bcs(shape, RVec3::sZero(), Quat::sIdentity(), EMotionType::Static, Layers::STATIC);
            bcs.mFriction = 0.95f;
            id = bi.CreateAndAddBody(bcs, EActivation::DontActivate);
        }
        // machines on or near the edit re-test their ground on the next step
        if (g_synced) for (auto& v : g_veh) bi.ActivateBody(v.body->GetID());
    }
    if (!remaining) {
        bool any = false;
        for (auto& c : chunks) if (c.physicsDirty || c.dirty) { any = true; break; }
        if (!any && !g_synced) { g_synced = true; g_sys->OptimizeBroadPhase(); }
    }
    return n;
}
#endif
bool terrainSynced() { return g_synced; }

void addStaticMesh(const std::vector<glm::vec3>& v, const std::vector<uint32_t>& idx) {
    VertexList verts; for (auto& p : v) verts.push_back(Float3(p.x, p.y, p.z));
    IndexedTriangleList tris; for (size_t k = 0; k + 2 < idx.size(); k += 3) tris.push_back(IndexedTriangle(idx[k], idx[k + 1], idx[k + 2], 0));
    MeshShapeSettings ms(std::move(verts), std::move(tris));
    BodyCreationSettings bcs(ms.Create().Get(), RVec3::sZero(), Quat::sIdentity(), EMotionType::Static, Layers::STATIC);
    bcs.mFriction = 0.95f;
    g_sys->GetBodyInterface().CreateAndAddBody(bcs, EActivation::DontActivate);
    g_synced = true;
}

void applySteering(Veh& v, float dt);
// Friendly slope handling. Real haul roads are kept to ~10% grade; here players dig their own ramps at any grade,
// so machines are helped up to a generous limit and only behave "for real" beyond it:
//  * below kAssistFull (24 deg, ~45% grade) the drive gets an extra pull that cancels 85% of the slope's drag,
//    so a machine keeps its acceleration on any sensible ramp; the help fades out by kAssistEnd (32 deg);
//  * while the ground under the wheels is flatter than kTipGround (32 deg), the body may not lean more than 12 deg
//    past the ground, so it cannot roll over on a ramp edge or cross-slope. On ground steeper than that it is free
//    to slide and tip.
constexpr float kAssistFull = 24.f * 0.0174533f, kAssistEnd = 32.f * 0.0174533f, kTipGround = 32.f * 0.0174533f;
void assistSlope(Veh& v) {
    Vec3 n = Vec3::sZero(); int c = 0;
    for (const Wheel* w : v.con->GetWheels()) if (w->HasContact()) { n += w->GetContactNormal(); ++c; }
    if (c == 0) { v.con->SetMaxPitchRollAngle(JPH_PI); return; }   // airborne: no help
    n = n.Normalized();
    float ground = std::acos(std::clamp(n.GetY(), -1.f, 1.f));
    v.con->SetMaxPitchRollAngle(ground < kTipGround ? ground + 12.f * 0.0174533f : JPH_PI);
    float in = v.drive == Drive::Wheeled ? v.fwdIn : 0.5f * (v.trkL + v.trkR);
    if (std::fabs(in) < 0.05f || ground > kAssistEnd) return;
    Vec3 f = v.body->GetRotation() * Vec3::sAxisZ();
    float climb = f.GetY() * (in > 0 ? 1.f : -1.f);   // > 0: driving uphill (forward up, or reversing up)
    if (climb <= 0.f) return;
    float fade = ground < kAssistFull ? 1.f : 1.f - (ground - kAssistFull) / (kAssistEnd - kAssistFull);
    float mass = 1.f / v.body->GetMotionProperties()->GetInverseMass();
    float pull = 0.85f * fade * std::min(std::fabs(in), 1.f) * mass * 9.81f * climb;
    Vec3 dir = f * (in > 0 ? 1.f : -1.f);
    dir = (dir - n * dir.Dot(n)).NormalizedOr(dir);   // along the ground
    v.body->AddForce(dir * pull);
}

void step(float dt) {
    g_accum = std::min(g_accum + dt, 0.1f);
    while (g_accum >= kStep) {
        g_accum -= kStep;
        for (auto& v : g_veh) { applySteering(v, kStep); assistSlope(v); }
        // characters
        for (auto& ch : g_chars) {
            if (g_noChars) break;
            CharacterVirtual& cv = *ch.cv;
            bool grounded = cv.GetGroundState() == CharacterBase::EGroundState::OnGround;
            Vec3 v = ch.vel;
            if (grounded) {
                v.SetY(std::max(0.f, ch.jumpQueued ? 4.6f : 0.f));
                v += cv.GetGroundVelocity();
            } else {
                v.SetY(cv.GetLinearVelocity().GetY() - 9.81f * kStep);
            }
            ch.jumpQueued = false;
            cv.SetLinearVelocity(v);
            CharacterVirtual::ExtendedUpdateSettings eus;
            eus.mWalkStairsStepUp = Vec3(0, 0.45f, 0);
            eus.mStickToFloorStepDown = Vec3(0, -0.6f, 0);
            cv.ExtendedUpdate(kStep, g_sys->GetGravity(), eus, g_sys->GetDefaultBroadPhaseLayerFilter(Layers::MOVING),
                              g_sys->GetDefaultLayerFilter(Layers::MOVING), {}, {}, *g_temp);
        }
        g_sys->Update(kStep, 1, g_temp.get(), g_jobs.get());
    }
}

bool raycast(glm::vec3 o, glm::vec3 dir, float maxDist, glm::vec3& hit, int* vehicleHit) {
    RRayCast ray{RVec3(o.x, o.y, o.z), J(glm::normalize(dir) * maxDist)};
    RayCastResult rr;
    if (!g_sys->GetNarrowPhaseQuery().CastRay(ray, rr)) return false;
    hit = G(ray.GetPointOnRay(rr.mFraction));
    if (vehicleHit) {
        *vehicleHit = -1;
        for (size_t i = 0; i < g_veh.size(); ++i) if (g_veh[i].body->GetID() == rr.mBodyID) *vehicleHit = (int)i;
    }
    return true;
}

// ---------------- character ----------------
int createCharacter(glm::vec3 feet) {
    const float r = 0.32f, h = 1.8f;
    RefConst<Shape> capsule = RotatedTranslatedShapeSettings(Vec3(0, h * 0.5f, 0), Quat::sIdentity(),
                                                             new CapsuleShape(h * 0.5f - r, r)).Create().Get();
    Ref<CharacterVirtualSettings> s = new CharacterVirtualSettings;
    s->mShape = capsule;
    s->mMaxSlopeAngle = DegreesToRadians(48.f);
    s->mMass = 85.f;
    s->mMaxStrength = 0.f;          // people never push machines (a squeezed character could fling two of them apart)
    s->mCharacterPadding = 0.02f;
    s->mPenetrationRecoverySpeed = 1.f;
    s->mPredictiveContactDistance = 0.1f;
    s->mSupportingVolume = Plane(Vec3::sAxisY(), -r);   // feet region
    s->mInnerBodyShape = capsule;
    s->mInnerBodyLayer = Layers::PERSON;
    Char c;
    c.cv = new CharacterVirtual(s, RVec3(feet.x, feet.y + 0.05f, feet.z), Quat::sIdentity(), 0, g_sys.get());
    g_chars.push_back(c);
    return (int)g_chars.size() - 1;
}
void moveCharacter(int id, glm::vec3 vel, bool jump, float) {
    auto& c = g_chars[id];
    // smooth acceleration like a real person (no instant velocity changes)
    Vec3 target(vel.x, 0, vel.z);
    Vec3 cur(c.vel.GetX(), 0, c.vel.GetZ());
    Vec3 d = target - cur;
    float maxD = 0.35f;
    if (d.Length() > maxD) d = d.Normalized() * maxD;
    c.vel = cur + d;
    if (jump) c.jumpQueued = true;
}
void teleportCharacter(int id, glm::vec3 feet) {
    g_chars[id].cv->SetPosition(RVec3(feet.x, feet.y + 0.05f, feet.z));
    g_chars[id].cv->SetLinearVelocity(Vec3::sZero());
    g_chars[id].vel = Vec3::sZero();
}
glm::vec3 characterFeet(int id) { return G(Vec3(g_chars[id].cv->GetPosition())); }
glm::vec3 characterVelocity(int id) { return G(g_chars[id].cv->GetLinearVelocity()); }
bool characterGrounded(int id) { return g_chars[id].cv->GetGroundState() == CharacterBase::EGroundState::OnGround; }

// ---------------- vehicles ----------------
int createVehicle(const VehicleDesc& d, glm::vec3 groundPos, float yaw) {
    BodyInterface& bi = g_sys->GetBodyInterface();
    std::vector<Ref<WheelSettingsWV>> newWs; std::vector<float> newX, newZ;
    RefConst<Shape> box = RotatedTranslatedShapeSettings(J(d.boxCenter), Quat::sIdentity(), new BoxShape(J(d.halfExtents), 0.1f)).Create().Get();
    RefConst<Shape> shape = OffsetCenterOfMassShapeSettings(Vec3(0, -d.comDrop, 0), box).Create().Get();
    BodyCreationSettings bcs(shape, RVec3(groundPos.x, groundPos.y + 0.3f, groundPos.z), yawQ(yaw), EMotionType::Dynamic, Layers::MOVING);
    bcs.mOverrideMassProperties = EOverrideMassProperties::CalculateInertia;
    bcs.mMassPropertiesOverride.mMass = d.mass;
    bcs.mAllowSleeping = false;   // a sleeping vehicle keeps stale wheel contacts across terrain rebuilds
    bcs.mFriction = 0.6f;
    // cap velocities: a machine caught by a terrain edit is pushed out, not launched across the pit
    bcs.mMaxLinearVelocity = 22.f;
    bcs.mMaxAngularVelocity = 3.f;
    Body* body = bi.CreateBody(bcs);
    bi.AddBody(body->GetID(), EActivation::Activate);

    VehicleConstraintSettings vs;
    vs.mMaxPitchRollAngle = d.maxPitchRoll;
    const float restOff = (d.suspMin + d.suspMax) * 0.5f;
    if (d.drive == Drive::Wheeled) {
        auto* ctrl = new WheeledVehicleControllerSettings;
        vs.mController = ctrl;
        ctrl->mEngine.mMaxTorque = d.engineTorque;
        ctrl->mEngine.mMaxRPM = d.maxRPM;
        ctrl->mEngine.mMinRPM = d.minRPM;
        ctrl->mEngine.mInertia = 4.f;
        // turbo diesel: torque builds off idle, peaks mid-range, falls away at the governor (power-limited top end)
        ctrl->mEngine.mNormalizedTorque.Clear();
        ctrl->mEngine.mNormalizedTorque.AddPoint(0.f, 0.55f);
        ctrl->mEngine.mNormalizedTorque.AddPoint(0.35f, 1.f);
        ctrl->mEngine.mNormalizedTorque.AddPoint(0.65f, 0.95f);
        ctrl->mEngine.mNormalizedTorque.AddPoint(1.f, 0.6f);
        if (!d.gears.empty()) ctrl->mTransmission.mGearRatios.assign(d.gears.begin(), d.gears.end());
        ctrl->mTransmission.mReverseGearRatios = {d.reverseGear};
        ctrl->mTransmission.mShiftUpRPM = d.maxRPM * 0.85f;
        ctrl->mTransmission.mShiftDownRPM = d.minRPM * 1.6f;
        ctrl->mTransmission.mClutchStrength = 80.f;
        // automatic box: quick, firm shifts so pulling away from rest is immediate
        ctrl->mTransmission.mSwitchTime = 0.2f;
        ctrl->mTransmission.mClutchReleaseTime = 0.2f;
        ctrl->mTransmission.mSwitchLatency = 0.3f;
        for (auto& w : d.wheels) {
            WheelSettingsWV* ws = new WheelSettingsWV;
            ws->mPosition = J(w.pos + glm::vec3(0, restOff, 0));
            ws->mRadius = d.wheelRadius; ws->mWidth = d.wheelWidth;
            ws->mSuspensionMinLength = d.suspMin; ws->mSuspensionMaxLength = d.suspMax;
            ws->mSuspensionSpring.mFrequency = d.suspFreq;
            ws->mSuspensionSpring.mDamping = d.suspDamping;
            ws->mMaxSteerAngle = w.steer ? d.maxSteer : 0.f;
            ws->mMaxBrakeTorque = d.mass * 1.2f;
            ws->mMaxHandBrakeTorque = w.steer ? 0.f : d.mass * 2.f;
            ws->mInertia = 0.5f * 400.f * d.wheelRadius * d.wheelRadius;
            ws->mLongitudinalFriction.Clear();
            ws->mLongitudinalFriction.AddPoint(0.f, 0.f);
            ws->mLongitudinalFriction.AddPoint(0.08f, d.tireFriction);
            ws->mLongitudinalFriction.AddPoint(1.f, d.tireFriction * 0.75f);
            // big bias-ply earthmover tyres: soft carcass, grip builds to ~7 deg of slip, then the tread lets go
            ws->mLateralFriction.Clear();
            ws->mLateralFriction.AddPoint(0.f, 0.f);
            ws->mLateralFriction.AddPoint(3.f, d.tireFriction * 0.7f);
            ws->mLateralFriction.AddPoint(7.f, d.tireFriction);
            ws->mLateralFriction.AddPoint(20.f, d.tireFriction * 0.85f);
            ws->mLateralFriction.AddPoint(90.f, d.tireFriction * 0.6f);
            vs.mWheels.push_back(ws);
            newWs.push_back(ws); newX.push_back(w.pos.x); newZ.push_back(w.pos.z);
        }
        // differentials: pair wheels left/right by axle (wheels listed as L,R per axle)
        int drivenAxles = 0;
        for (size_t i = 0; i + 1 < d.wheels.size(); i += 2) if (d.wheels[i].driven) ++drivenAxles;
        for (size_t i = 0; i + 1 < d.wheels.size(); i += 2) {
            if (!d.wheels[i].driven) continue;
            VehicleDifferentialSettings ds;
            ds.mLeftWheel = (int)i; ds.mRightWheel = (int)i + 1;
            ds.mDifferentialRatio = 12.f;   // big planetary hub reduction
            ds.mEngineTorqueRatio = 1.f / drivenAxles;
            ds.mLimitedSlipRatio = 1.6f;
            ctrl->mDifferentials.push_back(ds);
        }
        // no anti-roll bars: on a 50 t rigid-frame truck Jolt's bar impulse ping-pongs the load between the left and
        // right wheels every substep (one side unloaded, then the other), which rocked loaded trucks off their wheels.
        // Roll stiffness comes from correctly sprung struts instead (see the per-vehicle suspension frequencies).
    } else {
        auto* ctrl = new TrackedVehicleControllerSettings;
        vs.mController = ctrl;
        ctrl->mEngine.mMaxTorque = d.engineTorque;
        ctrl->mEngine.mMaxRPM = d.maxRPM;
        ctrl->mEngine.mMinRPM = d.minRPM;
        if (!d.gears.empty()) ctrl->mTransmission.mGearRatios.assign(d.gears.begin(), d.gears.end());
        ctrl->mTransmission.mReverseGearRatios = {d.reverseGear};
        // wheels list: left track first half, right track second half
        size_t half = d.wheels.size() / 2;
        for (int t = 0; t < 2; ++t) {
            VehicleTrackSettings& tr = ctrl->mTracks[t];
            tr.mDrivenWheel = (uint)(vs.mWheels.size() + half - 1);
            tr.mDifferentialRatio = 30.f;
            tr.mMaxBrakeTorque = d.mass * 2.f;
            tr.mInertia = 20.f;
            for (size_t k = 0; k < half; ++k) {
                auto& w = d.wheels[t * half + k];
                auto* ws = new WheelSettingsTV;
                ws->mPosition = J(w.pos + glm::vec3(0, restOff, 0));
                ws->mRadius = d.wheelRadius; ws->mWidth = d.wheelWidth;
                ws->mSuspensionMinLength = d.suspMin;
                ws->mSuspensionMaxLength = (k == 0 || k == half - 1) ? d.suspMin + 0.02f : d.suspMax;
                ws->mSuspensionSpring.mFrequency = d.suspFreq;
                ws->mSuspensionSpring.mDamping = d.suspDamping;
                ws->mLongitudinalFriction = d.tireFriction * 2.2f;
                ws->mLateralFriction = d.tireFriction * 1.1f;
                tr.mWheels.push_back((uint)vs.mWheels.size());
                vs.mWheels.push_back(ws);
            }
        }
    }
    Veh v;
    v.body = body;
    v.drive = d.drive;
    v.emptyMass = d.mass;
    v.shape = shape;
    if (d.drive == Drive::Wheeled) {
        v.ws = newWs; v.wheelX = newX; v.wheelZ = newZ; v.maxSteer = d.maxSteer;
        float rz = 0, sz = 0; int nr = 0, ns = 0;
        for (auto& w : d.wheels) { if (w.steer) { sz += w.pos.z; ++ns; } else { rz += w.pos.z; ++nr; } }
        v.rearZ = nr ? rz / nr : 0.f;                      // tandem rear axles: turn about the bogie centre
        v.wheelbase = ns ? std::max(1.f, sz / ns - v.rearZ) : 4.f;
    }
    v.con = new VehicleConstraint(*body, vs);
    if (d.drive == Drive::Wheeled && !getenv("RAY")) v.con->SetVehicleCollisionTester(new VehicleCollisionTesterCastCylinder(Layers::WHEEL, 0.05f));
    else v.con->SetVehicleCollisionTester(new VehicleCollisionTesterRay(Layers::WHEEL));
    if (d.drive == Drive::Wheeled && !getenv("NOCB")) {
        static_cast<WheeledVehicleController*>(v.con->GetController())->SetTireMaxImpulseCallback(
            [](uint, float& lon, float& lat, float susp, float lonF, float latF, float, float, float) {
                lon = lonF * susp;
                lat = latF * susp;
            });
    }
    g_sys->AddConstraint(v.con);
    g_sys->AddStepListener(v.con);
    g_veh.push_back(v);
    return (int)g_veh.size() - 1;
}

void wakeVehicle(int id) { g_sys->GetBodyInterface().ActivateBody(g_veh[id].body->GetID()); }

void driveWheeled(int id, float forward, float steer, float brake, float handBrake) {
    auto& v = g_veh[id];
    if (forward != 0 || steer != 0 || brake != 0) wakeVehicle(id);
    v.steerTarget = std::clamp(steer, -1.f, 1.f); v.fwdIn = forward; v.brakeIn = brake; v.hbIn = handBrake;
    static_cast<WheeledVehicleController*>(v.con->GetController())->SetDriverInput(forward, v.steerCur, brake, handBrake);
}
// Hydraulic steering with a finite slew rate, a speed-dependent lock limit (keeps lateral load sane, as a driver
// would never yank full lock at 40 km/h) and Ackermann geometry so inner and outer tyres roll on concentric arcs.
void useRayWheels() { for (auto& v : g_veh) if (v.drive == Drive::Wheeled) v.con->SetVehicleCollisionTester(new VehicleCollisionTesterRay(Layers::WHEEL)); }
glm::vec3 steerGeometry(int id) { auto& v = g_veh[id]; return {v.wheelbase, v.rearZ, v.maxSteer}; }
glm::vec2 vehicleSteer(int id) {
    auto& v = g_veh[id];
    float a = v.drive == Drive::Wheeled ? v.con->GetWheels()[0]->GetSteerAngle() : 0.f;
    return {v.steerCur, a};
}
void applySteering(Veh& v, float dt) {
    if (v.drive == Drive::Tracked) {
        auto slew = [&](float& cur, float tgt) { float r = (std::fabs(tgt) < std::fabs(cur) ? 2.2f : 1.4f) * dt; cur += std::clamp(tgt - cur, -r, r); };
        slew(v.trkL, v.trkLT); slew(v.trkR, v.trkRT);
        float m = std::max(std::fabs(v.trkL), std::fabs(v.trkR));
        float sg = v.trkL + v.trkR < -1e-4f ? -1.f : 1.f;            // both tracks backing up: reverse gear
        float fwd = m < 1e-3f ? 0.f : sg * m;
        float l = m < 1e-3f ? 1.f : v.trkL / (sg * m), r = m < 1e-3f ? 1.f : v.trkR / (sg * m);
        float brake = v.brakeIn > 0 && m < 0.05f ? v.brakeIn : (m < 1e-3f ? 1.f : 0.f);
        static_cast<TrackedVehicleController*>(v.con->GetController())->SetDriverInput(fwd, l, r, brake);
        return;
    }
    if (v.drive != Drive::Wheeled || v.ws.empty()) return;
    float spd = v.body->GetLinearVelocity().Length();
    // lock-to-lock in ~2.2 s for a haul truck; quicker at a crawl (more pump flow per degree needed), self-centring is slower
    float rate = (std::fabs(v.steerTarget) < std::fabs(v.steerCur) && v.steerTarget * v.steerCur >= 0 ? 0.6f : 0.9f) * (spd < 2.f ? 1.2f : 1.f);
    float d = v.steerTarget - v.steerCur;
    v.steerCur += std::clamp(d, -rate * dt, rate * dt);
    // limit the bicycle-model angle so lateral acceleration stays under ~0.3 g
    float maxA = v.maxSteer;
    if (spd > 1.f) maxA = std::min(maxA, std::atan(0.3f * 9.81f * v.wheelbase / (spd * spd)));
    float delta = v.steerCur * maxA;                  // centre-line steer angle (+ = right)
    auto* c = static_cast<WheeledVehicleController*>(v.con->GetController());
    float ratio = std::fabs(v.steerCur) > 1e-3f ? v.steerCur : 0.f;
    if (std::fabs(delta) > 1e-3f) {
        float R = v.wheelbase / std::tan(std::fabs(delta));   // turn radius of the rear-axle centre
        for (size_t i = 0; i < v.ws.size(); ++i) {
            float L = v.wheelZ[i] - v.rearZ;
            if (L < 0.5f) continue;                       // non-steered axle
            // wheel on the inside of the turn sits closer to the turn centre and steers harder
            bool inside = (delta > 0) == (v.wheelX[i] < 0);   // +x is the vehicle's left in model space (Jolt right = -x)
            float rr = std::max(0.5f, R + (inside ? -1.f : 1.f) * std::fabs(v.wheelX[i]));
            float a = std::atan(L / rr);
            v.ws[i]->mMaxSteerAngle = a / std::fabs(ratio);
        }
    }
    c->SetDriverInput(v.fwdIn, ratio, v.brakeIn, v.hbIn);
}
void driveTracked(int id, float forward, float left, float right, float brake) {
    auto& v = g_veh[id];
    if (forward != 0 || left != right || brake != 0) wakeVehicle(id);
    // each track's lever sets a target track speed; the hydrostatic pumps get there smoothly (see applySteering)
    v.trkLT = std::clamp(forward * left, -1.f, 1.f); v.trkRT = std::clamp(forward * right, -1.f, 1.f); v.brakeIn = brake;
    if (forward == 0) { v.trkLT = v.trkRT = 0; }
}
glm::mat4 vehicleTransform(int id) {
    auto& b = *g_veh[id].body;
    return toGlm(RMat44::sRotationTranslation(b.GetRotation(), b.GetPosition()));
}
void holdGear(int id, int gear) {
    if (g_veh[id].drive == Drive::Tracked) return;
    auto* c = static_cast<WheeledVehicleController*>(g_veh[id].con->GetController());
    auto& tr = c->GetTransmission();
    if (gear == 0) { tr.mMode = ETransmissionMode::Auto; return; }
    tr.mMode = ETransmissionMode::Manual;
    tr.Set(gear, 1.f);
}
glm::vec3 vehicleVelocity(int id) { return G(g_veh[id].body->GetLinearVelocity()); }
float vehicleSpeedKmh(int id) {
    auto& b = *g_veh[id].body;
    return b.GetLinearVelocity().Dot(b.GetRotation() * Vec3::sAxisZ()) * 3.6f;
}
float vehicleRPM(int id) {
    auto* c = g_veh[id].con->GetController();
    if (g_veh[id].drive == Drive::Wheeled) return static_cast<WheeledVehicleController*>(c)->GetEngine().GetCurrentRPM();
    return static_cast<TrackedVehicleController*>(c)->GetEngine().GetCurrentRPM();
}
int vehicleGear(int id) {
    auto* c = g_veh[id].con->GetController();
    if (g_veh[id].drive == Drive::Wheeled) return static_cast<WheeledVehicleController*>(c)->GetTransmission().GetCurrentGear();
    return static_cast<TrackedVehicleController*>(c)->GetTransmission().GetCurrentGear();
}
bool g_noPayload = false;
void disablePayload(bool b) { g_noPayload = b; }
void setVehiclePayload(int id, float kg) {
    if (g_noPayload) return;
    auto& v = g_veh[id];
    BodyLockWrite lock(g_sys->GetBodyLockInterface(), v.body->GetID());
    if (!lock.Succeeded()) return;
    MassProperties mp = v.shape->GetMassProperties();
    mp.ScaleToMass(v.emptyMass + kg);
    lock.GetBody().GetMotionProperties()->SetMassProperties(EAllowedDOFs::All, mp);
}
void debugWheelLine(int id) {
    auto& v = g_veh[id];
    for (const Wheel* w : v.con->GetWheels()) {
        if (!w->HasContact()) { std::printf("  [-- %.2f]", w->GetSuspensionLength()); continue; }
        std::printf("  [%.2f n%.2f y%.2f s%.0f l%.0f t%.0f]", w->GetSuspensionLength(), w->GetContactNormal().GetY(), (float)w->GetContactPosition().GetY(),
                    w->GetSuspensionLambda() * 60.f / 1000.f, w->GetLongitudinalLambda() * 60.f / 1000.f, w->GetLateralLambda() * 60.f / 1000.f);
    }
    std::printf("\n");
}
glm::vec3 vehicleAngular(int id) { Vec3 a = g_veh[id].body->GetAngularVelocity(); return {a.GetX(), a.GetY(), a.GetZ()}; }
void debugOverlaps(int id) {
    auto& v = g_veh[id];
    const Body& b = *v.body;
    CollideShapeSettings cs; cs.mMaxSeparationDistance = 0.02f;
    AllHitCollisionCollector<CollideShapeCollector> col;
    g_sys->GetNarrowPhaseQuery().CollideShape(b.GetShape(), Vec3::sReplicate(1.f), b.GetCenterOfMassTransform(), cs, RVec3::sZero(), col,
                                              {}, {}, IgnoreSingleBodyFilter(b.GetID()));
    Vec3 lv = b.GetLinearVelocity(), av = b.GetAngularVelocity();
    std::printf("  veh %d vel (%.1f %.1f %.1f) ang (%.1f %.1f %.1f) overlaps %zu\n", id, lv.GetX(), lv.GetY(), lv.GetZ(), av.GetX(), av.GetY(), av.GetZ(), col.mHits.size());
    {
        int wi = 0;
        for (const Wheel* w : v.con->GetWheels()) {
            BodyID cb = w->GetContactBodyID();
            int other = -2; if (!cb.IsInvalid()) { other = -1; for (size_t i = 0; i < g_veh.size(); ++i) if (g_veh[i].body->GetID() == cb) other = (int)i; }
            std::printf("    wheel %d contact %s %d susp %.2f angvel %.1f (rim %.1f m/s) lon %.0f lat %.0f\n", wi, other >= 0 ? "VEH" : (other == -1 ? "static" : "none"), other,
                        w->GetSuspensionLength(), w->GetAngularVelocity(), w->GetAngularVelocity() * w->GetSettings()->mRadius,
                        w->HasContact() ? w->GetLongitudinalLambda() * 60.f : 0.f, w->HasContact() ? w->GetLateralLambda() * 60.f : 0.f);
            ++wi;
        }
    }
    for (auto& h : col.mHits) {
        int other = -1; for (size_t i = 0; i < g_veh.size(); ++i) if (g_veh[i].body->GetID() == h.mBodyID2) other = (int)i;
        std::printf("    with %s %d depth %.2f at (%.1f %.1f %.1f)\n", other >= 0 ? "veh" : "static", other, h.mPenetrationDepth,
                    (float)h.mContactPointOn2.GetX(), (float)h.mContactPointOn2.GetY(), (float)h.mContactPointOn2.GetZ());
    }
}
void resetVehicle(int id, glm::vec3 groundPos, float yaw) {
    auto& bi = g_sys->GetBodyInterface();
    auto bid = g_veh[id].body->GetID();
    bi.SetPositionAndRotation(bid, RVec3(groundPos.x, groundPos.y + 0.6f, groundPos.z), yawQ(yaw), EActivation::Activate);
    bi.SetLinearAndAngularVelocity(bid, Vec3::sZero(), Vec3::sZero());
}

BodyState vehicleBodyState(int id) {
    auto& b = *g_veh[id].body;
    BodyState s;
    RVec3 p = b.GetPosition(); Quat q = b.GetRotation(); Vec3 l = b.GetLinearVelocity(), a = b.GetAngularVelocity();
    s.pos = {(float)p.GetX(), (float)p.GetY(), (float)p.GetZ()};
    s.rot = {q.GetX(), q.GetY(), q.GetZ(), q.GetW()};
    s.lin = {l.GetX(), l.GetY(), l.GetZ()};
    s.ang = {a.GetX(), a.GetY(), a.GetZ()};
    return s;
}
void setVehicleBodyState(int id, const BodyState& s) {
    auto& bi = g_sys->GetBodyInterface();
    auto bid = g_veh[id].body->GetID();
    Quat q(s.rot.x, s.rot.y, s.rot.z, s.rot.w);
    bi.SetPositionAndRotation(bid, RVec3(s.pos.x, s.pos.y, s.pos.z), q.Normalized(), EActivation::Activate);
    bi.SetLinearAndAngularVelocity(bid, Vec3(s.lin.x, s.lin.y, s.lin.z), Vec3(s.ang.x, s.ang.y, s.ang.z));
}

}  // namespace phys

namespace phys {
bool isTracked(int id) { return g_veh[id].drive == Drive::Tracked; }
void wheelContacts(int id, std::vector<WheelContact>& out) {
    out.clear();
    auto& v = g_veh[id];
    const auto& wheels = v.con->GetWheels();
    size_t half = wheels.size() / 2;
    for (size_t i = 0; i < wheels.size(); ++i) {
        const Wheel* w = wheels[i];
        WheelContact c;
        c.contact = w->HasContact();
        // the patch centre straight under the hub (the raw contact point hops around the cast cylinder's rim),
        // and the tyre's rolling direction on the ground, which includes the steering angle
        RMat44 wt = v.con->GetWheelWorldTransform((uint)i, Vec3::sAxisX(), Vec3::sAxisY());
        glm::vec3 hub = G(Vec3(wt.GetTranslation()));
        if (c.contact) {
            glm::vec3 nrm = G(w->GetContactNormal());
            c.pos = hub - nrm * w->GetSettings()->mRadius;
            c.fwd = G(w->GetContactLongitudinal());
        } else c.pos = hub;
        c.width = w->GetSettings()->mWidth;
        c.radius = w->GetSettings()->mRadius;
        c.track = v.drive == Drive::Tracked ? (i < half ? 0 : 1) : -1;
        out.push_back(c);
    }
}
}  // namespace phys
