// Jolt Physics wrapper: terrain mesh collision per chunk, a virtual character controller,
// and wheeled / tracked vehicle constraints for the quarry machines.
#pragma once
#include <glm/glm.hpp>
#include <vector>

class Terrain;

namespace phys {

void init();
void step(float dt);                                   // fixed 60 Hz sub-stepping inside
int syncTerrain(Terrain& t, int maxChunks);            // rebuild colliders for edited chunks; returns rebuilt count
bool terrainSynced();
void traceContacts(int n);
void disableCharacters(bool b);   // debug
void freezeTerrain(bool b);
void disablePayload(bool b);       // debug: stop rebuilding terrain colliders   // debug: print the next n contacts involving a vehicle
void addStaticMesh(const std::vector<glm::vec3>& verts, const std::vector<uint32_t>& idx);  // tests / props
bool raycast(glm::vec3 o, glm::vec3 dir, float maxDist, glm::vec3& hit, int* vehicleHit = nullptr);

// ---- character ----
int createCharacter(glm::vec3 feet);
// desired horizontal velocity (m/s); jump impulse when grounded
void moveCharacter(int id, glm::vec3 vel, bool jump, float dt);
void teleportCharacter(int id, glm::vec3 feet);
glm::vec3 characterFeet(int id);
glm::vec3 characterVelocity(int id);
bool characterGrounded(int id);

// ---- vehicles ----
enum class Drive { Wheeled, Tracked };
struct WheelDesc { glm::vec3 pos; bool steer = false, driven = true; };
struct VehicleDesc {
    Drive drive = Drive::Wheeled;
    float mass = 30000.f;                  // kg (empty)
    glm::vec3 halfExtents{1.5f, 1.f, 4.f}; // chassis collision box
    glm::vec3 boxCenter{0, 2.f, 0};        // box centre relative to model origin (ground contact point)
    float comDrop = 0.8f;                  // lower the centre of mass for stability
    std::vector<WheelDesc> wheels;         // positions relative to model origin (wheel centre)
    float wheelRadius = 1.f, wheelWidth = 0.8f;
    float suspMin = 0.25f, suspMax = 0.55f, suspFreq = 1.4f, suspDamping = 0.6f;
    float maxSteer = 0.6f;
    float engineTorque = 4000.f, maxRPM = 2100.f, minRPM = 700.f;
    float maxPitchRoll = 1.0f;
    std::vector<float> gears;              // forward gear ratios
    float reverseGear = -3.f;
    float tireFriction = 1.4f;
};
int createVehicle(const VehicleDesc& d, glm::vec3 groundPos, float yaw);
// Wheeled: forward [-1,1], steer [-1,1] (+ = right), brake [0,1], handbrake [0,1]
void driveWheeled(int id, float forward, float steer, float brake, float handBrake);
// Tracked: forward [-1,1], left/right track ratios [-1,1], brake [0,1]
void driveTracked(int id, float forward, float left, float right, float brake);
glm::mat4 vehicleTransform(int id);    // model-space transform (origin at ground contact)
glm::vec3 vehicleVelocity(int id);
float vehicleSpeedKmh(int id);
float vehicleRPM(int id);
int vehicleGear(int id);
void setVehiclePayload(int id, float kg);  // payload changes mass + inertia
void resetVehicle(int id, glm::vec3 groundPos, float yaw);
// network: a machine simulated on another client follows that client's body pose and velocities
struct BodyState { glm::vec3 pos{0}; glm::vec4 rot{0, 0, 0, 1}; glm::vec3 lin{0}, ang{0}; };
BodyState vehicleBodyState(int id);
void setVehicleBodyState(int id, const BodyState& s);
void wakeVehicle(int id);
void holdGear(int id, int gear);
glm::vec2 vehicleSteer(int id);
glm::vec3 steerGeometry(int id);
void useRayWheels();   // debug  // wheeled: (wheelbase, rear axle z, max steer rad)   // debug: (steer input after slew, front-left wheel angle rad)   // wheeled: 0 = automatic, n = hold forward gear n (n < 0 reverse)
void debugOverlaps(int id);
void debugWheelLine(int id);
glm::vec3 vehicleAngular(int id);   // debug: print what a vehicle body currently overlaps
struct WheelContact { glm::vec3 pos; float width, radius; int track; bool contact; glm::vec3 fwd{0, 0, 1}; float slip = 0; };   // fwd: rolling direction on the ground   // track: -1 wheeled, 0/1 track side
void wheelContacts(int id, std::vector<WheelContact>& out);
bool isTracked(int id);

}  // namespace phys
