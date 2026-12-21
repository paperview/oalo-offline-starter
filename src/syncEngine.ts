import {
  MerkleComputer,
  SynclibOperation,
  type Change,
  type SynclibDatabase,
} from '@synclib-io/core';
import {
  ChannelRole,
  ConnectionState,
  SyncClient,
  type MerkleVerificationEvent,
} from '@synclib-io/sync';
import { openLocalDatabase } from './storage';

export type TransportMode = 'ws' | 'http_fallback' | 'offline';

export interface SandboxNote {
  id: string;
  title: string;
  done: boolean;
  room_id: string;
  author_device: string;
  created_ms: number;
  last_modified_ms: number;
  seqnum: number | null;
}

export interface MerkleStatus {
  state: 'idle' | 'verifying' | 'verified' | 'repaired' | 'error';
  table: string;
  clientHash: string | null;
  serverHash: string | null;
  rowCount: number;
  checkedAt: string | null;
  detail: string;
}

export interface SyncLogEntry {
  id: string;
  at: string;
  kind: 'sqlite' | 'ws' | 'http' | 'merkle' | 'scope' | 'error';
  message: string;
}

export interface SandboxSession {
  room_id: string;
  scope_id: string;
  token: string;
  client_id: string;
  expires_in: number;
  retention_hours: number;
}

const DEFAULT_OALO_URL = (
  process.env.EXPO_PUBLIC_OALO_URL || 'https://pape-phil.oalo.ai'
).replace(/\/+$/, '');

export function getServerBaseUrl(): string {
  return DEFAULT_OALO_URL;
}

function getWsUrl(): string {
  return `${DEFAULT_OALO_URL.replace(/^http/, 'ws')}/socket`;
}

function loadOptionalNativeBackgroundPush(): any {
  try {
    // Look up the native SynclibBackground module registered by @synclib-io/expo-background
    // via expo-modules-core (always present in Expo). Returns null cleanly in Web and Expo Go.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { requireOptionalNativeModule } = require('expo-modules-core');
    const nativeMod = requireOptionalNativeModule?.('SynclibBackground');
    if (!nativeMod) return null;
    return {
      isSupported: true,
      scheduleBackgroundPush: (job: any) =>
        typeof nativeMod.scheduleBackgroundPushJson === 'function'
          ? nativeMod.scheduleBackgroundPushJson(JSON.stringify(job))
          : nativeMod.scheduleBackgroundPush(job),
      cancelBackgroundPush: () => nativeMod.cancelBackgroundPush(),
      consumeBackgroundAcks: async () => {
        const raw = await nativeMod.consumeBackgroundAcks();
        if (!raw) return null;
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
      },
      getBackgroundPushStatus: () => nativeMod.getBackgroundPushStatus(),
    };
  } catch {
    return null;
  }
}

function nowTime(): string {
  return new Date().toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function randomId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function getDeviceTag(): string {
  if (typeof window !== 'undefined' && window.localStorage) {
    const saved = window.localStorage.getItem('oalo_demo_device');
    if (saved) return saved;
    const tag = `web-${Math.random().toString(36).slice(2, 6)}`;
    window.localStorage.setItem('oalo_demo_device', tag);
    return tag;
  }
  return `mobile-${Math.random().toString(36).slice(2, 6)}`;
}

function cacheKey(roomId: string): string {
  return `oalo_sandbox_session_${roomId}`;
}

function loadCachedSession(roomId: string): SandboxSession | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(cacheKey(roomId));
    if (!raw) return null;
    return JSON.parse(raw) as SandboxSession;
  } catch {
    return null;
  }
}

function saveCachedSession(session: SandboxSession): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(cacheKey(session.room_id), JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function ensureLocalSchema(db: SynclibDatabase): void {
  for (const table of ['sandbox_notes', 'sandbox_status']) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ${table} (
        id TEXT PRIMARY KEY,
        document BLOB,
        owner_id TEXT,
        availability TEXT DEFAULT 'free',
        product_id TEXT,
        locale TEXT,
        last_modified_ms INTEGER,
        seqnum INTEGER,
        deleted_at INTEGER,
        row_hash TEXT
      )
    `);
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_seqnum ON ${table}(seqnum)`);
  }
}

