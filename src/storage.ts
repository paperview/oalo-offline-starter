import { openDatabaseSync } from 'expo-sqlite';
import { openExpoDatabase } from '@synclib-io/core/expo';
import type { SynclibDatabase } from '@synclib-io/core';

/**
 * Native (iOS / Android): opens a real on-device SQLite file via expo-sqlite
 * and selects the pure-JS SHA-256 Merkle hasher (compatible with Hermes).
 */
export async function openLocalDatabase(databaseName: string): Promise<SynclibDatabase> {
  return openExpoDatabase(openDatabaseSync, { databaseName });
}
