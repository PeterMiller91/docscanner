// Google und Claude im Arbeitsspeicher, für Tests und "npm run dev". Wird nie ausgeliefert.
import { createHash } from 'node:crypto'
import { GEMEINSAM } from '../shared/dokument.ts'
import { verarbeite } from '../server/verarbeitung.ts'
import type { Erkenner, Speicher, Umgebung } from '../server/umgebung.ts'

export interface Datei { id: string; name: string; mimeType: string; parents: string[]; trashed: boolean; inhalt?: Uint8Array }
interface Blatt { sheetId: number; title: string; zeilen: unknown[][] }

const antwort = (daten: unknown, status = 200) => Response.json(daten, { status })

export class SimuliertesGoogle {
  dateien = new Map<string, Datei>()
  tabellen = new Map<string, Blatt[]>()
  freigaben: { id: string; email: string }[] = []
  widerrufen = false
  offline = false
  private uploads = new Map<string, Datei>()
  private zaehler = 0

  private neu = () => `sim${++this.zaehler}`
  pfad(d: Datei): string {
    const e = this.dateien.get(d.parents[0]!)
    return (e ? `${this.pfad(e)}/` : '') + d.name
  }
  pfade = () => [...this.dateien.values()].filter((d) => !d.trashed).map((d) => this.pfad(d))
  blatt(name: string): Blatt {
    return [...this.tabellen.values()].flat().find((b) => b.title === name)!
  }

  fetch = (async (eingabe: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(eingabe))
    const methode = init.method ?? 'GET'
    const p = url.searchParams
    if (this.offline) return antwort({ error: 'backendError' }, 503)

    if (url.host === 'oauth2.googleapis.com') {
      const f = init.body as URLSearchParams
      if (f.get('grant_type') === 'refresh_token') {
        return this.widerrufen ? antwort({ error: 'invalid_grant' }, 400) : antwort({ access_token: 'zugang', expires_in: 3600 })
      }
      const [email, scope, nonce, pkce] = Buffer.from(f.get('code')!, 'base64url').toString().split('|')
      if (!f.get('code_verifier') || createHash('sha256').update(f.get('code_verifier')!).digest('base64url') !== pkce) return antwort({ error: 'invalid_grant' }, 400)
      const inhalt = Buffer.from(JSON.stringify({ email, email_verified: true, aud: f.get('client_id'), iss: 'https://accounts.google.com', exp: Math.floor(Date.now() / 1000) + 3600, nonce })).toString('base64url')
      return antwort({ access_token: 'zugang', expires_in: 3600, refresh_token: 'dauer', scope, id_token: `x.${inhalt}.x` })
    }
    if (new Headers(init.headers).get('Authorization') !== 'Bearer zugang') return antwort({}, 401)
    const inhalt = typeof init.body === 'string' ? JSON.parse(init.body) : undefined

    if (url.host === 'sheets.googleapis.com') return this.sheets(url, methode, inhalt)

    if (url.pathname === '/upload/drive/v3/files') {
      const sitzung = p.get('upload_id')
      if (!sitzung) {
        if (this.dateien.has(inhalt.id)) return antwort({}, 409)
        const s = this.neu()
        this.uploads.set(s, { ...inhalt, trashed: false })
        return new Response(null, { headers: { Location: `${url.origin}${url.pathname}?upload_id=${s}` } })
      }
      const d = this.uploads.get(sitzung)!
      this.dateien.set(d.id, { ...d, inhalt: init.body as Uint8Array })
      return antwort({ id: d.id })
    }

    const [id, unter] = url.pathname.replace('/drive/v3/files', '').split('/').filter(Boolean)
    if (id === 'generateIds') return antwort({ ids: [this.neu()] })
    if (!id && methode === 'POST') {
      const d: Datei = { id: this.neu(), trashed: false, ...inhalt }
      this.dateien.set(d.id, d)
      if (d.mimeType.endsWith('spreadsheet')) this.tabellen.set(d.id, [{ sheetId: 0, title: 'Tabellenblatt1', zeilen: [] }])
      return antwort({ id: d.id })
    }
    if (!id) {
      const m = /^name = '(.*)' and '(.*)' in parents and mimeType = '(.*)' and trashed = false$/.exec(p.get('q')!)
      if (!m) return antwort({ error: 'invalid q' }, 400)
      const name = m[1]!.replace(/\\(.)/g, '$1')
      const files = [...this.dateien.values()].filter((d) => d.name === name && d.parents.includes(m[2]!) && d.mimeType === m[3] && !d.trashed)
      return antwort({ files: files.map((d) => ({ id: d.id })) })
    }
    const d = this.dateien.get(id)
    if (!d) return antwort({}, 404)
    if (unter === 'permissions') {
      if (methode === 'POST') this.freigaben.push({ id, email: inhalt.emailAddress })
      return antwort({ permissions: this.freigaben.filter((f) => f.id === id).map((f) => ({ emailAddress: f.email })) })
    }
    if (methode === 'PATCH') {
      Object.assign(d, inhalt)
      const weg = p.get('removeParents')?.split(',') ?? []
      d.parents = [...d.parents.filter((x) => !weg.includes(x)), ...(p.get('addParents') ? [p.get('addParents')!] : [])]
    }
    return antwort({ id, parents: d.parents, webViewLink: `https://drive.google.com/file/d/${id}/view` })
  }) as typeof fetch

  private sheets(url: URL, methode: string, inhalt: any): Response {
    const m = /^\/v4\/spreadsheets\/([^/:]+)(:batchUpdate|\/values\/(.+?)(:append)?)?$/.exec(decodeURIComponent(url.pathname))
    const blaetter = m && this.tabellen.get(m[1]!)
    if (!m || !blaetter) return antwort({}, 404)
    if (m[2] === ':batchUpdate') {
      for (const r of inhalt.requests) {
        if (r.addSheet) blaetter.push({ sheetId: blaetter.length, title: r.addSheet.properties.title, zeilen: [] })
        else blaetter.find((b) => b.sheetId === r.updateSheetProperties.properties.sheetId)!.title = r.updateSheetProperties.properties.title
      }
      return antwort({})
    }
    if (!m[3]) return antwort({ sheets: blaetter.map(({ sheetId, title }) => ({ properties: { sheetId, title } })) })
    const b = /^(\w+)!([A-Z])(\d+):([A-Z])(\d+)?$/.exec(m[3])!
    const blatt = blaetter.find((x) => x.title === b[1])!
    if (methode === 'GET') {
      const bis = b[4]!.charCodeAt(0) - 64
      const values = blatt.zeilen.slice(Number(b[3]) - 1, b[5] ? Number(b[5]) : undefined).map((z) => z.slice(0, bis))
      return antwort(values.length ? { values } : {})
    }
    if (url.searchParams.get('valueInputOption') !== 'RAW') return antwort({}, 400)
    if (m[4]) blatt.zeilen.push(...inhalt.values)
    else inhalt.values.forEach((z: unknown[], i: number) => { blatt.zeilen[Number(b[3]) - 1 + i] = z })
    return antwort({})
  }
}

