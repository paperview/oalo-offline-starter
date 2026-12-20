# Oalo Offline-First Starter (Expo + React Native + Web)

[![Deploy on Oalo](https://oalo.ai/api/badge/deploy)](https://platform.oalo.ai/deploy?repo=https://github.com/paperview/oalo-offline-starter)

https://github.com/user-attachments/assets/f87befca-9072-4538-948b-c4281777387c

A zero-signup, real-world starter demonstrating **local-first SQLite ↔ Postgres sync** across **iOS, Android, and Web** powered by [`@synclib-io/core`](https://www.npmjs.com/package/@synclib-io/core) + [`@synclib-io/sync`](https://www.npmjs.com/package/@synclib-io/sync) + Oalo's Elixir sync engine.

## What You Can Test in 20 Seconds (Zero Signup)

1. **0ms Local SQLite Writes:** Every insert, check, and delete writes directly to local SQLite (`expo-sqlite` on iOS/Android, `sql.js` + IndexedDB on Web) before touching the network.
2. **Visible Offline Outbox Queue:** Turn on Airplane Mode (or tap **Go Offline**), add 3 notes, and watch them stack up in the live `_synclib_changes` outbox queue — then reconnect and watch them drain to Postgres in real time.
3. **Native iOS & Android Background Outbox Push (`@synclib-io/expo-background`):** In native builds (`npx expo run:ios` / `npx expo run:android`), turn on Airplane Mode, add a note, **lock your phone or swipe the app closed**, then turn Airplane Mode off — native Swift (`URLSessionConfiguration.background`) and Kotlin (`WorkManager`) deliver the queued SQLite write to Postgres **while the app is still closed**, with zero headless JS VM! Reopen the app to see the outbox reconcile cleanly to `0`.
4. **Automatic & Manual HTTP Fallback:** Tap **Force HTTP Fallback** (or block WebSockets on a flaky network) to watch queued writes push and pull over `/api/sync/member/*` HTTP endpoints seamlessly, promoting back to WebSocket automatically when healthy.
5. **Scoped Row Partitions (`sync:scope:room:<id>`):** Open the same room link on a 2nd browser tab or phone — changes broadcast live with O(room subscribers) fan-out, while tapping **New Room** or **Switch Scope** isolates your local pull strictly to the active room.
6. **SHA-256 Merkle Tree Verification:** Verify client SQLite vs. server Postgres parity on demand (or on initial connect) with the live **Merkle Verified ✓** banner (pure-JS SHA-256 on Hermes native, WASM on Web).

## Quickstart

```bash
git clone https://github.com/paperview/oalo-offline-starter.git
cd oalo-offline-starter
npm install
npm run web               # Runs in browser (sql.js + IndexedDB)
# Native iOS / Android with native background outbox push:
npx expo run:ios          # Real device recommended for locked-screen URLSession.background
npx expo run:android      # Android Emulator or device (real WorkManager!)
```

Out of the box, it connects to Oalo's **ephemeral 24-hour public sync sandbox** (`https://pape-phil.oalo.ai`) — no API key, account, or credit card required.

## Architecture

```text
Expo App (iOS / Android: expo-sqlite  |  Web: sql.js + IndexedDB)
  ├── Local writes → SQLite + _synclib_changes outbox (<1ms)
  ├── SyncClient (@synclib-io/sync)
  │     ├── Tier 1 (Live):       Phoenix WebSocket (sync:scope:room:<id> — O(room) fan-out)
  │     ├── Tier 2 (Degraded):   Automatic HTTP fallback (/api/sync/member/*) + WS promotion
  │     ├── Tier 3 (Background): @synclib-io/expo-background (iOS URLSession.background / Android WorkManager)
  │     └── Integrity:           SHA-256 MerkleComputer ↔ POST /api/sync/member/merkle/verify
  └── Oalo Base (Elixir SyncServer + Dedicated Postgres)
```

## Move to Your Own Dedicated Postgres + Sync Base (1 Click)

Ready to build your own app with private auth, custom tables, push-to-deploy GitHub webhooks, and zero shared-tenant limits?

[![Deploy on Oalo](https://oalo.ai/api/badge/deploy)](https://platform.oalo.ai/deploy?repo=https://github.com/paperview/oalo-offline-starter)

Then copy `.env.example` → `.env` and set `EXPO_PUBLIC_OALO_URL=https://<your-base>.oalo.ai`.