function decodeDocument(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (raw instanceof Uint8Array) {
    try {
      return JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return {};
    }
  }
  if (typeof raw === 'object') return raw as Record<string, any>;
  return {};
}

export function readLocalNotes(db: SynclibDatabase, roomId: string): SandboxNote[] {
  const rows = db.read(
    `SELECT id, document, last_modified_ms, seqnum, deleted_at
     FROM sandbox_notes
     WHERE deleted_at IS NULL
     ORDER BY last_modified_ms DESC`
  ) as Array<Record<string, any>>;

  const notes: SandboxNote[] = [];
  for (const row of rows) {
    const doc = decodeDocument(row.document);
    if (doc.room_id && doc.room_id !== roomId) continue;
    notes.push({
      id: String(row.id),
      title: String(doc.title ?? ''),
      done: Boolean(doc.done),
      room_id: String(doc.room_id ?? roomId),
      author_device: String(doc.author_device ?? 'local'),
      created_ms: Number(doc.created_ms ?? row.last_modified_ms ?? Date.now()),
      last_modified_ms: Number(row.last_modified_ms ?? Date.now()),
      seqnum: row.seqnum != null ? Number(row.seqnum) : null,
    });
  }
  notes.sort((a, b) => b.created_ms - a.created_ms || a.id.localeCompare(b.id));
  return notes;
}

export interface EngineCallbacks {
  onNotesChanged: (notes: SandboxNote[]) => void;
  onOutboxChanged: (changes: Change[]) => void;
  onConnectionChanged: (state: ConnectionState) => void;
  onMerkleChanged: (status: MerkleStatus) => void;
  onLog: (entry: SyncLogEntry) => void;
}

export class OfflineSyncEngine {
  public db!: SynclibDatabase;
  public client: SyncClient | null = null;
  public session: SandboxSession | null = null;
  public roomId: string;
  public mode: TransportMode = 'ws';
  public deviceTag: string;

  private callbacks: EngineCallbacks;
  private httpPollTimer: ReturnType<typeof setInterval> | null = null;
  private flushInFlight = false;
  private unsubs: Array<() => void> = [];

  constructor(roomId: string, callbacks: EngineCallbacks) {
    this.roomId = roomId;
    this.callbacks = callbacks;
    this.deviceTag = getDeviceTag();
  }

  private log(kind: SyncLogEntry['kind'], message: string) {
    this.callbacks.onLog({
      id: randomId('log'),
      at: nowTime(),
      kind,
      message,
    });
  }

  private emitLocalState() {
    if (!this.db) return;
    this.callbacks.onNotesChanged(readLocalNotes(this.db, this.roomId));
    this.callbacks.onOutboxChanged(this.db.getPendingChanges(50));
  }

  async init(): Promise<SandboxSession | null> {
    const dbName = `oalo_offline_demo_${this.roomId}`;
    this.db = await openLocalDatabase(dbName);
    ensureLocalSchema(this.db);
    this.log('sqlite', `Opened local SQLite (${dbName})`);
    this.emitLocalState();

    // Acquire (or reuse cached) ephemeral 24h scoped room token
    this.session = await this.acquireSession(this.roomId);
    if (!this.session) {
      this.mode = 'offline';
      this.callbacks.onConnectionChanged(ConnectionState.DISCONNECTED);
      this.log('error', 'Server unreachable — running 100% offline on local SQLite');
      return null;
    }

    this.log('scope', `Active scope bound to ${this.session.scope_id} (strictly isolated)`);
    await this.createClient(this.session);

    if (this.mode === 'ws') {
      await this.connectWebSocket();
    } else if (this.mode === 'http_fallback') {
      await this.runHttpFallbackSync('initial');
    }

    return this.session;
  }

