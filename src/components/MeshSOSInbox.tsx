import { useCallback, useEffect, useState } from "react";
import { Radio, ShieldAlert } from "lucide-react";
import { decryptSecureEnvelope, loadMeshSession, meshCaPublicJwk, verifySecureEnvelope } from "../lib/mesh/crypto";
import { meshStore } from "../lib/offline/mesh-store";
import { supabase } from "../lib/supabase/client";
import type { MeshEnvelope } from "../lib/offline/mesh";

type Props = { groupId: string; profileId: string };
type SOSItem = { id: string; from: string; category: string; detail: string; createdAt: string; location?: { latitude: number; longitude: number } | null };

export function MeshSOSInbox({ groupId, profileId }: Props) {
  const [items, setItems] = useState<SOSItem[]>([]);
  const [notice, setNotice] = useState("Checking encrypted nearby SOS messages…");

  const refresh = useCallback(async () => {
    const session = await loadMeshSession(groupId);
    if (!session || session.profileId !== profileId) { setNotice("Enable Mesh Mode from an authorised JICOPS chat to receive nearby SOS relays."); setItems([]); return; }
    await meshStore.init();
    const local = await meshStore.getInbox() as Array<{ eventId: string; envelope: MeshEnvelope & { certificate?: string }; decryptedPayload?: unknown; sourceProfileId?: string; receivedAt: string }>;
    const { data: cloudRows, error } = await supabase.from("mesh_events").select("event_id,encrypted_envelope,received_at")
      .eq("group_id", groupId).eq("event_type", "sos.create").gt("expires_at", new Date().toISOString())
      .order("received_at", { ascending: false }).limit(50);
    if (error) setNotice("Could not refresh cloud-reconciled mesh SOS records.");
    const all = new Map<string, { envelope: MeshEnvelope & { certificate?: string }; payload?: unknown; receivedAt: string }>();
    for (const row of local) if (row.envelope.header.eventType === "sos.create") all.set(row.eventId, { envelope: row.envelope, payload: row.decryptedPayload, receivedAt: row.receivedAt });
    for (const row of cloudRows ?? []) all.set(String(row.event_id), { envelope: row.encrypted_envelope as MeshEnvelope & { certificate?: string }, receivedAt: String(row.received_at) });
    const next: SOSItem[] = [];
    for (const [id, record] of all) {
      const verified = await verifySecureEnvelope(record.envelope, groupId, meshCaPublicJwk());
      if (!verified.valid) continue;
      try {
        const payload = record.payload ?? await decryptSecureEnvelope<Record<string, unknown>>(record.envelope, session);
        const location = payload && typeof payload === "object" ? (payload as Record<string, unknown>).location as SOSItem["location"] : null;
        next.push({ id, from: verified.claims.profile_id, category: String((payload as Record<string, unknown>)?.category || "Emergency assistance"), detail: String((payload as Record<string, unknown>)?.detail || "No additional details were supplied."), createdAt: String((payload as Record<string, unknown>)?.createdAt || record.receivedAt), location });
      } catch { /* Key epoch mismatch: this device cannot decrypt the event. */ }
    }
    setItems(next.sort((a,b) => Date.parse(b.createdAt)-Date.parse(a.createdAt)));
    for (const item of next) {
      if (!localStorage.getItem(`jicops:mesh-receipt:${groupId}:${item.id}:read:${profileId}`)) {
        const { meshRouter } = await import("../lib/offline/mesh-router");
        void meshRouter.sendReceipt(item.id, "read").catch(() => undefined);
      }
    }
    setNotice(next.length ? "Encrypted SOS envelopes verified and decrypted on this device." : "No decryptable nearby SOS messages.");
  }, [groupId, profileId]);

  useEffect(() => { void refresh(); const timer = window.setInterval(() => { void refresh(); }, 8000); return () => window.clearInterval(timer); }, [refresh]);

  return <section className="jicops-mesh-sos" aria-label="Nearby mesh SOS inbox">
    <div className="jicops-mesh-sos__heading"><Radio size={15} /><div><b>Nearby mesh SOS</b><small>{notice}</small></div></div>
    {items.map((item) => <article key={item.id}><div className="jicops-mesh-sos__title"><ShieldAlert size={17} /><b>{item.category}</b><time>{new Date(item.createdAt).toLocaleString()}</time></div><p>{item.detail}</p>{item.location && typeof item.location.latitude === "number" && typeof item.location.longitude === "number" && <a href={`https://www.google.com/maps/search/?api=1&query=${item.location.latitude},${item.location.longitude}`} target="_blank" rel="noreferrer">Open shared coordinates</a>}<small>Encrypted mesh event · {item.id.slice(0,8)} · source {item.from.slice(0,8)}</small></article>)}
    <p className="jicops-mesh-sos__disclaimer">This inbox is not an emergency-services connection. A mesh relay or cloud record does not by itself prove a responder has seen or acknowledged the SOS.</p>
  </section>;
}
