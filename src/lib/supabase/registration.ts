import { supabase } from "./client";

export type RegistrationProfile = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_path: string | null;
  updated_at: string | null;
  college: string | null;
  department: string | null;
  bio: string | null;
  instagram_url: string | null;
  linkedin_url: string | null;
  github_url: string | null;
  portfolio_url: string | null;
  onboarding_completed_at: string | null;
  onboarding_skipped_at: string | null;
  account_status: "pending" | "active" | "suspended" | "removed";
};

export type PendingRegistration = {
  profile_id: string;
  member_number: number | null;
  role: "super_admin" | "admin" | "member";
  status: "pending" | "active" | "suspended" | "removed";
  full_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_path: string | null;
  college: string | null;
  department: string | null;
  bio: string | null;
  registered_at: string;
  email_verified: boolean;
  phone_verified: boolean;
  onboarding_completed_at: string | null;
  onboarding_skipped_at: string | null;
  registration_source: string;
};

export type ProfileFields = {
  full_name: string;
  phone: string;
  college: string;
  department: string;
  bio: string;
  instagram_url: string;
  linkedin_url: string;
  github_url: string;
  portfolio_url: string;
};

function optionalHttpUrl(value: string, label: string) {
  const input = value.trim();
  if (!input) return null;

  const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Enter a valid ${label} link.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`${label} links must use HTTPS or HTTP.`);
  }
  return parsed.toString();
}

export async function ensureJicopsRegistration() {
  const { data, error } = await supabase.rpc("ensure_jicops_registration");
  if (error) throw error;
  return data as string;
}

export async function getRegistrationProfile(userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select(
      "id,full_name,email,phone,avatar_path,updated_at,college,department,bio,instagram_url,linkedin_url,github_url,portfolio_url,onboarding_completed_at,onboarding_skipped_at,account_status"
    )
    .eq("id", userId)
    .maybeSingle();

  if (error) throw error;
  return data as RegistrationProfile | null;
}

export async function saveRegistrationProfile(userId: string, fields: ProfileFields) {
  const fullName = fields.full_name.trim();
  const phone = fields.phone.trim();
  const phoneDigits = phone.replace(/\D/g, "");

  if (fullName.length < 2) throw new Error("Enter your full name (at least 2 characters).");
  if (fullName.length > 100) throw new Error("Your name must be 100 characters or fewer.");
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    throw new Error("Enter a valid contact number with 10 to 15 digits.");
  }

  const socialLinks = {
    instagram_url: optionalHttpUrl(fields.instagram_url, "Instagram"),
    linkedin_url: optionalHttpUrl(fields.linkedin_url, "LinkedIn"),
    github_url: optionalHttpUrl(fields.github_url, "GitHub"),
    portfolio_url: optionalHttpUrl(fields.portfolio_url, "portfolio"),
  };

  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: fullName,
      phone,
      college: fields.college.trim() || null,
      department: fields.department.trim() || null,
      bio: fields.bio.trim() || null,
      ...socialLinks,
      contact_visible: true,
      onboarding_completed_at: new Date().toISOString(),
      onboarding_skipped_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);

  if (error) throw error;

  const { error: metadataError } = await supabase.auth.updateUser({
    data: { full_name: fullName },
  });
  if (metadataError) throw metadataError;
}

export async function skipRegistrationProfile(userId: string) {
  const { error } = await supabase
    .from("profiles")
    .update({ onboarding_skipped_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", userId);

  if (error) throw error;
}

export async function listPendingRegistrations(groupId: string) {
  const { data, error } = await supabase.rpc("admin_list_pending_registrations", {
    p_group_id: groupId,
  });
  if (error) throw error;
  return (data ?? []) as PendingRegistration[];
}

export async function setRegistrationStatus(
  groupId: string,
  profileId: string,
  status: "active" | "removed" | "suspended"
) {
  const { error } = await supabase.rpc("approve_registration", {
    p_group_id: groupId,
    p_profile_id: profileId,
    p_status: status,
  });
  if (error) throw error;
}
