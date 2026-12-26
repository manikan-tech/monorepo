"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { ProductScene } from "./productScene";

const HINT_SEEN_KEY = "manikan_product_3d_hint_seen_v1";

type NavigatorHints = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };

const iconProps = {
  width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
  strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round",
} as const;

/** The product as a floating 3D model. The photo stays on top until the model is ready, and
    comes back if the device cannot show 3D. */
export default function Product3DViewer({
  modelUrl,
  posterUrl,
  productName,
  onUnavailable,
}: {
  modelUrl: string;
  posterUrl: string;
  productName: string;
  onUnavailable: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ProductScene | null>(null);
  const [sceneReady, setSceneReady] = useState(false);
  const [shownUrl, setShownUrl] = useState<string | null>(null);
  const [hint, setHint] = useState(false);
  const [canFill, setCanFill] = useState(false);
  const unavailable = useRef(onUnavailable);
  useEffect(() => { unavailable.current = onUnavailable; });

  useEffect(() => {
    let gone = false;
    const nav = navigator as NavigatorHints;
    setCanFill(!!document.fullscreenEnabled);
    import("./productScene")
      .then(({ createProductScene }) => {
        if (gone || !host.current) return;
        scene.current = createProductScene(host.current, {
          reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          allowHd: !nav.connection?.saveData && (nav.deviceMemory ?? 8) >= 4,
          onLost: () => { if (!gone) unavailable.current(); },
          onInteract: () => {
            setHint(false);
            try { localStorage.setItem(HINT_SEEN_KEY, "1"); } catch { /* private mode */ }
          },
        });
        setSceneReady(true);
      })
      .catch(() => { if (!gone) unavailable.current(); });
    return () => {
      gone = true;
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    if (!sceneReady) return;
    let gone = false;
    scene.current
      ?.show(modelUrl)
      .then(() => {
        if (gone) return;
        setShownUrl(modelUrl);
        try { setHint(!localStorage.getItem(HINT_SEEN_KEY)); } catch { setHint(true); }
      })
      .catch(() => { if (!gone) unavailable.current(); });
    return () => { gone = true; };
  }, [sceneReady, modelUrl]);

  const everShown = shownUrl !== null;
  const loading = shownUrl !== modelUrl;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void frame.current?.requestFullscreen();
  };

  const button =
    "flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-forest-900 shadow-soft backdrop-blur-md transition hover:bg-white hover:text-gold-600 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500";

  return (
    <div
      ref={frame}
      role="group"
      aria-label={`3D model of ${productName}`}
      className="absolute inset-0 bg-[radial-gradient(90%_70%_at_50%_42%,#ffffff_0%,#F3F1EC_62%,#E6E1D8_100%)]"
    >
      <div
        ref={host}
        className={`absolute inset-0 transition-opacity duration-700 ${everShown ? "opacity-100" : "opacity-0"}`}
      />

      {posterUrl && (
        <Image
          src={posterUrl}
          alt={productName}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 50vw"
          className={`pointer-events-none object-cover transition-opacity duration-700 ${everShown ? "opacity-0" : "opacity-100"}`}
        />
      )}

      {loading && (
        <div role="status" className="absolute bottom-6 left-6 flex items-center gap-2 rounded-full bg-white/90 px-4 py-2 text-xs font-semibold text-forest-900 shadow-soft backdrop-blur-md">
          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-forest-900/20 border-t-forest-900" />
          Loading 3D
        </div>
      )}

      {!loading && hint && (
        <div className="pointer-events-none absolute bottom-6 left-6 rounded-full bg-forest-900/80 px-4 py-2 text-xs font-medium text-white backdrop-blur-md animate-fade-in-up">
          Drag to turn, use + to zoom
        </div>
      )}

      {everShown && (
        <div className="absolute bottom-5 right-5 z-10 flex flex-col gap-2">
          <button type="button" className={button} aria-label="Zoom in" onClick={() => scene.current?.zoomBy(1.5)}>
            <svg {...iconProps}><path d="M12 5v14M5 12h14" /></svg>
          </button>
          <button type="button" className={button} aria-label="Zoom out" onClick={() => scene.current?.zoomBy(1 / 1.5)}>
            <svg {...iconProps}><path d="M5 12h14" /></svg>
          </button>
          <button type="button" className={button} aria-label="Back to the front view" onClick={() => scene.current?.reset()}>
            <svg {...iconProps}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>
          </button>
          {canFill && (
            <button type="button" className={button} aria-label="Full screen" onClick={toggleFullscreen}>
              <svg {...iconProps}><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></svg>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
