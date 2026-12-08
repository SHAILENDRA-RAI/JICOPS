export type SosAlertStatus = "active" | "acknowledged" | "resolved";

/**
 * An acknowledgement means someone has taken responsibility, not that the
 * emergency is over. Only resolution clears the group-wide alarm condition.
 */
export function shouldAlarmForSosStatus(status: SosAlertStatus): boolean {
  return status === "active" || status === "acknowledged";
}
