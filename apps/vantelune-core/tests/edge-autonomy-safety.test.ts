import test from "node:test";
import assert from "node:assert/strict";
import { createEdgeAutonomySupervisor, evaluateEdgeSafety } from "../src/lib/edge-autonomy-safety.ts";
import type { EdgeObservation } from "../src/lib/edge-autonomy-safety.ts";
const NOW = 1_800_000_000_000;
function healthy(overrides: Partial<EdgeObservation> = {}): EdgeObservation {
  return {
    capturedAtMs: NOW, cameraReady: true, computeReady: true, sensorsHealthy: true,
    localizationConfidence: 0.98, nearestObstacleM: 2.5, batteryPercent: 85,
    emergencyStopPressed: false, geofenceViolation: false, remoteTeleopActive: false, ...overrides,
  };
}
test("fresh healthy onboard observation passes", () => {
  assert.equal(evaluateEdgeSafety(healthy(), undefined, NOW + 100).safe, true);
});
test("stale camera frame fails closed", () => {
  const result = evaluateEdgeSafety(healthy(), undefined, NOW + 501);
  assert.equal(result.safe, false);
  assert.ok(result.reasons.includes("camera_observation_stale_or_invalid"));
});
test("critical camera, compute, sensor, localization, obstacle, battery and E-stop faults are reported", () => {
  const result = evaluateEdgeSafety(healthy({
    cameraReady: false, computeReady: false, sensorsHealthy: false, localizationConfidence: 0.2,
    nearestObstacleM: 0.1, batteryPercent: 3, emergencyStopPressed: true, geofenceViolation: true,
  }), undefined, NOW);
  for (const reason of ["camera_unavailable","onboard_compute_unavailable","sensor_health_failure",
    "localization_confidence_below_threshold","obstacle_clearance_below_threshold",
    "battery_below_safe_threshold","emergency_stop_pressed","geofence_violation"])
    assert.ok(result.reasons.includes(reason), reason);
});
test("teleoperation is rejected in autonomy-only mode", () => {
  const result = evaluateEdgeSafety(healthy({ remoteTeleopActive: true }), undefined, NOW);
  assert.ok(result.reasons.includes("teleoperation_detected_autonomy_only_mode"));
});
test("arming and mission start require local authorization and fresh observation", () => {
  const s = createEdgeAutonomySupervisor("robot");
  assert.equal(s.arm("local", true, NOW), false);
  s.observe(healthy(), NOW);
  assert.equal(s.arm("remote", true, NOW), false);
  assert.equal(s.arm("local", false, NOW), false);
  assert.equal(s.arm("local", true, NOW), true);
  assert.equal(s.startMission("m1", "remote", true, NOW), false);
  assert.equal(s.startMission("m1", "local", true, NOW), true);
  assert.equal(s.mayIssueAutonomousMotion(NOW), true);
});
test("safety fault enters safe stop and inhibits motion", () => {
  const s = createEdgeAutonomySupervisor("drone");
  s.observe(healthy(), NOW); s.arm("local", true, NOW); s.startMission("m2", "local", true, NOW);
  s.observe(healthy({ nearestObstacleM: 0.05 }), NOW + 100);
  assert.equal(s.snapshot().mode, "safe_stop");
  assert.equal(s.mayIssueAutonomousMotion(NOW + 100), false);
});
test("safe stop never auto-resumes; local reset requires a new mission", () => {
  const s = createEdgeAutonomySupervisor("vehicle");
  s.observe(healthy(), NOW); s.arm("local", true, NOW); s.startMission("m3", "local", true, NOW);
  s.observe(healthy({ emergencyStopPressed: true }), NOW + 10);
  s.observe(healthy(), NOW + 20);
  assert.equal(s.snapshot().mode, "safe_stop");
  assert.equal(s.reset("remote", true, NOW + 20), false);
  assert.equal(s.reset("local", true, NOW + 20), true);
  assert.equal(s.snapshot().mode, "armed");
  assert.equal(s.mayIssueAutonomousMotion(NOW + 20), false);
  assert.equal(s.startMission("m4", "local", true, NOW + 20), true);
});
test("disarm is local-authorized and clears mission", () => {
  const s = createEdgeAutonomySupervisor("phone-only");
  s.observe(healthy(), NOW); s.arm("local", true, NOW); s.startMission("m5", "local", true, NOW);
  assert.equal(s.disarm("remote", true, NOW), false);
  assert.equal(s.disarm("local", true, NOW), true);
  assert.equal(s.snapshot().mode, "disarmed");
  assert.equal(s.snapshot().missionId, null);
});
test("motion permission expires when camera callbacks stop", () => {
  const s = createEdgeAutonomySupervisor("robot");
  s.observe(healthy(), NOW); s.arm("local", true, NOW); s.startMission("stale", "local", true, NOW);
  assert.equal(s.mayIssueAutonomousMotion(NOW + 100), true);
  assert.equal(s.mayIssueAutonomousMotion(NOW + 501), false);
  assert.equal(s.snapshot().mode, "safe_stop");
});
test("mission start rejects stale observations", () => {
  const s = createEdgeAutonomySupervisor("drone");
  s.observe(healthy(), NOW); s.arm("local", true, NOW);
  assert.equal(s.startMission("stale-start", "local", true, NOW + 501), false);
  assert.equal(s.snapshot().mode, "safe_stop");
});
