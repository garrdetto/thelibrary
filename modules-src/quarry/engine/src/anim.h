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

struct Set {
    bool ready = false;
    int n = 0;
    std::vector<int> parent;
    std::vector<std::string> names;
    std::vector<glm::mat4> invBind;
    std::vector<Clip> clips;
    int clip(const char* name) const;
    int joint(const char* name) const;
};

const Set* get(const std::string& body);   // loads data/models/<body>.qanim on first use (null until it arrives)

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
private:
    void play(int clip);
    void locomotion(const Set& s, Pose& out);
    void evalClip(const Set& s, int clip, float t, Pose& out);
};

}  // namespace anim
