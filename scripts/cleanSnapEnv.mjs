// Terminals inside snap-packaged apps (notably the VS Code snap) inject GTK/GIO/locale variables that
// point at the snap's bundled libraries. Electron then loads incompatible GTK modules and its main
// process dies silently about a second after starting. The VS Code snap saves the original values as
// <NAME>_VSCODE_SNAP_ORIG; restore those, and drop any remaining paths into /snap/.
const ORIG_SUFFIX = '_VSCODE_SNAP_ORIG'
const isSnapPath = (p) => p.startsWith('/snap/') || /\/snap\/[^/]+\/(\d+|current|common)(\/|$)/.test(p)

export function cleanSnapEnv(input) {
  const env = { ...input }
  for (const [key, value] of Object.entries(input)) {
    if (!key.endsWith(ORIG_SUFFIX)) continue
    const name = key.slice(0, -ORIG_SUFFIX.length)
    if (value) env[name] = value
    else delete env[name]
    delete env[key]
  }
  for (const name of [
    'LOCPATH',
    'XDG_DATA_HOME',
    'GTK_PATH',
    'GTK_EXE_PREFIX',
    'GIO_MODULE_DIR',
    'GSETTINGS_SCHEMA_DIR',
  ]) {
    if (env[name] && isSnapPath(env[name])) delete env[name]
  }
  // Set by VS Code's extension host (and tools launched from it): Electron would start as plain Node and crash.
  delete env.ELECTRON_RUN_AS_NODE
  if (env.XDG_DATA_DIRS) {
    const dirs = env.XDG_DATA_DIRS.split(':').filter((d) => d && !isSnapPath(d))
    if (dirs.length) env.XDG_DATA_DIRS = dirs.join(':')
    else delete env.XDG_DATA_DIRS
  }
  return env
}
