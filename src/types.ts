export type SharingState = "live" | "stale" | "paused" | "emergency";
export type LocationSource = "cloud" | "mesh" | "cached" | "none";

export type Member = {
  id: number;
  profileId?: string;
  name: string;
  initials: string;
  role: string;
  college: string;
  bio?: string;
  email?: string;
  instagramUrl?: string;
  linkedinUrl?: string;
  githubUrl?: string;
  portfolioUrl?: string;
  activity: string;
  activityDetail: string;
  sharing: SharingState;
  lastSeen: string;
  distance: string;
  phone: string;
  photo: string;
  x: number;
  y: number;
  favorite?: boolean;
  latitude?: number;
  longitude?: number;
  accuracyM?: number;
  locationSource?: LocationSource;
  capturedAt?: string;
  receivedAt?: string;
  meshHops?: number;
};

export type FeedItem = {
  id: number;
  member: string;
  action: string;
  time: string;
  kind: "arrival" | "status" | "checkin" | "notice";
};
