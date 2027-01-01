import { execFile } from 'node:child_process'

/*
 * Does this desktop show tray icons? Electron can't tell: on a GNOME without the AppIndicator extension
 * (stock Debian and Fedora) the icon is simply never drawn. Desktops that show them own this D-Bus name.
 */
const WATCHER = 'org.kde.StatusNotifierWatcher'
const BUS = 'org.freedesktop.DBus'

/** The same question for the two small tools desktops ship; the first one installed answers. */
const TOOLS: Array<[string, string[]]> = [
  [
    'gdbus',
    [
      ...['call', '--session', '--timeout', '3', '--dest', BUS, '--object-path', '/org/freedesktop/DBus'],
      ...['--method', `${BUS}.NameHasOwner`, WATCHER],
    ],
  ],
  [
    'dbus-send',
    [
      ...['--session', '--print-reply', '--reply-timeout=3000', `--dest=${BUS}`, '/org/freedesktop/DBus'],
      ...[`${BUS}.NameHasOwner`, `string:${WATCHER}`],
    ],
  ],
]

export type RunTool = (command: string, args: string[]) => Promise<string>

const runTool: RunTool = (command, args) =>
  new Promise((resolve, reject) =>
    execFile(command, args, { timeout: 5000 }, (err, out) => (err ? reject(err) : resolve(out))),
  )

/** False also when it can't be told: an icon announced but missing is worse than one question too many. */
export async function trayIsShown(run: RunTool = runTool): Promise<boolean> {
  for (const [command, args] of TOOLS) {
    const out = await run(command, args).catch(() => null)
    if (out !== null) return /\btrue\b/.test(out)
  }
  return false
}
