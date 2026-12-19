import { SynclibDatabase, useJsHasher } from '@synclib-io/core';

/**
 * Web: opens a real SQLite database via sql.js persisted to IndexedDB so
 * offline writes survive full page reloads even with zero network access.
 */
export async function openLocalDatabase(databaseName: string): Promise<SynclibDatabase> {
  useJsHasher();
  return SynclibDatabase.open({
    databaseName,
    wasmUrl: '/sql-wasm.wasm',
  });
}
