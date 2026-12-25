// Baut nach plesk/. Der Ordner wird eingecheckt, damit auf dem Server ein "git pull" genügt.
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { build as buendle } from 'esbuild'
import { build } from 'vite'

await rm('plesk/web', { recursive: true, force: true })
await build({ logLevel: 'warn', build: { outDir: 'plesk/web' } })
await buendle({
  entryPoints: ['server/start.ts'], outfile: 'plesk/app.js',
  bundle: true, platform: 'node', format: 'cjs', target: 'node20', minify: true, legalComments: 'none', logLevel: 'warning',
})

const hash = createHash('sha256')
hash.update(await readFile('plesk/app.js'))
for (const d of (await readdir('plesk/web', { recursive: true })).sort()) hash.update(d)
hash.update(await readFile('plesk/web/index.html'))
// Passenger startet die App neu, sobald sich das Änderungsdatum dieser Datei ändert. Das erledigt der Pull.
await mkdir('plesk/tmp', { recursive: true })
await writeFile('plesk/tmp/restart.txt', `${hash.digest('hex').slice(0, 16)}\n`)
console.log('Fertig: plesk/')
