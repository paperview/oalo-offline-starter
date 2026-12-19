import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  Linking,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type { Change } from '@synclib-io/core';
import { ConnectionState } from '@synclib-io/sync';
import {
  OfflineSyncEngine,
  getServerBaseUrl,
  type MerkleStatus,
  type SandboxNote,
  type SyncLogEntry,
  type TransportMode,
} from './src/syncEngine';

const DEPLOY_URL =
  'https://platform.oalo.ai/deploy?repo=https://github.com/paperview/oalo-offline-starter';

function initialRoomId(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const sp = new URLSearchParams(window.location.search);
    const fromUrl = (sp.get('room') || '').trim().toLowerCase();
    if (/^[a-z0-9][a-z0-9-]{2,31}$/.test(fromUrl)) return fromUrl;
    const saved = window.localStorage.getItem('oalo_demo_room');
    if (saved && /^[a-z0-9][a-z0-9-]{2,31}$/.test(saved)) return saved;
  }
  return `demo-${Math.random().toString(36).slice(2, 8)}`;
}

function logColor(kind: SyncLogEntry['kind']): string {
  switch (kind) {
    case 'sqlite':
      return '#38bdf8';
    case 'ws':
      return '#34d399';
    case 'http':
      return '#fbbf24';
    case 'merkle':
      return '#a78bfa';
    case 'scope':
      return '#60a5fa';
    case 'error':
      return '#f87171';
  }
}

