import { describe, expect, it } from "vitest";
import { getUnseenSosAlerts, shouldAlarmForSosStatus } from "./sos-alert-state";

describe("SOS alarm lifecycle", () => {
  it("alarms for an active SOS", () => expect(shouldAlarmForSosStatus("active")).toBe(true));
  it("keeps an acknowledged SOS active for other members", () => expect(shouldAlarmForSosStatus("acknowledged")).toBe(true));
  it("stops group alarms only after resolution", () => expect(shouldAlarmForSosStatus("resolved")).toBe(false));
  it("does not replay a seen SOS after profile reload", () => {
    const alerts = [
      { id: "seen-yesterday", profile_id: "other", status: "active" as const },
      { id: "new-today", profile_id: "other", status: "active" as const },
    ];
    expect(getUnseenSosAlerts(alerts, ["seen-yesterday"], "me").map((a) => a.id)).toEqual(["new-today"]);
  });
  it("does not alarm for the current user's own SOS", () => {
    const alerts = [{ id: "mine", profile_id: "me", status: "active" as const }];
    expect(getUnseenSosAlerts(alerts, [], "me")).toEqual([]);
  });
});
