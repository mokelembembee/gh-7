"use client";

import { useEffect, useMemo, useState } from "react";
import {
  humanizeIngredientId,
  readSession,
  type CatalogIngredient,
  type CookSession,
} from "@gh7/core/cook";
import { apiFetch } from "@/lib/api";
import { recordId } from "@gh7/core/chat";
import { useLiveQuery } from "./surreal-provider";

/**
 * The group's cooking session, live.
 *
 * The session rides on `group.cook` (written server-side via Myster,
 * src/server/chat/cook.ts), so a live query on the group row is the whole
 * subscription — the SurrealDB analogue of the old `channel.updated` store.
 * `readSession` normalises and caches by reference, so the snapshot is stable.
 */
export function useCook(groupId: string): CookSession {
  const rows = useLiveQuery<{ cook?: CookSession }>(
    "SELECT cook FROM group WHERE id = type::record('group', $gid)",
    { gid: recordId(groupId) },
    ["group"],
  );
  return useMemo(() => readSession({ cook: rows?.[0]?.cook }), [rows]);
}

export type Member = { id: string; name: string; image?: string; status: "invited" | "joined" };

/** The group's members (joined + invited), live. */
export function useMembers(groupId: string): Member[] {
  const rows = useLiveQuery<{
    in: string;
    status: "invited" | "joined";
    name?: string;
    image?: string;
  }>(
    "SELECT in, status, in.name AS name, in.image AS image FROM member WHERE out = type::record('group', $gid)",
    { gid: recordId(groupId) },
    ["member"],
  );
  return useMemo(
    () =>
      (rows ?? []).map((r) => ({
        id: r.in,
        name: r.name ?? "Member",
        image: r.image,
        status: r.status,
      })),
    [rows],
  );
}

// ---------------------------------------------------------------------------
// reference data (unchanged — plain apiFetch, backend-agnostic)
// ---------------------------------------------------------------------------

let pending: Promise<Map<string, CatalogIngredient>> | null = null;

function loadCatalog(): Promise<Map<string, CatalogIngredient>> {
  pending ??= apiFetch<{ ingredients: CatalogIngredient[] }>("/api/cook/ingredients")
    .then((data) => new Map(data.ingredients.map((item) => [item.id, item])))
    .catch((err) => {
      pending = null;
      throw err;
    });
  return pending;
}

/** Null until it lands. Callers name ids through `nameOf`, which copes. */
export function useIngredientCatalog(): Map<string, CatalogIngredient> | null {
  const [catalog, setCatalog] = useState<Map<string, CatalogIngredient> | null>(null);
  useEffect(() => {
    let cancelled = false;
    loadCatalog()
      .then((loaded) => !cancelled && setCatalog(loaded))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return catalog;
}

/** The caller's own kitchen (Items tab), used only to seed the fridge picker. */
export function useMyKitchen(): string[] | null {
  const [kitchen, setKitchen] = useState<string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ pantry: { ingredient: string }[] }>("/api/me/pantry")
      .then((data) => !cancelled && setKitchen(data.pantry.map((item) => item.ingredient)))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return kitchen;
}

export function nameOf(catalog: Map<string, CatalogIngredient> | null, id: string): string {
  return catalog?.get(id)?.name ?? humanizeIngredientId(id);
}