export function speicherImRam(): Speicher & { daten: Map<string, unknown> } {
  const daten = new Map<string, unknown>()
  return {
    daten,
    json: async <T>(k: string) => structuredClone(daten.get(k) ?? null) as T | null,
    setzeJson: async (k, w) => { daten.set(k, structuredClone(w)) },
    bytes: async (k) => (daten.get(k) as Uint8Array) ?? null,
    setzeBytes: async (k, w) => { daten.set(k, w) },
    liste: async (p) => [...daten.keys()].filter((k) => k.startsWith(p)).sort(),
    loesche: async (k) => { daten.delete(k) },
  }
}

export const beispielErkennung: Erkenner = async () => ({
  kategorie: '01 Wohnen & Energie', person: GEMEINSAM, absender: 'Stadtwerke', titel: 'Jahresabrechnung Strom',
  dokumentdatum: '2026-03-14', frist: '2026-04-01', betrag: 84.2, steuerrelevant: false, unleserliche_seiten: [],
})

export function simulierteUmgebung(verzoegerung = 0) {
  const google = new SimuliertesGoogle()
  const speicher = speicherImRam()
  const laufend: Promise<void>[] = []
  const u: Umgebung = {
    konfiguration: {
      nutzer: [{ email: 'anna@example.com', name: 'Anna' }, { email: 'ben@example.com', name: 'Ben' }],
      clientId: 'client', clientSecret: 'geheim', schluessel: 'nur-fuer-tests-nur-fuer-tests-nur-fuer-tests',
    },
    speicher, fetch: google.fetch, erkenne: beispielErkennung,
    async starteVerarbeitung(id) {
      laufend.push(new Promise((r) => setTimeout(r, verzoegerung)).then(() => verarbeite(u, id)))
    },
  }
  return { u, google, speicher, fertig: () => Promise.all(laufend) }
}
