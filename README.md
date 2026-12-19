# Oalo Offline-First Starter (Expo + React Native + Web)

[![Deploy on Oalo](https://oalo.ai/api/badge/deploy)](https://platform.oalo.ai/deploy?repo=https://github.com/paperview/oalo-offline-starter)

A zero-signup, real-world starter demonstrating **local-first SQLite ↔ Postgres 16 sync** across **iOS, Android, and Web** powered by [`@synclib-io/core`](https://www.npmjs.com/package/@synclib-io/core) + [`@synclib-io/sync`](https://www.npmjs.com/package/@synclib-io/sync) + Oalo's Elixir sync engine.

## What You Can Test in 20 Seconds (Zero Signup)

1. **0ms Local SQLite Writes:** Every insert, check, and delete writes directly to local SQLite (`expo-sqlite` on iOS/Android, `sql.js` + IndexedDB on Web) before touching the network.
2. **Visible Offline Outbox Queue:** Tap **Go Offline** (or throttle/disable network in Chrome DevTools), add 3 notes, and watch them stack up in the live `_synclib_changes` outbox queue — then reconnect and watch them drain to Postgres in real time.
3. **Automatic & Manual HTTP Fallback:** Tap **Force HTTP Fallback** (or block WebSockets on a flaky network) to watch queued writes push and pull over `/api/sync/member/*` HTTP endpoints seamlessly.
4. **Scoped Row Partitions (`room:<id>`):** Open the same room link on a 2nd browser tab or phone — changes sync live between those two devices, while switching rooms isolates your local pull strictly to the active scope (never downloading other rooms' rows).
5. **SHA-256 Merkle Tree Verification:** Verify client SQLite vs. server Postgres parity on demand (or automatically after sync) with the live **Merkle Verified ✓** banner.

## Quickstart

```bash
git clone https://github.com/paperview/oalo-offline-starter.git
cd oalo-offline-starter
npm install
npm run web      # Runs in browser (sql.js + IndexedDB)
# or:
npm run ios      # Runs on iOS Simulator (expo-sqlite)
npm run android  # Runs on Android Emulator (expo-sqlite)
```

Out of the box, it connects to Oalo's **ephemeral 24-hour public sync sandbox** (`https://pape-phil.oalo.ai`) — no API key, account, or credit card required.

## Architecture

```text
Expo App (iOS / Android: expo-sqlite  |  Web: sql.js + IndexedDB)
  ├── Local writes → SQLite + _synclib_changes outbox (<1ms)
  ├── SyncClient (@synclib-io/sync)
  │     ├── Primary:  Phoenix WebSocket (sync:app:sandbox_scoped, activeScopes: ["room:<id>"])
  │     ├── Fallback: HTTP /api/sync/member/push + GET /api/sync/member/:table
  │     └── Integrity: SHA-256 MerkleComputer ↔ POST /api/sync/member/merkle/verify
  └── Oalo Base (Elixir SyncServer + Dedicated Postgres 16)
```

## Move to Your Own Dedicated Postgres 16 + Sync Base (1 Click)

Ready to build your own app with private auth, custom tables, push-to-deploy GitHub webhooks, and zero shared-tenant limits?

[![Deploy on Oalo](https://oalo.ai/api/badge/deploy)](https://platform.oalo.ai/deploy?repo=https://github.com/paperview/oalo-offline-starter)

Then copy `.env.example` → `.env` and set `EXPO_PUBLIC_OALO_URL=https://<your-base>.oalo.ai`.
