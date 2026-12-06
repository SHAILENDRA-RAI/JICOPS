import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";

import type {
  MeshEnvelope,
  MeshRelayReceipt,
} from "../offline/mesh";

export type MeshNativeState =
  | "unavailable"
  | "stopped"
  | "starting"
  | "discovering"
  | "connected"
  | "degraded"
  | "error";

export interface MeshCapabilities {
  supported: boolean;
  canAdvertise: boolean;
  canScan: boolean;
  canBackground: boolean;
  platform: string;
  limitation?: string;
}

export interface MeshPeer {
  fingerprint: string;
  verified: boolean;
  lastSeenAt: string;
  rssi?: number;
}

export interface MeshReceivedEvent {
  envelope: MeshEnvelope;
  receivedAt: string;
  peerFingerprint: string;
  hopCount: number;
}

interface JicopsMeshPlugin {
  getCapabilities(): Promise<MeshCapabilities>;

  requestPermissions(): Promise<{
    granted: boolean;
    missing: string[];
  }>;

  start(): Promise<{
    state: MeshNativeState;
  }>;

  stop(): Promise<{
    state: MeshNativeState;
  }>;

  send(options: {
    envelope: MeshEnvelope;
  }): Promise<{
    acceptedByNearbyPeer: boolean;
    peerFingerprint?: string;
  }>;

  getPeers(): Promise<{
    peers: MeshPeer[];
  }>;

  addListener(
    eventName: "meshStateChanged",
    listener: (event: { state: MeshNativeState }) => void,
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: "meshMessageReceived",
    listener: (event: MeshReceivedEvent) => void,
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: "meshRelayReceipt",
    listener: (event: MeshRelayReceipt) => void,
  ): Promise<PluginListenerHandle>;
}

const nativeMesh = registerPlugin<JicopsMeshPlugin>("JicopsMesh");

export const jicopsMesh = {
  isNative: Capacitor.isNativePlatform(),

  async capabilities(): Promise<MeshCapabilities> {
    if (!Capacitor.isNativePlatform()) {
      return {
        supported: false,
        canAdvertise: false,
        canScan: false,
        canBackground: false,
        platform: "web",
        limitation: "The JICOPS web app cannot provide BLE mesh transport.",
      };
    }

    return nativeMesh.getCapabilities();
  },

  requestPermissions() {
    return nativeMesh.requestPermissions();
  },

  start() {
    return nativeMesh.start();
  },

  stop() {
    return nativeMesh.stop();
  },

  send(envelope: MeshEnvelope) {
    return nativeMesh.send({ envelope });
  },

  getPeers() {
    return nativeMesh.getPeers();
  },

  onStateChanged(
    listener: (state: MeshNativeState) => void,
  ) {
    return nativeMesh.addListener(
      "meshStateChanged",
      (event) => listener(event.state),
    );
  },

  onMessageReceived(
    listener: (event: MeshReceivedEvent) => void,
  ) {
    return nativeMesh.addListener(
      "meshMessageReceived",
      listener,
    );
  },

  onRelayReceipt(
    listener: (receipt: MeshRelayReceipt) => void,
  ) {
    return nativeMesh.addListener(
      "meshRelayReceipt",
      listener,
    );
  },
};
