// A thin SurrealDB WebSocket RPC client (JSON subprotocol) for the browser.
//
// Why not the `surrealdb` SDK: its `.live()` does not deliver notifications
// against a SurrealDB 3.x server (verified in Phase 0 — the server emits them
// correctly on the wire, the 2.0.x SDK's dispatcher drops the new frame shape).
// Since live queries are the whole point of the browser connection, we speak
// the RPC protocol directly; queries and auth ride the same socket, so the
// client bundle needs no SDK at all.
//
// Security model: this connects as the signed-in user (a record-access session
// token from /api/chat/realtime), so every read and live subscription is
// filtered by the same table/field permissions as the rest of the app. All
// WRITES go through the Elysia API, never this client.

export type LiveAction = "CREATE" | "UPDATE" | "DELETE" | "KILLED";
export type LiveHandler = (action: LiveAction, result: unknown, recordId: string) => void;
export type ConnStatus = "connecting" | "ready" | "closed";

export type SurrealConfig = {
  url: string;
  namespace: string;
  database: string;
  token: string;
};

type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
type Sub = { table: string; handler: LiveHandler };

export class SurrealLive {
  #cfg: SurrealConfig;
  #ws: WebSocket | null = null;
  #seq = 0;
  #pending = new Map<string, Pending>();
  #handlers = new Map<string, LiveHandler>(); // current liveUuid -> handler
  #subs = new Map<string, Sub>(); // stable across reconnects, keyed by current liveUuid
  #ready: Promise<void> | null = null;
  #closed = false;
  onStatus?: (s: ConnStatus) => void;

  constructor(cfg: SurrealConfig) {
    this.#cfg = cfg;
  }

  connect(): Promise<void> {
    this.#ready ??= this.#open();
    return this.#ready;
  }

  #open(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.onStatus?.("connecting");
      const ws = new WebSocket(this.#cfg.url, ["json"]);
      this.#ws = ws;
      ws.addEventListener("message", (ev) => this.#onMessage(ev));
      ws.addEventListener("close", () => this.#onClose());
      ws.addEventListener("error", () => {}); // surfaced via "close"
      ws.addEventListener("open", async () => {
        try {
          await this.#rpc("use", [this.#cfg.namespace, this.#cfg.database]);
          await this.#rpc("authenticate", [this.#cfg.token]);
          // Re-establish any live subscriptions after a reconnect.
          for (const [oldUuid, sub] of [...this.#subs]) {
            this.#subs.delete(oldUuid);
            this.#handlers.delete(oldUuid);
            const uuid = String(await this.#rpc("live", [sub.table]));
            this.#handlers.set(uuid, sub.handler);
            this.#subs.set(uuid, sub);
          }
          this.onStatus?.("ready");
          resolve();
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  #rpc(method: string, params: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const ws = this.#ws;
      if (!ws || ws.readyState !== ws.OPEN) return reject(new Error("socket not open"));
      const id = String(++this.#seq);
      this.#pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  }

  #onMessage(ev: MessageEvent) {
    let m: { id?: string; result?: unknown; error?: { message?: string } };
    try {
      m = JSON.parse(ev.data as string);
    } catch {
      return;
    }
    // RPC reply: matches a pending request id.
    if (m.id != null && this.#pending.has(m.id)) {
      const p = this.#pending.get(m.id)!;
      this.#pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message ?? "RPC error"));
      else p.resolve(m.result);
      return;
    }
    // Live notification: { result: { action, id: <liveUuid>, record, result } }.
    const n = m.result as
      | { action?: LiveAction; id?: string; record?: string; result?: unknown }
      | undefined;
    if (n && typeof n === "object" && n.action && n.id != null) {
      this.#handlers.get(String(n.id))?.(n.action, n.result, String(n.record ?? ""));
    }
  }

  #onClose() {
    for (const p of this.#pending.values()) p.reject(new Error("connection closed"));
    this.#pending.clear();
    this.#handlers.clear(); // #subs kept, re-subscribed on reconnect
    this.onStatus?.("closed");
    if (this.#closed) return;
    this.#ready = null;
    // Simple fixed backoff; the subscription set is replayed on reconnect.
    setTimeout(() => {
      if (!this.#closed) this.connect().catch(() => {});
    }, 1000);
  }

  /** Runs a query; returns the LAST statement's result (throws on any error status). */
  async query<T = unknown>(sql: string, vars?: Record<string, unknown>): Promise<T> {
    await this.connect();
    const res = (await this.#rpc("query", [sql, vars ?? {}])) as {
      status: string;
      result: unknown;
    }[];
    let out: unknown = null;
    for (const r of res) {
      if (r.status !== "OK") throw new Error(String(r.result));
      out = r.result;
    }
    return out as T;
  }

  /** Subscribes to a table's changes (permission-filtered). Returns an unsubscribe fn. */
  async live(table: string, handler: LiveHandler): Promise<() => void> {
    await this.connect();
    const uuid = String(await this.#rpc("live", [table]));
    this.#handlers.set(uuid, handler);
    this.#subs.set(uuid, { table, handler });
    return () => {
      // Look up the current uuid for this sub (it changes across reconnects).
      for (const [u, s] of this.#subs) {
        if (s.handler === handler && s.table === table) {
          this.#subs.delete(u);
          this.#handlers.delete(u);
          this.#rpc("kill", [u]).catch(() => {});
          break;
        }
      }
    };
  }

  close() {
    this.#closed = true;
    this.#ws?.close();
  }
}
