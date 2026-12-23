export type SosAlertStatus = "active" | "acknowledged" | "resolved";
export interface SosAlarmCandidate { id: string; profile_id: string; status: SosAlertStatus; }

/** Acknowledgement assigns responsibility; only resolution clears the group alarm. */
export function shouldAlarmForSosStatus(status: SosAlertStatus): boolean {
  return status === "active" || status === "acknowledged";
}

export function getUnseenSosAlerts<T extends SosAlarmCandidate>(
  alerts: readonly T[], seenIds: readonly string[], currentProfileId: string | undefined,
): T[] {
  const seen = new Set(seenIds);
  return alerts.filter((alert) => shouldAlarmForSosStatus(alert.status)
    && alert.profile_id !== currentProfileId && !seen.has(alert.id));
}
