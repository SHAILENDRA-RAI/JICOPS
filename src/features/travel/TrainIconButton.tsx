import type { MouseEvent } from "react";

export interface TrainIconButtonProps {
  travelMemberId?: string | null;
  memberName: string;
  onClick: (travelMemberId: string, memberName: string) => void;
  className?: string;
}

/** Render only when the profile has a linked travel roster record. */
export function TrainIconButton({
  travelMemberId,
  memberName,
  onClick,
  className = "",
}: TrainIconButtonProps) {
  if (!travelMemberId) return null;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onClick(travelMemberId, memberName);
  };

  return (
    <button
      type="button"
      className={`jicops-travel-icon-button ${className}`.trim()}
      aria-label={`Open train details for ${memberName}`}
      title="Train Details"
      onClick={handleClick}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        focusable="false"
        className="jicops-travel-icon-svg"
      >
        <rect x="5" y="2.75" width="14" height="15.5" rx="3.5" />
        <path d="M8 6.5h8M8 11h.01M16 11h.01M8 15h8M8 21l2-2.75M16 21l-2-2.75M5 14.5h14" />
      </svg>
    </button>
  );
}
