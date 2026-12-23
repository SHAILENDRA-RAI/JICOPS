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

function validateFullName(value: string) {
  const fullName = value.trim().replace(/\s+/g, " ");
  if (fullName.length < 2) throw new Error("Enter your full name (at least 2 characters).");
  if (fullName.length > 100) throw new Error("Your name must be 100 characters or fewer.");
  return fullName;
}

/** Preserve useful Supabase/PostgREST errors instead of hiding them behind a generic message. */
export function getProfileSaveError(reason: unknown): string {
  if (reason instanceof Error && reason.message) return reason.message;
  if (reason && typeof reason === "object") {
    const value = reason as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown };
    const message = typeof value.message === "string" ? value.message : "";
    const details = typeof value.details === "string" ? value.details : "";
    const hint = typeof value.hint === "string" ? value.hint : "";
    const code = typeof value.code === "string" ? value.code : "";
    if (code === "23505" || /duplicate key|unique constraint/i.test(`${message} ${details}`)) {
      return "This contact number is already attached to another profile. Sign in to the existing account or contact a JICOPS administrator to link the accounts.";
    }
    return [message, details, hint].filter(Boolean).join(" — ") || "Profile could not be saved. Please retry.";
  }
  return typeof reason === "string" && reason.trim() ? reason : "Profile could not be saved. Please retry.";
}

export async function ensureJicopsRegistration() {
  const { data, error } = await supabase.rpc("ensure_jicops_registration");
  if (error) throw error;
  return data as string;
}

export async function getRegistrationProfile(userId: string) {
  const { data, error } = await supabase
    .from("profiles")
    .select("id,full_name,email,phone,avatar_path,updated_at,college,department,bio,instagram_url,linkedin_url,github_url,portfolio_url,onboarding_completed_at,onboarding_skipped_at,account_status")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as RegistrationProfile | null;
}

export async function saveOnboardingProfile(
  userId: string,
  fields: Pick<ProfileFields, "full_name" | "college" | "department" | "bio">
) {
  const fullName = validateFullName(fields.full_name);
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("profiles")
    .update({
      full_name: fullName,
      college: fields.college.trim() || null,
      department: fields.department.trim() || null,
      bio: fields.bio.trim() || null,
      onboarding_completed_at: now,
      onboarding_skipped_at: null,
      updated_at: now,
    })
    .eq("id", userId)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Your JICOPS profile record was not found. Sign out and sign in again to initialise your account, then retry.");

  const { error: metadataError } = await supabase.auth.updateUser({ data: { full_name: fullName } });
  if (metadataError) throw metadataError;
}

/** Save public crew profile. Contact numbers are contact fields, not login IDs; separate auth identities may share a number. */
export async function saveRegistrationProfile(userId: string, fields: ProfileFields) {
  const fullName = validateFullName(fields.full_name);
  const phone = fields.phone.trim();
  const phoneDigits = phone.replace(/\D/g, "");
  if (phoneDigits.length < 10 || phoneDigits.length > 15) {
    throw new Error("Enter a valid contact number with 10 to 15 digits.");
  }

  const socialLinks = {
    instagram_url: optionalHttpUrl(fields.instagram_url, "Instagram"),
    linkedin_url: optionalHttpUrl(fields.linkedin_url, "LinkedIn"),
    github_url: optionalHttpUrl(fields.github_url, "GitHub"),
    portfolio_url: optionalHttpUrl(fields.portfolio_url, "portfolio"),
  };

  const { data, error } = await supabase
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
    .eq("id", userId)
    .select("id")
    .maybeSingle();

  if (error) throw error;
  if (!data) throw new Error("Your JICOPS profile record was not found. Sign out and sign in again to initialise your account, then retry.");

  const { error: metadataError } = await supabase.auth.updateUser({ data: { full_name: fullName } });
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
  const { data, error } = await supabase.rpc("admin_list_pending_registrations", { p_group_id: groupId });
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