export default function App() {
  const { width } = useWindowDimensions();
  const isWide = width >= 900;

  const [roomId, setRoomId] = useState<string>(initialRoomId);
  const [roomDraft, setRoomDraft] = useState<string>(roomId);
  const [copiedLink, setCopiedLink] = useState(false);

  const [transportMode, setTransportMode] = useState<TransportMode>('ws');
  const [connState, setConnState] = useState<ConnectionState>(ConnectionState.CONNECTING);
  const [notes, setNotes] = useState<SandboxNote[]>([]);
  const [outbox, setOutbox] = useState<Change[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [merkle, setMerkle] = useState<MerkleStatus>({
    state: 'idle',
    table: 'sandbox_status',
    clientHash: null,
    serverHash: null,
    rowCount: 0,
    checkedAt: null,
    detail: 'Waiting for initial sync…',
  });

  const engineRef = useRef<OfflineSyncEngine | null>(null);

  useEffect(() => {
    let active = true;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.localStorage.setItem('oalo_demo_room', roomId);
      const url = new URL(window.location.href);
      url.searchParams.set('room', roomId);
      window.history.replaceState({}, '', url.toString());
    }

    const engine = new OfflineSyncEngine(roomId, {
      onNotesChanged: (next) => active && setNotes(next),
      onOutboxChanged: (next) => active && setOutbox(next),
      onConnectionChanged: (st) => active && setConnState(st),
      onMerkleChanged: (m) => active && setMerkle(m),
      onLog: (entry) =>
        active && setLogs((prev) => [entry, ...prev].slice(0, 40)),
    });
    engineRef.current = engine;
    setTransportMode('ws');
    setConnState(ConnectionState.CONNECTING);

    void engine.init();

    const handleBrowserOnline = () => {
      if (engineRef.current && engineRef.current.mode !== 'offline') {
        void engineRef.current.syncNow();
      }
    };
    const handleBrowserOffline = () => {
      if (active) setConnState(ConnectionState.DISCONNECTED);
    };
    const handleVisibility = () => {
      if (
        document.visibilityState === 'visible' &&
        engineRef.current &&
        engineRef.current.mode !== 'offline'
      ) {
        // Sync deltas on tab focus without re-hashing local SQLite on every switch;
        // production apps run Merkle verification on a 24h interval or on demand.
        void engineRef.current.syncNow({ verifyMerkle: false });
      }
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('online', handleBrowserOnline);
      window.addEventListener('offline', handleBrowserOffline);
      document.addEventListener('visibilitychange', handleVisibility);
    }

    const appStateSub =
      Platform.OS !== 'web'
        ? AppState.addEventListener('change', (nextState) => {
            if (nextState === 'background' || nextState === 'inactive') {
              void engineRef.current?.onAppBackground();
            } else if (nextState === 'active') {
              void engineRef.current?.onAppForeground().then(() => {
                if (engineRef.current && engineRef.current.mode !== 'offline') {
                  void engineRef.current.syncNow({ verifyMerkle: false });
                }
              });
            }
          })
        : null;

    return () => {
      active = false;
      appStateSub?.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('online', handleBrowserOnline);
        window.removeEventListener('offline', handleBrowserOffline);
        document.removeEventListener('visibilitychange', handleVisibility);
      }
      void engine.destroy();
    };
  }, [roomId]);

  const queuedRowIds = useMemo(
    () => new Set(outbox.map((c) => c.rowId)),
    [outbox]
  );

  const handleAdd = async () => {
    const val = newTitle.trim();
    if (!val || !engineRef.current) return;
    setNewTitle('');
    await engineRef.current.addNote(val);
  };

  const handleModeChange = async (next: TransportMode) => {
    setTransportMode(next);
    if (engineRef.current) {
      await engineRef.current.setTransportMode(next);
    }
  };

  const handleSwitchRoom = () => {
    const clean = roomDraft.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean.length >= 3 && clean !== roomId) {
      setLogs([]);
      setRoomId(clean);
    }
  };

  const handleNewRoom = () => {
    const fresh = `demo-${Math.random().toString(36).slice(2, 8)}`;
    setLogs([]);
    setRoomDraft(fresh);
    setRoomId(fresh);
  };

  const handleCopyRoomLink = () => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  const transportBadge = useMemo(() => {
    if (transportMode === 'offline') {
      return { label: 'OFFLINE (SQLITE LOCAL)', dot: '#f87171', bg: '#3f161b' };
    }
    if (transportMode === 'http_fallback') {
      return { label: 'HTTP FALLBACK (/api/sync/member)', dot: '#fbbf24', bg: '#3a2b0d' };
    }
    if (connState === ConnectionState.CONNECTED) {
      return { label: 'WEBSOCKET (PHOENIX CHANNEL)', dot: '#34d399', bg: '#0d3326' };
    }
    return { label: `WS ${String(connState).toUpperCase()}`, dot: '#60a5fa', bg: '#12263f' };
  }, [transportMode, connState]);

  const merkleColors = useMemo(() => {
    switch (merkle.state) {
      case 'verified':
        return { border: '#10b981', bg: '#08291f', badge: '#34d399', title: 'Merkle Verified ✓' };
      case 'repaired':
        return { border: '#f59e0b', bg: '#2e2107', badge: '#fbbf24', title: 'Merkle Repaired ↻' };
      case 'error':
        return { border: '#ef4444', bg: '#2e1014', badge: '#f87171', title: 'Merkle Check Failed' };
      case 'verifying':
        return { border: '#6366f1', bg: '#171936', badge: '#818cf8', title: 'Verifying Merkle Root…' };
      default:
        return { border: '#334155', bg: '#111827', badge: '#94a3b8', title: 'Merkle Tree Ready' };
    }
  }, [merkle.state]);

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.eyebrow}>OALO LOCAL-FIRST SYNC · EXPO + WEB</Text>
            <Text style={styles.title}>Offline-First SQLite ↔ Postgres</Text>
            <Text style={styles.subtitle}>
              0ms local SQLite writes · Scoped rooms · Offline outbox queue · HTTP fallback · SHA-256 Merkle verification
            </Text>
          </View>

          <View style={[styles.transportPill, { backgroundColor: transportBadge.bg }]}>
            <View style={[styles.dot, { backgroundColor: transportBadge.dot }]} />
            <Text style={styles.transportText}>{transportBadge.label}</Text>
          </View>
        </View>

        {/* Scope / Room Bar + Network Controls */}
        <View style={styles.controlCard}>
          <View style={styles.scopeRow}>
            <View style={styles.scopeBadge}>
              <Text style={styles.scopeLabel}>ACTIVE SCOPE</Text>
              <Text style={styles.scopeValue}>room:{roomId}</Text>
            </View>

            <View style={styles.roomSwitcher}>
              <TextInput
                value={roomDraft}
                onChangeText={setRoomDraft}
                onSubmitEditing={handleSwitchRoom}
                placeholder="room-code"
                placeholderTextColor="#64748b"
                autoCapitalize="none"
                style={styles.roomInput}
              />
              <Pressable onPress={handleSwitchRoom} style={styles.smallBtn}>
                <Text style={styles.smallBtnText}>Switch Scope</Text>
              </Pressable>
              <Pressable onPress={handleNewRoom} style={styles.smallBtn}>
                <Text style={styles.smallBtnText}>New Room</Text>
              </Pressable>
              {Platform.OS === 'web' && (
                <Pressable onPress={handleCopyRoomLink} style={styles.smallBtnAccent}>
                  <Text style={styles.smallBtnAccentText}>
                    {copiedLink ? 'Link Copied ✓' : 'Open 2nd Device'}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>

          <View style={styles.modeRow}>
            <Pressable
              onPress={() => void handleModeChange('ws')}
              style={[styles.modeBtn, transportMode === 'ws' && styles.modeBtnActiveWs]}
            >
              <Text style={styles.modeBtnText}>WebSocket Live</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleModeChange('http_fallback')}
              style={[
                styles.modeBtn,
                transportMode === 'http_fallback' && styles.modeBtnActiveHttp,
              ]}
            >
              <Text style={styles.modeBtnText}>Force HTTP Fallback</Text>
            </Pressable>
            <Pressable
              onPress={() => void handleModeChange('offline')}
              style={[
                styles.modeBtn,
                transportMode === 'offline' && styles.modeBtnActiveOffline,
              ]}
            >
              <Text style={styles.modeBtnText}>Go Offline (Queue Writes)</Text>
            </Pressable>
            <Pressable
              onPress={() => void engineRef.current?.verifyMerkleNow()}
              style={styles.modeBtnMerkle}
            >
              <Text style={styles.modeBtnText}>Verify Merkle Hash</Text>
            </Pressable>
            <Pressable
              onPress={() => void engineRef.current?.syncNow()}
              style={styles.modeBtn}
            >
              <Text style={styles.modeBtnText}>Sync Now</Text>
            </Pressable>
          </View>
        </View>

        {/* Merkle Verification Notice Banner */}
        <View
          style={[
            styles.merkleBanner,
            { borderColor: merkleColors.border, backgroundColor: merkleColors.bg },
          ]}
        >
          <View style={styles.merkleLeft}>
            <Text style={[styles.merkleTitle, { color: merkleColors.badge }]}>
              {merkleColors.title}
            </Text>
            <Text style={styles.merkleDetail}>{merkle.detail}</Text>
          </View>
          <View style={styles.merkleRight}>
            <Text style={styles.merkleMono}>
              root: {merkle.clientHash ? `${merkle.clientHash.slice(0, 14)}…` : '—'}
            </Text>
            <Text style={styles.merkleMonoDim}>
              table: {merkle.table} · {merkle.rowCount} row{merkle.rowCount === 1 ? '' : 's'}
              {merkle.checkedAt ? ` · ${merkle.checkedAt}` : ''}
            </Text>
          </View>
        </View>

        {/* Main 2-column (desktop) / stacked (mobile) grid */}
        <View style={[styles.grid, isWide && styles.gridWide]}>
          {/* Left: Offline-First Checklist */}
          <View style={[styles.panel, isWide && styles.panelHalf]}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelTitle}>Scoped Notes ({notes.length})</Text>
              <Text style={styles.panelHint}>table: sandbox_notes · room:{roomId}</Text>
            </View>

            <View style={styles.addRow}>
              <TextInput
                value={newTitle}
                onChangeText={setNewTitle}
                onSubmitEditing={() => void handleAdd()}
                placeholder="Add a note (works 0ms offline)…"
                placeholderTextColor="#64748b"
                style={styles.addInput}
              />
              <Pressable onPress={() => void handleAdd()} style={styles.addBtn}>
                <Text style={styles.addBtnText}>Add</Text>
              </Pressable>
            </View>

            {notes.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>
                  No notes in scope room:{roomId} yet. Try clicking “Go Offline”, add 3 notes, watch them stack in the Outbox Queue, then reconnect!
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {notes.map((note) => {
                  const isQueued = queuedRowIds.has(note.id) || note.seqnum === null;
                  return (
                    <View key={note.id} style={styles.noteRow}>
                      <Pressable
                        onPress={() => void engineRef.current?.toggleNote(note)}
                        style={[styles.checkbox, note.done && styles.checkboxDone]}
                      >
                        <Text style={styles.checkboxMark}>{note.done ? '✓' : ''}</Text>
                      </Pressable>

                      <View style={styles.noteContent}>
                        <Text style={[styles.noteTitle, note.done && styles.noteTitleDone]}>
                          {note.title}
                        </Text>
                        <Text style={styles.noteMeta}>
                          {note.author_device} ·{' '}
                          {new Date(note.last_modified_ms).toLocaleTimeString([], {
                            hour12: false,
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}{' '}
                          · {isQueued ? 'queued in local SQLite' : `synced #${note.seqnum}`}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.statusTag,
                          isQueued ? styles.statusTagQueued : styles.statusTagSynced,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusTagText,
                            isQueued ? { color: '#fbbf24' } : { color: '#34d399' },
                          ]}
                        >
                          {isQueued ? 'QUEUED' : 'SYNCED'}
                        </Text>
                      </View>

                      <Pressable
                        onPress={() => void engineRef.current?.deleteNote(note)}
                        style={styles.deleteBtn}
                      >
                        <Text style={styles.deleteBtnText}>Delete</Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Right: Outbox Queue + Live Event Log */}
          <View style={[styles.panel, isWide && styles.panelHalf]}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelTitle}>
                Offline Outbox Queue ({outbox.length})
              </Text>
              <Text style={styles.panelHint}>_synclib_changes (local SQLite)</Text>
            </View>

            {outbox.length === 0 ? (
              <View style={styles.queueEmpty}>
                <Text style={styles.queueEmptyText}>
                  ✓ Outbox empty — all local SQLite writes are acknowledged by Postgres.
                </Text>
              </View>
            ) : (
              <View style={styles.queueList}>
                {outbox.map((c) => {
                  let preview = '';
                  try {
                    const parsed = c.data ? JSON.parse(c.data) : {};
                    preview = parsed?.document?.title || c.rowId;
                  } catch {
                    preview = c.rowId;
                  }
                  return (
                    <View key={c.seqnum} style={styles.queueRow}>
                      <Text style={styles.queueOp}>{c.operation.toUpperCase()}</Text>
                      <Text style={styles.queueText} numberOfLines={1}>
                        #{c.seqnum} · {c.tableName} · {preview}
                      </Text>
                      <Text style={styles.queuePending}>PENDING</Text>
                    </View>
                  );
                })}
              </View>
            )}

            <View style={[styles.panelHeader, { marginTop: 18 }]}>
              <Text style={styles.panelTitle}>Sync Event Stream</Text>
              <Text style={styles.panelHint}>{getServerBaseUrl().replace('https://', '')}</Text>
            </View>

            <View style={styles.logBox}>
              {logs.length === 0 ? (
                <Text style={styles.logEmpty}>Waiting for sync events…</Text>
              ) : (
                logs.map((entry) => (
                  <View key={entry.id} style={styles.logRow}>
                    <Text style={styles.logTime}>{entry.at}</Text>
                    <Text style={[styles.logKind, { color: logColor(entry.kind) }]}>
                      [{entry.kind.toUpperCase()}]
                    </Text>
                    <Text style={styles.logMsg}>{entry.message}</Text>
                  </View>
                ))
              )}
            </View>
          </View>
        </View>

        {/* Footer CTA */}
        <View style={styles.footer}>
          <Text style={styles.footerText}>
            Connected to Oalo’s ephemeral 24-hour public sync sandbox. Want your own dedicated Postgres + Sync Base?
          </Text>
          <Pressable
            onPress={() => void Linking.openURL(DEPLOY_URL)}
            style={styles.deployBtn}
          >
            <Text style={styles.deployBtnText}>Deploy on Oalo →</Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#090d14' },
  container: { maxWidth: 1120, width: '100%', alignSelf: 'center', padding: 18, gap: 14 },
  header: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
  },
  headerLeft: { flex: 1, minWidth: 260 },
  eyebrow: {
    color: '#34d399',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 4,
  },
  title: { color: '#f8fafc', fontSize: 24, fontWeight: '700' },
  subtitle: { color: '#94a3b8', fontSize: 13, marginTop: 4, lineHeight: 19 },
  transportPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  transportText: { color: '#f1f5f9', fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  controlCard: {
    backgroundColor: '#0f1623',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 14,
    gap: 12,
  },
  scopeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  scopeBadge: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scopeLabel: { color: '#64748b', fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  scopeValue: {
    color: '#60a5fa',
    fontSize: 13,
    fontWeight: '700',
    backgroundColor: '#0d223d',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  roomSwitcher: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  roomInput: {
    backgroundColor: '#090d14',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 8,
    color: '#f8fafc',
    fontSize: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
    minWidth: 150,
  },
  smallBtn: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  smallBtnText: { color: '#e2e8f0', fontSize: 12, fontWeight: '600' },
  smallBtnAccent: {
    backgroundColor: '#10b981',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
  },
  smallBtnAccentText: { color: '#052e16', fontSize: 12, fontWeight: '700' },
  modeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modeBtn: {
    backgroundColor: '#162032',
    borderWidth: 1,
    borderColor: '#263449',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  modeBtnActiveWs: { backgroundColor: '#0d3326', borderColor: '#10b981' },
  modeBtnActiveHttp: { backgroundColor: '#3a2b0d', borderColor: '#f59e0b' },
  modeBtnActiveOffline: { backgroundColor: '#3f161b', borderColor: '#ef4444' },
  modeBtnMerkle: {
    backgroundColor: '#1e1b4b',
    borderWidth: 1,
    borderColor: '#6366f1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  modeBtnText: { color: '#f1f5f9', fontSize: 12, fontWeight: '600' },
  merkleBanner: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  merkleLeft: { flex: 1, minWidth: 200 },
  merkleTitle: { fontSize: 13, fontWeight: '700' },
  merkleDetail: { color: '#cbd5e1', fontSize: 12, marginTop: 2 },
  merkleRight: { alignItems: 'flex-end' },
  merkleMono: { color: '#e2e8f0', fontSize: 12, fontWeight: '600' },
  merkleMonoDim: { color: '#94a3b8', fontSize: 11, marginTop: 2 },
  grid: { gap: 14 },
  gridWide: { flexDirection: 'row', alignItems: 'flex-start' },
  panel: {
    backgroundColor: '#0f1623',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 14,
  },
  panelHalf: { flex: 1 },
  panelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  panelTitle: { color: '#f8fafc', fontSize: 14, fontWeight: '700' },
  panelHint: { color: '#64748b', fontSize: 11 },
  addRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  addInput: {
    flex: 1,
    backgroundColor: '#090d14',
    borderWidth: 1,
    borderColor: '#334155',
    borderRadius: 9,
    color: '#f8fafc',
    fontSize: 13,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  addBtn: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 16,
    borderRadius: 9,
    justifyContent: 'center',
  },
  addBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  emptyBox: {
    padding: 18,
    borderRadius: 10,
    backgroundColor: '#0b111c',
    borderWidth: 1,
    borderColor: '#1e293b',
  },
  emptyText: { color: '#94a3b8', fontSize: 12, lineHeight: 19 },
  list: { gap: 8 },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#0b111c',
    borderWidth: 1,
    borderColor: '#1e293b',
    borderRadius: 10,
    padding: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#475569',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxDone: { backgroundColor: '#10b981', borderColor: '#10b981' },
  checkboxMark: { color: '#052e16', fontSize: 13, fontWeight: '800' },
  noteContent: { flex: 1 },
  noteTitle: { color: '#f8fafc', fontSize: 13, fontWeight: '600' },
  noteTitleDone: { color: '#64748b', textDecorationLine: 'line-through' },
  noteMeta: { color: '#64748b', fontSize: 11, marginTop: 2 },
  statusTag: { paddingHorizontal: 7, paddingVertical: 3, borderRadius: 5 },
  statusTagQueued: { backgroundColor: '#3a2b0d' },
  statusTagSynced: { backgroundColor: '#0d3326' },
  statusTagText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5 },
  deleteBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#3f1d24',
    backgroundColor: '#251015',
  },
  deleteBtnText: { color: '#fca5a5', fontSize: 11, fontWeight: '600' },
  queueEmpty: {
    backgroundColor: '#08291f',
    borderWidth: 1,
    borderColor: '#14532d',
    borderRadius: 10,
    padding: 12,
  },
  queueEmptyText: { color: '#86efac', fontSize: 12 },
  queueList: { gap: 6 },
  queueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#1f190b',
    borderWidth: 1,
    borderColor: '#78350f',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  queueOp: { color: '#fbbf24', fontSize: 10, fontWeight: '800', width: 48 },
  queueText: { color: '#fef3c7', fontSize: 12, flex: 1 },
  queuePending: { color: '#f59e0b', fontSize: 10, fontWeight: '700' },
  logBox: {
    backgroundColor: '#090d14',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 10,
    gap: 5,
    maxHeight: 240,
  },
  logEmpty: { color: '#64748b', fontSize: 12 },
  logRow: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  logTime: { color: '#475569', fontSize: 11 },
  logKind: { fontSize: 11, fontWeight: '700' },
  logMsg: { color: '#cbd5e1', fontSize: 11, flex: 1 },
  footer: {
    backgroundColor: '#0f1623',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#1e293b',
    padding: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  footerText: { color: '#94a3b8', fontSize: 12, flex: 1, minWidth: 220 },
  deployBtn: {
    backgroundColor: '#10b981',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 9,
  },
  deployBtnText: { color: '#052e16', fontSize: 12, fontWeight: '800' },
});
