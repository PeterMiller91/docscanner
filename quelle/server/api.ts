import { createHash, randomBytes } from 'node:crypto'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import {
  LEERE_FELDER, MAX_SEITEN, MAX_SEITE_BYTES, pruefeFelder,
  type Felder, type OffenesDokument, type Status, type Uebersicht,
} from '../shared/dokument.ts'
import { kategorien, legeAb, leseOrte, leseRegister, richteEin } from './ablage.ts'
import { DRIVE_BERECHTIGUNG, Google, istVerbunden, leseEmail, speichereZugang, tauscheCode } from './google.ts'
import { gleich, mac, pruefe, signiere } from './krypto.ts'
import { AppFehler, inhaber, personen, type Nutzer, type Umgebung } from './umgebung.ts'
import { raeumeAuf, seiteKey, seitenPraefix, vorgangKey, type Vorgang } from './verarbeitung.ts'
import {
  AUFGABE_SEKUNDEN, SITZUNG_LAENGSTENS_MS, anmeldeOptionen, beendeAndere, beendeSitzung, entfernePasskey, geraetename, lage,
  lesePasskeys, leseSitzung, neueOptionen, neueSitzung, pruefeAnmeldung, speicherePasskey, verlangeFrisch, type Aufgabe,
} from './zugang.ts'

const VORSTUFE_SEKUNDEN = 600
const HAENGT_NACH_MS = 6 * 60_000
const VERWAIST_NACH_MS = 24 * 3600_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

type Zweck = 'anmelden' | 'drive'
interface Ablauf { nonce: string; zweck: Zweck }

const json = (daten: unknown, status = 200) =>
  Response.json(daten, { status, headers: { 'Cache-Control': 'no-store' } })

const sicher = (anfrage: Request) => new URL(anfrage.url).protocol === 'https:'
/** Mit __Host- nimmt der Browser das Cookie nur verschlüsselt und nur von genau dieser Adresse an. */
const cookieName = (anfrage: Request, name: string) => (sicher(anfrage) ? `__Host-${name}` : name)

function cookie(anfrage: Request, name: string): string | undefined {
  const voll = `${cookieName(anfrage, name)}=`
  return anfrage.headers.get('cookie')?.split(/;\s*/).find((c) => c.startsWith(voll))?.slice(voll.length)
}

function setzeCookie(anfrage: Request, name: string, wert: string, sekunden: number): string {
  return `${cookieName(anfrage, name)}=${wert}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sekunden}${sicher(anfrage) ? '; Secure' : ''}`
}

function weiter(ziel: string, cookies: string[]): Response {
  const kopf = new Headers({ Location: ziel, 'Cache-Control': 'no-store' })
  for (const c of cookies) kopf.append('Set-Cookie', c)
  return new Response(null, { status: 302, headers: kopf })
}

/** Von Google bestätigt, aber noch ohne Passkey. Erlaubt nur den zweiten Schritt. */
function vorstufe(u: Umgebung, anfrage: Request): Nutzer | null {
  const s = pruefe<{ email: string }>(u.konfiguration.schluessel, 'vorstufe', cookie(anfrage, 'vorstufe'))
  return u.konfiguration.nutzer.find((n) => n.email === s?.email) ?? null
}

export const hatSitzung = async (u: Umgebung, anfrage: Request) => (await leseSitzung(u, cookie(anfrage, 'sitzung'))) !== null

const rueckadresse = (anfrage: Request) => `${new URL(anfrage.url).origin}/api/oauth/callback`

/** Aus der Kennung im signierten Cookie ableiten, statt weitere Geheimnisse zu speichern. */
const abgeleitet = (u: Umgebung, zweck: string, nonce: string) => mac(u.konfiguration.schluessel, zweck, nonce)

function zuGoogle(u: Umgebung, anfrage: Request, zweck: Zweck, email?: string): Response {
  const nonce = randomBytes(16).toString('base64url')
  const p = new URLSearchParams({
    client_id: u.konfiguration.clientId, redirect_uri: rueckadresse(anfrage), response_type: 'code', state: nonce,
    nonce: abgeleitet(u, 'oidc', nonce), code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(abgeleitet(u, 'pkce', nonce)).digest('base64url'),
    scope: zweck === 'drive' ? `openid email ${DRIVE_BERECHTIGUNG}` : 'openid email',
    ...(zweck === 'drive' ? { access_type: 'offline', prompt: 'consent' } : { prompt: 'select_account' }),
    ...(email ? { login_hint: email } : {}),
  })
  const ablauf = signiere(u.konfiguration.schluessel, 'ablauf', { nonce, zweck } satisfies Ablauf, 600)
  return weiter(`https://accounts.google.com/o/oauth2/v2/auth?${p}`, [setzeCookie(anfrage, 'ablauf', ablauf, 600)])
}

