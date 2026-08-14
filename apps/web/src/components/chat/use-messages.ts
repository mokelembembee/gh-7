"use client";

import type { ChatMessage } from "@gh7/core/chat";
import { recordId } from "@gh7/core/chat";
import { useLiveQuery } from "./surreal-provider";

/**
 * A group's message timeline, live and oldest-first.
 *
 * `groupId` is a full record id ("group:abc"); the JSON WS protocol has no
 * record-id param type, so the filter casts the raw id back with
 * type::record('group', $gid). Watching `reaction` too means an emoji added or
 * removed re-reads the timeline (reactions render inline with their message).
 */
export function useMessages(groupId: string): ChatMessage[] | null {
  return useLiveQuery<ChatMessage>(
    "SELECT * FROM message WHERE group = type::record('group', $gid) ORDER BY created_at",
    { gid: recordId(groupId) },
    ["message", "reaction"],
  );
}
