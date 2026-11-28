import { useEffect, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useOffline } from "../contexts/OfflineContext";
import { loadMissionContent, type MissionContent } from "../lib/offline/content";

const empty: MissionContent = { announcements: [], itinerary: [], meetups: [] };

export function useMissionContent() {
  const { membership } = useAuth();
  const { mode } = useOffline();
  const [content, setContent] = useState<MissionContent>(empty);
  useEffect(() => {
    if (!membership?.group_id) return;
    void loadMissionContent(membership.group_id, mode !== "offline").then(setContent);
  }, [membership?.group_id, mode]);
  return content;
}
