import { supabase } from "../supabase/client";
import { createSyncOperation, initializeOfflineStore, offlineStore, type CacheBucket } from "./store";

export type AnnouncementCache = { id: string; title: string; body: string; created_at: string };
export type ItineraryCache = { id: string; title: string; description?: string; venue?: string; starts_at: string; status: string };
export type MeetupCache = { id: string; title: string; description?: string; starts_at: string; latitude: number; longitude: number };
export type MissionContent = { announcements: AnnouncementCache[]; itinerary: ItineraryCache[]; meetups: MeetupCache[] };

async function cachedTable(groupId: string, table: "announcements" | "itinerary_events" | "meetup_points", bucket: CacheBucket, online: boolean) {
  await initializeOfflineStore();
  if (online) {
    const { data, error } = await supabase.from(table).select("*").eq("group_id", groupId).order(table === "announcements" ? "created_at" : table === "itinerary_events" ? "starts_at" : "starts_at");
    if (!error) {
      await offlineStore.putCache(bucket, groupId, data ?? []);
      return data ?? [];
    }
  }
  return (await offlineStore.getCache<any[]>(bucket, groupId))?.value ?? [];
}

export async function loadMissionContent(groupId: string, online: boolean): Promise<MissionContent> {
  const [announcements, itinerary, meetups] = await Promise.all([
    cachedTable(groupId, "announcements", "announcements", online),
    cachedTable(groupId, "itinerary_events", "itinerary", online),
    cachedTable(groupId, "meetup_points", "meetups", online),
  ]);
  return { announcements, itinerary, meetups };
}

export async function queueMeetupCheckin(groupId: string, profileId: string, meetupId: string) {
  await initializeOfflineStore();
  const operation = createSyncOperation("checkin", groupId, profileId, { meetupId });
  await offlineStore.enqueue(operation);
  await offlineStore.putCache("checkins", meetupId, { meetupId, profileId, state: "pending", createdAt: operation.createdAt });
  return operation.id;
}
