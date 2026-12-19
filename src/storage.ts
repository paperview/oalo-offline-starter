import { openDatabaseSync } from 'expo-sqlite';
import { openExpoDatabase } from '@synclib-io/core/expo';
import { useJsHasher, type SynclibDatabase } from '@synclib-io/core';

/**
 * Native (iOS / Android): opens a real on-device SQLite file via expo-sqlite
 * and selects the pure-JS SHA-256 Merkle hasher (compatible with Hermes).
 */
export async function openLocalDatabase(databaseName: string): Promise<SynclibDatabase> {
  // Also call useJsHasher() on the main @synclib-io/core entrypoint so MerkleComputer
  // uses the pure-JS SHA-256 backend even when Metro bundles CJS expo.js separately.
  useJsHasher();
  return openExpoDatabase(openDatabaseSync, { databaseName });
}
