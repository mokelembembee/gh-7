"use client";

import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { ChefHat, Store } from "lucide-react";
import { NAV_FORWARD } from "@/components/route-swap";
import { Button } from "@/components/ui/button";
import { API_BASE, apiFetch, postJson } from "@/lib/api";
import type { SessionUser, UserRole } from "@gh7/core/types";

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,32}$/;

const ROLE_OPTIONS: { value: UserRole; label: string; hint: string; Icon: typeof ChefHat }[] = [
  { value: "client", label: "Client", hint: "Cook, and buy what a shop has spare.", Icon: ChefHat },
  { value: "tenant", label: "Vendor", hint: "Open a shop and sell your stock.", Icon: Store },
];

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: "Google sign-in is not configured on this server.",
  invalid_oauth_state: "The Google sign-in attempt expired — please try again.",
  oauth_failed: "Google sign-in failed — please try again.",
  access_denied: "Google sign-in was cancelled.",
};

export function LoginForm({
  googleEnabled,
  authError,
  next = null,
}: {
  googleEnabled: boolean;
  authError: string | null;
  /**
   * Where to land after signing in — an invite link sends people back to it.
   * Null means nobody asked, so the role decides (see `landing`).
   */
  next?: string | null;
}) {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // Sign-up only: signing in reads the role off the existing account.
  const [role, setRole] = useState<UserRole>("client");
  const [error, setError] = useState<string | null>(
    authError ? (AUTH_ERROR_MESSAGES[authError] ?? "Sign-in failed — please try again.") : null,
  );
  const [busy, setBusy] = useState(false);

  /**
   * Where this person belongs.
   *
   * An explicit `next` always wins — someone who followed an invite link asked
   * to go there, and their role has nothing to say about it. Only an unprompted
   * sign-in falls through to the role, and then a tenant belongs in their shop:
   * nothing in the app links to /vendor, so landing them on /chat leaves them
   * with no way to reach it but typing the URL.
   */
  const landing = useCallback(
    (user: SessionUser) => next ?? (user.role === "tenant" ? "/vendor" : "/chat"),
    [next],
  );

  // Already signed in (e.g. back button)? Skip straight through.
  //
  // Untagged, so it cuts: this fires before the screen has been read, and
  // sliding it would animate a form the person never chose to look at.
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ user: SessionUser }>("/api/auth/me")
      .then((data) => {
        if (!cancelled) navigate({ to: landing(data.user) as "/chat", replace: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [navigate, landing]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!USERNAME_PATTERN.test(username)) {
      setError("Usernames are 3–32 characters: letters, numbers, underscores.");
      return;
    }
    if (password.length < 8) {
      setError("Passwords are at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { user } = await postJson<{ user: SessionUser }>(`/api/auth/${mode}`, {
        username,
        password,
        // The sign-in route takes credentials only, and a role would say
        // nothing there anyway.
        ...(mode === "signup" ? { role } : {}),
      });
      navigate({ to: landing(user) as "/chat", replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <main className="grid h-full place-items-center overflow-y-auto bg-muted/30 p-4">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border border-border bg-background p-5 shadow-sm">
        <header className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Mystereat</h1>
          <p className="text-sm text-muted-foreground">
            Start cooking in next single step. Sign in or create an account to get started.
          </p>
        </header>

        <form className="space-y-4" onSubmit={submit}>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Username</span>
            <input
              className={fieldClasses}
              autoComplete="username"
              placeholder="your_username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Password</span>
            <input
              className={fieldClasses}
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              placeholder="at least 8 characters"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>

          {mode === "signup" ? (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">I am a</legend>
              <div className="grid grid-cols-2 gap-2 pt-1.5">
                {ROLE_OPTIONS.map(({ value, label, hint, Icon }) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer flex-col gap-1 rounded-lg border p-3 transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${
                      role === value
                        ? "border-ring bg-accent"
                        : "border-input hover:border-ring/40 hover:bg-accent/40"
                    }`}
                  >
                    {/* A real radio, so arrow keys move between the two and the
                        focus ring above has something to react to. */}
                    <input
                      type="radio"
                      name="role"
                      className="sr-only"
                      value={value}
                      checked={role === value}
                      onChange={() => setRole(value)}
                    />
                    <Icon className="size-4 text-muted-foreground" aria-hidden />
                    <span className="text-sm font-medium">{label}</span>
                    <span className="text-xs leading-snug text-muted-foreground">{hint}</span>
                  </label>
                ))}
              </div>
              {/* Worth saying out loud: `role` is FOR update NONE in the schema,
                  and the vendor side offers no upgrade — a wrong pick here costs
                  a second account. */}
              <p className="text-xs text-muted-foreground">
                This is fixed once the account exists — it cannot be changed later.
              </p>
            </fieldset>
          ) : null}

          {error ? <p className="text-sm text-destructive">{error}</p> : null}

          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? "One moment…" : mode === "signin" ? "Sign in" : "Create account"}
          </Button>
        </form>

        {googleEnabled ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <Button
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() => {
                // Sign-up hands the picked role to the callback, which can only
                // spend it on a brand-new account; signing in sends none, so a
                // returning account keeps whatever role it already has.
                // Full-page navigation to the API's own origin (no proxy): the
                // OAuth dance sets its state cookies on the API host, so it has
                // to start there too.
                window.location.href =
                  mode === "signup"
                    ? `${API_BASE}/api/auth/google?role=${role}`
                    : `${API_BASE}/api/auth/google`;
              }}
            >
              Continue with Google
            </Button>
          </div>
        ) : null}

        <p className="text-center text-sm text-muted-foreground">
          {mode === "signin" ? "No account yet?" : "Already have an account?"}{" "}
          <button
            type="button"
            className="font-medium text-foreground underline-offset-4 hover:underline"
            onClick={() => {
              setMode((current) => (current === "signin" ? "signup" : "signin"));
              setError(null);
            }}
          >
            {mode === "signin" ? "Create one" : "Sign in"}
          </button>
        </p>
      </div>
    </main>
  );
}
