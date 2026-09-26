// Runs electron-vite with a clean desktop environment.
//
// Terminals inside snap-packaged apps (notably the VS Code snap) inject GTK/GIO/locale variables that
// point at the snap's bundled libraries. Electron then loads incompatible GTK modules and its main
// process dies silently about a second after starting. The VS Code snap saves the original values as
// <NAME>_VSCODE_SNAP_ORIG; restore those, and drop any remaining paths into /snap/.
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { cleanSnapEnv } from './cleanSnapEnv.mjs'

const cli = fileURLToPath(new URL('../node_modules/electron-vite/bin/electron-vite.js', import.meta.url))
const child = spawn(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: cleanSnapEnv(process.env),
})
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig))
