# Universal Edge Autonomy Architecture

**Status:** tested software safety supervisor; not a certified robot, drone or vehicle controller.

## Goal
Define a hardware-agnostic autonomy contract for robots, drones and vehicles, starting with an Android phone as onboard perception/compute prototype and preserving migration to dedicated edge compute.

## Architecture
```text
Camera + IMU + GNSS/LiDAR/Depth + Battery + physical E-stop
                         |
                Platform Sensor Adapter
                         |
              Timestamped EdgeObservation
                         |
             Perception / Localization
              (ML Kit / LiteRT / drivers)
                         |
               Mission Planner / Navigator
                         |
             Edge Autonomy Safety Kernel
                         |
              Platform Control Adapter
                         |
                 Actuators / ECU
                         |
                  Evidence / Audit
```

The TypeScript supervisor is a policy gate, not a motor controller. It does not implement braking, flight control, SLAM, obstacle detection or a certified emergency-stop circuit.

## Android-first design
- Android is the initial onboard computer, not the sole safety controller for aircraft or road vehicles.
- Camera capture needs explicit permission, lifecycle handling, timestamps and dropped-frame monitoring.
- Use ML Kit for supported on-device vision and LiteRT for custom models with available device acceleration.
- Perception and safe-stop must remain available offline. Cloud models must never be required for collision avoidance.
- Physical actuators require a platform-specific controller and independent hardware emergency stop.
- Measure frame age, inference latency, thermal throttling, battery draw, localization confidence and dropped frames on the actual phone.

## Safety invariants
1. Motion is denied unless mode is autonomous and the latest observation passes policy.
2. Stale observations, unavailable compute, unhealthy sensors, weak localization, insufficient obstacle clearance, low battery, E-stop, geofence violation or teleoperation fail closed.
3. A fault enters safe_stop; healthy frames never auto-resume a mission.
4. Arming, reset and mission start require explicit local authorization.
5. Software E-stop detection supplements, never replaces, hardware E-stop circuitry.
6. Every platform adapter independently enforces speed, acceleration, geofence, obstacle and actuator limits.
7. No public-road, occupied-space or unsupervised physical trials before controlled-environment validation and independent safety review.

## Implemented
- Pure TypeScript policy evaluation and state machine: disarmed -> armed -> autonomous -> safe_stop.
- Freshness rechecked at mission start and immediately before every motion permission.
- Teleoperation is rejected in autonomy-only mode.
- Local reset required after safe_stop; reset never resumes movement.
- Unit tests cover freshness, callback loss, sensor/compute faults, localization, obstacle clearance, battery, E-stop, geofence, teleoperation, authorization and no-auto-resume.

## Not implemented or proven
- Android APK, CameraX capture, ML Kit/LiteRT model integration or NPU/GPU performance.
- SLAM, route planning, real-time obstacle avoidance or actuator drivers.
- Physical robot/drone/vehicle integration or hardware E-stop.
- Thermal endurance, continuous operation, safety certification or unsupervised physical mission completion.

## Acceptance gates
1. Camera pipeline and stale-frame shutdown verified on target Android device.
2. Offline on-device inference measured, including latency and thermal logs.
3. Localization and obstacle sensors independently validated.
4. Control adapter bench-tested with actuators disabled, then hardware-in-the-loop.
5. Hardware E-stop and watchdog validated independently of Android process health.
6. Closed-area low-energy trials with exclusion zones and a physical safety operator (not teleoperation).
7. Independent safety review before unsupervised operation.

## References
- https://developer.android.com/ai/overview
- https://developer.android.com/ai/custom
- https://developers.google.com/ml-kit/guides
