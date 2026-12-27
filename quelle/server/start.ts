// Einstieg auf dem Server. Plesk startet die gebündelte Fassung app.js über Phusion Passenger.
import { chmodSync, existsSync, readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer, type ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { parseEnv } from 'node:util'
import { api, hatSitzung } from './api.ts'
import { dateispeicher } from './dateispeicher.ts'
import { erstelleErkenner } from './erkennung.ts'
import { alsRequest, kopfzeilen, sendeAntwort } from './http.ts'
import { Begrenzer, SCHUTZKOPF, absender } from './schutz.ts'
import { AppFehler, leseKonfiguration, type Umgebung } from './umgebung.ts'
import { verarbeite } from './verarbeitung.ts'

const WEB = join(__dirname, 'web')
const DATEN = resolve(process.env.DATEN_ORDNER || join(homedir(), 'scan-ablage'))
const EINSTELLUNGEN = join(DATEN, 'einstellungen.env')

function baueUmgebung(): { u: Umgebung; ursprung: string } {
  const datei = existsSync(EINSTELLUNGEN) ? parseEnv(readFileSync(EINSTELLUNGEN, 'utf8')) : {}
  if (existsSync(EINSTELLUNGEN)) {
    // Der Dateimanager legt Dateien für alle lesbar an, hier stehen aber die Schlüssel.
    for (const [pfad, rechte] of [[DATEN, 0o700], [EINSTELLUNGEN, 0o600]] as const) {
      try { chmodSync(pfad, rechte) } catch (e) { console.warn('Rechte nicht änderbar', e) }
    }
  }
  const env = (name: string) => process.env[name] || datei[name]
  if (!env('NUTZER') && !existsSync(EINSTELLUNGEN)) {
    throw new AppFehler(500, 'Noch nicht eingerichtet. Es fehlt die Datei scan-ablage/einstellungen.env.', 'konfiguration')
  }
  const konfiguration = leseKonfiguration(env)
  const adresse = env('ADRESSE')?.trim() ?? ''
  if (!/^https:\/\/[^/]+\/?$/.test(adresse) && !/^http:\/\/localhost(:\d+)?\/?$/.test(adresse)) {
    throw new AppFehler(500, 'ADRESSE muss so aussehen: https://scan.eure-domain.de', 'konfiguration')
  }
  const u: Umgebung = {
    konfiguration, fetch,
    speicher: dateispeicher(join(DATEN, 'daten')),
    erkenne: erstelleErkenner({ modell: env('CLAUDE_MODELL'), schluessel: env('ANTHROPIC_API_KEY') }),
    async starteVerarbeitung(id) {
      // Läuft nach der Antwort weiter. Bricht ein Neustart sie ab, bietet die App „Erneut versuchen“ an.
      verarbeite(u, id).catch((e) => console.error('Verarbeitung abgebrochen', id, e))
    },
  }
  return { u, ursprung: new URL(adresse).origin }
}

let bereit: ReturnType<typeof baueUmgebung> | undefined

const TYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.bin': 'application/octet-stream',
}

async function datei(res: ServerResponse, pfad: string): Promise<void> {
  const ziel = resolve(WEB, `.${pfad === '/' ? '/index.html' : pfad}`)
  const inhalt = ziel.startsWith(WEB + sep) ? await readFile(ziel).catch(() => null) : null
  if (!inhalt) {
    res.statusCode = 404
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    return void res.end('Nicht gefunden')
  }
  res.setHeader('Content-Type', TYPEN[extname(ziel)] ?? 'application/octet-stream')
  res.setHeader('Cache-Control', pfad.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  res.end(inhalt)
}

const alles = new Begrenzer(600, 6000)
const zugang = new Begrenzer(30, 600)

const server = createServer({ headersTimeout: 15_000, requestTimeout: 120_000, maxHeaderSize: 16_384 }, (req, res) => {
  void (async () => {
    for (const [name, wert] of Object.entries(SCHUTZKOPF)) res.setHeader(name, wert)
    const methode = req.method ?? ''
    if (!['GET', 'HEAD', 'POST', 'PUT', 'DELETE'].includes(methode)) { res.statusCode = 405; return void res.end() }
    const ip = absender(req.headers, req.socket.remoteAddress)
    const fuerZugang = /^\/api\/(anmelden|oauth|passkey)/.test(req.url ?? '')
    if (!alles.erlaubt(ip) || (fuerZugang && !zugang.erlaubt(ip))) {
      res.setHeader('Retry-After', '60')
      return sendeAntwort(res, Response.json({ fehler: 'Zu viele Anfragen. Bitte eine Minute warten.', code: 'fehler' }, { status: 429 }))
    }
    const pfad = decodeURIComponent((req.url ?? '/').split('?')[0]!)
    if (!pfad.startsWith('/api/')) return datei(res, pfad)
    let umgebung: ReturnType<typeof baueUmgebung>
    try {
      // Erst bei Erfolg merken: Nach dem Ergänzen von Einstellungen ist kein Neustart nötig.
      umgebung = bereit ??= baueUmgebung()
    } catch (e) {
      if (!(e instanceof AppFehler)) throw e
      return sendeAntwort(res, Response.json({ fehler: e.message, code: e.code }, { status: e.status }))
    }
    const drin = methode === 'PUT' && await hatSitzung(umgebung.u, kopfzeilen(req, umgebung.ursprung))
    const anfrage = await alsRequest(req, umgebung.ursprung, drin)
    return sendeAntwort(res, anfrage
      ? await api(umgebung.u, anfrage)
      : Response.json({ fehler: 'Die Seite ist zu groß.', code: 'fehler' }, { status: 413 }))
  })().catch((e) => {
    console.error(e)
    if (!res.headersSent) res.statusCode = e instanceof URIError ? 400 : 500
    res.end()
  })
})

// Unter Passenger ist die Portnummer bedeutungslos, lokal gilt PORT.
server.listen(Number(process.env.PORT) || 3000)
