import { useCallback, useEffect, useState } from "react";
import type { ChangeEvent, FormEvent, MouseEvent as ReactMouseEvent } from "react";
import { getTravelMemberForProfile, claimTravelProfile } from "./travelApi";
import { TRAVEL_DISMISSED_STORAGE_PREFIX } from "./constants";
import type { ClaimTravelStatus, TravelSupabaseClient } from "./types";

export type TravelProfileLinkerMode = "auto" | "button";

export interface TravelProfileLinkerProps {
  supabase: TravelSupabaseClient;
  userId: string | null | undefined;
  /** auto = one-time login prompt; button = action in My Identity. */
  mode: TravelProfileLinkerMode;
  /** Call after linking to refresh any profile card / Crew roster queries. */
  onLinked?: () => void | Promise<void>;
}

const STATUS_MESSAGES: Record<ClaimTravelStatus, string> = {
  linked: "Your train details are now connected to your JICOPS profile.",
  already_linked: "Your train details are already connected.",
  no_match: "No matching member was found. Check the name and phone number and try again.",
  invalid_input: "Enter your full name and a valid 10-digit phone number.",
  not_authenticated: "Your JICOPS session is missing. Sign in again and retry.",
  not_active_group_member:
    "Your JICOPS group membership is not active yet. Try again after your membership is activated.",
  already_linked_to_another_account:
    "This member's travel record is already connected to another JICOPS account.",
  account_already_linked: "This JICOPS account is already connected to another travel record.",
  unknown: "The connection could not be completed. Please try again.",
};

function wasDismissed(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${TRAVEL_DISMISSED_STORAGE_PREFIX}${userId}`) === "1";
  } catch {
    return false;
  }
}

function markDismissed(userId: string): void {
  try {
    window.localStorage.setItem(`${TRAVEL_DISMISSED_STORAGE_PREFIX}${userId}`, "1");
  } catch {
    // The flow still works when browser storage is unavailable.
  }
}

export function TravelProfileLinker({
  supabase,
  userId,
  mode,
  onLinked,
}: TravelProfileLinkerProps) {
  const [open, setOpen] = useState(false);
  const [checking, setChecking] = useState(true);
  const [alreadyLinked, setAlreadyLinked] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [messageKind, setMessageKind] = useState<"success" | "error">("error");

  const checkExistingLink = useCallback(async () => {
    if (!userId) {
      setChecking(false);
      setAlreadyLinked(false);
      return;
    }

    setChecking(true);
    try {
      const member = await getTravelMemberForProfile(supabase, userId);
      const linked = Boolean(member?.id);
      setAlreadyLinked(linked);

      if (!linked && mode === "auto" && !wasDismissed(userId)) {
        setOpen(true);
      }
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not check travel connection.");
      setMessageKind("error");
    } finally {
      setChecking(false);
    }
  }, [mode, supabase, userId]);

  useEffect(() => {
    void checkExistingLink();
  }, [checkExistingLink]);

  const closeDialog = () => {
    if (mode === "auto" && userId) markDismissed(userId);
    setOpen(false);
    setMessage(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setMessage(STATUS_MESSAGES.invalid_input);
      setMessageKind("error");
      return;
    }

    setSubmitting(true);
    setMessage(null);

    try {
      const result = await claimTravelProfile(supabase, name, phone);
      const isSuccess = result.status === "linked" || result.status === "already_linked";
      setMessage(STATUS_MESSAGES[result.status] ?? STATUS_MESSAGES.unknown);
      setMessageKind(isSuccess ? "success" : "error");

      if (isSuccess) {
        setAlreadyLinked(true);
        if (userId) markDismissed(userId);
        window.dispatchEvent(new CustomEvent("jicops:travel-profile-linked", { detail: { profileId: userId } }));
        await onLinked?.();
        window.setTimeout(() => setOpen(false), 900);
      }
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : "Could not connect your travel details.");
      setMessageKind("error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!userId) return null;

  return (
    <>
      {mode === "button" && !checking && !alreadyLinked && (
        <button
          type="button"
          className="jicops-travel-connect-trigger"
          onClick={() => {
            setMessage(null);
            setOpen(true);
          }}
        >
          <span aria-hidden="true">🚆</span>
          Connect Train Details
        </button>
      )}

      {open && (
        <div
          className="jicops-travel-overlay"
          role="presentation"
          onMouseDown={(event: ReactMouseEvent<HTMLDivElement>) => {
            if (event.target === event.currentTarget && !submitting) closeDialog();
          }}
        >
          <section
            className="jicops-travel-link-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="jicops-travel-link-title"
          >
            <button
              type="button"
              className="jicops-travel-dialog-close"
              aria-label="Close dialog"
              onClick={closeDialog}
              disabled={submitting}
            >
              ×
            </button>

            <div className="jicops-travel-dialog-symbol" aria-hidden="true">🚆</div>
            <p className="jicops-travel-eyebrow">JICOPS · THE CREW</p>
            <h2 id="jicops-travel-link-title">Connect your train details</h2>
            <p className="jicops-travel-subtitle">
              Enter the name and phone number already registered with the JICOPS travel list.
            </p>

            <form onSubmit={handleSubmit} className="jicops-travel-form">
              <label>
                <span>Full name</span>
                <input
                  autoComplete="name"
                  value={name}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
                  placeholder="Enter your full name"
                  maxLength={120}
                  required
                />
              </label>

              <label>
                <span>Phone number</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => setPhone(event.target.value)}
                  placeholder="Enter your registered phone number"
                  maxLength={18}
                  required
                />
              </label>

              {message && (
                <p
                  className={`jicops-travel-form-message ${messageKind}`}
                  role="status"
                  aria-live="polite"
                >
                  {message}
                </p>
              )}

              <button type="submit" className="jicops-travel-primary-button" disabled={submitting}>
                {submitting ? "Connecting…" : "Connect Profile"}
              </button>
            </form>

            <button
              type="button"
              className="jicops-travel-later-button"
              onClick={closeDialog}
              disabled={submitting}
            >
              Not now
            </button>
          </section>
        </div>
      )}
    </>
  );
}
