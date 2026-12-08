/**
 * Backwards-compatible import path for JICOPS emergency Realtime consumers.
 * The implementation is centralised in emergency.ts so every consumer uses
 * the same unique-topic and removeChannel lifecycle.
 */
export {
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
} from "./emergency";
