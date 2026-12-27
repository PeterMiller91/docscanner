import { AppFehler, type Umgebung } from './umgebung.ts'
import { entschluessle, verschluessle } from './krypto.ts'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const DRIVE = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'
const ZUGANG = 'einstellungen/zugang'

export const DRIVE_BERECHTIGUNG = 'https://www.googleapis.com/auth/drive.file'
export const ORDNER = 'application/vnd.google-apps.folder'
export const TABELLE = 'application/vnd.google-apps.spreadsheet'

interface TokenAntwort {
  access_token: string
  expires_in: number
  refresh_token?: string
  id_token?: string
  scope?: string
  error?: string
}

const getrennt = () =>
  new AppFehler(409, 'Google Drive ist nicht verbunden. Bitte neu verbinden.', 'drive_getrennt')

export async function tauscheCode(u: Umgebung, code: string, rueckadresse: string, verifizierer: string): Promise<TokenAntwort> {
  const r = await u.fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      code, code_verifier: verifizierer, redirect_uri: rueckadresse, grant_type: 'authorization_code',
      client_id: u.konfiguration.clientId, client_secret: u.konfiguration.clientSecret,
    }),
  })
  const daten = (await r.json()) as TokenAntwort
  if (!r.ok) throw new AppFehler(502, `Google-Anmeldung fehlgeschlagen (${daten.error ?? r.status}).`)
  return daten
}

/** Das Token kommt direkt per TLS von Google, deshalb genügt hier das Lesen ohne Signaturprüfung. */
export function leseEmail(idToken: string | undefined, clientId: string, nonce: string): string | null {
  const teil = idToken?.split('.')[1]
  if (!teil) return null
  const p = JSON.parse(Buffer.from(teil, 'base64url').toString()) as {
    email?: string; email_verified?: boolean; aud?: string; iss?: string; exp?: number; nonce?: string
  }
  const echt = p.aud === clientId && p.nonce === nonce && (p.exp ?? 0) * 1000 > Date.now()
    && (p.iss === 'https://accounts.google.com' || p.iss === 'accounts.google.com')
  return echt && p.email_verified === true && p.email ? p.email.toLowerCase() : null
}

export async function speichereZugang(u: Umgebung, refreshToken: string): Promise<void> {
  await u.speicher.setzeJson(ZUGANG, { token: verschluessle(u.konfiguration.schluessel, refreshToken) })
  zwischenspeicher.delete(u.speicher)
}

export const istVerbunden = async (u: Umgebung) => (await u.speicher.json(ZUGANG)) !== null

const zwischenspeicher = new WeakMap<object, { token: string; bis: number }>()

export class Google {
  constructor(private u: Umgebung) {}

