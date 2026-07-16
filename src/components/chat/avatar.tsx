"use client";

import Image from "next/image";
import { cn } from "@/lib/utils";

// One person's face. Google accounts carry `image` (synced onto the Stream user
// in server/stream.ts); password accounts have none, so they get initials —
// which is also the fallback if the CDN URL ever 404s.
//
// Size is the caller's, via `className`: these are drawn at 24px in the group
// card's member stack and 32px as the header's menu trigger, and the initials
// scale with them (`text-[9px]` / `text-[11px]`).
export function UserAvatar({
  name,
  image,
  className,
}: {
  name: string;
  image?: string;
  className?: string;
}) {
  // Not optional: every password account has no image, so without this branch
  // `next/image` gets src={undefined} and renders a broken <img src="null">.
  if (!image) {
    return (
      <span
        className={cn(
          "grid shrink-0 place-items-center rounded-full bg-primary/10 font-semibold text-primary",
          className,
        )}
      >
        {initials(name)}
      </span>
    );
  }
  return (
    <Image
      src={image}
      alt=""
      // Intrinsic size, not display size — `unoptimized` means next/image never
      // resizes, so these only fix the 1:1 aspect ratio and `className` decides
      // how big it actually draws.
      width={64}
      height={64}
      className={cn("shrink-0 rounded-full object-cover", className)}
      // Google serves these already cropped to size; skipping the optimizer
      // avoids a round trip through our server for a 24px avatar.
      unoptimized
      referrerPolicy="no-referrer"
    />
  );
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return (words[0][0] + (words[1]?.[0] ?? "")).toUpperCase();
}
