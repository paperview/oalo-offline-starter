import { openDatabaseSync } from 'expo-sqlite';

const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;

function openMetaDb() {
  const db = openDatabaseSync('oalo_offline_starter_meta.db');
  db.execSync(
    'CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)'
  );
  return db;
}

export function loadPersistedRoomId(): string {
  try {
    const db = openMetaDb();
    const row = db.getFirstSync<{ value: string }>(
      'SELECT value FROM kv WHERE key = ?',
      ['room_id']
    );
    if (row?.value && ROOM_RE.test(row.value)) {
      return row.value;
    }
  } catch {
    // Fall through to generate a fresh room
  }
  const fresh = `demo-${Math.random().toString(36).slice(2, 8)}`;
  savePersistedRoomId(fresh);
  return fresh;
}

export function savePersistedRoomId(roomId: string): void {
  try {
    const db = openMetaDb();
    db.runSync(
      'INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)',
      ['room_id', roomId]
    );
  } catch {
    // Best effort
  }
}
