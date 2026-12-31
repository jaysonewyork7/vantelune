/**
 * Hardware-agnostic safety supervisor for autonomous edge systems.
 *
 * This module is a safety gate, not a motion controller. Platform adapters
 * must implement independently validated control, braking, geofence and
 * hardware emergency-stop mechanisms.
 */
export type EdgePlatform = "robot" | "drone" | "vehicle" | "phone-only";
export type EdgeMode = "disarmed" | "armed" | "autonomous" | "safe_stop" | "fault";
export type EdgeOrigin = "local" | "remote";

export interface EdgeObservation {
  capturedAtMs: number;
  cameraReady: boolean;
  computeReady: boolean;
  sensorsHealthy: boolean;
  localizationConfidence: number;
  nearestObstacleM: number;
  batteryPercent: number;
  emergencyStopPressed: boolean;
  geofenceViolation: boolean;
  remoteTeleopActive: boolean;
}
export interface EdgeSafetyPolicy {
  maxObservationAgeMs: number;
  minLocalizationConfidence: number;
  minObstacleClearanceM: number;
  minBatteryPercent: number;
}
export interface SafetyEvaluation { safe: boolean; reasons: string[]; observationAgeMs: number; }
export interface EdgeEvent { atMs: number; from: EdgeMode; to: EdgeMode; reason: string; missionId: string | null; }
export interface EdgeSupervisorSnapshot {
  platform: EdgePlatform; mode: EdgeMode; missionId: string | null;
  lastEvaluation: SafetyEvaluation | null; events: EdgeEvent[];
}
export interface EdgeAutonomySupervisor {
  arm(origin: EdgeOrigin, locallyAuthorized: boolean, nowMs?: number): boolean;
  startMission(missionId: string, origin: EdgeOrigin, locallyAuthorized: boolean, nowMs?: number): boolean;
  observe(observation: EdgeObservation, nowMs?: number): SafetyEvaluation;
  reset(origin: EdgeOrigin, locallyAuthorized: boolean, nowMs?: number): boolean;
  disarm(origin: EdgeOrigin, locallyAuthorized: boolean, nowMs?: number): boolean;
  mayIssueAutonomousMotion(nowMs?: number): boolean;
  snapshot(): EdgeSupervisorSnapshot;
}
const DEFAULT_POLICY: EdgeSafetyPolicy = {
  maxObservationAgeMs: 500, minLocalizationConfidence: 0.8,
  minObstacleClearanceM: 0.75, minBatteryPercent: 15,
};
function validRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}
export function evaluateEdgeSafety(
  observation: EdgeObservation, policy: EdgeSafetyPolicy = DEFAULT_POLICY, nowMs = Date.now(),
): SafetyEvaluation {
  const age = nowMs - observation.capturedAtMs;
  const reasons: string[] = [];
  if (!Number.isFinite(observation.capturedAtMs) || age < -50 || age > policy.maxObservationAgeMs)
    reasons.push("camera_observation_stale_or_invalid");
  if (!observation.cameraReady) reasons.push("camera_unavailable");
  if (!observation.computeReady) reasons.push("onboard_compute_unavailable");
  if (!observation.sensorsHealthy) reasons.push("sensor_health_failure");
  if (!validRange(observation.localizationConfidence, 0, 1) ||
      observation.localizationConfidence < policy.minLocalizationConfidence)
    reasons.push("localization_confidence_below_threshold");
  if (!Number.isFinite(observation.nearestObstacleM) ||
      observation.nearestObstacleM < policy.minObstacleClearanceM)
    reasons.push("obstacle_clearance_below_threshold");
  if (!validRange(observation.batteryPercent, 0, 100) ||
      observation.batteryPercent < policy.minBatteryPercent)
    reasons.push("battery_below_safe_threshold");
  if (observation.emergencyStopPressed) reasons.push("emergency_stop_pressed");
  if (observation.geofenceViolation) reasons.push("geofence_violation");
  if (observation.remoteTeleopActive) reasons.push("teleoperation_detected_autonomy_only_mode");
  return { safe: reasons.length === 0, reasons, observationAgeMs: age };
}
export function createEdgeAutonomySupervisor(
  platform: EdgePlatform, policy: EdgeSafetyPolicy = DEFAULT_POLICY,
): EdgeAutonomySupervisor {
  let mode: EdgeMode = "disarmed";
  let missionId: string | null = null;
  let lastEvaluation: SafetyEvaluation | null = null;
  let lastObservation: EdgeObservation | null = null;
  const events: EdgeEvent[] = [];
  function transition(next: EdgeMode, reason: string, nowMs: number): void {
    if (mode === next) return;
    events.push({ atMs: nowMs, from: mode, to: next, reason, missionId });
    mode = next;
  }
  function localApproval(origin: EdgeOrigin, authorized: boolean): boolean {
    return origin === "local" && authorized;
  }
  function evaluateCurrent(nowMs: number): SafetyEvaluation | null {
    if (!lastObservation) return null;
    lastEvaluation = evaluateEdgeSafety(lastObservation, policy, nowMs);
    if (!lastEvaluation.safe && (mode === "autonomous" || mode === "armed"))
      transition("safe_stop", lastEvaluation.reasons.join(","), nowMs);
    return lastEvaluation;
  }
  return {
    arm(origin, locallyAuthorized, nowMs = Date.now()) {
      if (!localApproval(origin, locallyAuthorized) || mode !== "disarmed") return false;
      if (!evaluateCurrent(nowMs)?.safe) return false;
      transition("armed", "local_operator_armed_after_safe_observation", nowMs);
      return true;
    },
    startMission(id, origin, locallyAuthorized, nowMs = Date.now()) {
      if (!id.trim() || !localApproval(origin, locallyAuthorized) || mode !== "armed") return false;
      if (!evaluateCurrent(nowMs)?.safe) return false;
      missionId = id;
      transition("autonomous", "locally_authorized_autonomous_mission_started", nowMs);
      return true;
    },
    observe(observation, nowMs = Date.now()) {
      lastObservation = { ...observation };
      lastEvaluation = evaluateEdgeSafety(observation, policy, nowMs);
      if (!lastEvaluation.safe && (mode === "autonomous" || mode === "armed"))
        transition("safe_stop", lastEvaluation.reasons.join(","), nowMs);
      return { ...lastEvaluation, reasons: [...lastEvaluation.reasons] };
    },
    reset(origin, locallyAuthorized, nowMs = Date.now()) {
      if (!localApproval(origin, locallyAuthorized) || mode !== "safe_stop") return false;
      if (!evaluateCurrent(nowMs)?.safe) return false;
      missionId = null;
      transition("armed", "local_reset_after_safe_observation_no_auto_resume", nowMs);
      return true;
    },
    disarm(origin, locallyAuthorized, nowMs = Date.now()) {
      if (!localApproval(origin, locallyAuthorized)) return false;
      missionId = null;
      transition("disarmed", "locally_authorized_disarm", nowMs);
      return true;
    },
    mayIssueAutonomousMotion(nowMs = Date.now()) {
      const evaluation = evaluateCurrent(nowMs);
      return mode === "autonomous" && evaluation?.safe === true;
    },
    snapshot() {
      return {
        platform, mode, missionId,
        lastEvaluation: lastEvaluation ? { ...lastEvaluation, reasons: [...lastEvaluation.reasons] } : null,
        events: events.map(event => ({ ...event })),
      };
    },
  };
}
