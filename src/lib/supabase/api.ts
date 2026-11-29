import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./client";
import type { Member, SharingState } from "../../types";

export type Membership = {
  group_id: string;
  profile_id: string;
  member_number: number | null;
  role: "super_admin" | "admin" | "member";
  status: "pending" | "active" | "suspended" | "removed";
  groups?: { id: string; name: string; slug: string } | null;
};

export type AppNotification = {
  id: string;
  type: string;
  title: string;
  message: string;
  related_record_id: string | null;
  read_at: string | null;
  created_at: string;
};


type LocationRow = {
  profile_id: string;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  sharing_enabled: boolean;
  captured_at: string | null;
  updated_at: string | null;
};

type ActivityRow = {
  profile_id: string;
  activity_type: string;
  detail: string | null;
};

type CrewRow = {
  profile_id: string;
  member_number: number | null;
  role: string;
  profiles: {
    full_name: string | null;
    phone: string | null;
    email: string | null;
    avatar_path: string | null;
    updated_at: string | null;
    college: string | null;
    department: string | null;
    bio: string | null;
    instagram_url: string | null;
    linkedin_url: string | null;
    github_url: string | null;
    portfolio_url: string | null;
  } | null;
};

const avatarUrlCache = new Map<string, { url: string; expiresAt: number }>();

async function avatarUrl(path: string | null): Promise<string> {
  if (!path) return "";
  const cached = avatarUrlCache.get(path);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.url;
  try {
    const { data, error } = await supabase.storage
      .from("profile-photos")
      .createSignedUrl(path, 60 * 60 * 24);
    if (error) {
      console.warn("JICOPS profile photo could not be signed:", error.message);
      return "";
    }
    const signedUrl = data?.signedUrl ?? "";
    if (signedUrl) avatarUrlCache.set(path, { url: signedUrl, expiresAt: Date.now() + 23 * 60 * 60 * 1000 });
    return signedUrl;
  } catch (reason) {
    console.warn("JICOPS profile photo request failed:", reason);
    return "";
  }
}

export async function getProfilePhotoUrl(path: string) {
  return avatarUrl(path);
}

export async function getMembership(userId: string) {
  const { data, error } = await supabase
    .from("group_members")
    .select("group_id,profile_id,member_number,role,status,groups(id,name,slug)")
    .eq("profile_id", userId)
    .in("status", ["pending", "active", "suspended", "removed"])
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as Membership | null;
}

