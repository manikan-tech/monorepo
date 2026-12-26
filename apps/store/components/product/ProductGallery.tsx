import dynamic from "next/dynamic";
import Image from "next/image";
import { useState } from "react";

const Product3DViewer = dynamic(() => import("./Product3DViewer"), { ssr: false });

export default function ProductGallery({
  imageUrl,
  images = [],
  productName,
  modelUrl = null,
}: {
  imageUrl: string;
  images?: string[];
  productName: string;
  /** The product's own 3D model; it opens first, with the photos beside it. */
  modelUrl?: string | null;
}) {
  const [imageLoaded, setImageLoaded] = useState(false);
  const [no3D, setNo3D] = useState(false);
  const pictures = [...new Set([imageUrl, ...images])].filter(Boolean);
  const [chosen, setChosen] = useState<string | null>(null);
  const has3D = !!modelUrl && !no3D;
  // Another product (a colour swatch was clicked) starts on its own main picture.
  const picked = chosen && pictures.includes(chosen) ? chosen : null;
  const show3D = has3D && !picked;
  const shown = picked ?? imageUrl;

  const tile = (active: boolean) =>
    `relative aspect-[3/4] overflow-hidden rounded-xl bg-[#F3F7F7] ring-2 transition ${
      active ? "ring-gold-500" : "ring-transparent opacity-80 hover:opacity-100"
    }`;

  return (
    <div>
    <div className="relative aspect-[3/4] w-full rounded-3xl overflow-hidden bg-[#F3F7F7] shadow-card">
      {has3D && (
        // Kept while photos are open, so coming back to 3D is instant.
        <div className={show3D ? "absolute inset-0" : "hidden"}>
          <Product3DViewer
            modelUrl={modelUrl}
            posterUrl={imageUrl}
            productName={productName}
            onUnavailable={() => setNo3D(true)}
          />
        </div>
      )}

      {!show3D && shown && (
        <Image
          src={shown}
          alt={productName}
          fill
          sizes="(max-width: 1024px) 100vw, 50vw"
          className={`object-cover animate-slow-zoom transition-opacity duration-700 ${imageLoaded ? "opacity-100" : "opacity-0"}`}
          priority
          onLoad={() => setImageLoaded(true)}
        />
      )}

      {/* Floating Badge */}
      <div className="pointer-events-none absolute top-6 left-6 flex items-center gap-2 px-4 py-2 bg-white/90 backdrop-blur-md rounded-full shadow-soft animate-float z-10">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-gold-500 animate-pulse">
          <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
        </svg>
        <span className="text-xs font-semibold text-forest-900">Try-On Ready</span>
      </div>
    </div>

    {no3D && (
      <p className="mt-3 text-center text-xs text-forest-700/70">
        The 3D view needs graphics acceleration, which is off in this browser. Showing photos instead.
      </p>
    )}

    {pictures.length + (has3D ? 1 : 0) > 1 && (
      <div className="mt-4 grid grid-cols-5 sm:grid-cols-6 gap-2">
        {has3D && (
          <button
            type="button"
            onClick={() => setChosen(null)}
            aria-label="3D model"
            aria-pressed={show3D}
            className={tile(show3D)}
          >
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-forest-900 text-gold-300">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 2 3 7v10l9 5 9-5V7Z" />
                <path d="M3 7l9 5 9-5M12 12v10" />
              </svg>
              <span className="text-xs font-bold">3D</span>
            </span>
          </button>
        )}
        {pictures.map((src, i) => (
          <button
            key={src}
            type="button"
            onClick={() => setChosen(src)}
            aria-label={`Picture ${i + 1} of ${pictures.length}`}
            aria-pressed={!show3D && src === shown}
            className={tile(!show3D && src === shown)}
          >
            <Image src={src} alt="" fill sizes="96px" className="object-cover" />
          </button>
        ))}
      </div>
    )}
    </div>
  );
}
