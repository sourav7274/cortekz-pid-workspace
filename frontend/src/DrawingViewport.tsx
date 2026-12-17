import { useState, type ReactNode } from "react";

export function DrawingViewport({ src, alt, label, children, onError }: {
  src: string; alt: string; label: string; children?: ReactNode; onError: () => void;
}) {
  const [zoom, setZoom] = useState(100);
  return (
    <div className="feedback-in overflow-hidden rounded-lg border border-line bg-surface">
      <div role="group" aria-label={`${label} zoom controls`} className="flex items-center justify-end gap-1 border-b border-line px-2 py-1.5">
        <button className="zoom-control" aria-label={`Zoom out ${label}`} disabled={zoom === 100} onClick={() => setZoom(Math.max(100, zoom - 25))}>−</button>
        <button className="zoom-control min-w-14 font-mono text-xs" aria-label={`Reset ${label} zoom. Current zoom ${zoom} percent`} onClick={() => setZoom(100)}>{zoom}%</button>
        <button className="zoom-control" aria-label={`Zoom in ${label}`} disabled={zoom === 300} onClick={() => setZoom(Math.min(300, zoom + 25))}>+</button>
      </div>
      <div tabIndex={zoom > 100 ? 0 : undefined} role={zoom > 100 ? "region" : undefined}
        aria-label={zoom > 100 ? `Zoomed ${label}. Scroll to inspect.` : undefined}
        className={`bg-white ${zoom > 100 ? "max-h-[65vh] overflow-auto overscroll-contain" : ""}`}>
        <div className="relative" style={{ width: `${zoom}%` }}>
          <img className="block w-full" src={src} alt={alt} onError={onError} draggable={false} />
          {children}
        </div>
      </div>
    </div>
  );
}
