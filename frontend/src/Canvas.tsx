import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Box } from "./review";

export type CanvasBox = { id: string; bbox: Box; color: string; label: string; state: "normal" | "selected" | "dim" };
export type FocusRequest = { boxes: Box[]; key: number };
export type Tool = "pan" | "magnify" | "mark";

type View = { s: number; x: number; y: number };
type Point = { x: number; y: number };

const MAX_ZOOM = 10; // times the fit-to-screen scale
const LENS = 260;
const MIN_MARK = 6; // screen pixels; smaller drags count as clicks
const FORM_WIDTH = 320;
const VIEW_MAX = 4096; // largest sharp view the backend renders

type Sharp = { box: Box; url: string };

function editable(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

export function Canvas({
  src, detailSrc, viewSrc, boxes, failed, showBoxes, hover, tool, lensZoom, focus, draft, draftForm, onMark,
  onBoxClick, onBackgroundClick, onError, children,
}: {
  src: string;
  detailSrc: string;
  /** URL for a sharp render of part of the sheet: [left, top, right, bottom] at a pixel width. */
  viewSrc: (box: Box, width: number) => string;
  boxes: CanvasBox[];
  failed: Box[];
  showBoxes: boolean;
  hover: boolean;
  tool: Tool;
  lensZoom: number;
  focus?: FocusRequest;
  /** A marked box waiting for its tag, and the form shown beside it. */
  draft?: Box;
  draftForm?: ReactNode;
  /** Called with a box drawn with the mark tool. */
  onMark?: (box: Box) => void;
  onBoxClick: (id: string) => void;
  onBackgroundClick: () => void;
  onError: () => void;
  children?: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [natural, setNatural] = useState<{ w: number; h: number }>();
  const [view, setView] = useState<View>({ s: 1, x: 0, y: 0 });
  const [animate, setAnimate] = useState(false);
  const [detailReady, setDetailReady] = useState(false);
  const [pointer, setPointer] = useState<Point>();
  const [lock, setLock] = useState<Point>();
  const [hovered, setHovered] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const [sharp, setSharp] = useState<Sharp>();
  const drag = useRef<{ id: number; start: Point; view: View; moved: boolean; draw: boolean }>(undefined);
  const [drawn, setDrawn] = useState<Box>();
  const [space, setSpace] = useState(false); // held Space pans while marking
  const moved = useRef(false); // true once the user has panned or zoomed
  const viewRef = useRef(view);
  viewRef.current = view;
  const frame = useRef<number>(undefined);

  /**
   * Move the view, optionally eased over 300 ms. Animated in JavaScript rather than
   * with a CSS transition so the screen-space box overlay moves with the sheet.
   */
  const goTo = useCallback((target: View, animated: boolean) => {
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    if (!animated) { setAnimate(false); setView(target); return; }
    const from = viewRef.current;
    const start = performance.now();
    setAnimate(true);
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 300);
      const e = 1 - (1 - t) ** 3;
      setView({ s: from.s + (target.s - from.s) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e });
      if (t < 1) frame.current = requestAnimationFrame(step);
      else { frame.current = undefined; setAnimate(false); }
    };
    frame.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); }, []);

  const fitScale = natural && size.w && size.h ? Math.min(size.w / natural.w, size.h / natural.h) * 0.96 : 1;
  const clamp = useCallback((s: number) => Math.min(fitScale * MAX_ZOOM, Math.max(fitScale * 0.5, s)), [fitScale]);

  const fit = useCallback((animated = true) => {
    if (!natural || !size.w) return;
    moved.current = false;
    goTo({ s: fitScale, x: (size.w - natural.w * fitScale) / 2, y: (size.h - natural.h * fitScale) / 2 }, animated);
  }, [fitScale, natural, size, goTo]);

  const zoomAt = useCallback((point: Point, factor: number, animated = false) => {
    moved.current = true;
    const towards = (current: View) => {
      const s = clamp(current.s * factor);
      const k = s / current.s;
      return { s, x: point.x - (point.x - current.x) * k, y: point.y - (point.y - current.y) * k };
    };
    if (animated) goTo(towards(viewRef.current), true);
    else {
      if (frame.current) { cancelAnimationFrame(frame.current); frame.current = undefined; setAnimate(false); }
      setView(towards); // functional, so fast wheel events don't drop steps
    }
  }, [clamp, goTo]);

  // Track the container size; refit while the user has not moved the drawing.
  useLayoutEffect(() => {
    const element = wrap.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!moved.current) fit(false);
  }, [fit]);

  // The 6000 px render (about 100 MB decoded) is only needed by the magnifier;
  // the sheet itself uses the preview plus a screen-sized sharp view.
  const magnifying = tool === "magnify";
  useEffect(() => {
    setDetailReady(false);
    if (!magnifying) return;
    const image = new Image();
    image.onload = () => setDetailReady(true);
    image.src = detailSrc;
    return () => { image.onload = null; };
  }, [detailSrc, magnifying]);

  // Past what the full-sheet image can show, render the visible area from the
  // PDF at screen resolution once the view settles, and lay it over the sheet.
  useEffect(() => {
    setSharp(undefined);
  }, [src]);

  useEffect(() => {
    if (!natural || !size.w || dragging || animate) return;
    const dpr = window.devicePixelRatio || 1;
    const sheetWidth = natural.w * view.s * dpr; // device pixels across the whole sheet
    if (sheetWidth <= natural.w * 1.05) return;
    const timer = window.setTimeout(() => {
      // Visible area plus a margin, so small pans stay sharp.
      const span = (from: number, length: number, total: number): [number, number] => {
        const start = -from / (view.s * total);
        const end = (length - from) / (view.s * total);
        const pad = (end - start) * 0.15;
        return [Math.max(0, start - pad), Math.min(1, end + pad)];
      };
      const [left, right] = span(view.x, size.w, natural.w);
      const [top, bottom] = span(view.y, size.h, natural.h);
      if (right - left < 0.002 || bottom - top < 0.002) return;
      const box: Box = [left, top, right, bottom];
      const width = Math.min(VIEW_MAX, Math.round((right - left) * sheetWidth));
      const url = viewSrc(box, width);
      const image = new Image();
      image.onload = () => setSharp({ box, url });
      image.src = url;
    }, 220);
    return () => window.clearTimeout(timer);
  }, [natural, size, view, dragging, animate, viewSrc]);

  // Mouse-wheel and trackpad zoom around the cursor.
  useEffect(() => {
    const element = wrap.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const speed = event.ctrlKey ? 0.01 : 0.0015;
      zoomAt({ x: event.clientX - rect.left, y: event.clientY - rect.top }, Math.exp(-event.deltaY * speed));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Fit the requested boxes into view.
  useEffect(() => {
    if (!focus || !natural || !size.w || !focus.boxes.length) return;
    const left = Math.min(...focus.boxes.map((box) => box[0]));
    const top = Math.min(...focus.boxes.map((box) => box[1]));
    const right = Math.max(...focus.boxes.map((box) => box[2]));
    const bottom = Math.max(...focus.boxes.map((box) => box[3]));
    const width = Math.max((right - left) * natural.w, 1);
    const height = Math.max((bottom - top) * natural.h, 1);
    const single = focus.boxes.length === 1;
    const s = clamp(Math.min(
      Math.min(size.w / width, size.h / height) * (single ? 0.22 : 0.75),
      fitScale * (single ? 5 : MAX_ZOOM),
    ));
    const centerX = (left + right) / 2 * natural.w;
    const centerY = (top + bottom) / 2 * natural.h;
    moved.current = true;
    goTo({ s, x: size.w / 2 - centerX * s, y: size.h / 2 - centerY * s }, true);
    // Only a new request should move the view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key, natural]);

  // Keyboard shortcuts that act on the canvas.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (editable(event.target) || event.ctrlKey || event.metaKey || event.altKey || document.querySelector("dialog[open]")) return;
      const center = { x: size.w / 2, y: size.h / 2 };
      if (event.key === "f" || event.key === "0") fit();
      else if (event.key === "+" || event.key === "=") zoomAt(center, 1.4, true);
      else if (event.key === "-") zoomAt(center, 1 / 1.4, true);
      else if (event.key === "Escape" && lock) { setLock(undefined); event.stopImmediatePropagation(); }
      else return;
      event.preventDefault();
    };
    // Capture phase, so an Escape that unlocks the lens doesn't also reach the app.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [fit, lock, size, zoomAt]);

  useEffect(() => { if (tool !== "magnify") setLock(undefined); }, [tool]);

  useEffect(() => {
    if (tool !== "mark") { setSpace(false); return; }
    const down = (event: KeyboardEvent) => {
      if (event.code !== "Space" || editable(event.target)) return;
      event.preventDefault();
      setSpace(true);
    };
    const up = (event: KeyboardEvent) => { if (event.code === "Space") setSpace(false); };
    const blur = () => setSpace(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [tool]);

  function boxBetween(a: Point, b: Point): Box | undefined {
    const from = toDrawing(a);
    const to = toDrawing(b);
    if (!from || !to) return undefined;
    const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
    return [
      clamp01(Math.min(from.x, to.x)), clamp01(Math.min(from.y, to.y)),
      clamp01(Math.max(from.x, to.x)), clamp01(Math.max(from.y, to.y)),
    ];
  }

  function local(event: { clientX: number; clientY: number }): Point {
    const rect = wrap.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function toDrawing(point: Point) {
    if (!natural) return undefined;
    const { s, x, y } = viewRef.current;
    return { x: (point.x - x) / (s * natural.w), y: (point.y - y) / (s * natural.h) };
  }

  function hit(point: Point) {
    const at = toDrawing(point);
    if (!at || !natural) return undefined;
    // A few screen pixels of tolerance makes thin boxes easier to hit.
    const padX = 3 / (viewRef.current.s * natural.w);
    const padY = 3 / (viewRef.current.s * natural.h);
    let best: CanvasBox | undefined;
    let bestArea = Infinity;
    for (const box of boxes) {
      const [l, t, r, b] = box.bbox;
      if (at.x < l - padX || at.x > r + padX || at.y < t - padY || at.y > b + padY) continue;
      const area = (r - l) * (b - t);
      if (area < bestArea) { best = box; bestArea = area; }
    }
    return best;
  }

  // The sheet: a bitmap layer scaled by CSS. Memoized so pointer moves don't re-render it.
  const sheet = useMemo(() => (
    <div className="absolute top-0 left-0 origin-top-left"
      style={{
        width: natural?.w, height: natural?.h,
        transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
        visibility: natural ? "visible" : "hidden",
      }}>
      <img className="block size-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,.08),0_8px_30px_rgba(0,0,0,.12)]"
        src={src} alt="Drawing sheet" draggable={false} onError={onError}
        onLoad={(event) => {
          const { naturalWidth: w, naturalHeight: h } = event.currentTarget;
          setNatural((current) => current ?? { w, h });
        }} />
      {sharp && natural && (
        <img className="pointer-events-none absolute max-w-none" src={sharp.url} alt="" draggable={false}
          style={{
            left: sharp.box[0] * natural.w, top: sharp.box[1] * natural.h,
            width: (sharp.box[2] - sharp.box[0]) * natural.w, height: (sharp.box[3] - sharp.box[1]) * natural.h,
          }} />
      )}
    </div>
  ), [natural, view, src, sharp, onError]);

  // Boxes are drawn in screen space, in an SVG the size of the canvas. Inside the
  // scaled sheet they would make the browser rasterize a layer tens of thousands of
  // pixels wide at deep zoom (memory blow-ups, boxes briefly painted solid).
  const overlay = useMemo(() => {
    if (!natural || !size.w) return null;
    const place = (box: Box) => {
      const x = view.x + box[0] * natural.w * view.s;
      const y = view.y + box[1] * natural.h * view.s;
      return { x, y, width: (box[2] - box[0]) * natural.w * view.s, height: (box[3] - box[1]) * natural.h * view.s };
    };
    const onScreen = (r: { x: number; y: number; width: number; height: number }) =>
      r.x + r.width >= -8 && r.y + r.height >= -8 && r.x <= size.w + 8 && r.y <= size.h + 8;
    const shown = boxes.filter((box) => showBoxes || box.state === "selected" || (hover && box.id === hovered));
    return (
      <svg className="pointer-events-none absolute inset-0" width={size.w} height={size.h} aria-hidden="true">
        {failed.map((box, index) => {
          const r = place(box);
          return onScreen(r) && <rect key={`failed-${index}`} {...r} fill="rgba(220,38,38,.06)" stroke="#dc2626" strokeWidth={1.5} strokeDasharray="6 4" />;
        })}
        {[drawn, draft].filter((box): box is Box => Boolean(box)).map((box, index) => (
          <rect key={`mark-${index}`} {...place(box)} fill="rgba(37,99,235,.08)" stroke="#2563eb" strokeWidth={1.5} strokeDasharray="5 3" />
        ))}
        {shown.map((box) => {
          const r = place(box.bbox);
          if (!onScreen(r)) return null;
          const active = box.state === "selected" || box.id === hovered;
          return (
            <g key={box.id} opacity={box.state === "dim" && box.id !== hovered ? 0.28 : 1} className="canvas-box">
              {active && <rect x={r.x - 2} y={r.y - 2} width={r.width + 4} height={r.height + 4}
                fill="none" stroke={box.color} strokeOpacity={0.3} strokeWidth={3} rx={2} />}
              <rect {...r} fill={box.color} fillOpacity={active ? 0.16 : 0.08} stroke={box.color} strokeWidth={active ? 1.5 : 1} />
            </g>
          );
        })}
      </svg>
    );
  }, [natural, size, view, boxes, failed, drawn, draft, showBoxes, hover, hovered]);

  const hoveredBox = hover ? boxes.find((box) => box.id === hovered) : undefined;
  const lensAt = tool === "magnify" ? lock ?? pointer : undefined;
  const lensImage = detailReady ? detailSrc : src;
  const drawingAt = lensAt && toDrawing(lensAt);
  const zoomPercent = Math.round(view.s / fitScale * 100);

  return (
    <div className="relative h-full w-full overflow-hidden">
    <div ref={wrap}
      className={`absolute inset-0 touch-none select-none ${dragging ? "cursor-grabbing" : tool === "mark" ? (space ? "cursor-grab" : "cursor-crosshair") : tool === "magnify" ? "cursor-crosshair" : hoveredBox ? "cursor-pointer" : "cursor-grab"}`}
      onPointerDown={(event) => {
        if (event.button !== 0 && event.button !== 1) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const draw = tool === "mark" && event.button === 0 && !space;
        drag.current = { id: event.pointerId, start: local(event), view: viewRef.current, moved: false, draw };
      }}
      onPointerMove={(event) => {
        const point = local(event);
        setPointer(point);
        const current = drag.current;
        if (current && current.id === event.pointerId) {
          const dx = point.x - current.start.x;
          const dy = point.y - current.start.y;
          if (current.draw) {
            if (!current.moved && Math.hypot(dx, dy) > 4) { current.moved = true; setHovered(undefined); }
            if (current.moved) setDrawn(boxBetween(current.start, point));
            return;
          }
          if (!current.moved && Math.hypot(dx, dy) > 4) { current.moved = true; setDragging(true); setHovered(undefined); }
          if (current.moved) {
            moved.current = true;
            goTo({ ...current.view, x: current.view.x + dx, y: current.view.y + dy }, false);
          }
          return;
        }
        setHovered(hit(point)?.id);
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        drag.current = undefined;
        setDragging(false);
        if (current?.draw && current.moved) {
          setDrawn(undefined);
          const point = local(event);
          const box = boxBetween(current.start, point);
          if (box && Math.abs(point.x - current.start.x) >= MIN_MARK && Math.abs(point.y - current.start.y) >= MIN_MARK) onMark?.(box);
          return;
        }
        if (!current || current.moved || event.button !== 0) return;
        const point = local(event);
        if (tool === "magnify") { setLock(lock ? undefined : point); return; }
        const target = hit(point);
        if (target) onBoxClick(target.id);
        else onBackgroundClick();
      }}
      onPointerCancel={() => { drag.current = undefined; setDragging(false); setDrawn(undefined); }}
      onPointerLeave={() => { if (!drag.current) { setPointer(undefined); setHovered(undefined); } }}
      onDoubleClick={(event) => { if (tool === "pan") zoomAt(local(event), 2, true); }}
    >
      {sheet}
      {overlay}

      {hoveredBox && pointer && !dragging && tool !== "magnify" && !draft && (
        <div className="pointer-events-none absolute z-10 rounded-md bg-ink px-2 py-1 font-mono text-xs font-medium text-canvas shadow-lg"
          style={{ left: pointer.x + 14, top: pointer.y + 14 }}>{hoveredBox.label}</div>
      )}

      {lensAt && drawingAt && natural && (
        <div className={`pointer-events-none absolute z-10 overflow-hidden rounded-xl border-2 bg-white shadow-2xl ${lock ? "border-accent" : "border-ink/70"}`}
          style={{
            width: LENS, height: LENS, left: lensAt.x - LENS / 2, top: lensAt.y - LENS / 2,
            backgroundImage: `url("${lensImage}")`, backgroundRepeat: "no-repeat",
            backgroundSize: `${natural.w * view.s * lensZoom}px ${natural.h * view.s * lensZoom}px`,
            backgroundPosition: `${LENS / 2 - drawingAt.x * natural.w * view.s * lensZoom}px ${LENS / 2 - drawingAt.y * natural.h * view.s * lensZoom}px`,
          }}>
          <span className="absolute right-2 bottom-2 rounded bg-ink/80 px-1.5 py-0.5 font-mono text-[11px] text-canvas">
            {lensZoom}×{lock ? " · locked" : ""}
          </span>
        </div>
      )}
    </div>

      {draft && draftForm && natural && (() => {
        const left = view.x + draft[0] * natural.w * view.s;
        const right = view.x + draft[2] * natural.w * view.s;
        const top = view.y + draft[1] * natural.h * view.s;
        const bottom = view.y + draft[3] * natural.h * view.s;
        const x = Math.min(Math.max(8, (left + right) / 2 - FORM_WIDTH / 2), Math.max(8, size.w - FORM_WIDTH - 8));
        const below = bottom + 10 + 200 < size.h;
        return (
          <div className="absolute z-20" style={{ left: x, width: FORM_WIDTH, ...(below ? { top: bottom + 10 } : { bottom: size.h - top + 10 }) }}>
            {draftForm}
          </div>
        );
      })()}

      <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-lg border border-line bg-surface/95 p-1 shadow-lg backdrop-blur"
        role="group" aria-label="Zoom">
        <button className="tool-button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1 / 1.4, true)}>−</button>
        <button className="tool-button min-w-16 font-mono text-xs" title="Fit to screen (F)" aria-label={`Zoom ${zoomPercent} percent. Fit to screen`} onClick={() => fit()}>{zoomPercent}%</button>
        <button className="tool-button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAt({ x: size.w / 2, y: size.h / 2 }, 1.4, true)}>+</button>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
        <button className="tool-button px-2.5 text-xs font-medium" title="Fit to screen (F)" onClick={() => fit()}>Fit</button>
      </div>
      {children}
    </div>
  );
}
