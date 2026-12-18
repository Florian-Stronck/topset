"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCommands, type Command } from "@/lib/commands";
import { t } from "@/lib/i18n";
import { angleAt, DRAW_COLORS, type Shape, type VideoNoteData } from "@/lib/video-notes";

type Tool = Shape["kind"];

const ICONS: Record<string, React.ReactNode> = {
  mark: <path d="M6 3v18M6 4h11l-2.5 4L17 12H6" />,
  draw: <path d="M4 20l4-1 11-11-3-3L5 16z" />,
  angle: (
    <>
      <path d="M5 20L15 5M5 20h15" />
      <path d="M11 20a6 6 0 00-2-4.5" />
    </>
  ),
  pen: <path d="M3 16c3-8 5 6 8-2s5 4 10-4" />,
  line: <path d="M4 20L20 4" />,
  full: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  exit: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
  play: <path d="M8 5v14l11-7z" fill="currentColor" />,
  pause: <path d="M8 5v14M16 5v14" />,
  vol: <path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 010 6" />,
  mute: <path d="M4 9v6h4l5 4V5L8 9zM17 9l4 6M21 9l-4 6" />,
  undo: <path d="M9 7L4 12l5 5M4 12h8a5 5 0 010 10" />,
  trash: <path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" />,
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

const glass = "bg-black/45 border border-white/10 backdrop-blur-md";
const rb = "grid h-10 w-10 place-items-center rounded-[10px] text-[12px] font-semibold tabular-nums text-foreground hover:bg-white/15 disabled:opacity-40";

/** Frame rates a clip is likely to have; an estimate close to one snaps to it. */
const COMMON_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60, 120];
const snapFps = (f: number) => {
  const closest = COMMON_FPS.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a));
  return Math.abs(closest - f) / closest < 0.015 ? closest : Math.min(240, Math.max(10, f));
};

