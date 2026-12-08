import { useEffect, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { getMemberJourneyDetails } from "./travelApi";
import type { MemberJourneyDetails, TravelSupabaseClient } from "./types";

export interface TrainDetailsModalProps {
  supabase: TravelSupabaseClient;
  groupId: string;
  travelMemberId: string | null;
  memberName: string;
  open: boolean;
  onClose: () => void;
}

function displayValue(value: string | null | undefined): string {
  return value && value.trim() ? value : "Not Available";
}

function formatDate(dateValue: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateValue);
  if (!match) return dateValue || "Not Available";

  const [, year, month, day] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day));
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function formatTime(timeValue: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(timeValue);
  if (!match) return timeValue || "Not Available";

  const date = new Date(2000, 0, 1, Number(match[1]), Number(match[2]));
  return new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

function JourneyCard({ item, index }: { item: MemberJourneyDetails; index: number }) {
  const { journey, allocation } = item;
  const classValue = allocation?.train_class ?? journey.train_class ?? null;
  const arrivalIsDifferentDay = journey.arrival_date !== journey.journey_date;

  return (
    <article className="jicops-travel-journey-card">
      <div className="jicops-travel-journey-topline">
        <span className="jicops-travel-journey-index">
          JOURNEY {String(index + 1).padStart(2, "0")}
        </span>
        <span className="jicops-travel-class-pill">CLASS · {displayValue(classValue)}</span>
      </div>

      <div className="jicops-travel-train-heading">
        <div>
          <h3>{journey.train_name}</h3>
          <p>TRAIN NO. {journey.train_number}</p>
        </div>
        <span className="jicops-travel-train-mark" aria-hidden="true">↗</span>
      </div>

      <div className="jicops-travel-route">
        <div className="jicops-travel-station">
          <strong>{journey.source_station_code}</strong>
          <span>{journey.source_station}</span>
        </div>
        <div className="jicops-travel-route-track" aria-hidden="true">
          <span />
          <i />
          <span />
        </div>
        <div className="jicops-travel-station destination">
          <strong>{journey.destination_station_code}</strong>
          <span>{journey.destination_station}</span>
        </div>
      </div>

      <div className="jicops-travel-timing-grid">
        <div>
          <span>DEPARTURE</span>
          <strong>{formatTime(journey.departure_time)}</strong>
          <small>{formatDate(journey.journey_date)}</small>
        </div>
        <div className="arrival">
          <span>ARRIVAL</span>
          <strong>{formatTime(journey.arrival_time)}</strong>
          <small>
            {arrivalIsDifferentDay ? formatDate(journey.arrival_date) : formatDate(journey.journey_date)}
          </small>
        </div>
      </div>

      <div className="jicops-travel-allocation-grid">
        <div className="jicops-travel-allocation-primary">
          <span>COACH</span>
          <strong>{displayValue(allocation?.coach_number)}</strong>
        </div>
        <div className="jicops-travel-allocation-primary">
          <span>SEAT / BERTH</span>
          <strong>{displayValue(allocation?.seat_number)}</strong>
        </div>
        <div>
          <span>BERTH TYPE</span>
          <strong>{displayValue(allocation?.berth_type)}</strong>
        </div>
      </div>
    </article>
  );
}

export function TrainDetailsModal({
  supabase,
  groupId,
  travelMemberId,
  memberName,
  open,
  onClose,
}: TrainDetailsModalProps) {
  const [items, setItems] = useState<MemberJourneyDetails[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !travelMemberId) return;

    let cancelled = false;
    setLoading(true);
    setError(null);

    getMemberJourneyDetails(supabase, groupId, travelMemberId)
      .then((result) => {
        if (!cancelled) setItems(result);
      })
      .catch((caught) => {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : "Could not load travel details.");
          setItems([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [groupId, open, supabase, travelMemberId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className="jicops-travel-overlay"
      role="presentation"
      onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="jicops-travel-details-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jicops-travel-details-title"
      >
        <header className="jicops-travel-modal-header">
          <div>
            <p className="jicops-travel-eyebrow">JICOPS · THE CREW</p>
            <h2 id="jicops-travel-details-title">Travel details</h2>
            <p className="jicops-travel-member-name">{memberName}</p>
          </div>
          <button type="button" className="jicops-travel-dialog-close" onClick={onClose} aria-label="Close travel details">
            ×
          </button>
        </header>

        <div className="jicops-travel-modal-content">
          {loading && <div className="jicops-travel-state">Loading journey details…</div>}
          {!loading && error && <div className="jicops-travel-state error">{error}</div>}
          {!loading && !error && items.length === 0 && (
            <div className="jicops-travel-state">No journey information is available for this member.</div>
          )}
          {!loading && !error && items.map((item, index) => (
            <JourneyCard key={item.journey.id} item={item} index={index} />
          ))}
        </div>
      </section>
    </div>
  );
}
