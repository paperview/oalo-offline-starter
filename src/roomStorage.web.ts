const ROOM_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;

export function loadPersistedRoomId(): string {
  if (typeof window !== 'undefined') {
    const sp = new URLSearchParams(window.location.search);
    const fromUrl = (sp.get('room') || '').trim().toLowerCase();
    if (ROOM_RE.test(fromUrl)) return fromUrl;
    try {
      const saved = window.localStorage.getItem('oalo_demo_room');
      if (saved && ROOM_RE.test(saved)) return saved;
    } catch {
      // Storage blocked
    }
  }
  const fresh = `demo-${Math.random().toString(36).slice(2, 8)}`;
  savePersistedRoomId(fresh);
  return fresh;
}

export function savePersistedRoomId(roomId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem('oalo_demo_room', roomId);
    const url = new URL(window.location.href);
    url.searchParams.set('room', roomId);
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Best effort
  }
}
