import { useCallback, useEffect, useState } from "react";
import { getLinkedTravelRoster } from "./travelApi";
import type { LinkedTravelMember, TravelSupabaseClient } from "./types";

export interface UseLinkedTravelRosterResult {
  membersByProfileId: Record<string, LinkedTravelMember>;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Load the linked travel-member map once at the Crew page level.
 * Keyed by Supabase profile UUID, never by a display name.
 */
export function useLinkedTravelRoster(
  supabase: TravelSupabaseClient,
  groupId: string,
  enabled = true,
): UseLinkedTravelRosterResult {
  const [membersByProfileId, setMembersByProfileId] = useState<
    Record<string, LinkedTravelMember>
  >({});
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setMembersByProfileId({});
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const rows = await getLinkedTravelRoster(supabase, groupId);
      const nextMap: Record<string, LinkedTravelMember> = {};

      for (const row of rows) {
        if (row.linked_profile_id) {
          nextMap[row.linked_profile_id] = row;
        }
      }

      setMembersByProfileId(nextMap);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load travel roster.");
      setMembersByProfileId({});
    } finally {
      setLoading(false);
    }
  }, [enabled, groupId, supabase]);

  useEffect(() => {
    void refresh();
    const onTravelProfileLinked = () => { void refresh(); };
    window.addEventListener("jicops:travel-profile-linked", onTravelProfileLinked);
    return () => window.removeEventListener("jicops:travel-profile-linked", onTravelProfileLinked);
  }, [refresh]);

  return { membersByProfileId, loading, error, refresh };
}