const timeText = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}`;

function ShapeSvg({ shape }: { shape: Shape }) {
  const { kind, color, pts } = shape;
  const common = { stroke: color, strokeWidth: 3, fill: "none", vectorEffect: "non-scaling-stroke" as const, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "pen") return <polyline {...common} points={pts.map((p) => p.join(",")).join(" ")} />;
  if (kind === "angle") return <polyline {...common} points={(pts.length === 3 ? [pts[0], pts[1], pts[2]] : pts).map((p) => p.join(",")).join(" ")} />;
  return <line {...common} x1={pts[0][0]} y1={pts[0][1]} x2={pts[pts.length - 1][0]} y2={pts[pts.length - 1][1]} />;
}

async function send(rowId: string, body: object): Promise<VideoNoteData | null> {
  const res = await fetch(`/api/videos/${encodeURIComponent(rowId)}/notes`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) return null;
  return ((await res.json()) as { note: VideoNoteData }).note;
}

/**
 * A video to review: frame by frame, with marks (a moment and a note) and drawings on the
 * paused frame. The marks are kept in the database, the video stays on this computer.
 */
export function VideoReview({ rowId, name, src, onBroken }: { rowId: string; name: string; src: string; onBroken: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const overlay = useRef<SVGSVGElement>(null);
  const [notes, setNotes] = useState<VideoNoteData[]>([]);
  const notesRef = useRef(notes);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fps, setFps] = useState(30);
  const [drawing, setDrawing] = useState(false);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(DRAW_COLORS[0]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [full, setFull] = useState(false);
  const [zoom, setZoomState] = useState({ s: 1, x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  const pan = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  /** Strokes finished but not yet confirmed saved, so they don't blink out meanwhile. */
  const [unsaved, setUnsaved] = useState<Shape[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const commit = useCallback((list: VideoNoteData[]) => {
    notesRef.current = list;
    setNotes(list);
  }, []);

  useEffect(() => {
    let live = true;
    fetch(`/api/videos/${encodeURIComponent(rowId)}/notes`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ notes: VideoNoteData[] }>)
      .then((data) => live && commit(data.notes.filter((n) => n.video === name)));
    return () => {
      live = false;
    };
  }, [rowId, name, commit]);

  // Where the video is, frame by frame while playing; and how fast frames come, from the
  // gap between them. ponytail: assumes a constant frame rate, off for variable-rate clips.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let id = 0;
    let last: number | null = null;
    let min = Infinity;
    const tick = (_now: number, meta: { mediaTime: number }) => {
      // The same clock the marks are saved with, not the frame's own stamp, which sits half a frame off.
      setTime(v.currentTime);
      if (last !== null && !v.paused) {
        const d = meta.mediaTime - last;
        if (d > 0.003 && d < min) {
          min = d;
          setFps(snapFps(1 / d));
        }
      }
      last = v.paused ? null : meta.mediaTime;
      id = v.requestVideoFrameCallback(tick);
    };
    if ("requestVideoFrameCallback" in v) id = v.requestVideoFrameCallback(tick);
    const sync = () => setTime(v.currentTime);
    v.addEventListener("seeked", sync);
    v.addEventListener("timeupdate", sync);
    return () => {
      v.removeEventListener("seeked", sync);
      v.removeEventListener("timeupdate", sync);
      if (id && "cancelVideoFrameCallback" in v) v.cancelVideoFrameCallback(id);
    };
  }, [src]);

  const near = useCallback((n: VideoNoteData, at: number) => Math.abs(n.time - at) <= 0.6 / fps, [fps]);
  const here = notes.find((n) => near(n, time)) ?? null;

  const step = (frames: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    const frame = Math.floor(v.currentTime * fps + 0.01);
    // Aim for the middle of a frame, so rounding can't land on its neighbour.
    v.currentTime = Math.min(Math.max((frame + frames + 0.5) / fps, 0), v.duration || Infinity);
  };

  const seek = (to: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = to;
  };

  /** Saves in order, so a stroke drawn right after a new mark finds the mark. */
  const enqueue = (job: () => Promise<void>) => {
    queue.current = queue.current.then(job).catch(() => {});
  };

  const mark = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    const at = v.currentTime;
    enqueue(async () => {
      const found = notesRef.current.find((n) => near(n, at));
      if (found) return setSelected(found.id);
      const note = await send(rowId, { video: name, time: at });
      if (!note) return;
      commit([...notesRef.current, note].sort((a, b) => a.time - b.time));
      setSelected(note.id);
    });
  };

  const changeShapes = (at: number, change: (shapes: Shape[]) => Shape[]) => {
    enqueue(async () => {
      const found = notesRef.current.find((n) => near(n, at));
      const shapes = change(found?.shapes ?? []);
      const note = found ? await send(rowId, { id: found.id, shapes }) : await send(rowId, { video: name, time: at, shapes });
      if (!note) return;
      commit(found ? notesRef.current.map((n) => (n.id === note.id ? note : n)) : [...notesRef.current, note].sort((a, b) => a.time - b.time));
      setSelected(note.id);
    });
  };

  const undoShape = () => changeShapes(video.current?.currentTime ?? time, (s) => s.slice(0, -1));
  const clearShapes = () => changeShapes(video.current?.currentTime ?? time, () => []);

  const saveText = async (note: VideoNoteData) => {
    const saved = await send(rowId, { id: note.id, text: note.text });
    if (saved) commit(notesRef.current.map((n) => (n.id === saved.id ? { ...n, text: saved.text } : n)));
  };

  const removeNote = async (id: string) => {
    commit(notesRef.current.filter((n) => n.id !== id));
    await fetch(`/api/videos/${encodeURIComponent(rowId)}/notes?id=${encodeURIComponent(id)}`, { method: "DELETE" });
  };

  const jump = (dir: 1 | -1) => {
    const at = video.current?.currentTime ?? time;
    const list = notesRef.current;
    const target = dir === 1 ? list.find((n) => n.time > at + 0.6 / fps) : [...list].reverse().find((n) => n.time < at - 0.6 / fps);
    if (target) {
      seek(target.time);
      setSelected(target.id);
    }
  };

  // Drawing: pointer down starts a shape, move extends it, up saves it on this frame's mark.
  const point = (e: React.PointerEvent): [number, number] => {
    const r = overlay.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const finish = (shape: Shape) => {
    const at = video.current?.currentTime ?? time;
    setUnsaved((u) => [...u, shape]);
    changeShapes(at, (s) => [...s, shape]);
    enqueue(async () => setUnsaved((u) => u.filter((x) => x !== shape)));
  };
  // An angle is three clicks (end, corner, end); its draft ends in the point following the cursor.
  const down = (e: React.PointerEvent) => {
    video.current?.pause();
    const p = point(e);
    if (tool === "angle") {
      const fixed = [...(draft?.kind === "angle" ? draft.pts.slice(0, -1) : []), p];
      if (fixed.length === 3) {
        setDraft(null);
        finish({ kind: "angle", color: draft?.color ?? color, pts: fixed });
      } else setDraft({ kind: "angle", color: draft?.color ?? color, pts: [...fixed, p] });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    setDraft({ kind: tool, color, pts: [p] });
  };
  const move = (e: React.PointerEvent) => {
    if (!draft) return;
    const p = point(e);
    if (draft.kind === "angle") setDraft({ ...draft, pts: [...draft.pts.slice(0, -1), p] });
    else setDraft(draft.kind === "pen" ? { ...draft, pts: [...draft.pts, p] } : { ...draft, pts: [draft.pts[0], p] });
  };
  const up = () => {
    if (!draft || draft.kind === "angle") return;
    const shape = draft;
    setDraft(null);
    if (shape.pts.length >= 2 || shape.kind === "pen") finish(shape);
  };


  // Zoom: Ctrl+scroll (a touchpad pinch arrives as the same thing), the keys, or drag to move
  // around once zoomed. The picture and its drawings sit in one box, so they zoom together.
  const setZoom = (z: { s: number; x: number; y: number }) => {
    const b = box.current;
    const mx = b ? ((z.s - 1) * b.offsetWidth) / 2 : 0;
    const my = b ? ((z.s - 1) * b.offsetHeight) / 2 : 0;
    const next = z.s <= 1 ? { s: 1, x: 0, y: 0 } : { s: z.s, x: Math.min(mx, Math.max(-mx, z.x)), y: Math.min(my, Math.max(-my, z.y)) };
    zoomRef.current = next;
    setZoomState(next);
  };
  /** Zooms by `factor`, keeping the point under (cx, cy) still. */
  const zoomAt = (factor: number, cx: number, cy: number) => {
    const b = box.current;
    if (!b) return;
    const z = zoomRef.current;
    const r = b.getBoundingClientRect();
    const ox = r.left + r.width / 2 - z.x;
    const oy = r.top + r.height / 2 - z.y;
    const s = Math.min(8, Math.max(1, z.s * factor));
    setZoom({ s, x: cx - ox - ((cx - ox - z.x) / z.s) * s, y: cy - oy - ((cy - oy - z.y) / z.s) * s });
  };
  const zoomStep = (factor: number) => {
    const r = stage.current?.getBoundingClientRect();
    if (r) zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
  };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX, e.clientY);
      } else if (zoomRef.current.s > 1) {
        // Two fingers on a touchpad move the zoomed picture.
        e.preventDefault();
        const z = zoomRef.current;
        setZoom({ s: z.s, x: z.x - e.deltaX, y: z.y - e.deltaY });
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  // Full screen takes the whole panel, not just the video, so the buttons stay on screen.
  useEffect(() => {
    const sync = () => setFull(document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : root.current?.requestFullscreen());

  // The keys: bound through the command layer, so they can be rebound and are in the palette.
  const api = useRef({ step, mark, undoShape, jump, toggleFull, zoomStep, resetZoom: () => setZoom({ s: 1, x: 0, y: 0 }), toggleDraw: () => setDrawing((d) => !d) });
  useEffect(() => {
    api.current = { step, mark, undoShape, jump, toggleFull, zoomStep, resetZoom: () => setZoom({ s: 1, x: 0, y: 0 }), toggleDraw: () => setDrawing((d) => !d) };
  });
  const commands = useMemo<Command[]>(
    () => [
      { id: "video-frame-back", group: "Video", title: t("Frame back"), run: () => api.current.step(-1) },
      { id: "video-frame-forward", group: "Video", title: t("Frame forward"), run: () => api.current.step(1) },
      { id: "video-back-10", group: "Video", title: t("10 frames back"), run: () => api.current.step(-10) },
      { id: "video-forward-10", group: "Video", title: t("10 frames forward"), run: () => api.current.step(10) },
      { id: "video-mark", group: "Video", title: t("Mark this frame"), run: () => api.current.mark() },
      { id: "video-prev-mark", group: "Video", title: t("Previous mark"), run: () => api.current.jump(-1) },
      { id: "video-next-mark", group: "Video", title: t("Next mark"), run: () => api.current.jump(1) },
      { id: "video-fullscreen", group: "Video", title: t("Full screen"), run: () => api.current.toggleFull() },
      { id: "video-zoom-in", group: "Video", title: t("Zoom in"), run: () => api.current.zoomStep(1.4) },
      { id: "video-zoom-out", group: "Video", title: t("Zoom out"), run: () => api.current.zoomStep(1 / 1.4) },
      { id: "video-zoom-reset", group: "Video", title: t("Reset zoom"), run: () => api.current.resetZoom() },
      { id: "video-draw", group: "Video", title: t("Draw on the frame"), run: () => api.current.toggleDraw() },
      { id: "video-undo-shape", group: "Video", title: t("Undo last drawing"), run: () => api.current.undoShape() },
    ],
    [],
  );
  useCommands("video", commands, 10);

  // Esc leaves drawing first; only then does it close the dialog.
  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      setDraft(null);
      setDrawing(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [drawing]);

  const sideNotes = full || aspect < 1;
  const shown = [...(here?.shapes ?? []), ...unsaved, ...(draft && drawing ? [draft] : [])];
  const toggle = () => {
    const v = video.current;
    if (v) void (v.paused ? v.play() : v.pause());
  };
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const v = video.current;
    if (!v || !duration || (e.type === "pointermove" && e.buttons !== 1)) return;
    const r = e.currentTarget.getBoundingClientRect();
    v.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * duration;
  };

  const notesList = (
    <ul className={sideNotes ? "max-h-[50vh] overflow-auto" : "max-h-40 overflow-auto px-3 py-2"}>
      {notes.length === 0 && <li className="px-2 py-1 text-[12px] text-white/60">{t("No marks yet. Press M to mark this frame.")}</li>}
      {notes.map((n) => (
        <li key={n.id} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 ${selected === n.id ? "bg-white/10" : ""}`}>
          <button type="button" onClick={() => { seek(n.time); setSelected(n.id); }} className="shrink-0 text-[11px] tabular-nums text-yellow-400">
            {timeText(n.time)}
          </button>
          <input
            value={n.text}
            placeholder={t("Add a note…")}
            onChange={(e) => commit(notesRef.current.map((x) => (x.id === n.id ? { ...x, text: e.target.value } : x)))}
            onBlur={() => void saveText(notesRef.current.find((x) => x.id === n.id) ?? n)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-white outline-none placeholder:text-white/40"
          />
          {n.shapes.length > 0 && <span className="shrink-0 text-[10px] text-white/60">{n.shapes.length}</span>}
          <button type="button" aria-label={t("Delete mark")} onClick={() => void removeNote(n.id)} className="shrink-0 px-1 text-[14px] text-white/60 hover:text-white">
            ×
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div ref={root} className={`bg-black ${full ? "h-screen" : ""}`}>
      <div ref={stage} className="relative flex items-center justify-center overflow-hidden" style={{ height: full ? "100vh" : "min(60vh, 520px)" }}>
        <div
          ref={box}
          className={`relative max-h-full max-w-full ${zoom.s > 1 && !drawing ? "cursor-grab active:cursor-grabbing" : ""}`}
          style={{ transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` }}
          onDoubleClick={() => !drawing && setZoom({ s: 1, x: 0, y: 0 })}
          onPointerDown={(e) => {
            if (drawing || zoom.s <= 1) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pan.current = { x: e.clientX, y: e.clientY, moved: false };
          }}
          onPointerMove={(e) => {
            const p = pan.current;
            if (!p) return;
            const dx = e.clientX - p.x;
            const dy = e.clientY - p.y;
            if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true;
            pan.current = { ...p, x: e.clientX, y: e.clientY };
            setZoom({ s: zoomRef.current.s, x: zoomRef.current.x + dx, y: zoomRef.current.y + dy });
          }}
          onPointerUp={() => {
            // A drag that moved the picture is not a click on the video.
            if (pan.current?.moved) setTimeout(() => (pan.current = null), 0);
            else pan.current = null;
          }}
        >
          <video
            ref={video}
            src={src}
            autoPlay
            playsInline
            onClick={() => !pan.current?.moved && toggle()}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
            onError={onBroken}
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration);
              setAspect(e.currentTarget.videoWidth / e.currentTarget.videoHeight || 16 / 9);
            }}
            style={{ maxHeight: full ? "100vh" : "min(60vh, 520px)" }}
            className="block max-w-full"
          />
          <svg ref={overlay} viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
            {shown.map((s, i) => (
              <ShapeSvg key={i} shape={s} />
            ))}
          </svg>
          {shown.map((sh, i) =>
            sh.kind === "angle" && sh.pts.length === 3 ? (
              <span
                key={i}
                style={{ left: `${sh.pts[1][0] * 100}%`, top: `${sh.pts[1][1] * 100}%`, color: sh.color }}
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-[130%] rounded bg-black/70 px-1 text-[12px] font-semibold tabular-nums"
              >
                {Math.round(angleAt(sh.pts[0], sh.pts[1], sh.pts[2], aspect))}°
              </span>
            ) : null,
          )}
          {drawing && (
            <div
              className="absolute inset-x-0 top-0 bottom-14 cursor-crosshair touch-none"
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => setDraft(null)}
            />
          )}
        </div>

        {zoom.s > 1 && (
          <button
            type="button"
            onClick={() => setZoom({ s: 1, x: 0, y: 0 })}
            title={t("Reset zoom")}
            aria-label={t("Reset zoom")}
            className={`absolute right-3 top-3 rounded-lg px-2.5 py-1 text-[12px] font-semibold tabular-nums text-foreground ${glass}`}
          >
            {Math.round(zoom.s * 100)}%
          </button>
        )}

        {sideNotes && (
          <div className={`absolute left-3 top-3 w-[268px] max-w-[40%] rounded-[14px] p-2 text-foreground ${glass}`}>
            <div className="px-2 py-1.5 text-[11px] tracking-[0.14em] text-white/60">{t("MARKS")}</div>
            {notesList}
          </div>
        )}

        {/* The tools: a glass rail on the stage's right edge, over the empty side of a tall clip. */}
        <div className={`absolute right-3 top-1/2 flex -translate-y-[58%] flex-col gap-0.5 rounded-[14px] p-[5px] ${glass}`}>
          <button type="button" className={rb} onClick={() => step(-10)} title={t("10 frames back")} aria-label={t("10 frames back")}>
            -10
          </button>
          <button type="button" className={rb} onClick={() => step(-1)} title={t("Frame back")} aria-label={t("Frame back")}>
            -1
          </button>
          <button type="button" className={rb} onClick={() => step(1)} title={t("Frame forward")} aria-label={t("Frame forward")}>
            +1
          </button>
          <button type="button" className={rb} onClick={() => step(10)} title={t("10 frames forward")} aria-label={t("10 frames forward")}>
            +10
          </button>
          <div className="mx-1.5 my-[3px] h-px bg-white/10" />
          <button type="button" className={rb} onClick={mark} title={t("Mark this frame")} aria-label={t("Mark this frame")}>
            <Icon name="mark" />
          </button>
          <button
            type="button"
            className={`${rb} ${drawing ? "!bg-accent !text-white" : ""}`}
            onClick={() => setDrawing((d) => !d)}
            aria-pressed={drawing}
            title={t("Draw on the frame")}
            aria-label={t("Draw on the frame")}
          >
            <Icon name="draw" />
          </button>
        </div>

        {drawing && (
          <div className={`absolute right-[68px] top-[calc(50%+88px)] flex -translate-y-1/2 items-center gap-0.5 rounded-[14px] p-[5px] ${glass}`}>
            {(["pen", "line", "angle"] as const).map((k) => (
              <button
                key={k}
                type="button"
                className={`${rb} ${tool === k ? "!bg-white !text-black" : ""}`}
                title={k === "pen" ? t("Pen") : k === "line" ? t("Line") : t("Angle")}
                aria-label={k === "pen" ? t("Pen") : k === "line" ? t("Line") : t("Angle")}
                onClick={() => {
                  setTool(k);
                  setDraft(null);
                }}
              >
                <Icon name={k} />
              </button>
            ))}
            <div className="mx-1 h-6 w-px bg-white/10" />
            <div className="flex gap-[7px] px-1.5">
              {DRAW_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={t("Colour")}
                  onClick={() => setColor(c)}
                  style={{ background: c }}
                  className={`size-5 rounded-full border-2 ${color === c ? "border-white" : "border-white/35"}`}
                />
              ))}
            </div>
            <div className="mx-1 h-6 w-px bg-white/10" />
            <button type="button" className={rb} onClick={undoShape} disabled={!here?.shapes.length} title={t("Undo drawing")} aria-label={t("Undo drawing")}>
              <Icon name="undo" />
            </button>
            <button type="button" className={rb} onClick={clearShapes} disabled={!here?.shapes.length} title={t("Clear drawing")} aria-label={t("Clear drawing")}>
              <Icon name="trash" />
            </button>
          </div>
        )}

        {/* Our own player bar, so the full screen icon takes this whole panel and not just the picture. */}
        <div className="absolute inset-x-0 bottom-0 flex items-center gap-3.5 bg-gradient-to-t from-black/75 to-transparent px-[18px] pb-3 pt-8 text-foreground">
          <button type="button" onClick={toggle} aria-label={playing ? t("Pause") : t("Play")} className="grid place-items-center">
            <Icon name={playing ? "pause" : "play"} size={20} />
          </button>
          <span className="text-[12px] tabular-nums text-white/80">
            {timeText(time)} / {timeText(duration)}
          </span>
          <div className="relative h-4 flex-1 cursor-pointer touch-none" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }} onPointerMove={scrub}>
            <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-white/25">
              <div className="h-full rounded-full bg-accent" style={{ width: `${duration ? (time / duration) * 100 : 0}%` }} />
            </div>
            {duration > 0 &&
              notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  aria-label={timeText(n.time)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    seek(n.time);
                    setSelected(n.id);
                  }}
                  style={{ left: `${(n.time / duration) * 100}%` }}
                  className={`absolute top-0 h-4 w-1 -translate-x-1/2 rounded-sm ${selected === n.id ? "bg-accent" : "bg-yellow-400"}`}
                />
              ))}
            {duration > 0 && <span className="pointer-events-none absolute top-0 h-4 w-0.5 -translate-x-1/2 bg-white" style={{ left: `${(time / duration) * 100}%` }} />}
          </div>
          <button type="button" onClick={() => video.current && (video.current.muted = !video.current.muted)} aria-label={muted ? t("Unmute") : t("Mute")} className="grid place-items-center">
            <Icon name={muted ? "mute" : "vol"} size={20} />
          </button>
          <button type="button" onClick={toggleFull} aria-label={t("Full screen")} title={t("Full screen")} className="grid place-items-center">
            <Icon name={full ? "exit" : "full"} size={20} />
          </button>
        </div>
      </div>

      {!sideNotes && notesList}
    </div>
  );
}
