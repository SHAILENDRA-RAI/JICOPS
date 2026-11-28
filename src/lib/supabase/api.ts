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

type CrewRow = {
  profile_id: string;
  member_number: number | null;
  role: string;
  profiles: {
    full_name: string | null;
    phone: string | null;
    avatar_path: string | null;
    college: string | null;
    department: string | null;
    bio: string | null;
    contact_visible: boolean;
  } | null;
};

function avatarUrl(path: string | null, fallback: number) {
  if (!path) {
    return `https://i.pravatar.cc/240?img=${(fallback % 60) + 1}`;
  }

  return supabase.storage
    .from("profile-photos")
    .createSignedUrl(path, 3600)
    .then(({ data }) => data?.signedUrl);
}

export async function getMembership(userId: string) {
  const { data, error } = await supabase
    .from("group_members")
    .select("group_id,profile_id,member_number,role,status,groups(id,name,slug)")
    .eq("profile_id", userId)
    .in("status", ["pending", "active", "suspended"])
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data as Membership | null;
}

export async function redeemInvitation(code: string) {
  const { data, error } = await supabase.rpc("redeem_invitation", {
    p_code: code.trim(),
  });

  if (error) throw error;
  return data as string;
}

export async function listCrew(groupId: string): Promise<Member[]> {
  const [{ data: rows, error }, { data: locations }, { data: activities }] =
    await Promise.all([
      supabase
        .from("group_members")
        .select(
          "profile_id,member_number,role,profiles(full_name,phone,avatar_path,college,department,bio,contact_visible)"
        )
        .eq("group_id", groupId)
        .eq("status", "active")
        .order("member_number"),

      supabase.from("locations").select("*").eq("group_id", groupId),

      supabase.from("activities").select("*").eq("group_id", groupId),
    ]);

  if (error) throw error;

  const crew = (rows ?? []) as unknown as CrewRow[];

  const loc = new Map(
    (locations ?? []).map((item) => [item.profile_id, item])
  );

  const activity = new Map(
    (activities ?? []).map((item) => [item.profile_id, item])
  );

  const liveLocations = (locations ?? []).filter(
    (item) =>
      item.sharing_enabled &&
      item.latitude != null &&
      item.longitude != null
  );

  const minLat = Math.min(
    ...liveLocations.map((item) => item.latitude),
    19.11
  );

  const maxLat = Math.max(
    ...liveLocations.map((item) => item.latitude),
    19.14
  );

  const minLng = Math.min(
    ...liveLocations.map((item) => item.longitude),
    72.89
  );

  const maxLng = Math.max(
    ...liveLocations.map((item) => item.longitude),
    72.93
  );

  return Promise.all(
    crew.map(async (row, index) => {
      const profile = row.profiles;
      const position = loc.get(row.profile_id);

      const signalAge = position?.captured_at
        ? Date.now() - new Date(position.captured_at).getTime()
        : Infinity;

      const sharing: SharingState = !position?.sharing_enabled
        ? "paused"
        : signalAge > 180_000
          ? "stale"
          : "live";

      const currentActivity = activity.get(row.profile_id);
      const name = profile?.full_name || `Crew Member ${index + 1}`;

      return {
        id: row.member_number || index + 1,
        profileId: row.profile_id,
        name,
        initials: name
          .split(" ")
          .map((part) => part[0])
          .join("")
          .slice(0, 2),
        role: row.role,
        college:
          [profile?.college, profile?.department]
            .filter(Boolean)
            .join(" · ") || "JIC",
        activity: currentActivity?.activity_type || "No active signal",
        activityDetail:
          currentActivity?.detail || "Quiet in the neighbourhood",
        sharing,
        lastSeen: position?.captured_at
          ? new Date(position.captured_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })
          : "Unavailable",
        distance: "—",
        phone: profile?.contact_visible ? profile.phone || "" : "",
        photo: (await avatarUrl(profile?.avatar_path || null, index)) || "",
        latitude: position?.latitude ?? undefined,
        longitude: position?.longitude ?? undefined,
        accuracyM: position?.accuracy_m ?? undefined,
        locationSource: position?.captured_at ? "cloud" : "none",
        capturedAt: position?.captured_at ?? undefined,
        receivedAt: position?.updated_at ?? undefined,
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
      };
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
    .select(
      "id,type,title,message,related_record_id,read_at,created_at"
    )
    .eq("recipient_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) throw error;
  return data as AppNotification[];
}

// FIX: Configure the listener before subscribing.
// Each mounted listener receives a unique channel topic.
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
    (payload) => onInsert(payload.new as AppNotification)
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
  const path = `${userId}/avatar.${extension}`;

  const { error } = await supabase.storage
    .from("profile-photos")
    .upload(path, blob, {
      upsert: true,
      contentType: blob.type,
    });

  if (error) throw error;

  const { error: updateError } = await supabase
    .from("profiles")
    .update({ avatar_path: path })
    .eq("id", userId);

  if (updateError) throw updateError;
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

export async function createInvitation(
  groupId: string,
  phone?: string,
  email?: string,
  role: "admin" | "member" = "member"
) {
  const { data, error } = await supabase.rpc("create_invitation", {
    p_group_id: groupId,
    p_phone: phone || null,
    p_email: email || null,
    p_role: role,
  });

  if (error) throw error;
  return data as string;
}

export async function listPendingMembers(groupId: string) {
  const { data, error } = await supabase
    .from("group_members")
    .select("profile_id,member_number,role,status,profiles(full_name,phone,email)")
    .eq("group_id", groupId)
    .eq("status", "pending")
    .order("joined_at");

  if (error) throw error;
  return data;
}

export async function updateMemberStatus(
  groupId: string,
  profileId: string,
  status: "active" | "suspended" | "removed"
) {
  const { data: auth } = await supabase.auth.getUser();

  const { error } = await supabase
    .from("group_members")
    .update({
      status,
      approved_by: status === "active" ? auth.user?.id : null,
      approved_at:
        status === "active" ? new Date().toISOString() : null,
    })
    .eq("group_id", groupId)
    .eq("profile_id", profileId);

  if (error) throw error;
}