  private async token(): Promise<string> {
    const alt = zwischenspeicher.get(this.u.speicher)
    if (alt && alt.bis > Date.now()) return alt.token
    const zugang = await this.u.speicher.json<{ token: string }>(ZUGANG)
    if (!zugang) throw getrennt()
    const r = await this.u.fetch(TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        refresh_token: entschluessle(this.u.konfiguration.schluessel, zugang.token),
        grant_type: 'refresh_token',
        client_id: this.u.konfiguration.clientId, client_secret: this.u.konfiguration.clientSecret,
      }),
    })
    const daten = (await r.json()) as TokenAntwort
    if (daten.error === 'invalid_grant') {
      await this.u.speicher.loesche(ZUGANG)
      throw getrennt()
    }
    if (!r.ok) throw new AppFehler(502, `Google antwortet nicht wie erwartet (${daten.error ?? r.status}).`)
    zwischenspeicher.set(this.u.speicher, { token: daten.access_token, bis: Date.now() + (daten.expires_in - 120) * 1000 })
    return daten.access_token
  }

  private async rufe(url: string, init: RequestInit = {}, erlaubt: number[] = []): Promise<Response> {
    const kopf = new Headers(init.headers)
    kopf.set('Authorization', `Bearer ${await this.token()}`)
    const r = await this.u.fetch(url, { ...init, headers: kopf })
    if (!r.ok && !erlaubt.includes(r.status)) {
      console.error('Google-Fehler', r.status, new URL(url).pathname, (await r.text()).slice(0, 500))
      throw new AppFehler(502, `Google hat die Anfrage abgelehnt (${r.status}).`, 'google')
    }
    return r
  }

  private async json<T>(url: string, methode = 'GET', inhalt?: unknown): Promise<T> {
    const r = await this.rufe(url, {
      method: methode,
      ...(inhalt === undefined ? {} : { body: JSON.stringify(inhalt), headers: { 'Content-Type': 'application/json' } }),
    })
    return (await r.json()) as T
  }

  // --- Drive ---

  /** Findet oder erstellt eine Datei ohne Inhalt. Mit drive.file sieht die Suche nur eigene Dateien der App. */
  async finde(name: string, eltern: string, typ = ORDNER): Promise<string> {
    const text = name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
    const q = `name = '${text}' and '${eltern}' in parents and mimeType = '${typ}' and trashed = false`
    const treffer = await this.json<{ files: { id: string }[] }>(
      `${DRIVE}/files?${new URLSearchParams({ q, fields: 'files(id)', orderBy: 'createdTime', pageSize: '1' })}`)
    if (treffer.files[0]) return treffer.files[0].id
    const neu = await this.json<{ id: string }>(`${DRIVE}/files?fields=id`, 'POST', { name, mimeType: typ, parents: [eltern] })
    return neu.id
  }

  async neueId(): Promise<string> {
    const r = await this.json<{ ids: string[] }>(`${DRIVE}/files/generateIds?count=1`)
    return r.ids[0]!
  }

  /** Lädt unter einer vorab vergebenen ID hoch. Ein zweiter Versuch erzeugt so keine Dublette (409). */
  async ladeHoch(id: string, name: string, ordner: string, pdf: Uint8Array): Promise<void> {
    const start = await this.rufe(`${UPLOAD}/files?uploadType=resumable&fields=id`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/pdf',
        'X-Upload-Content-Length': String(pdf.byteLength),
      },
      body: JSON.stringify({ id, name, parents: [ordner], mimeType: 'application/pdf' }),
    }, [409])
    if (start.status === 409) return
    const ziel = start.headers.get('Location')
    if (!ziel) throw new AppFehler(502, 'Google hat keine Upload-Adresse geliefert.', 'google')
    await this.rufe(ziel, { method: 'PUT', body: pdf as BodyInit, headers: { 'Content-Type': 'application/pdf' } }, [409])
  }

  async verschiebe(id: string, name: string, ordner: string): Promise<string> {
    const jetzt = await this.json<{ parents?: string[] }>(`${DRIVE}/files/${id}?fields=parents`)
    const alt = (jetzt.parents ?? []).filter((p) => p !== ordner)
    const p = new URLSearchParams({ fields: 'webViewLink' })
    if (!jetzt.parents?.includes(ordner)) p.set('addParents', ordner)
    if (alt.length) p.set('removeParents', alt.join(','))
    const r = await this.json<{ webViewLink: string }>(`${DRIVE}/files/${id}?${p}`, 'PATCH', { name })
    return r.webViewLink
  }

  async inPapierkorb(id: string): Promise<void> {
    await this.rufe(`${DRIVE}/files/${id}?fields=id`, {
      method: 'PATCH', body: JSON.stringify({ trashed: true }), headers: { 'Content-Type': 'application/json' },
    }, [404])
  }

  async teile(id: string, email: string): Promise<void> {
    const r = await this.json<{ permissions?: { emailAddress?: string }[] }>(
      `${DRIVE}/files/${id}/permissions?fields=permissions(emailAddress)`)
    if (r.permissions?.some((p) => p.emailAddress?.toLowerCase() === email)) return
    await this.json(`${DRIVE}/files/${id}/permissions?sendNotificationEmail=false`, 'POST',
      { type: 'user', role: 'writer', emailAddress: email })
  }

  // --- Sheets ---

  async blaetter(sheet: string): Promise<{ sheetId: number; title: string }[]> {
    const r = await this.json<{ sheets: { properties: { sheetId: number; title: string } }[] }>(
      `${SHEETS}/${sheet}?fields=sheets.properties(sheetId,title)`)
    return r.sheets.map((s) => s.properties)
  }

  async aendere(sheet: string, requests: unknown[]): Promise<void> {
    await this.json(`${SHEETS}/${sheet}:batchUpdate`, 'POST', { requests })
  }

  async lese(sheet: string, bereich: string): Promise<unknown[][]> {
    const r = await this.json<{ values?: unknown[][] }>(
      `${SHEETS}/${sheet}/values/${encodeURIComponent(bereich)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`)
    return r.values ?? []
  }

  // RAW: Text aus Dokumenten darf im Sheet niemals als Formel ausgeführt werden.
  async schreibe(sheet: string, bereich: string, values: unknown[][]): Promise<void> {
    await this.json(`${SHEETS}/${sheet}/values/${encodeURIComponent(bereich)}?valueInputOption=RAW`, 'PUT', { values })
  }

  async haengeAn(sheet: string, bereich: string, values: unknown[][]): Promise<void> {
    await this.json(`${SHEETS}/${sheet}/values/${encodeURIComponent(bereich)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, 'POST', { values })
  }
}
