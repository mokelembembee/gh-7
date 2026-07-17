import Image from "next/image";
import { Sprout } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * An ingredient's picture, square, with something to show when there isn't one.
 *
 * The fallback is not a nicety: `image` is `option<string>` in the database
 * because the catalog is 84 Indonesian kitchen staples and Wikipedia has no
 * photo of ground coriander worth shipping (scripts/scraper/images.ts). A tile
 * that assumed a src would render a broken-image glyph for those, which reads as
 * a bug rather than as an ingredient nobody has photographed.
 *
 * Not `unoptimized`, unlike the recipe and avatar images next door — those come
 * from remote CDNs that have already sized them. These are ours, under public/,
 * straight off Commons and occasionally 1.9MB, so they go through Next's
 * optimiser and reach a phone as a ~110px tile.
 */
export function IngredientPhoto({
  src,
  alt,
  className,
  sizes = "33vw",
}: {
  src: string | null;
  /** The ingredient's name — empty when a label already sits next to it. */
  alt: string;
  className?: string;
  sizes?: string;
}) {
  return (
    <div
      className={cn(
        "relative aspect-square w-full overflow-hidden rounded-lg bg-muted",
        className,
      )}
    >
      {src ? (
        <Image
          src={src}
          alt={alt}
          fill
          sizes={sizes}
          // Commons photos are framed as photographs, not as tiles: a whole
          // plant, a market stall, a hand holding the thing. Cover crops to the
          // middle, which is where the subject is.
          className="object-cover"
        />
      ) : (
        <div className="grid size-full place-items-center">
          <Sprout aria-hidden className="size-1/3 text-muted-foreground/40" />
        </div>
      )}
    </div>
  );
}
