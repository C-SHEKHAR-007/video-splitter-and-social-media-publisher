// Copies the current version's installers out of dist/ (which every `npm run dist` rewrites) into
// ~/Releases/reel-studio/<version>/ with a SHA256SUMS file. Never overwrites an archived release.
// RELEASES_DIR overrides the destination root.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = [`reel-studio_${version}_amd64.deb`, `Reel Studio-${version}.AppImage`].map((f) =>
  join(root, 'dist', f),
)
const dest = join(process.env.RELEASES_DIR || join(homedir(), 'Releases'), 'reel-studio', version)

const missing = files.filter((f) => !existsSync(f))
if (missing.length) {
  console.error(`Not built yet: ${missing.map((f) => basename(f)).join(', ')}. Run npm run dist first.`)
  process.exit(1)
}
if (existsSync(dest)) {
  console.error(`${dest} already exists. Bump the version instead of replacing a released build.`)
  process.exit(1)
}

mkdirSync(dest, { recursive: true })
const sums = files.map((f) => {
  copyFileSync(f, join(dest, basename(f)))
  const hash = createHash('sha256')
    .update(readFileSync(join(dest, basename(f))))
    .digest('hex')
  return `${hash}  ${basename(f)}`
})
writeFileSync(join(dest, 'SHA256SUMS'), `${sums.join('\n')}\n`)
console.log(`Archived ${version} to ${dest}`)
console.log(`Tag it if you haven't: git tag -a v${version} -m "Reel Studio ${version}"`)
