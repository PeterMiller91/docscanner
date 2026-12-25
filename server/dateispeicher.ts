import { randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Speicher } from './umgebung.ts'

const fehlt = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

/** Legt alles als Dateien ab, nur für den eigenen Nutzer lesbar. Schlüssel stammen nie ungeprüft von außen. */
export function dateispeicher(ordner: string): Speicher {
  const pfad = (k: string) => {
    if (!/^[a-z0-9-]+(\/[a-z0-9-]+)+$/.test(k)) throw new Error(`Ungültiger Schlüssel: ${k}`)
    return join(ordner, k)
  }
  const lese = (k: string) => readFile(pfad(k)).catch((e) => { if (fehlt(e)) return null; throw e })
  // Erst vollständig schreiben, dann umbenennen: Ein Abbruch hinterlässt nie eine halbe Datei.
  async function schreibe(k: string, inhalt: string | Uint8Array) {
    const ziel = pfad(k)
    const vorlaeufig = `${ziel}.${randomBytes(6).toString('hex')}.tmp`
    await mkdir(dirname(ziel), { recursive: true, mode: 0o700 })
    await writeFile(vorlaeufig, inhalt, { mode: 0o600 })
    await rename(vorlaeufig, ziel)
  }
  return {
    json: async <T>(k: string) => {
      const b = await lese(k)
      return b ? (JSON.parse(b.toString('utf8')) as T) : null
    },
    setzeJson: (k, w) => schreibe(k, JSON.stringify(w)),
    bytes: async (k) => {
      const b = await lese(k)
      return b ? new Uint8Array(b) : null
    },
    setzeBytes: schreibe,
    liste: async (praefix) => {
      const namen = await readdir(join(ordner, praefix)).catch((e) => { if (fehlt(e)) return []; throw e })
      return namen.filter((n) => !n.endsWith('.tmp')).sort().map((n) => praefix + n)
    },
    loesche: async (k) => {
      await rm(pfad(k), { force: true })
      if (k.startsWith('seiten/')) await rmdir(dirname(pfad(k))).catch(() => {})
    },
  }
}