export async function listCrew(groupId: string): Promise<Member[]> {
  const [{ data: rows, error }, { data: locations }, { data: activities }] =
    await Promise.all([
      supabase
        .from("group_members")
        .select(
          "profile_id,member_number,role,profiles(full_name,phone,email,avatar_path,updated_at,college,department,bio,instagram_url,linkedin_url,github_url,portfolio_url)"
        )
        .eq("group_id", groupId)
        .eq("status", "active")
        .order("member_number"),
      supabase.from("locations").select("*").eq("group_id", groupId),
      supabase.from("activities").select("*").eq("group_id", groupId),
    ]);

  if (error) throw error;

  const crew = (rows ?? []) as unknown as CrewRow[];
  const locationRows = (locations ?? []) as LocationRow[];
  const activityRows = (activities ?? []) as ActivityRow[];
  const locationByProfile = new Map<string, LocationRow>(
    locationRows.map((item) => [item.profile_id, item])
  );
  const activityByProfile = new Map<string, ActivityRow>(
    activityRows.map((item) => [item.profile_id, item])
  );

  const liveLocations = locationRows.filter(
    (item) =>
      item.sharing_enabled &&
      item.latitude != null &&
      item.longitude != null
  );

  // Keep the existing fallback bounds used by the crew-directory mini map.
  const minLat = Math.min(
    ...liveLocations.map((item: LocationRow) => item.latitude ?? 19.11),
    19.11
  );
  const maxLat = Math.max(
    ...liveLocations.map((item: LocationRow) => item.latitude ?? 19.11),
    19.14
  );
  const minLng = Math.min(
    ...liveLocations.map((item: LocationRow) => item.longitude ?? 72.89),
    72.89
  );
  const maxLng = Math.max(
    ...liveLocations.map((item: LocationRow) => item.longitude ?? 72.89),
    72.93
  );

  return Promise.all(
    crew.map(async (row, index) => {
      const profile = row.profiles;
      const position = locationByProfile.get(row.profile_id);
      const signalAge = position?.captured_at
        ? Date.now() - new Date(position.captured_at).getTime()
        : Infinity;

      const sharing: SharingState = !position?.sharing_enabled
        ? "paused"
        : signalAge > 180_000
          ? "stale"
          : "live";

      const canShowLocation = Boolean(
        position?.sharing_enabled &&
        position.latitude != null &&
        position.longitude != null
      );

      const currentActivity = activityByProfile.get(row.profile_id);
      const name = profile?.full_name || `Crew Member ${index + 1}`;
      const photo = await avatarUrl(profile?.avatar_path ?? null);

      return {
        id: row.member_number || index + 1,
        profileId: row.profile_id,
        name,
        initials:
          name
            .split(" ")
            .map((part) => part[0])
            .join("")
            .slice(0, 2) || "JC",
        role: row.role,
        college:
          [profile?.college, profile?.department]
            .filter(Boolean)
            .join(" · ") || "JIC",
        bio: profile?.bio || "",
        email: profile?.email || "",
        instagramUrl: profile?.instagram_url || "",
        linkedinUrl: profile?.linkedin_url || "",
        githubUrl: profile?.github_url || "",
        portfolioUrl: profile?.portfolio_url || "",
        activity: currentActivity?.activity_type || "No active signal",
        activityDetail:
          currentActivity?.detail || "Quiet in the neighbourhood",
        sharing,
        lastSeen:
          canShowLocation && position?.captured_at
            ? new Date(position.captured_at).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })
            : "Not sharing",
        distance: "—",
        // Phone numbers are required public contact details for active crew.
        // The legacy contact_visible flag is intentionally no longer read.
        phone: profile?.phone || "",
        photo,
        latitude: canShowLocation ? position!.latitude ?? undefined : undefined,
        longitude: canShowLocation ? position!.longitude ?? undefined : undefined,
        accuracyM: canShowLocation
          ? position!.accuracy_m ?? undefined
          : undefined,
        locationSource: canShowLocation ? "cloud" : "none",
        capturedAt: canShowLocation
          ? position!.captured_at ?? undefined
          : undefined,
        receivedAt: canShowLocation
          ? position!.updated_at ?? undefined
          : undefined,
        x:
          position?.longitude == null
            ? 10 + ((index * 23) % 80)
            : 10 +
              ((position.longitude - minLng) /
                Math.max(maxLng - minLng, 0.001)) *
                80,
        y:
          position?.latitude == null
            ? 12 + ((index * 31) % 76)
            : 88 -
              ((position.latitude - minLat) /
                Math.max(maxLat - minLat, 0.001)) *
                76,
      } satisfies Member;
    })
  );
}

