// Native harness: drive each vehicle setup on a flat plane + 10% ramp and print attitude / speed.
#include "physics.h"
#include <glm/gtc/matrix_transform.hpp>
#include <cstdio>
#include <cmath>
#include <cstring>
using namespace phys;

VehicleDesc truckDesc();  // defined below as copies of game.cpp setups (kept in sync manually)
#include "vehicle_descs.inc"

int main(int argc, char** argv) {
    init();
    // ground: flat 400x400 grid with a 10% ramp starting at z=60
    std::vector<glm::vec3> v; std::vector<uint32_t> idx;
    const int N = 100; const float S = 4.f;
    for (int z = 0; z <= N; ++z) for (int x = 0; x <= N; ++x) {
        float wz = z * S - 200, wx = x * S - 200;
        float y = wz > 60 ? (wz - 60) * 0.10f : 0;
        v.push_back({wx, y, wz});
    }
    for (int z = 0; z < N; ++z) for (int x = 0; x < N; ++x) {
        uint32_t a = z * (N + 1) + x, b = a + 1, c = a + N + 1, d = c + 1;
        idx.insert(idx.end(), {a, c, b, b, c, d});
    }
    addStaticMesh(v, idx);
    const char* which = argc > 1 ? argv[1] : "truck";
    VehicleDesc d = !strcmp(which, "truck") ? truckDesc() : !strcmp(which, "loader") ? loaderDesc() : trackedDesc(30000, {1.7f, 0.55f, 2.4f}, 2.1f, 1.45f, 2600);
    int id = createVehicle(d, {0, 0, 0}, 0);
    float payload = argc > 2 ? atof(argv[2]) : 0;
    if (payload > 0) setVehiclePayload(id, payload * 1800);
    for (int f = 0; f < 60 * 40; ++f) {
        float t = f / 60.f;
        float fwd = t > 2 ? 1.f : 0.f, steer = (argc > 3 && t > 20 && t < 26) ? 0.6f : 0.f, brake = t > 34 ? 1.f : 0.f;
        if (d.drive == Drive::Wheeled) driveWheeled(id, brake > 0 ? 0 : fwd, steer, brake, 0);
        else driveTracked(id, brake > 0 ? 0 : fwd, 1 + steer, 1 - steer, brake);
        step(1 / 60.f);
        if (f % 30 == 0) {
            glm::mat4 m = vehicleTransform(id);
            printf("t=%4.1f pos(%6.1f %5.2f %6.1f) up.y %.3f kmh %5.1f gear %d rpm %4.0f\n", t, m[3].x, m[3].y, m[3].z, m[1].y,
                   vehicleSpeedKmh(id), vehicleGear(id), vehicleRPM(id));
        }
    }
}
