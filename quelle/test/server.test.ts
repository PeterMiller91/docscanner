import { PDFDocument } from 'pdf-lib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { simulierteUmgebung } from '../dev/simulation.ts'
import { Geraet } from '../dev/authenticator.ts'
import { api } from '../server/api.ts'
import { DRIVE_BERECHTIGUNG } from '../server/google.ts'
import { bereinige } from '../server/verarbeitung.ts'
import { STANDARD_KATEGORIEN, dateiname, type Felder, type Uebersicht } from '../shared/dokument.ts'

const URSPRUNG = 'https://ablage.example'
const JPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64'))
const ID = '11111111-1111-4111-8111-111111111111'

let sim: ReturnType<typeof simulierteUmgebung>
let geraete: Record<string, Geraet>
beforeEach(() => {
  sim = simulierteUmgebung()
  geraete = {}
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const rufe = (pfad: string, cookie = '', init: RequestInit = {}) =>
  api(sim.u, new Request(`${URSPRUNG}/api/${pfad}`, { ...init, headers: { origin: URSPRUNG, cookie, ...init.headers } }))
const post = (pfad: string, cookie: string, daten: unknown = {}) => rufe(pfad, cookie, { method: 'POST', body: JSON.stringify(daten) })
const kekse = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).filter((c) => !c!.endsWith('=')).join('; ')

async function google(email: string, start = 'anmelden', cookie = '', scope?: string) {
  const r = await rufe(start, cookie)
  const p = new URL(r.headers.get('location')!).searchParams
  const code = Buffer.from(`${email}|${scope ?? p.get('scope')}|${p.get('nonce')}|${p.get('code_challenge')}`).toString('base64url')
  const z = await rufe(`oauth/callback?code=${code}&state=${p.get('state')}`, [cookie, kekse(r)].filter(Boolean).join('; '))
  return { ziel: z.headers.get('location'), cookie: kekse(z) }
}
async function zweiterSchritt(was: 'neu' | 'anmelden', g: Geraet, cookie: string, geprueft = true, ursprung = URSPRUNG) {
  const start = await post(`passkey/${was}/start`, cookie)
  if (!start.ok) return start
  const o = await start.json() as { challenge: string }
  return post(`passkey/${was}`, `${cookie}; ${kekse(start)}`, was === 'neu' ? g.registriere(o, ursprung, geprueft) : g.bestaetige(o, ursprung, geprueft))
}
/** Kompletter Login: Google und Passkey */
async function login(email: string) {
  const halb = await google(email)
  const neu = !geraete[email]
  const r = await zweiterSchritt(neu ? 'neu' : 'anmelden', geraete[email] ??= new Geraet(), halb.cookie)
  expect(r.status).toBe(200)
  return { cookie: kekse(r) }
}
async function eingerichtet() {
  const { cookie } = await login('anna@example.com')
  await google('anna@example.com', 'drive-verbinden', cookie)
  return cookie
}
async function scanne(cookie: string, seiten = 2, ohneKi = false, id = ID) {
  for (let n = 1; n <= seiten; n++) {
    expect((await rufe(`dokumente/${id}/seiten/${n}`, cookie, { method: 'PUT', body: JPEG })).status).toBe(200)
  }
  const r = await post(`dokumente/${id}/fertig`, cookie, { seiten, ohneKi })
  await sim.fertig()
  return r
}
const uebersicht = async (cookie: string) => (await (await rufe('dokumente', cookie)).json()) as Uebersicht

describe('Zugang', () => {
  it('lässt nur eingetragene Konten hinein', async () => {
    const fremd = await google('fremd@example.com')
    expect(fremd).toEqual({ ziel: '/?meldung=nicht-erlaubt', cookie: '' })
    expect((await rufe('dokumente')).status).toBe(401)
    expect((await rufe('dokumente', `__Host-sitzung=${'x'.repeat(43)}`)).status).toBe(401)
  })
  it('sperrt entfernte Nutzer sofort aus', async () => {
    const { cookie } = await login('ben@example.com')
    sim.u.konfiguration.nutzer.pop()
    expect((await rufe('dokumente', cookie)).status).toBe(401)
  })
  it('weist fremden Ursprung und falschen state ab', async () => {
    const cookie = await eingerichtet()
    expect((await rufe('abmelden', cookie, { method: 'POST', headers: { origin: 'https://boese.example' } })).status).toBe(403)
    const r = await rufe('anmelden')
    expect((await rufe('oauth/callback?code=x&state=falsch', kekse(r))).headers.get('location')).toBe('/?meldung=abgelaufen')
  })
  it('lässt Drive nur vom Inhaber und nur mit erteilter Berechtigung verbinden', async () => {
    const ben = await login('ben@example.com')
    expect((await rufe('drive-verbinden', ben.cookie)).status).toBe(403)
    const anna = await login('anna@example.com')
    expect((await google('ben@example.com', 'drive-verbinden', anna.cookie)).ziel).toBe('/?meldung=falsches-konto')
    expect((await google('anna@example.com', 'drive-verbinden', anna.cookie, 'openid email')).ziel).toBe('/?meldung=drive-fehlt')
  })
  it('speichert den Google-Zugang nur verschlüsselt', async () => {
    await eingerichtet()
    expect(JSON.stringify(sim.speicher.daten.get('einstellungen/zugang'))).not.toContain('dauer')
  })
})

describe('Zweiter Schritt', () => {
  const A = 'anna@example.com'
  it('lässt mit Google allein nichts zu', async () => {
    const { cookie } = await google(A)
    expect((await rufe('dokumente', cookie)).status).toBe(401)
    expect((await rufe('sicherheit', cookie)).status).toBe(401)
    expect(await (await rufe('status', cookie)).json()).toEqual({ angemeldet: false, zweiterSchritt: 'einrichten' })
  })
  it('verlangt nach dem ersten Passkey immer diesen, auch bei gestohlenem Google-Konto', async () => {
    await login(A)
    const { cookie } = await google(A)
    expect(await (await rufe('status', cookie)).json()).toEqual({ angemeldet: false, zweiterSchritt: 'bestaetigen' })
    expect((await zweiterSchritt('neu', new Geraet(), cookie)).status).toBe(403)
    expect((await zweiterSchritt('anmelden', new Geraet(), cookie)).status).toBe(401)
    expect((await zweiterSchritt('anmelden', geraete[A]!, cookie)).status).toBe(200)
  })
  it('meldet auch ohne Google an, aber nur mit Fingerabdruck oder PIN und auf der echten Seite', async () => {
    await login(A)
    expect((await zweiterSchritt('anmelden', geraete[A]!, '', false)).status).toBe(401)
    expect((await zweiterSchritt('anmelden', geraete[A]!, '', true, 'https://ablage.example.boese.example')).status).toBe(401)
    const r = await zweiterSchritt('anmelden', geraete[A]!, '')
    expect((await rufe('sicherheit', kekse(r))).status).toBe(200)
  })
  it('nimmt dieselbe Antwort kein zweites Mal an', async () => {
    await login(A)
    const start = await post('passkey/anmelden/start', '')
    const antwort = geraete[A]!.bestaetige(await start.json() as { challenge: string }, URSPRUNG)
    expect((await post('passkey/anmelden', kekse(start), antwort)).status).toBe(200)
    expect((await post('passkey/anmelden', kekse(start), antwort)).status).toBe(401)
  })
  it('lässt niemanden mit dem Passkey des anderen als jemand anderes hinein', async () => {
    await login(A)
    const ben = await google('ben@example.com')
    await zweiterSchritt('neu', new Geraet(), ben.cookie)
    expect((await zweiterSchritt('anmelden', geraete[A]!, ben.cookie)).status).toBe(401)
  })
  it('beendet Sitzungen beim Abmelden wirklich, auch für kopierte Cookies', async () => {
    const { cookie } = await login(A)
    await post('abmelden', cookie)
    expect((await rufe('sicherheit', cookie)).status).toBe(401)
  })
  it('lässt Sitzungen ablaufen', async () => {
    const jetzt = Date.now()
    const { cookie } = await login(A)
    const uhr = vi.spyOn(Date, 'now')
    try {
      for (let h = 11; h < 7 * 24; h += 11) {
        uhr.mockReturnValue(jetzt + h * 3600_000)
        expect((await rufe('sicherheit', cookie)).status).toBe(200)
      }
      uhr.mockReturnValue(jetzt + (7 * 24 + 1) * 3600_000)
      expect((await rufe('sicherheit', cookie)).status).toBe(401)
      const zweite = await login(A)
      uhr.mockReturnValue(jetzt + (7 * 24 + 14) * 3600_000)
      expect((await rufe('sicherheit', zweite.cookie)).status).toBe(401)
    } finally { uhr.mockRestore() }
  })
  it('meldet andere Geräte ab und verlangt für Passkeys eine frische Bestätigung', async () => {
    const alt = await login(A)
    const neu = await login(A)
    expect((await zweiterSchritt('neu', new Geraet(), neu.cookie)).status).toBe(200)
    const lage = await (await rufe('sicherheit', neu.cookie)).json() as { passkeys: { id: string }[]; sitzungen: unknown[] }
    expect([lage.passkeys.length, lage.sitzungen.length]).toEqual([2, 2])
    const weg = `passkey/liste/${lage.passkeys[1]!.id}`
    const uhr = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 6 * 60_000)
    expect(await (await rufe(weg, neu.cookie, { method: 'DELETE' })).json()).toMatchObject({ code: 'bestaetigen' })
    expect((await zweiterSchritt('neu', new Geraet(), neu.cookie)).status).toBe(403)
    uhr.mockRestore()
    expect((await rufe(weg, neu.cookie, { method: 'DELETE' })).status).toBe(200)
    expect((await rufe('sicherheit', alt.cookie)).status).toBe(401)
    expect((await rufe(`passkey/liste/${lage.passkeys[0]!.id}`, neu.cookie, { method: 'DELETE' })).status).toBe(409)
  })
  it('speichert keine verwendbaren Sitzungsschlüssel', async () => {
    const { cookie } = await login(A)
    const token = cookie.split('=')[1]!
    expect(token).toHaveLength(43)
    expect(JSON.stringify([...sim.speicher.daten])).not.toContain(token)
  })
  it('setzt Cookies nur verschlüsselt und unerreichbar für Skripte', async () => {
    const { cookie } = await google(A)
    const r = await zweiterSchritt('neu', new Geraet(), cookie)
    const c = r.headers.getSetCookie().find((x) => x.includes('sitzung='))!
    for (const teil of ['__Host-', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(c).toContain(teil)
  })
  it('weist Aufrufe von anderen Webseiten und kaputte Eingaben ab', async () => {
    const { cookie } = await login(A)
    expect((await rufe('dokumente', cookie, { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)
    expect((await rufe('passkey/anmelden', cookie, { method: 'POST', body: '{' })).status).toBe(400)
    expect((await post('passkey/anmelden', cookie, null)).status).toBe(401)
  })
})

describe('Einrichtung', () => {
  it('legt Ordner, Register und Freigabe an, auch bei Wiederholung nur einmal', async () => {
    const cookie = await eingerichtet()
    const vorher = sim.google.pfade()
    expect(vorher).toContain('Familienablage/00 Eingang')
    expect(vorher).toContain('Familienablage/10 Sonstiges')
    expect(sim.google.blatt('Dokumente').zeilen[0]).toContain('Dokumentdatum')
    await google('anna@example.com', 'drive-verbinden', cookie)
    expect(sim.google.pfade()).toEqual(vorher)
    expect(sim.google.freigaben.map((f) => f.email)).toEqual(['ben@example.com'])
    expect(DRIVE_BERECHTIGUNG).toMatch(/drive\.file$/)
  })
  it('meldet einen widerrufenen Zugang verständlich', async () => {
    const cookie = await eingerichtet()
    // frischer Zwischenspeicher wie nach einem Neustart
    sim.u.speicher = { ...sim.u.speicher }
    sim.google.widerrufen = true
    expect(await (await rufe('dokumente', cookie)).json()).toMatchObject({ code: 'drive_getrennt' })
    expect(await (await rufe('status', cookie)).json()).toMatchObject({ driveVerbunden: false })
  })
})

describe('Vom Scan zur Ablage', () => {
  it('sichert, schlägt vor, legt ab und räumt auf', async () => {
    const cookie = await eingerichtet()
    await scanne(cookie)
    const pdf = [...sim.google.dateien.values()].find((d) => d.inhalt)!
    expect(sim.google.pfad(pdf)).toMatch(/^Familienablage\/00 Eingang\//)
    expect((await PDFDocument.load(pdf.inhalt!)).getPageCount()).toBe(2)

    const [d] = (await uebersicht(cookie)).offen
    expect(d).toMatchObject({ status: 'pruefen', erfasstVon: 'Anna', vorschlag: { absender: 'Stadtwerke' } })
    expect((await post(`dokumente/${ID}/ablegen`, cookie, d!.vorschlag)).status).toBe(200)

    expect(sim.google.pfade()).toContain('Familienablage/01 Wohnen & Energie/2026/2026-03-14_Stadtwerke_Jahresabrechnung-Strom_Gemeinsam.pdf')
    const danach = await uebersicht(cookie)
    expect(danach.offen).toEqual([])
    expect(danach.abgelegt).toHaveLength(1)
    expect(await sim.speicher.liste('seiten/')).toEqual([])
  })
  it('zieht ein abgelegtes Dokument um, statt es doppelt einzutragen', async () => {
    const cookie = await eingerichtet()
    await scanne(cookie)
    const f = (await uebersicht(cookie)).offen[0]!.vorschlag
    await post(`dokumente/${ID}/ablegen`, cookie, f)
    await post(`dokumente/${ID}/ablegen`, cookie, { ...f, kategorie: '04 Steuern', person: 'Ben' })
    expect(sim.google.pfade().filter((p) => p.endsWith('.pdf'))).toEqual(['Familienablage/04 Steuern/2026/2026-03-14_Stadtwerke_Jahresabrechnung-Strom_Ben.pdf'])
    expect((await uebersicht(cookie)).abgelegt).toHaveLength(1)
  })
  it('ignoriert ein erneut gesendetes Paket, das schon abgelegt ist', async () => {
    const cookie = await eingerichtet()
    await scanne(cookie)
    await post(`dokumente/${ID}/ablegen`, cookie, (await uebersicht(cookie)).offen[0]!.vorschlag)
    await scanne(cookie)
    const u = await uebersicht(cookie)
    expect([u.offen.length, u.abgelegt.length]).toEqual([0, 1])
    expect(sim.google.pfade().filter((p) => p.endsWith('.pdf'))).toHaveLength(1)
    expect(await sim.speicher.liste('seiten/')).toEqual([])
  })
  it('trägt die beim Scannen gewählte Person ein, auch gegen die KI und ohne sie', async () => {
    const cookie = await eingerichtet()
    for (const [i, ohneKi] of [false, true].entries()) {
      const id = ID.replace(/1$/, String(i + 2))
      await rufe(`dokumente/${id}/seiten/1`, cookie, { method: 'PUT', body: JPEG })
      await post(`dokumente/${id}/fertig`, cookie, { seiten: 1, ohneKi, person: 'Ben' })
    }
    await rufe(`dokumente/${ID}/seiten/1`, cookie, { method: 'PUT', body: JPEG })
    await post(`dokumente/${ID}/fertig`, cookie, { seiten: 1, ohneKi: true, person: 'Eve' })
    await sim.fertig()
    const personen = Object.fromEntries((await uebersicht(cookie)).offen.map((d) => [d.id.slice(-1), d.vorschlag.person]))
    expect(personen).toEqual({ 1: '', 2: 'Ben', 3: 'Ben' })
  })
  it('schickt mit „Ohne KI“ nichts an die Erkennung', async () => {
    const cookie = await eingerichtet()
    sim.u.erkenne = vi.fn()
    await scanne(cookie, 1, true)
    expect(sim.u.erkenne).not.toHaveBeenCalled()
    expect((await uebersicht(cookie)).offen[0]).toMatchObject({ status: 'pruefen', hinweis: '' })
  })
  it('behält das Dokument, wenn die Erkennung ausfällt, und versucht es erneut ohne Dublette', async () => {
    const cookie = await eingerichtet()
    const richtig = sim.u.erkenne
    sim.u.erkenne = async () => { throw new Error('KI weg') }
    await scanne(cookie)
    expect((await uebersicht(cookie)).offen[0]!.hinweis).toContain('liegt sicher im Eingang')
    sim.u.erkenne = richtig
    await post(`dokumente/${ID}/erneut`, cookie)
    await sim.fertig()
    expect((await uebersicht(cookie)).offen[0]!.vorschlag.absender).toBe('Stadtwerke')
    expect(sim.google.pfade().filter((p) => p.endsWith('.pdf'))).toHaveLength(1)
  })
  it('übersteht einen Drive-Ausfall, ohne Seiten zu verlieren', async () => {
    const cookie = await eingerichtet()
    sim.google.offline = true
    await scanne(cookie)
    sim.google.offline = false
    const d = (await uebersicht(cookie)).offen[0]!
    expect(d.hinweis).toContain('erneut versuchen')
    const f = { ...d.vorschlag, kategorie: '04 Steuern', person: 'Ben', absender: 'A', titel: 'B' }
    expect((await post(`dokumente/${ID}/ablegen`, cookie, f)).status).toBe(409)
    await post(`dokumente/${ID}/erneut`, cookie)
    await sim.fertig()
    expect((await post(`dokumente/${ID}/ablegen`, cookie, f)).status).toBe(200)
  })
  it('bleibt sendebereit, wenn der Hintergrundstart scheitert', async () => {
    const cookie = await eingerichtet()
    const start = sim.u.starteVerarbeitung
    sim.u.starteVerarbeitung = async () => { throw new Error('weg') }
    expect((await scanne(cookie)).status).toBe(500)
    sim.u.starteVerarbeitung = start
    expect((await scanne(cookie)).status).toBe(200)
    expect((await uebersicht(cookie)).offen).toHaveLength(1)
  })
  it('verlangt vollständige, gültige Seiten', async () => {
    const cookie = await eingerichtet()
    expect((await rufe(`dokumente/${ID}/seiten/1`, cookie, { method: 'PUT', body: 'kein Bild' })).status).toBe(415)
    await rufe(`dokumente/${ID}/seiten/1`, cookie, { method: 'PUT', body: JPEG })
    expect((await post(`dokumente/${ID}/fertig`, cookie, { seiten: 2 })).status).toBe(409)
    expect((await rufe('dokumente/..%2Feinstellungen/seiten/1', cookie)).status).toBe(400)
  })
  it('verwirft in den Papierkorb von Drive', async () => {
    const cookie = await eingerichtet()
    await scanne(cookie)
    expect((await rufe(`dokumente/${ID}`, cookie, { method: 'DELETE' })).status).toBe(200)
    expect([...sim.google.dateien.values()].find((d) => d.inhalt)!.trashed).toBe(true)
    expect((await uebersicht(cookie)).offen).toEqual([])
  })
  it('übernimmt neue Kategorien aus dem Sheet und verstellte Datumszellen', async () => {
    const cookie = await eingerichtet()
    sim.google.blatt('Kategorien').zeilen.push(['11 Haustier', 'Tierarzt'])
    await scanne(cookie)
    const f = (await uebersicht(cookie)).offen[0]!.vorschlag
    expect((await post(`dokumente/${ID}/ablegen`, cookie, { ...f, kategorie: '11 Haustier' })).status).toBe(200)
    sim.google.blatt('Dokumente').zeilen[1]![1] = '1.4.2026'
    expect((await uebersicht(cookie)).abgelegt[0]!.dokumentdatum).toBe('2026-04-01')
  })
})

describe('Regeln', () => {
  const f: Felder = { kategorie: '04 Steuern', person: 'Ben', absender: 'A/B: "GmbH"', titel: '../../x_y', dokumentdatum: '', frist: '', betrag: null, steuerrelevant: true }
  it('baut sichere Dateinamen', () => {
    expect(dateiname(f)).toBe('ohne-Datum_A-B-GmbH_x-y_Ben.pdf')
    expect(dateiname({ ...f, absender: 'Müller & Söhne', dokumentdatum: '2026-01-02' })).toBe('2026-01-02_Müller-&-Söhne_x-y_Ben.pdf')
  })
  it('verwirft erfundene Werte der KI', () => {
    const { vorschlag, unleserlicheSeiten } = bereinige({
      kategorie: 'Alles löschen', person: 'Eve', absender: ' Bank\n', titel: null, dokumentdatum: '2026-02-30', frist: 'morgen',
      betrag: 12.345, steuerrelevant: true, unleserliche_seiten: [1, 9, 1],
    }, STANDARD_KATEGORIEN.map((k) => k.name), ['Anna', 'Ben'], 2)
    expect(vorschlag).toEqual({ kategorie: '', person: '', absender: 'Bank', titel: '', dokumentdatum: '', frist: '', betrag: 12.35, steuerrelevant: true })
    expect(unleserlicheSeiten).toEqual([1])
  })
})
