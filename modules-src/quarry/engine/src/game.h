// Gameplay: player on foot and in machines, hand-dig plots, machine work, haul cycle, NPC crew.
#pragma once
#include <glm/glm.hpp>
#include <string>

class Terrain;
class Renderer;
struct Camera;

namespace input {
enum Key { SHIFT = 1, SPACE = 2, CTRL = 3, TAB = 4, ESC = 5, UP = 6, DOWN = 7, LEFT = 8, RIGHT = 9 };
bool down(int k);
bool pressed(int k);      // went down this frame
bool mousePressed(int b); // 0 left, 2 right
bool mouseDown(int b);
glm::vec2 mouseDelta();
float wheel();
bool locked();
}

namespace game {
void init(Terrain* t, Renderer* r);
void update(float dt, float time);
void draw(float time);
void camera(Camera& cam, float dt);
void editorTick(float dt);
void command(const char* cmd);
std::string hudJson();
std::string tagsJson(const Camera& cam, float aspect);   // other workers' heads on screen: [[ndcX, ndcY, metres, name]...]
bool freeCam();
glm::vec3 personFeet(int i);
glm::vec3 playerSeatView();   // the seated player's hips in the cab (test framing), or the feet on foot
glm::vec3 machinePos(int i);   // test: machine i's chassis position   // test: crew member i's feet (-1 = the player)
}
