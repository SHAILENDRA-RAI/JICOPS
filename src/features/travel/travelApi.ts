import type {
  ClaimTravelResult,
  LinkedTravelMember,
  MemberJourneyDetails,
  TravelJourney,
  TravelMember,
  TravelSupabaseClient,
} from "./types";

const asUntypedClient = (client: TravelSupabaseClient) => client as any;

function throwIfError(error: { message?: string } | null, context: string): void {
  if (error) {
    throw new Error(`${context}: ${error.message ?? "Unknown Supabase error"}`);
  }
}

export async function getTravelMemberForProfile(
  supabase: TravelSupabaseClient,
  profileId: string,
): Promise<TravelMember | null> {
  const { data, error } = await asUntypedClient(supabase)
    .from("travel_members")
    .select("id, member_name, linked_profile_id")
    .eq("linked_profile_id", profileId)
    .maybeSingle();

  throwIfError(error, "Could not load your travel profile");
  return (data as TravelMember | null) ?? null;
}

export async function getLinkedTravelRoster(
  supabase: TravelSupabaseClient,
  groupId: string,
): Promise<LinkedTravelMember[]> {
  const { data, error } = await asUntypedClient(supabase)
    .from("travel_members")
    .select("id, member_name, linked_profile_id")
    .eq("group_id", groupId)
    .not("linked_profile_id", "is", null)
    .order("member_name", { ascending: true });

  throwIfError(error, "Could not load linked travel members");
  return (data ?? []) as LinkedTravelMember[];
}

export async function claimTravelProfile(
  supabase: TravelSupabaseClient,
  fullName: string,
  phone: string,
): Promise<ClaimTravelResult> {
  const { data, error } = await asUntypedClient(supabase).rpc(
    "claim_jicops_travel_profile",
    {
      p_full_name: fullName.trim(),
      p_phone: phone.trim(),
    },
  );

  throwIfError(error, "Could not connect your travel details");

  const result = (data ?? {}) as Partial<ClaimTravelResult>;
  return {
    status: (result.status as ClaimTravelResult["status"]) ?? "unknown",
    travel_member_id: result.travel_member_id,
  };
}

export async function getMemberJourneyDetails(
  supabase: TravelSupabaseClient,
  groupId: string,
  travelMemberId: string,
): Promise<MemberJourneyDetails[]> {
  const client = asUntypedClient(supabase);

  const [journeyResponse, allocationResponse] = await Promise.all([
    client
      .from("travel_journeys")
      .select(
        "id, group_id, journey_sequence, train_name, train_number, source_station, source_station_code, destination_station, destination_station_code, journey_date, departure_time, arrival_time, arrival_date, train_class",
      )
      .eq("group_id", groupId)
      .order("journey_sequence", { ascending: true }),
    client
      .from("travel_allocations")
      .select(
        "id, group_id, travel_member_id, journey_id, coach_number, seat_number, berth_type, train_class",
      )
      .eq("group_id", groupId)
      .eq("travel_member_id", travelMemberId),
  ]);

  throwIfError(journeyResponse.error, "Could not load train journeys");
  throwIfError(allocationResponse.error, "Could not load passenger allocations");

  const journeys = (journeyResponse.data ?? []) as TravelJourney[];
  const allocations = (allocationResponse.data ?? []) as Array<{
    id: string;
    group_id: string;
    travel_member_id: string;
    journey_id: string;
    coach_number: string | null;
    seat_number: string | null;
    berth_type: string | null;
    train_class: string | null;
  }>;

  const allocationByJourneyId = new Map(
    allocations.map((allocation) => [allocation.journey_id, allocation]),
  );

  return journeys.map((journey) => ({
    journey,
    allocation: allocationByJourneyId.get(journey.id) ?? null,
  }));
}
