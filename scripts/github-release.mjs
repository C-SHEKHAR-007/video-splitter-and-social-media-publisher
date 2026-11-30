// Publishes the archived installers of the current version as a GitHub Release (needs `gh auth login`):
// ~/Releases/reel-studio/<version>/ (from `npm run release`) and the notes in docs/releases/v<version>.md.
// It checks first: the tag is pushed and on HEAD, the files match SHA256SUMS, and the release doesn't
// exist yet (a published release is never replaced). RELEASES_DIR overrides the archive root.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const tag = `v${version}`
const dir = join(process.env.RELEASES_DIR || join(homedir(), 'Releases'), 'reel-studio', version)
const notesFile = join(root, 'docs', 'releases', `${tag}.md`)
const files = [`reel-studio_${version}_amd64.deb`, `Reel Studio-${version}.AppImage`, 'SHA256SUMS']

const run = (cmd, args, opts = {}) =>
  (execFileSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts }) ?? '').trim()
const fail = (message) => {
  console.error(message)
  process.exit(1)
}

// 1. The release's files and notes.
for (const f of files)
  if (!existsSync(join(dir, f))) fail(`Missing ${join(dir, f)}. Run npm run release first.`)
if (!existsSync(notesFile)) fail(`Missing release notes: docs/releases/${tag}.md`)

// 2. The files are the ones that were archived.
const sums = readFileSync(join(dir, 'SHA256SUMS'), 'utf8')
for (const line of sums.trim().split('\n')) {
  // "<hash>  <name>": the AppImage's name has a space in it.
  const [, hash, name] =
    /^([0-9a-f]{64}) {2}(.+)$/.exec(line) ?? fail(`Unreadable line in SHA256SUMS: ${line}`)
  const actual = createHash('sha256')
    .update(readFileSync(join(dir, name)))
    .digest('hex')
  if (actual !== hash) fail(`${name} doesn't match SHA256SUMS. Don't publish it; rebuild with a new version.`)
}

// 3. The tag marks this commit and is on GitHub.
let tagged
try {
  tagged = run('git', ['rev-parse', `${tag}^{commit}`])
} catch {
  fail(`No tag ${tag}. Tag the release commit first.`)
}
if (tagged !== run('git', ['rev-parse', 'HEAD'])) fail(`${tag} isn't on the checked-out commit.`)
if (!run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]))
  fail(`${tag} isn't on GitHub yet: git push origin main ${tag}`)

// 4. Never replace a published release.
try {
  run('gh', ['release', 'view', tag], { stdio: 'pipe' })
  fail(`GitHub already has a release ${tag}. Bump the version instead of replacing it.`)
} catch (err) {
  if (err.status === undefined) throw err // gh missing
}

// 5. Publish, with the checksums under the notes.
const notes = `${readFileSync(notesFile, 'utf8').trimEnd()}\n\n## Checksums (SHA-256)\n\n\`\`\`\n${sums.trimEnd()}\n\`\`\`\n`
const tmpNotes = join(mkdtempSync(join(tmpdir(), 'reel-release-')), 'notes.md')
writeFileSync(tmpNotes, notes)
run(
  'gh',
  [
    'release',
    'create',
    tag,
    ...files.map((f) => join(dir, f)),
    '--title',
    `Reel Studio ${version}`,
    '--notes-file',
    tmpNotes,
    '--verify-tag',
    '--latest',
  ],
  { stdio: 'inherit' },
)
console.log(`Published ${tag}: ${run('gh', ['release', 'view', tag, '--json', 'url', '--jq', '.url'])}`)
