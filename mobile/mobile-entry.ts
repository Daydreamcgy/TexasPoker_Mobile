// @ts-nocheck
/* eslint-disable */
/**
 * Mobile APK entry: runs inside the embedded Node.js runtime
 * (@capawesome/capacitor-nodejs). `bridge` is provided by the plugin.
 */
const bridge = require('bridge')

if (bridge && bridge.app && typeof bridge.app.datadir === 'function') {
  process.env.APP_DATA_DIR = bridge.app.datadir()
}
if (bridge && bridge.app && typeof bridge.app.on === 'function') {
  // Keep the Node server running while the app is backgrounded
  // (e.g. when the game is open in the phone's browser tab).
  // Intentionally not releasing the pause lock.
  bridge.app.on('pause', () => {})
}

process.env.PORT = process.env.PORT || '5199'
process.env.MOBILE_STATIC = '1'
process.env.APP_BASE_DIR = __dirname

// Start the existing server (bundled into a single file by esbuild).
require('../api/server.ts')
