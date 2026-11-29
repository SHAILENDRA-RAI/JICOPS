import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from "react";
import { Check, Move, Minus, Plus, X } from "lucide-react";
import "../styles/profile-photo-cropper.css";

type Props = {
  src: string;
  busy?: boolean;
  onCancel: () => void;
  onApply: (photo: Blob) => Promise<void> | void;
};

const PREVIEW_SIZE = 280;
const OUTPUT_SIZE = 640;

function clampOffset(value: number, zoom: number) {
  const limit = (PREVIEW_SIZE * Math.max(0, zoom - 1)) / 2;
  return Math.max(-limit, Math.min(limit, value));
}

export function ProfilePhotoCropper({ src, busy = false, onCancel, onApply }: Props) {
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number; startX: number; startY: number } | null>(null);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [cropError, setCropError] = useState<string | null>(null);

  useEffect(() => {
    setReady(false);
    setZoom(1);
    setOffset({ x: 0, y: 0 });
    setCropError(null);
  }, [src]);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (busy || !ready) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startX: offset.x,
      startY: offset.y,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setOffset({
      x: clampOffset(drag.startX + event.clientX - drag.x, zoom),
      y: clampOffset(drag.startY + event.clientY - drag.y, zoom),
    });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  }

  function changeZoom(nextZoom: number) {
    const safeZoom = Math.max(1, Math.min(3, nextZoom));
    setZoom(safeZoom);
    setOffset((current) => ({
      x: clampOffset(current.x, safeZoom),
      y: clampOffset(current.y, safeZoom),
    }));
  }

  async function applyCrop() {
    const image = imageRef.current;
    if (!image || !ready || busy) return;
    setCropError(null);

    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Your device could not prepare the cropped photo.");

      const scale = Math.max(OUTPUT_SIZE / image.naturalWidth, OUTPUT_SIZE / image.naturalHeight) * zoom;
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      const ratio = OUTPUT_SIZE / PREVIEW_SIZE;
      const drawX = (OUTPUT_SIZE - drawWidth) / 2 + offset.x * ratio;
      const drawY = (OUTPUT_SIZE - drawHeight) / 2 + offset.y * ratio;

      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Could not create the cropped photo.")), "image/jpeg", 0.92);
      });
      await onApply(blob);
    } catch (reason) {
      setCropError(reason instanceof Error ? reason.message : "Could not crop this photo.");
    }
  }

  return (
    <div className="jic-photo-crop-backdrop" role="presentation">
      <section className="jic-photo-crop-dialog" role="dialog" aria-modal="true" aria-labelledby="jic-photo-crop-title">
        <button className="jic-photo-crop-close" type="button" onClick={onCancel} disabled={busy} aria-label="Cancel photo crop"><X size={19} /></button>
        <span className="jic-photo-crop-kicker">PROFILE PHOTO</span>
        <h2 id="jic-photo-crop-title">Crop your photo</h2>
        <p>Drag to position your photo. Adjust the zoom, then save the circular crop.</p>

        <div
          className={`jic-photo-crop-stage ${ready ? "ready" : "loading"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onLostPointerCapture={() => { dragRef.current = null; }}
          aria-label="Drag photo to adjust the circular crop"
        >
          <img
            ref={imageRef}
            src={src}
            alt="Photo crop preview"
            draggable={false}
            onLoad={() => setReady(true)}
            onError={() => setCropError("This image could not be opened. Choose another photo.")}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}
          />
          {!ready && !cropError && <span className="jic-photo-crop-loading">Loading photo…</span>}
          <span className="jic-photo-crop-ring" aria-hidden="true" />
        </div>

        <div className="jic-photo-crop-zoom">
          <button type="button" onClick={() => changeZoom(zoom - 0.1)} disabled={busy || !ready || zoom <= 1} aria-label="Zoom out"><Minus size={16} /></button>
          <input type="range" min="1" max="3" step="0.01" value={zoom} onChange={(event: ChangeEvent<HTMLInputElement>) => changeZoom(Number(event.target.value))} disabled={busy || !ready} aria-label="Photo zoom" />
          <button type="button" onClick={() => changeZoom(zoom + 0.1)} disabled={busy || !ready || zoom >= 3} aria-label="Zoom in"><Plus size={16} /></button>
        </div>
        <div className="jic-photo-crop-hint"><Move size={13} /> Drag to reposition · Pinch/slider to zoom</div>
        {cropError && <div className="jic-photo-crop-error">{cropError}</div>}
        <div className="jic-photo-crop-actions">
          <button type="button" className="secondary" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="primary" onClick={() => void applyCrop()} disabled={!ready || busy || Boolean(cropError)}>
            <Check size={16} /> {busy ? "Saving…" : "Use photo"}
          </button>
        </div>
      </section>
    </div>
  );
}
