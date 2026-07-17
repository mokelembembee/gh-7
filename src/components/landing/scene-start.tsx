import Link from "next/link";
import { ArrowRight, ChefHat } from "lucide-react";
import { NAV_FORWARD } from "@/components/route-swap";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Both doors lead to /login: the form there already carries its own sign-in /
// sign-up toggle, so the landing doesn't need to pick one for the visitor.
export function StartScene() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-7 px-6 text-center">
      <div className="grid size-20 place-items-center rounded-3xl bg-amber-500 text-white shadow-lg shadow-amber-500/25">
        <ChefHat className="size-10" aria-hidden />
      </div>

      <div className="space-y-2">
        <h2 className="text-2xl leading-tight font-semibold tracking-tight text-zinc-900">
          Ready when you are.
        </h2>
        <p className="text-sm leading-relaxed text-balance text-zinc-500">
          Make a group, pool what&rsquo;s left in your fridges, and cook together.
        </p>
      </div>

      <div className="w-full space-y-3">
        <Link
          href="/login"
          transitionTypes={NAV_FORWARD}
          className={cn(
            buttonVariants({ size: "lg" }),
            "h-12 w-full gap-2 rounded-xl bg-amber-500 text-base text-white hover:bg-amber-600",
          )}
        >
          Start cooking
          <ArrowRight className="size-4" aria-hidden />
        </Link>
        <p className="text-xs text-zinc-400">Sign in with a username or your Google account.</p>
      </div>
    </div>
  );
}