  private async acquireSession(roomId: string): Promise<SandboxSession | null> {
    try {
      const resp = await fetch(`${DEFAULT_OALO_URL}/api/sync/sandbox/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ room_id: roomId }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as SandboxSession;
      saveCachedSession(data);
      return data;
    } catch {
      return loadCachedSession(roomId);
    }
  }

  private async createClient(session: SandboxSession): Promise<void> {
    this.clearSubscriptions();
    const client = new SyncClient({
      db: this.db,
      serverUrl: getWsUrl(),
      clientId: session.client_id,
      channels: [
        {
          topic: `sync:scope:${session.scope_id}`,
          role: ChannelRole.BIDIRECTIONAL,
          tables: [{ name: 'sandbox_notes' }],
          activeScopes: [session.scope_id],
          params: { env: 'dev', token: session.token },
        } as any,
        {
          topic: 'sync:app:sandbox_merkle',
          role: ChannelRole.PULL,
          tables: [{ name: 'sandbox_status' }],
          params: { env: 'dev', token: session.token },
        },
      ],
      pushBatchSize: 25,
    });

    await client.initialize();
    this.client = client;
    this.prepareHttpFallback(session);

    this.unsubs.push(
      client.onStateChange((state) => {
        if (this.mode === 'ws') {
          this.callbacks.onConnectionChanged(state);
        }
        if (state === ConnectionState.CONNECTED) {
          this.log('ws', 'WebSocket connected (Phoenix Channel)');
        } else if (state === ConnectionState.RECONNECTING) {
          this.log('ws', 'WebSocket stalled/reconnecting — HTTP fallback ready');
        } else if (state === ConnectionState.DISCONNECTED) {
          this.log('ws', 'WebSocket disconnected');
        }
      })
    );

    this.unsubs.push(
      client.onSyncComplete((ev) => {
        this.emitLocalState();
        const tables = Array.from(
          new Set([
            ...Object.keys(ev.pushStats || {}),
            ...Object.keys(ev.pullStats || {}),
            ...Object.keys(ev.tableSeqnums || {}),
          ])
        );
        const target =
          tables.length > 0
            ? tables
                .map((t) =>
                  t === 'sandbox_notes'
                    ? `sandbox_notes (room:${this.roomId})`
                    : t === 'sandbox_status'
                      ? 'sandbox_status (merkle)'
                      : t
                )
                .join(', ')
            : 'channels';
        this.log(
          'ws',
          `Synced ${target}: pushed ${ev.totalChangesSucceeded}/${ev.totalChangesPushed}, pulled ${ev.totalRowsPulled}`
        );
      })
    );

    this.unsubs.push(
      client.onRemoteChange((change) => {
        this.emitLocalState();
        this.log('ws', `Live broadcast: ${change.operation.toUpperCase()} ${change.table}:${change.row_id.slice(0, 10)}`);
      })
    );

    this.unsubs.push(
      client.onMerkleVerification((ev: MerkleVerificationEvent) => {
        void this.refreshMerkleBadgeFromEvent(ev);
      })
    );
  }

  private prepareHttpFallback(session: SandboxSession) {
    if (!this.client) return;
    this.client.setToken(session.token);
    (this.client as any).connectExtra = { env: 'dev' };
  }

  private async connectWebSocket() {
    if (!this.client || !this.session) return;
    try {
      await this.client.connect(this.session.token, { env: 'dev' });
      this.callbacks.onConnectionChanged(ConnectionState.CONNECTED);
      await this.client.syncUnified();
      this.emitLocalState();
      await this.verifyMerkleNow();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('error', `WebSocket failed (${msg}) — falling back to HTTP sync`);
      await this.runHttpFallbackSync('ws-fallback');
    }
  }

  async setTransportMode(next: TransportMode): Promise<void> {
    this.mode = next;
    this.stopHttpPolling();

    if (next === 'offline') {
      if (this.client) await this.client.disconnect();
      this.callbacks.onConnectionChanged(ConnectionState.DISCONNECTED);
      this.log('sqlite', 'Offline mode ON — writes stay in local SQLite outbox queue');
      return;
    }

    if (!this.session) {
      this.session = await this.acquireSession(this.roomId);
      if (this.session) await this.createClient(this.session);
    }

    if (next === 'http_fallback') {
      if (this.client) await this.client.disconnect();
      this.callbacks.onConnectionChanged(ConnectionState.CONNECTED);
      this.log('http', 'WebSocket blocked — switched to HTTP fallback (/api/sync/member/*)');
      await this.runHttpFallbackSync('mode-switch');
      this.httpPollTimer = setInterval(() => {
        void this.runHttpFallbackSync('poll');
      }, 4000);
      return;
    }

    // Back to full WebSocket mode
    this.log('ws', 'Reconnecting WebSocket Phoenix Channel…');
    await this.connectWebSocket();
  }

  async addNote(title: string): Promise<void> {
    const clean = title.trim();
    if (!clean || !this.db) return;
    const t0 = performance.now();
    const id = randomId('note');
    const now = Date.now();
    const scopeId = `room:${this.roomId}`;

    const doc = {
      title: clean,
      body: '',
      done: false,
      room_id: this.roomId,
      author_device: this.deviceTag,
      created_ms: now,
      scope_ids: [scopeId],
    };

    const docJson = JSON.stringify(doc);
    await this.db.write({
      tableName: 'sandbox_notes',
      rowId: id,
      operation: SynclibOperation.INSERT,
      sql: `INSERT OR REPLACE INTO sandbox_notes (id, document, owner_id, last_modified_ms, seqnum, deleted_at)
            VALUES (?, ?, ?, ?, NULL, NULL)`,
      params: [id, docJson, `sandbox:${this.roomId}`, now],
      data: JSON.stringify({
        document: doc,
        scope_ids: [scopeId],
        last_modified_ms: now,
      }),
    });

    const elapsed = (performance.now() - t0).toFixed(1);
    this.emitLocalState();
    this.log('sqlite', `INSERT "${clean}" (${elapsed}ms local SQLite)`);
    await this.triggerPushIfOnline();
  }

  async toggleNote(note: SandboxNote): Promise<void> {
    if (!this.db) return;
    const t0 = performance.now();
    const now = Date.now();
    const scopeId = `room:${this.roomId}`;

    const doc = {
      title: note.title,
      body: '',
      done: !note.done,
      room_id: this.roomId,
      author_device: this.deviceTag,
      created_ms: note.created_ms,
      scope_ids: [scopeId],
    };

    const docJson = JSON.stringify(doc);
    await this.db.write({
      tableName: 'sandbox_notes',
      rowId: note.id,
      operation: SynclibOperation.UPDATE,
      sql: `UPDATE sandbox_notes SET document = ?, last_modified_ms = ? WHERE id = ?`,
      params: [docJson, now, note.id],
      data: JSON.stringify({
        document: doc,
        scope_ids: [scopeId],
        last_modified_ms: now,
      }),
    });

    const elapsed = (performance.now() - t0).toFixed(1);
    this.emitLocalState();
    this.log('sqlite', `UPDATE "${note.title}" done=${!note.done} (${elapsed}ms local)`);
    await this.triggerPushIfOnline();
  }

  async deleteNote(note: SandboxNote): Promise<void> {
    if (!this.db) return;
    const now = Date.now();
    await this.db.write({
      tableName: 'sandbox_notes',
      rowId: note.id,
      operation: SynclibOperation.DELETE,
      sql: `UPDATE sandbox_notes SET deleted_at = ?, last_modified_ms = ? WHERE id = ?`,
      params: [now, now, note.id],
      data: JSON.stringify({
        scope_ids: [`room:${this.roomId}`],
        last_modified_ms: now,
      }),
    });

    this.emitLocalState();
    this.log('sqlite', `DELETE "${note.title}" queued in outbox`);
    await this.triggerPushIfOnline();
  }

  private async triggerPushIfOnline(): Promise<void> {
    if (this.mode === 'offline') {
      await this.onAppBackground();
      return;
    }
    // Even if user turned on Airplane Mode without toggling "Go Offline",
    // eagerly arm native OS background push whenever the WebSocket isn't live.
    const wsConnected = this.client?.connectionState === ConnectionState.CONNECTED;
    if (!wsConnected) {
      await this.onAppBackground();
    }
    if (this.mode === 'http_fallback') {
      await this.runHttpFallbackSync('write');
      return;
    }
    if (this.client) {
      try {
        await this.client.syncUnified();
        this.emitLocalState();
        // If foreground push succeeded and outbox is now empty, disarm OS job.
        if (this.db && this.db.getPendingChanges(1).length === 0) {
          const bg = loadOptionalNativeBackgroundPush();
          if (bg) await bg.cancelBackgroundPush().catch(() => {});
        }
      } catch {
        // WS may be throttled/dropped — automatically degrade to HTTP fallback!
        this.log('http', 'WS push stalled — draining outbox over HTTP fallback');
        await this.runHttpFallbackSync('auto-degrade');
        if (this.db && this.db.getPendingChanges(1).length > 0) {
          await this.onAppBackground();
        }
      }
    }
  }

  async syncNow(options?: { verifyMerkle?: boolean }): Promise<void> {
    if (this.mode === 'offline') {
      this.log('sqlite', 'Still offline — queued items stay safe in SQLite');
      return;
    }
    if (this.mode === 'http_fallback') {
      await this.runHttpFallbackSync('manual');
    } else if (this.client) {
      try {
        await this.client.syncUnified();
        this.emitLocalState();
      } catch {
        await this.runHttpFallbackSync('manual-fallback');
      }
    }
    if (options?.verifyMerkle !== false) {
      await this.verifyMerkleNow();
    }
  }

  /** Arm native iOS/Android zero-VM background outbox pusher when app backgrounds. */
  async onAppBackground(): Promise<boolean> {
    try {
      const bg = loadOptionalNativeBackgroundPush();
      if (!bg || !this.db || !this.session) return false;
      const pending = this.db.getPendingChanges(50);
      const notesChanges = pending.filter((c) => c.tableName === 'sandbox_notes');
      if (notesChanges.length === 0) {
        await bg.cancelBackgroundPush();
        return false;
      }
      const topic = `sync:scope:${this.session.scope_id}`;
      const pushUrl = `${DEFAULT_OALO_URL}/api/sync/member/push`;
      await bg.scheduleBackgroundPush({
        userId: `sandbox:${this.roomId}`,
        clientId: this.session.client_id,
        accessToken: this.session.token,
        batches: [
          {
            topic,
            pushUrl,
            bodyJson: JSON.stringify({
              topic,
              env: 'dev',
              ...((this.client as any)?.getDeviceId?.()
                ? { device_id: (this.client as any).getDeviceId() }
                : {}),
              pending_changes: notesChanges.map((c) => ({
                local_seqnum: c.seqnum,
                table: c.tableName,
                row_id: c.rowId,
                operation: c.operation,
                ...(c.data ? { data: JSON.parse(c.data) } : {}),
              })),
            }),
            changeRefs: notesChanges.map((c) => ({
              localSeqnum: c.seqnum,
              tableName: c.tableName,
              rowId: c.rowId,
            })),
          },
        ],
      });
      this.log('http', `Armed native OS background push (${notesChanges.length} queued)`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('error', `Background push arm failed: ${msg}`);
      return false;
    }
  }

  /** Reconcile acks settled by native iOS/Android background pusher on foreground resume. */
  async onAppForeground(): Promise<number> {
    try {
      const bg = loadOptionalNativeBackgroundPush();
      if (!bg || !this.db) return 0;
      const receipt = await bg.consumeBackgroundAcks();
      if (!receipt || !Array.isArray(receipt.batches)) return 0;
      await bg.cancelBackgroundPush();
      let settled = 0;
      for (const batch of receipt.batches) {
        for (const ack of batch.acks ?? []) {
          try {
            await this.db.deleteChange(ack.local_seqnum);
            settled++;
          } catch {}
        }
      }
      if (settled > 0) {
        this.emitLocalState();
        this.log('http', `Reconciled ${settled} background-delivered write(s) on resume`);
      }
      return settled;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('error', `Background reconcile failed: ${msg}`);
      return 0;
    }
  }

  async runHttpFallbackSync(reason: string): Promise<void> {
    if (!this.client || !this.session || this.flushInFlight) return;
    this.flushInFlight = true;
    const queuedBefore = this.db.getPendingChanges(50).length;
    try {
      this.prepareHttpFallback(this.session);
      await this.client.syncUnifiedOverHttp();
      this.emitLocalState();
      const queuedAfter = this.db.getPendingChanges(50).length;
      if (reason !== 'poll' || queuedBefore > 0) {
        this.log(
          'http',
          `HTTP fallback (${reason}): drained ${Math.max(0, queuedBefore - queuedAfter)} queued write(s) via /api/sync/member`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.log('error', `HTTP fallback failed: ${msg}`);
    } finally {
      this.flushInFlight = false;
    }
  }

  private async refreshMerkleBadgeFromEvent(ev: MerkleVerificationEvent) {
    const localInfo = await this.computeLocalMerkle('sandbox_status');
    const state = ev.incomplete ? 'error' : ev.hadMismatches ? 'repaired' : 'verified';
    this.callbacks.onMerkleChanged({
      state,
      table: 'sandbox_status',
      clientHash: localInfo.rootHash,
      serverHash: localInfo.rootHash,
      rowCount: localInfo.rowCount,
      checkedAt: nowTime(),
      detail: ev.hadMismatches
        ? `Repaired ${ev.repairedTables.join(', ')}`
        : 'Client & Postgres Merkle roots match',
    });
    this.log(
      'merkle',
      ev.hadMismatches
        ? `Merkle repair completed (${ev.repairedTables.join(', ')})`
        : `Merkle verified ✓ root ${localInfo.rootHash.slice(0, 12)}…`
    );
  }

  private async computeLocalMerkle(table: string): Promise<{ rootHash: string; rowCount: number }> {
    const computer = new MerkleComputer(this.db);
    const info = await computer.merkleRoot(table, 100);
    return { rootHash: info.rootHash, rowCount: info.rowCount };
  }

  async verifyMerkleNow(): Promise<void> {
    if (!this.db || !this.session) return;
    if (this.mode === 'offline') {
      const local = await this.computeLocalMerkle('sandbox_status');
      this.callbacks.onMerkleChanged({
        state: 'idle',
        table: 'sandbox_status',
        clientHash: local.rootHash,
        serverHash: null,
        rowCount: local.rowCount,
        checkedAt: nowTime(),
        detail: 'Local Merkle root computed (offline — will verify on reconnect)',
      });
      return;
    }

    this.callbacks.onMerkleChanged({
      state: 'verifying',
      table: 'sandbox_status',
      clientHash: null,
      serverHash: null,
      rowCount: 0,
      checkedAt: nowTime(),
      detail: 'Hashing local SQLite rows & verifying against Postgres…',
    });

    try {
      const local = await this.computeLocalMerkle('sandbox_status');
      const verifyUrl = this.client
        ? this.client.memberSyncUri('/merkle/verify')
        : `${DEFAULT_OALO_URL}/api/sync/member/merkle/verify`;
      const resp = await fetch(verifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.session.token}`,
          'x-client-id': this.session.client_id,
        },
        body: JSON.stringify({
          topic: 'sync:app:sandbox_merkle',
          env: 'dev',
          block_size: 100,
          table_hashes: {
            sandbox_status: { root_hash: local.rootHash },
          },
        }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as {
        mismatches?: Array<{ server_root_hash?: string; server_row_count?: number }>;
      };
      const mismatches = data.mismatches || [];
      if (mismatches.length === 0) {
        this.callbacks.onMerkleChanged({
          state: 'verified',
          table: 'sandbox_status',
          clientHash: local.rootHash,
          serverHash: local.rootHash,
          rowCount: local.rowCount,
          checkedAt: nowTime(),
          detail: 'SHA-256 Merkle root verified against Postgres',
        });
        this.log(
          'merkle',
          `Merkle verified ✓ client ${local.rootHash.slice(0, 12)}… == server ${local.rootHash.slice(0, 12)}…`
        );
      } else {
        const srv = mismatches[0];
        this.callbacks.onMerkleChanged({
          state: 'repaired',
          table: 'sandbox_status',
          clientHash: local.rootHash,
          serverHash: srv.server_root_hash || null,
          rowCount: srv.server_row_count ?? local.rowCount,
          checkedAt: nowTime(),
          detail: 'Mismatch detected — triggering pull repair',
        });
        this.log('merkle', `Merkle mismatch detected — syncing delta from Postgres`);
        await this.runHttpFallbackSync('merkle-repair');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onMerkleChanged({
        state: 'error',
        table: 'sandbox_status',
        clientHash: null,
        serverHash: null,
        rowCount: 0,
        checkedAt: nowTime(),
        detail: `Verification failed: ${msg}`,
      });
    }
  }

  private stopHttpPolling() {
    if (this.httpPollTimer) {
      clearInterval(this.httpPollTimer);
      this.httpPollTimer = null;
    }
  }

  private clearSubscriptions() {
    for (const u of this.unsubs) u();
    this.unsubs = [];
  }

  async destroy(): Promise<void> {
    this.stopHttpPolling();
    this.clearSubscriptions();
    if (this.client) {
      await this.client.disconnect();
      this.client = null;
    }
    if (this.db) {
      await this.db.close();
    }
  }
}
