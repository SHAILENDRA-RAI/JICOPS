export type ConnectionState =
  | "online"
  | "internet_unavailable"
  | "offline_gps_active"
  | "mesh_searching"
  | "mesh_connected"
  | "offline_mesh_active"
  | "syncing"
  | "connection_restored";

export type ConnectionFacts = {
  networkTransport: boolean;
  backendVerified: boolean;
  syncing: boolean;
  gpsActive: boolean;
  meshEnabled: boolean;
  meshSearching: boolean;
  authenticatedPeers: number;
  justRestored?: boolean;
};

export function deriveConnectionState(facts: ConnectionFacts): ConnectionState {
  if (facts.syncing) return "syncing";
  if (facts.justRestored && facts.backendVerified) return "connection_restored";
  if (facts.backendVerified) return facts.authenticatedPeers > 0 ? "mesh_connected" : "online";
  if (facts.authenticatedPeers > 0) return "offline_mesh_active";
  if (facts.meshEnabled && facts.meshSearching) return "mesh_searching";
  if (facts.gpsActive) return "offline_gps_active";
  return "internet_unavailable";
}

export const connectionLabels: Record<ConnectionState, string> = {
  online: "JICOPS live — cloud sync active",
  internet_unavailable: "JICOPS offline — internet unavailable",
  offline_gps_active: "JICOPS offline — GPS recording locally",
  mesh_searching: "JICOPS mesh — searching nearby",
  mesh_connected: "JICOPS live — mesh peer connected",
  offline_mesh_active: "JICOPS mesh connected — offline exchange active",
  syncing: "JICOPS syncing — uploading updates",
  connection_restored: "JICOPS connection restored",
};
