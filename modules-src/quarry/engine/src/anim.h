// Skeletal animation for people: Meshy rig + motion-captured clips (tools/blender_export.py "skinned" writes
// <body>.qanim). Poses are per-joint local rotation + translation; skinning matrices go to the renderer's bone
// palette (mesh.wgsl vsSkin).
#pragma once
#include <glm/glm.hpp>
#include <glm/gtc/quaternion.hpp>
#include <string>
#include <vector>

namespace anim {

struct Clip {
    std::string name;
    int frames = 0;
    float fps = 30.f;
    bool cyclic = false;     // last pose matches the first: loops without a crossfade
    float speed = 0;         // ground speed the clip was captured at (walk / run), m/s
    std::vector<glm::quat> r;   // frames x joints
    std::vector<glm::vec3> t;
    float duration() const { return frames > 1 ? (frames - 1) / fps : 0.f; }
};

// Joints the procedural layers use (looked up by name once per skeleton). Index 0 = left, 1 = right.
struct Rig {
    bool built = false;
    int hips = -1, spine[3] = {-1, -1, -1};          // lowest spine joint first
    int arm[2] = {-1, -1}, fore[2] = {-1, -1}, hand[2] = {-1, -1};
    int f1[2] = {-1, -1}, f2[2] = {-1, -1};          // finger joints (tools/rig_fingers.py); -1 on older data
    glm::mat4 restF1[2], restF2[2];                    // their rest transforms relative to the parent joint
    std::vector<std::vector<int>> sub;                 // each joint followed by all its descendants
};

struct Set {
    bool ready = false;
    mutable Rig rig;
    int n = 0;
    std::vector<int> parent;
    std::vector<std::string> names;
    std::vector<glm::mat4> invBind;
    std::vector<Clip> clips;
    int clip(const char* name) const;
    int joint(const char* name) const;
};

const Set* get(const std::string& body);
const Rig& rigOf(const Set& s);   // loads data/models/<body>.qanim on first use (null until it arrives)

struct Pose {
    std::vector<glm::quat> r;
    std::vector<glm::vec3> t;
};
void sample(const Set& s, int clip, float time, Pose& out);
void mix(Pose& a, const Pose& b, float w);   // a = lerp(a, b, w)

// What a person is doing; the animator turns it into clips.
enum class Act { Auto, Dig, Shovel, Gather, Inspect, Chat, LookAround, Wave, Drink, Sit };

struct Animator {
    Act act = Act::Auto;
    int seed = 0;                // per person: picks idle variants and offsets so a crowd never moves in step
    float speed = 0;             // smoothed ground speed
    float phase = 0;             // gait cycle 0..1, shared by walk and run so they blend in step
    int cur = -1;                // action clip (-1 = locomotion / idle)
    float t = 0;
    int from = -2;               // clip faded out of (-1 locomotion, -2 nothing)
    float fromT = 0, fade = 1, fadeLen = 0.3f;
    float idleT = 0, stepT = 0;  // time standing still; time in the current action step
    int step = 0;
    Pose pa, pb, pc;
    std::vector<glm::mat4> global, pal, prevPal;
    bool hasPrev = false;

    void update(const Set& s, float dt, float groundSpeed);
    glm::mat4 jointGlobal(int j) const { return j >= 0 && j < (int)global.size() ? global[j] : glm::mat4(1); }
    glm::vec3 jointPos(int j) const { return j >= 0 && j < (int)global.size() ? glm::vec3(global[j][3]) : glm::vec3(0); }
    int shownClip() const { return fade < 0.5f && from >= 0 ? from : cur; }   // the clip that dominates the pose
    float shownTime() const { return fade < 0.5f && from >= 0 ? fromT : t; }

    // Procedural layers over the clip pose, in the person's model space. Call them after update(), then finish().
    void rotateAbout(const Set& s, int joint, glm::vec3 pivot, const glm::quat& q);
    void lean(const Set& s, float pitch, float roll = 0.f);       // bends the back forward over the hips (radians)
    // moves one hand so the fist closes on `target` with the handle running along `axis`; elbow keeps its bend side
    void reach(const Set& s, int side, glm::vec3 target, glm::vec3 axis, float weight = 1.f);
    void grip(const Set& s, int side, float amount);              // 0 relaxed fingers .. 1 closed round a handle
    glm::vec3 fist(const Set& s, int side) const;                 // where a held handle passes through the hand
    glm::vec3 fistAxis(const Set& s, int side) const;             // the way that handle runs through it
    float armReach(const Set& s, int side) const;                 // shoulder to fist with the arm straight
    void finish(const Set& s);                                    // rebuilds the skinning palette after the layers
private:
    void twoBone(const Set& s, int a, int b, int c, glm::vec3 target, glm::vec3 bendHint);
    void play(int clip);
    void locomotion(const Set& s, Pose& out);
    void evalClip(const Set& s, int clip, float t, Pose& out);
};

}  // namespace anim