async function vonGoogle(u: Umgebung, anfrage: Request): Promise<Response> {
  const url = new URL(anfrage.url)
  const loeschen = setzeCookie(anfrage, 'ablauf', '', 0)
  const zurueck = (meldung: string) => weiter(`/?meldung=${meldung}`, [loeschen])
  const ablauf = pruefe<Ablauf>(u.konfiguration.schluessel, 'ablauf', cookie(anfrage, 'ablauf'))
  const code = url.searchParams.get('code')
  if (!ablauf || !gleich(ablauf.nonce, url.searchParams.get('state') ?? '')) return zurueck('abgelaufen')
  if (!code) return zurueck('abgebrochen')

  const token = await tauscheCode(u, code, rueckadresse(anfrage), abgeleitet(u, 'pkce', ablauf.nonce))
  const email = leseEmail(token.id_token, u.konfiguration.clientId, abgeleitet(u, 'oidc', ablauf.nonce))
  const nutzer = u.konfiguration.nutzer.find((n) => n.email === email)
  if (!nutzer) {
    console.warn('Anmeldung mit nicht zugelassenem Konto abgewiesen')
    return zurueck('nicht-erlaubt')
  }

  if (ablauf.zweck === 'drive') {
    const da = await leseSitzung(u, cookie(anfrage, 'sitzung'))
    if (!da) return zurueck('abgelaufen')
    if (nutzer.email !== inhaber(u.konfiguration).email || da.nutzer.email !== nutzer.email) return zurueck('falsches-konto')
    if (!token.refresh_token || !token.scope?.split(' ').includes(DRIVE_BERECHTIGUNG)) return zurueck('drive-fehlt')
    await speichereZugang(u, token.refresh_token)
    await richteEin(u)
    return weiter('/', [loeschen])
  }
  const halb = signiere(u.konfiguration.schluessel, 'vorstufe', { email: nutzer.email }, VORSTUFE_SEKUNDEN)
  return weiter('/', [loeschen, setzeCookie(anfrage, 'vorstufe', halb, VORSTUFE_SEKUNDEN)])
}

function mitAufgabe(u: Umgebung, anfrage: Request, optionen: { challenge: string }, zweck: Aufgabe['zweck'], email?: string): Response {
  const aufgabe: Aufgabe = { challenge: optionen.challenge, zweck, ...(email ? { email } : {}) }
  const r = json(optionen)
  r.headers.append('Set-Cookie', setzeCookie(anfrage, 'aufgabe', signiere(u.konfiguration.schluessel, 'aufgabe', aufgabe, AUFGABE_SEKUNDEN), AUFGABE_SEKUNDEN))
  return r
}

/** Volle Anmeldung. Die bisherige Sitzung dieses Browsers endet dabei, ein altes Cookie wird wertlos. */
async function oeffne(u: Umgebung, anfrage: Request, nutzer: Nutzer): Promise<Response> {
  await beendeSitzung(u, cookie(anfrage, 'sitzung'))
  const token = await neueSitzung(u, nutzer.email, geraetename(anfrage.headers.get('user-agent')))
  const r = json({ ok: true })
  r.headers.append('Set-Cookie', setzeCookie(anfrage, 'sitzung', token, SITZUNG_LAENGSTENS_MS / 1000))
  for (const weg of ['vorstufe', 'aufgabe']) r.headers.append('Set-Cookie', setzeCookie(anfrage, weg, '', 0))
  return r
}

