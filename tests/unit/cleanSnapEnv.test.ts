import { describe, expect, it } from 'vitest'
import { cleanSnapEnv } from '../../scripts/cleanSnapEnv.mjs'

// Values as injected by the VS Code snap's integrated terminal.
const vscodeSnapEnv = {
  HOME: '/home/u',
  GTK_PATH: '/snap/code/255/usr/lib/x86_64-linux-gnu/gtk-3.0',
  GTK_PATH_VSCODE_SNAP_ORIG: '',
  GDK_BACKEND: 'x11',
  GDK_BACKEND_VSCODE_SNAP_ORIG: '',
  GIO_MODULE_DIR: '/home/u/snap/code/common/.cache/gio-modules',
  GIO_MODULE_DIR_VSCODE_SNAP_ORIG: '',
  GTK_MODULES: 'gail:atk-bridge',
  LOCPATH: '/snap/code/255/usr/lib/locale',
  XDG_DATA_HOME: '/home/u/snap/code/255/.local/share',
  XDG_DATA_DIRS:
    '/home/u/snap/code/255/.local/share:/home/u/snap/code/255:/snap/code/255/usr/share:/usr/share/ubuntu:/usr/local/share/',
}

describe('cleanSnapEnv', () => {
  it('removes VS Code snap overrides and their _ORIG markers', () => {
    const env = cleanSnapEnv(vscodeSnapEnv)
    expect(env.GTK_PATH).toBeUndefined()
    expect(env.GDK_BACKEND).toBeUndefined()
    expect(env.GIO_MODULE_DIR).toBeUndefined()
    expect(env.LOCPATH).toBeUndefined()
    expect(env.XDG_DATA_HOME).toBeUndefined()
    expect(Object.keys(env).some((k) => k.endsWith('_VSCODE_SNAP_ORIG'))).toBe(false)
  })

  it('keeps system data dirs and unrelated variables', () => {
    const env = cleanSnapEnv(vscodeSnapEnv)
    expect(env.XDG_DATA_DIRS).toBe('/usr/share/ubuntu:/usr/local/share/')
    expect(env.GTK_MODULES).toBe('gail:atk-bridge')
    expect(env.HOME).toBe('/home/u')
  })

  it('restores a non-empty original value', () => {
    const env = cleanSnapEnv({ GDK_BACKEND: 'x11', GDK_BACKEND_VSCODE_SNAP_ORIG: 'wayland' })
    expect(env.GDK_BACKEND).toBe('wayland')
  })

  it('leaves a normal desktop environment untouched', () => {
    const normal = { HOME: '/home/u', XDG_DATA_DIRS: '/usr/share/ubuntu:/usr/share/:/var/lib/snapd/desktop' }
    expect(cleanSnapEnv(normal)).toEqual(normal)
  })
})
