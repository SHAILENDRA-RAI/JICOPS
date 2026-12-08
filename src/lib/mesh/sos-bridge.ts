import { meshRouter } from "../offline/mesh-router";
import { meshStore } from "../offline/mesh-store";
import { createSecureEnvelope, loadMeshSession } from "./crypto";

export async function queueMeshSos(input: {
  groupId: string; profileId: string; clientId: string; category: string; detail: string;
  location?: { latitude: number; longitude: number; capturedAt: string };
}): Promise<string> {
  const session = await loadMeshSession(input.groupId);
  if (!session || session.profileId !== input.profileId) throw new Error("Mesh SOS is unavailable: enable Mesh Mode first while connected.");
  await meshStore.init();
  const sequence = Math.max(Date.now() * 1000, Number(localStorage.getItem(`jicops:mesh-seq:${input.groupId}:${session.device.deviceId}`) || "0") + 1);
  localStorage.setItem(`jicops:mesh-seq:${input.groupId}:${session.device.deviceId}`, String(sequence));
  const envelope = await createSecureEnvelope({
    eventType: "sos.create", originSequence: sequence, session,
    payload: {
      clientId: input.clientId, reporterProfileId: input.profileId,
      category: input.category, detail: input.detail.trim(),
      location: input.location ?? null, createdAt: new Date().toISOString(),
      priority: "emergency",
    },
  });
  await meshRouter.queue(envelope, input.groupId);
  // The member previously opted in to Mesh Mode. Start is still permission-gated;
  // failure leaves the encrypted SOS safely queued for the next successful start.
  if (!meshRouter.isRunning) {
    try { await meshRouter.start(input.groupId); } catch { /* remain queued; never claim delivery */ }
  }
  return envelope.header.eventId;
}
