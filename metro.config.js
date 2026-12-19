const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// `sql.js` is only used on web (via src/storage.web.ts); native iOS/Android
// uses `expo-sqlite` via src/storage.ts. Because `@synclib-io/core` re-exports
// its web entry alongside `/expo`, Metro would otherwise try to bundle `sql.js`
// (and its `node:fs` import) on native platforms.
const WEB_ONLY_MODULES = new Set(['sql.js']);
const upstreamResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform !== 'web' && WEB_ONLY_MODULES.has(moduleName)) {
    return { type: 'empty' };
  }
  return upstreamResolveRequest
    ? upstreamResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
