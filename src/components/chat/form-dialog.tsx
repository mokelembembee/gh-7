"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

const fieldClasses =
  "w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

// One-field modal form used for create-group / announce. Submits via
// `onSubmit`; a thrown error stays in the dialog, success closes it.
// Positioned `absolute`, not `fixed`: the app lives inside the phone frame in
// the root layout, and a fixed overlay would spill across the whole desktop
// viewport instead of dimming just the phone.
export function FormDialog({
  title,
  description,
  label,
  placeholder,
  submitLabel,
  multiline = false,
  onSubmit,
  onClose,
}: {
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  submitLabel: string;
  multiline?: boolean;
  onSubmit: (value: string) => Promise<void>;
  onClose: () => void;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="absolute inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-4"
      onMouseDown={onClose}
    >
      <form
        className="w-full space-y-4 rounded-2xl border border-border bg-background p-5 shadow-xl"
        onMouseDown={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{title}</h2>
          {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
        </div>

        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{label}</span>
          {multiline ? (
            <textarea
              autoFocus
              rows={3}
              className={fieldClasses}
              placeholder={placeholder}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          ) : (
            <input
              autoFocus
              className={fieldClasses}
              placeholder={placeholder}
              value={value}
              onChange={(event) => setValue(event.target.value)}
            />
          )}
        </label>

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || value.trim().length === 0}>
            {busy ? "Working…" : submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
