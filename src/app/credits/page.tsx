import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import images from "../../../db/data/images.json";

export const metadata: Metadata = { title: "Photo credits - MasAsk" };

type Credit = {
  id: string;
  name_en: string;
  file: string;
  artist: string;
  license: string;
  license_url: string | null;
  description_url: string;
};

/**
 * Who took the ingredient photos.
 *
 * This page is not a courtesy — it is the licence. The pictures come off
 * Wikimedia Commons (scripts/scraper/images.ts) and most are CC-BY-SA, under
 * which showing the photo without naming the author is simply infringement. The
 * credit is generated from the same manifest that named the files, so a photo
 * cannot enter the app without arriving here too.
 *
 * A server component reading db/data/images.json directly: the list is static,
 * it ships at build time, and it needs no session — this is the one screen in
 * the app that a logged-out visitor can read, because a licence you have to log
 * in to see is not one you have honoured.
 */
export default function CreditsPage() {
  const credits = images.images as Credit[];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <Link href="/chat" aria-label="Back" className="rounded-md p-1">
          <ChevronLeft className="size-5" />
        </Link>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">Photo credits</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {credits.length} ingredient photos from Wikimedia Commons
          </p>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <p className="pb-3 text-[11px] leading-relaxed text-muted-foreground">
          Each photo below belongs to its author and is used under the licence named beside it.
          Follow a link for the original file and its full terms.
        </p>

        <ul className="space-y-2">
          {credits.map((credit) => (
            <li key={credit.id} className="flex items-center gap-2.5">
              <Image
                src={credit.file}
                alt=""
                width={40}
                height={40}
                className="size-10 shrink-0 rounded-md object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{credit.name_en}</p>
                <p className="truncate text-[11px] text-muted-foreground">{credit.artist}</p>
              </div>
              <a
                href={credit.license_url ?? credit.description_url}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 text-[10px] text-primary hover:underline"
              >
                {credit.license}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
