import { describe, expect, it } from "vitest";
import { shouldAlarmForSosStatus } from "./sos-alert-state";

describe("SOS alarm lifecycle", () => {
  it("keeps the group alarm eligible while an SOS is active", () => {
    expect(shouldAlarmForSosStatus("active")).toBe(true);
  });
  it("does not silence other members when an administrator acknowledges an SOS", () => {
    expect(shouldAlarmForSosStatus("acknowledged")).toBe(true);
  });
  it("clears the group alarm only after the SOS is resolved", () => {
    expect(shouldAlarmForSosStatus("resolved")).toBe(false);
  });
});