async function passkey(u: Umgebung, anfrage: Request, was: string | undefined, schritt: string | undefined): Promise<Response> {
  if (anfrage.method !== 'POST') throw new AppFehler(404, 'Nicht gefunden.')
  const ursprung = new URL(anfrage.url)
  const aufgabe = pruefe<Aufgabe>(u.konfiguration.schluessel, 'aufgabe', cookie(anfrage, 'aufgabe'))
  const halb = vorstufe(u, anfrage)

  if (was === 'anmelden' && schritt === 'start') {
    const da = halb ? await lesePasskeys(u, halb.email) : []
    return mitAufgabe(u, anfrage, await anmeldeOptionen(ursprung, da), 'anmelden', halb?.email)
  }
  if (was === 'anmelden' && !schritt) {
    return oeffne(u, anfrage, await pruefeAnmeldung(u, ursprung, aufgabe, (await anfrage.json()) as AuthenticationResponseJSON))
  }
  if (was === 'neu' && (schritt === 'start' || !schritt)) {
    const da = await leseSitzung(u, cookie(anfrage, 'sitzung'))
    if (da) verlangeFrisch(da.sitzung)
    // Nur der allererste Passkey entsteht allein mit Google. Ein gestohlenes Google-Konto reicht danach nicht mehr.
    else if (!halb) throw new AppFehler(401, 'Bitte neu anmelden.', 'abgemeldet')
    else if ((await lesePasskeys(u, halb.email)).length) throw new AppFehler(403, 'Für dieses Konto gibt es schon einen Passkey. Bitte damit bestätigen.', 'passkey')
    const nutzer = da?.nutzer ?? halb!
    if (schritt) return mitAufgabe(u, anfrage, await neueOptionen(u, ursprung, nutzer), 'neu', nutzer.email)
    await speicherePasskey(u, ursprung, nutzer, aufgabe, (await anfrage.json()) as RegistrationResponseJSON, geraetename(anfrage.headers.get('user-agent')))
    return da ? json({ ok: true }) : oeffne(u, anfrage, nutzer)
  }
  throw new AppFehler(404, 'Nicht gefunden.')
}

async function status(u: Umgebung, nutzer: Nutzer | null, halb: Nutzer | null): Promise<Status> {
  if (!nutzer) {
    return { angemeldet: false, ...(halb ? { zweiterSchritt: (await lesePasskeys(u, halb.email)).length ? 'bestaetigen' as const : 'einrichten' as const } : {}) }
  }
  const [o, verbunden] = await Promise.all([leseOrte(u), istVerbunden(u)])
  const chef = inhaber(u.konfiguration)
  return {
    angemeldet: true, name: nutzer.name, personen: personen(u.konfiguration),
    istInhaber: nutzer.email === chef.email, inhaber: chef.name,
    driveVerbunden: verbunden && o !== null,
    ...(o ? { ordnerLink: `https://drive.google.com/drive/folders/${o.wurzel}` } : {}),
  }
}

async function uebersicht(u: Umgebung): Promise<Uebersicht> {
  const [keys, register, kats] = await Promise.all([u.speicher.liste('vorgaenge/'), leseRegister(u), kategorien(u)])
  const vorgaenge = (await Promise.all(keys.map((k) => u.speicher.json<Vorgang>(k)))).filter((v) => v !== null)
  const offen: OffenesDokument[] = []
  for (const v of vorgaenge) {
    if (v.status === 'laedt') {
      if (Date.now() - Date.parse(v.erfasstAm) > VERWAIST_NACH_MS) await raeumeAuf(u, v.id)
      continue
    }
    const haengt = v.status === 'verarbeitet' && Date.now() - v.seit > HAENGT_NACH_MS
    offen.push({
      id: v.id, status: haengt ? 'pruefen' : v.status, seiten: v.seiten, erfasstVon: v.erfasstVon, erfasstAm: v.erfasstAm,
      vorschlag: v.vorschlag, unleserlicheSeiten: v.unleserlicheSeiten,
      hinweis: haengt ? 'Die Verarbeitung hat zu lange gedauert. Bitte erneut versuchen.' : v.hinweis,
    })
  }
  offen.sort((a, b) => a.erfasstAm.localeCompare(b.erfasstAm))
  const abgelegt = register.map(({ driveId: _, ...rest }) => rest)
    .sort((a, b) => b.erfasstAm.localeCompare(a.erfasstAm))
  return { offen, abgelegt, kategorien: kats.map((k) => k.name) }
}