export function subscribeToCrew(groupId: string, refresh: () => void) {
  return supabase
    .channel(`crew:${groupId}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "locations",
        filter: `group_id=eq.${groupId}`,
      },
      refresh
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "activities",
        filter: `group_id=eq.${groupId}`,
      },
      refresh
    )
    // Profiles have no group_id column, so RLS limits which same-group
    // profile changes the subscriber can receive. This refreshes signed
    // avatar URLs and public details after a member edits their profile.
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "profiles",
      },
      refresh
    )
    .subscribe();
}

export async function setLocationSharing(
  groupId: string,
  userId: string,
  enabled: boolean
) {
  if (!enabled) {
    const { error: revokeError } = await supabase.rpc(
      "revoke_location_sharing",
      {
        p_group_id: groupId,
        p_device_id: null,
      }
    );

    if (!revokeError) return;

    if (
      !/revoke_location_sharing|schema cache|could not find/i.test(
        revokeError.message
      )
    ) {
      throw revokeError;
    }
  }

  const request = enabled
    ? supabase
        .from("locations")
        .update({ sharing_enabled: true, state: "stale" })
        .eq("group_id", groupId)
        .eq("profile_id", userId)
    : supabase.from("locations").upsert({
        group_id: groupId,
        profile_id: userId,
        sharing_enabled: false,
        state: "disabled",
      });

  const { error } = await request;
  if (error) throw error;
}

export async function publishLocation(
  groupId: string,
  userId: string,
  latitude: number,
  longitude: number,
  accuracyM: number,
  capturedAt: string,
  clientId = crypto.randomUUID()
) {
  const { error } = await supabase.rpc("sync_location", {
    p_group_id: groupId,
    p_profile_id: userId,
    p_client_id: clientId,
    p_latitude: latitude,
    p_longitude: longitude,
    p_accuracy_m: accuracyM,
    p_captured_at: capturedAt,
  });

  if (error) throw error;
}

export async function updateActivity(
  groupId: string,
  userId: string,
  activityType: string,
  detail: string,
  clientId = crypto.randomUUID(),
  createdAt = new Date().toISOString()
) {
  const { error } = await supabase.rpc("sync_activity", {
    p_group_id: groupId,
    p_profile_id: userId,
    p_client_id: clientId,
    p_activity_type: activityType,
    p_detail: detail,
    p_created_at: createdAt,
  });

  if (error) throw error;
}

export async function listNotifications(userId: string) {
  const { data, error } = await supabase
    .from("notifications")
    .select("id,type,title,message,related_record_id,read_at,created_at")
    .eq("recipient_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw error;
  return data as AppNotification[];
}

// Configure the listener before subscribing; each mounted listener receives
// a unique channel topic to prevent collisions between screens.
export function subscribeToNotifications(
  userId: string,
  onInsert: (notification: AppNotification) => void
): RealtimeChannel {
  const channel = supabase.channel(
    `notifications:${userId}:${crypto.randomUUID()}`
  );

  channel.on(
    "postgres_changes",
    {
      event: "INSERT",
      schema: "public",
      table: "notifications",
      filter: `recipient_id=eq.${userId}`,
    },
    (payload: any) => onInsert(payload.new as AppNotification)
  );

  return channel.subscribe();
}

export async function markNotificationRead(id: string) {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id);

  if (error) throw error;
}

export async function markAllNotificationsRead(userId: string) {
  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", userId)
    .is("read_at", null);

  if (error) throw error;
}

export async function createEmergency(
  groupId: string,
  userId: string,
  category: string,
  detail: string,
  location?: {
    latitude: number;
    longitude: number;
    capturedAt: string;
  }
) {
  const { data, error } = await supabase
    .from("emergency_alerts")
    .insert({
      group_id: groupId,
      profile_id: userId,
      category,
      detail,
      latitude: location?.latitude,
      longitude: location?.longitude,
      location_captured_at: location?.capturedAt,
    })
    .select("id")
    .single();

  if (error) throw error;
  return data.id as string;
}

export async function uploadProfilePhoto(
  userId: string,
  blob: Blob,
  extension = "jpg"
) {
  const { data: currentProfile, error: profileReadError } = await supabase
    .from("profiles")
    .select("avatar_path")
    .eq("id", userId)
    .maybeSingle();
  if (profileReadError) throw profileReadError;

  // A unique filename prevents browsers/CDNs from retaining an older avatar.
  const path = `${userId}/avatar-${Date.now()}.${extension}`;
  const { error } = await supabase.storage
    .from("profile-photos")
    .upload(path, blob, {
      upsert: false,
      contentType: blob.type,
      cacheControl: "0",
    });
  if (error) throw error;

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ avatar_path: path, updated_at: new Date().toISOString() })
    .eq("id", userId);

  if (updateError) {
    await supabase.storage.from("profile-photos").remove([path]);
    throw updateError;
  }

  const previousPath = currentProfile?.avatar_path;
  if (previousPath && previousPath !== path && previousPath.startsWith(`${userId}/`)) {
    // Removing an old avatar is best-effort; it must not undo the successful upload.
    await supabase.storage.from("profile-photos").remove([previousPath]);
  }
  return path;
}

export async function updateProfile(
  userId: string,
  patch: Record<string, unknown>
) {
  const { error } = await supabase
    .from("profiles")
    .update(patch)
    .eq("id", userId);

  if (error) throw error;
}


export async function deleteOwnAccount(confirmation: string) {
  const { data, error } = await supabase.functions.invoke<{ success?: boolean; error?: string }>(
    "delete-account",
    { body: { confirmation } }
  );

  if (error) throw error;
  if (!data?.success) {
    throw new Error(data?.error || "The account could not be deleted.");
  }

  // The Edge Function deletes the auth user. Clear this device's local session.
  const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
  if (signOutError) throw signOutError;
}
