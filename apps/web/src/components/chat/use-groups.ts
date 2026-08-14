"use client";

import type { ChatGroup } from "@gh7/core/chat";
import { useLiveQuery } from "./surreal-provider";

/**
 * The groups this user belongs to (or has a pending invite to), live.
 *
 * The `group` table's select permission already narrows this to the caller's
 * own groups, so a bare `SELECT * FROM group` is safe — no WHERE needed. We
 * also watch `member` so joining, leaving, or being invited re-reads the list
 * (a membership change is not a change to any `group` row this client can see).
 */
export function useGroups(): ChatGroup[] | null {
  return useLiveQuery<ChatGroup>("SELECT * FROM group ORDER BY created_at DESC", {}, [
    "group",
    "member",
  ]);
}