async function ladeSeite(u: Umgebung, anfrage: Request, nutzer: Nutzer, id: string, n: number): Promise<Response> {
  if (n < 1 || n > MAX_SEITEN) throw new AppFehler(400, `Höchstens ${MAX_SEITEN} Seiten pro Dokument.`)
  const daten = new Uint8Array(await anfrage.arrayBuffer())
  if (daten.length > MAX_SEITE_BYTES) throw new AppFehler(413, 'Die Seite ist zu groß.')
  if (daten[0] !== 0xff || daten[1] !== 0xd8) throw new AppFehler(415, 'Nur JPEG-Seiten sind erlaubt.')
  const v = await u.speicher.json<Vorgang>(vorgangKey(id))
  if (v && v.status !== 'laedt') return json({ ok: true })
  if (!v) {
    await u.speicher.setzeJson(vorgangKey(id), {
      id, status: 'laedt', seiten: 0, ohneKi: false, erfasstVon: nutzer.name, erfasstAm: new Date().toISOString(),
      seit: 0, driveId: '', inDrive: false, vorschlag: LEERE_FELDER, unleserlicheSeiten: [], hinweis: '',
    } satisfies Vorgang)
  }
  await u.speicher.setzeBytes(seiteKey(id, n), daten)
  return json({ ok: true })
}

async function starte(u: Umgebung, v: Vorgang): Promise<Response> {
  await u.speicher.setzeJson(vorgangKey(v.id), { ...v, status: 'verarbeitet', seit: Date.now(), hinweis: '' } satisfies Vorgang)
  try {
    await u.starteVerarbeitung(v.id)
  } catch (fehler) {
    await u.speicher.setzeJson(vorgangKey(v.id), v)
    throw fehler
  }
  return json({ ok: true })
}

function leseFelder(roh: unknown): Felder {
  const r = (roh ?? {}) as Record<string, unknown>
  const t = (k: string) => (typeof r[k] === 'string' ? r[k].replace(/\s+/g, ' ').trim().slice(0, 100) : '')
  return {
    kategorie: t('kategorie'), person: t('person'), absender: t('absender'), titel: t('titel'),
    dokumentdatum: t('dokumentdatum'), frist: t('frist'),
    betrag: typeof r.betrag === 'number' ? r.betrag : null, steuerrelevant: r.steuerrelevant === true,
  }
}

