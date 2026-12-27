import { useState } from "react";
import { cuisineImage, dishImage } from "../utils/images";

interface Props {
  dishName?: string;
  cuisine?: string;
  src?: string;
  alt: string;
  className?: string;
  aspect?: string;
}

export default function FoodImage({
  dishName,
  cuisine,
  src,
  alt,
  className = "",
  aspect = "aspect-[4/3]",
}: Props) {
  const [failed, setFailed] = useState(false);
  const resolved = src ?? (dishName ? dishImage(dishName, cuisine) : cuisineImage(cuisine));

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-cream-deep text-ink-soft ${aspect} ${className}`}
        role="img"
        aria-label={alt}
      >
        <svg viewBox="0 0 32 32" className="size-7 opacity-60" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M5 18h22a11 11 0 0 1-22 0Z" />
          <path d="M9 24h14M16 14V8M16 11c2-2 4-2.5 5-1.5" strokeLinecap="round" />
        </svg>
        <span className="mt-1 text-[11px] font-medium">{cuisine ?? "Dish photo"}</span>
      </div>
    );
  }

  return (
    <div className={`overflow-hidden bg-cream-deep ${aspect} ${className}`}>
      <img
        src={resolved}
        alt={alt}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
      />
    </div>
  );
}
