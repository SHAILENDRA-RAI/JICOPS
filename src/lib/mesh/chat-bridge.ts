import { meshRouter } from "../offline/mesh-router";
import { meshStore } from "../offline/mesh-store";
import { createSecureEnvelope, loadMeshSession } from "./crypto";

const sequenceKey = (groupId: string, deviceId: string) => `jicops:mesh-seq:${groupId}:${deviceId}`;
function nextSequence(groupId: string, deviceId: string): number {
  const key = sequenceKey(groupId, deviceId);
  const previous = Number(localStorage.getItem(key) || "0");
  const next = Math.max(Number.isSafeInteger(previous) ? previous + 1 : 1, Date.now() * 1000);
  localStorage.setItem(key, String(next));
  return next;
}

export async function queueMeshChatMessage(input: {
  groupId: string; profileId: string; conversationId: string; body: string;
  mentions?: string[]; replyToId?: string | null;
}): Promise<string> {
  const session = await loadMeshSession(input.groupId);
  if (!session || session.profileId !== input.profileId) throw new Error("Mesh is not enabled for this account and group.");
  await meshStore.init();
  const clientMessageId = crypto.randomUUID();
  const envelope = await createSecureEnvelope({
    eventType: "chat.message",
    originSequence: nextSequence(input.groupId, session.device.deviceId),
    session,
    payload: {
      clientMessageId, conversationId: input.conversationId, senderId: input.profileId,
      messageType: "text", body: input.body.trim(), mentions: input.mentions ?? [],
      replyToId: input.replyToId ?? null, createdAt: new Date().toISOString(),
    },
  });
  await meshRouter.queue(envelope, input.groupId);
  return envelope.header.eventId;
}
