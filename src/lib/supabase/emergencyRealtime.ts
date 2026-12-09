/**
 * Backwards-compatible import path for older JICOPS components.
 * All emergency consumers share the same unique-channel implementation.
 */
export {
  subscribeToEmergencyAlerts,
  unsubscribeFromEmergencyAlerts,
} from "./emergency";
