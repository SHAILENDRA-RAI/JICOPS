import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { MeshEnvelope, MeshRelayReceipt } from "../offline/mesh";

export type MeshNativeState = "unavailable" | "stopped" | "starting" | "discovering" | "connected" | "degraded" | "error";
export interface MeshCapabilities { supported: boolean; canAdvertise: boolean; canScan: boolean; canBackground: boolean; platform: string; limitation?: string }
export interface MeshPeer { fingerprint: string; verified: boolean; lastSeenAt: string; rssi?: number }
export interface MeshReceivedEvent { envelope: MeshEnvelope & { certificate?: string }; receivedAt: string; peerFingerprint: string; hopCount: number }
export interface MeshIdentity { deviceId: string; signingPublicKey: string; agreementPublicKey: string }
interface JicopsMeshPlugin {
  getCapabilities(): Promise<MeshCapabilities>;
  requestPermissions(): Promise<{ granted: boolean; missing: string[] }>;
  configure(options: { consent: boolean; securityReady: boolean; deviceFingerprint: string; certificateExpiresAt: string }): Promise<{ configured: boolean }>;
  start(): Promise<{ state: MeshNativeState }>;
  stop(): Promise<{ state: MeshNativeState }>;
  send(options: { envelope: MeshEnvelope & { certificate?: string }; hopCount?: number; excludePeerFingerprint?: string }): Promise<{ acceptedByNearbyPeer: boolean; peerFingerprint?: string }>;
  getPeers(): Promise<{ peers: MeshPeer[] }>;
  getIdentity(): Promise<MeshIdentity>;
  signBytes(data: string): Promise<{ signature: string }>;
  deriveSharedSecret(peerPublicKey: string): Promise<{ sharedSecret: string }>;
  addListener(eventName: "meshStateChanged", listener: (event: { state: MeshNativeState }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "meshMessageReceived", listener: (event: MeshReceivedEvent) => void): Promise<PluginListenerHandle>;
  addListener(eventName: "meshRelayReceipt", listener: (event: MeshRelayReceipt) => void): Promise<PluginListenerHandle>;
}

const nativeMesh = registerPlugin<JicopsMeshPlugin>("JicopsMesh");
export const jicopsMesh = {
  isNative: Capacitor.isNativePlatform(),
  async platform(): Promise<string> { return Capacitor.getPlatform(); },
  async capabilities(): Promise<MeshCapabilities> {
    if (!Capacitor.isNativePlatform()) return { supported: false, canAdvertise: false, canScan: false, canBackground: false, platform: "web", limitation: "BLE mesh is unavailable in a browser." };
    return nativeMesh.getCapabilities();
  },
  requestPermissions: () => nativeMesh.requestPermissions(),
  configure: (options: Parameters<JicopsMeshPlugin["configure"]>[0]) => nativeMesh.configure(options),
  start: () => nativeMesh.start(),
  stop: () => nativeMesh.stop(),
  send: (envelope: MeshEnvelope & { certificate?: string }, hopCount = 0, excludePeerFingerprint?: string) => nativeMesh.send({ envelope, hopCount, excludePeerFingerprint }),
  getPeers: () => nativeMesh.getPeers(),
  getIdentity: () => nativeMesh.getIdentity(),
  async signBytes(data: string) { return (await nativeMesh.signBytes(data)).signature; },
  async deriveSharedSecret(peerPublicKey: string) { return (await nativeMesh.deriveSharedSecret(peerPublicKey)).sharedSecret; },
  onStateChanged(listener: (state: MeshNativeState) => void) { return nativeMesh.addListener("meshStateChanged", (event) => listener(event.state)); },
  onMessageReceived(listener: (event: MeshReceivedEvent) => void) { return nativeMesh.addListener("meshMessageReceived", listener); },
  onRelayReceipt(listener: (receipt: MeshRelayReceipt) => void) { return nativeMesh.addListener("meshRelayReceipt", listener); },
};