async function dokument(u: Umgebung, anfrage: Request, nutzer: Nutzer, id: string, aktion: string[]): Promise<Response> {
  if (!UUID.test(id)) throw new AppFehler(400, 'Ungültige Kennung.')
  const [was, nr] = aktion
  const methode = anfrage.method

  if (was === 'seiten' && /^\d{1,2}$/.test(nr ?? '')) {
    if (methode === 'PUT') return ladeSeite(u, anfrage, nutzer, id, Number(nr))
    const bild = methode === 'GET' ? await u.speicher.bytes(seiteKey(id, Number(nr))) : null
    if (!bild) throw new AppFehler(404, 'Seite nicht gefunden.')
    return new Response(bild as BodyInit, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' } })
  }

  const v = await u.speicher.json<Vorgang>(vorgangKey(id))
  const laeuft = v?.status === 'verarbeitet' && Date.now() - v.seit <= HAENGT_NACH_MS

  if (methode === 'POST' && was === 'fertig') {
    if (!v) throw new AppFehler(404, 'Dokument nicht gefunden.')
    if (v.status !== 'laedt') return json({ ok: true })
    const { seiten, ohneKi, person } = (await anfrage.json()) as { seiten: number; ohneKi: boolean; person?: string }
    if (!Number.isInteger(seiten) || seiten < 1 || seiten > MAX_SEITEN) throw new AppFehler(400, 'Ungültige Seitenzahl.')
    const da = new Set(await u.speicher.liste(seitenPraefix(id)))
    for (let n = 1; n <= seiten; n++) {
      if (!da.has(seiteKey(id, n))) throw new AppFehler(409, `Seite ${n} ist nicht angekommen. Bitte erneut senden.`)
    }
    const gewaehlt = personen(u.konfiguration).find((p) => p === person)
    return starte(u, { ...v, seiten, ohneKi: ohneKi === true, ...(gewaehlt ? { person: gewaehlt } : {}) })
  }

  if (methode === 'POST' && was === 'erneut') {
    if (!v || v.status === 'laedt') throw new AppFehler(404, 'Dokument nicht gefunden.')
    return laeuft ? json({ ok: true }) : starte(u, v)
  }

  if (methode === 'POST' && was === 'ablegen') {
    if (laeuft) throw new AppFehler(409, 'Das Dokument wird noch verarbeitet.')
    const felder = leseFelder(await anfrage.json())
    const problem = pruefeFelder(felder, (await kategorien(u)).map((k) => k.name), personen(u.konfiguration))
    if (problem) throw new AppFehler(400, problem)
    if (v && !v.inDrive) throw new AppFehler(409, 'Das PDF ist noch nicht in Drive. Bitte erst „Erneut versuchen“.')
    const quelle = v ?? (await leseRegister(u)).find((e) => e.id === id)
    if (!quelle) throw new AppFehler(404, 'Dokument nicht gefunden.')
    const fertig = await legeAb(u, felder, {
      id, driveId: quelle.driveId, erfasstVon: quelle.erfasstVon, erfasstAm: quelle.erfasstAm,
    })
    if (v) await raeumeAuf(u, id)
    return json(fertig)
  }

  if (methode === 'DELETE' && !was) {
    if (laeuft) throw new AppFehler(409, 'Das Dokument wird noch verarbeitet.')
    if (v?.driveId) await new Google(u).inPapierkorb(v.driveId)
    if (v) await raeumeAuf(u, id)
    return json({ ok: true })
  }
  throw new AppFehler(404, 'Nicht gefunden.')
}

export async function api(u: Umgebung, anfrage: Request): Promise<Response> {
  try {
    const url = new URL(anfrage.url)
    const [was, id, ...rest] = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean)
    // Schutz gegen fremde Seiten zusätzlich zum SameSite-Cookie.
    if (anfrage.method !== 'GET' && anfrage.headers.get('origin') !== url.origin) {
      throw new AppFehler(403, 'Anfrage von fremder Seite abgelehnt.')
    }
    // Andere Seiten dürfen nur die Rückkehr von Google auslösen.
    const rueckkehr = was === 'oauth' && id === 'callback'
    if (!rueckkehr && ['cross-site', 'same-site'].includes(anfrage.headers.get('sec-fetch-site') ?? '')) {
      throw new AppFehler(403, 'Anfrage von fremder Seite abgelehnt.')
    }
    if (rueckkehr) return await vonGoogle(u, anfrage)
    if (was === 'anmelden') return zuGoogle(u, anfrage, 'anmelden')
    if (was === 'passkey' && id !== 'liste') return await passkey(u, anfrage, id, rest[0])
    const da = await leseSitzung(u, cookie(anfrage, 'sitzung'))
    const nutzer = da?.nutzer ?? null
    if (was === 'status') return json(await status(u, nutzer, vorstufe(u, anfrage)))
    if (!da || !nutzer) throw new AppFehler(401, 'Bitte neu anmelden.', 'abgemeldet')

    if (was === 'abmelden' && anfrage.method === 'POST') {
      await beendeSitzung(u, cookie(anfrage, 'sitzung'))
      const r = json({ ok: true })
      r.headers.append('Set-Cookie', setzeCookie(anfrage, 'sitzung', '', 0))
      return r
    }
    if (was === 'sicherheit' && !id && anfrage.method === 'GET') return json(await lage(u, nutzer.email, da.key))
    if (was === 'sicherheit' && id === 'andere-abmelden' && anfrage.method === 'POST') {
      await beendeAndere(u, nutzer.email, da.key)
      return json({ ok: true })
    }
    if (was === 'passkey' && id === 'liste' && rest[0] && anfrage.method === 'DELETE') {
      verlangeFrisch(da.sitzung)
      await entfernePasskey(u, nutzer.email, rest[0])
      // Mit einem verlorenen Gerät soll auch dessen offene Sitzung enden.
      await beendeAndere(u, nutzer.email, da.key)
      return json({ ok: true })
    }
    if (was === 'drive-verbinden') {
      if (nutzer.email !== inhaber(u.konfiguration).email) throw new AppFehler(403, `Nur ${inhaber(u.konfiguration).name} kann Drive verbinden.`)
      return zuGoogle(u, anfrage, 'drive', nutzer.email)
    }
    if (was === 'dokumente' && !id && anfrage.method === 'GET') return json(await uebersicht(u))
    if (was === 'dokumente' && id) return await dokument(u, anfrage, nutzer, id, rest)
    throw new AppFehler(404, 'Nicht gefunden.')
  } catch (fehler) {
    if (fehler instanceof AppFehler) return json({ fehler: fehler.message, code: fehler.code }, fehler.status)
    if (fehler instanceof SyntaxError) return json({ fehler: 'Ungültige Anfrage.', code: 'fehler' }, 400)
    console.error(fehler)
    return json({ fehler: 'Unerwarteter Fehler auf dem Server.', code: 'fehler' }, 500)
  }
}
