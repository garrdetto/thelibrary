phys::VehicleDesc truckDesc() {
    phys::VehicleDesc d;
    d.drive = phys::Drive::Wheeled;
    d.mass = 32000; d.halfExtents = {2.0f, 1.1f, 4.6f}; d.boxCenter = {0, 2.3f, 0}; d.comDrop = 0.9f;
    d.wheelRadius = 0.9f; d.wheelWidth = 0.9f;
    float x = 1.65f, y = 0.9f;
    d.wheels = {{{x, y, 2.55f}, true, false}, {{-x, y, 2.55f}, true, false},
                {{x, y, -1.25f}, false, true}, {{-x, y, -1.25f}, false, true},
                {{x, y, -3.2f}, false, true}, {{-x, y, -3.2f}, false, true}};
    d.suspMin = 0.15f; d.suspMax = 0.45f; d.suspFreq = 1.3f; d.suspDamping = 0.55f;
    d.maxSteer = 0.62f; d.engineTorque = 4800; d.maxRPM = 2100; d.minRPM = 650;
    d.gears = {4.6f, 3.0f, 2.0f, 1.4f, 1.0f}; d.reverseGear = -4.6f; d.tireFriction = 1.2f;
    return d;
}
phys::VehicleDesc trackedDesc(float mass, glm::vec3 half, float halfLen, float halfW, float torque) {
    phys::VehicleDesc d;
    d.drive = phys::Drive::Tracked;
    d.mass = mass; d.halfExtents = half; d.boxCenter = {0, half.y + 0.45f, 0}; d.comDrop = half.y * 0.6f;
    d.wheelRadius = 0.38f; d.wheelWidth = 0.6f;
    for (int t = 0; t < 2; ++t)
        for (int k = 0; k < 6; ++k)
            d.wheels.push_back({{t == 0 ? halfW : -halfW, 0.38f, halfLen - k * (2 * halfLen / 5)}, false, true});
    d.suspMin = 0.08f; d.suspMax = 0.22f; d.suspFreq = 2.2f; d.suspDamping = 0.8f;
    d.engineTorque = torque; d.maxRPM = 2000; d.minRPM = 700;
    d.gears = {2.5f, 1.6f}; d.reverseGear = -2.5f; d.tireFriction = 1.0f;
    return d;
}
phys::VehicleDesc loaderDesc() {
    phys::VehicleDesc d;
    d.mass = 24000; d.halfExtents = {1.5f, 1.0f, 3.6f}; d.boxCenter = {0, 2.0f, 0.3f}; d.comDrop = 0.8f;
    d.wheelRadius = 0.85f; d.wheelWidth = 0.75f;
    float x = 1.15f;
    d.wheels = {{{x, 0.85f, 1.75f}, true, true}, {{-x, 0.85f, 1.75f}, true, true},
                {{x, 0.85f, -1.65f}, false, true}, {{-x, 0.85f, -1.65f}, false, true}};
    d.maxSteer = 0.7f; d.engineTorque = 2600; d.gears = {3.8f, 2.2f, 1.4f, 1.0f}; d.reverseGear = -3.8f;
    return d;
}

