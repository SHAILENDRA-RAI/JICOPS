import type { SupabaseClient } from "@supabase/supabase-js";

/** The Supabase client is passed in from the existing JICOPS client singleton. */
export type TravelSupabaseClient = SupabaseClient<any>;

export interface TravelMember {
  id: string;
  member_name: string;
  linked_profile_id: string | null;
}

export interface TravelJourney {
  id: string;
  group_id: string;
  journey_sequence: number;
  train_name: string;
  train_number: string;
  source_station: string;
  source_station_code: string;
  destination_station: string;
  destination_station_code: string;
  journey_date: string;
  departure_time: string;
  arrival_time: string;
  arrival_date: string;
  train_class: string | null;
}

export interface TravelAllocation {
  id: string;
  group_id: string;
  travel_member_id: string;
  journey_id: string;
  coach_number: string | null;
  seat_number: string | null;
  berth_type: string | null;
  train_class: string | null;
}

export interface MemberJourneyDetails {
  journey: TravelJourney;
  allocation: TravelAllocation | null;
}

export interface LinkedTravelMember extends TravelMember {
  linked_profile_id: string;
}

export type ClaimTravelStatus =
  | "linked"
  | "already_linked"
  | "no_match"
  | "invalid_input"
  | "not_authenticated"
  | "not_active_group_member"
  | "already_linked_to_another_account"
  | "account_already_linked"
  | "unknown";

export interface ClaimTravelResult {
  status: ClaimTravelStatus;
  travel_member_id?: string;
}

export interface TravelFeatureConfig {
  /** JICOPS group UUID used by the live travel tables. */
  groupId: string;
}
