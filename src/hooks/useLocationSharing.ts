import { useTracking } from "../contexts/TrackingContext";

export function useLocationSharing() {
  return useTracking();
}
