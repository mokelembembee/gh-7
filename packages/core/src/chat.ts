// Row shapes for the SurrealDB-native chat tables (db/schema.surql), as they
// arrive over the JSON WebSocket protocol: record ids are strings ("group:abc",
// "user:xyz") and datetimes are ISO strings. Replaces the Stream type
// augmentation that used to live in src/types/stream.d.ts.

export type MessageKind = "regular" | "system" | "automod";

export type ChatGroup = {
  id: string; // "group:…"
  name: string;
  host: string; // "user:…"
  cook?: unknown; // CookSession (src/lib/cook.ts) — decoded by the cook layer
  created_at: string;
};

export type MemberStatus = "invited" | "joined";

export type ChatMember = {
  id: string; // "member:…" (the edge)
  in: string; // "user:…"
  out: string; // "group:…"
  status: MemberStatus;
  invited_by?: string;
  joined_at?: string;
  last_read_at?: string;
  created_at: string;
};

export type ChatMessage = {
  id: string; // "message:…"
  group: string; // "group:…"
  sender: string; // "user:…"
  kind: MessageKind;
  text: string;
  rich?: unknown;
  attachments: string[];
  quoted?: string; // "message:…"
  pinned: boolean;
  created_at: string;
  edited_at?: string;
  deleted_at?: string;
};

export type ChatReaction = {
  id: string; // "reaction:…" (the edge)
  in: string; // "user:…"
  out: string; // "message:…"
  emoji: string;
  created_at: string;
};

// A record id "group:abc" → its raw id part "abc", for use with
// type::record('group', $id) in queries (the JSON protocol has no record-id
// param type, so filters cast the raw id back to a record).
export function recordId(full: string): string {
  const i = full.indexOf(":");
  return i === -1 ? full : full.slice(i + 1);
}
