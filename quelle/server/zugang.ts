// Zwei Schritte bis zur Ablage: Google bestätigt das Konto, ein Passkey das Gerät samt Fingerabdruck oder PIN.
// Sitzungen liegen auf dem Server und lassen sich deshalb jederzeit beenden.
import { createHash, randomBytes } from 'node:crypto'
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import type { Sicherheitslage } from '../shared/dokument.ts'
import { AppFehler, type Nutzer, type Umgebung } from './umgebung.ts'

const STUNDE = 3600_000
export const SITZUNG_RUHE_MS = 12 * STUNDE
export const SITZUNG_LAENGSTENS_MS = 7 * 24 * STUNDE
const FRISCH_MS = 5 * 60_000
export const AUFGABE_SEKUNDEN = 300
const MAX_PASSKEYS = 10

export interface Sitzung { email: string; erstellt: number; zuletzt: number; geraet: string }
interface Passkey {
  id: string; schluessel: string; zaehler: number; transporte?: AuthenticatorTransport[]
  name: string; erstellt: number; zuletzt: number
}
export interface Aufgabe { challenge: string; zweck: 'anmelden' | 'neu'; email?: string }

const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const sitzungKey = (token: string) => `sitzungen/${hash(token)}`
const passkeyKey = (email: string) => `passkeys/${hash(email)}`
const abgelaufen = (s: Sitzung) => Date.now() - s.zuletzt > SITZUNG_RUHE_MS || Date.now() - s.erstellt > SITZUNG_LAENGSTENS_MS

export function geraetename(agent: string | null): string {
  const a = agent ?? ''
  const system = /Android/.test(a) ? 'Android' : /iPhone|iPad/.test(a) ? 'iPhone/iPad' : /Windows/.test(a) ? 'Windows' : /Mac OS/.test(a) ? 'Mac' : /Linux/.test(a) ? 'Linux' : 'Gerät'
  const browser = /Edg\//.test(a) ? 'Edge' : /Firefox\//.test(a) ? 'Firefox' : /SamsungBrowser/.test(a) ? 'Samsung Internet' : /Chrome\//.test(a) ? 'Chrome' : /Safari\//.test(a) ? 'Safari' : ''
  return browser ? `${system}, ${browser}` : system
}

// --- Sitzungen ---

/** Im Speicher steht nur der Hash. Wer die Dateien liest, kann sich damit nicht anmelden. */
export async function neueSitzung(u: Umgebung, email: string, geraet: string): Promise<string> {
  await raeumeZugangAuf(u)
  const token = randomBytes(32).toString('base64url')
  const jetzt = Date.now()
  await u.speicher.setzeJson(sitzungKey(token), { email, erstellt: jetzt, zuletzt: jetzt, geraet } satisfies Sitzung)
  return token
}

export async function leseSitzung(u: Umgebung, token: string | undefined): Promise<{ nutzer: Nutzer; sitzung: Sitzung; key: string } | null> {
  if (!token || !/^[\w-]{43}$/.test(token)) return null
  const key = sitzungKey(token)
  const sitzung = await u.speicher.json<Sitzung>(key)
  if (!sitzung) return null
  // Gegen die aktuelle Liste prüfen: Wer aus NUTZER entfernt wird, verliert sofort den Zugang.
  const nutzer = u.konfiguration.nutzer.find((n) => n.email === sitzung.email)
  if (!nutzer || abgelaufen(sitzung)) {
    await u.speicher.loesche(key)
    return null
  }
  if (Date.now() - sitzung.zuletzt > 10 * 60_000) await u.speicher.setzeJson(key, { ...sitzung, zuletzt: Date.now() })
  return { nutzer, sitzung, key }
}

export async function beendeSitzung(u: Umgebung, token: string | undefined): Promise<void> {
  if (token) await u.speicher.loesche(sitzungKey(token))
}

async function sitzungenVon(u: Umgebung, email: string): Promise<{ key: string; s: Sitzung }[]> {
  const alle = await Promise.all((await u.speicher.liste('sitzungen/')).map(async (key) => ({ key, s: await u.speicher.json<Sitzung>(key) })))
  return alle.filter((x): x is { key: string; s: Sitzung } => x.s?.email === email && !abgelaufen(x.s))
}

export async function beendeAndere(u: Umgebung, email: string, ausser: string): Promise<void> {
  for (const { key } of await sitzungenVon(u, email)) if (key !== ausser) await u.speicher.loesche(key)
}

async function raeumeZugangAuf(u: Umgebung): Promise<void> {
  for (const key of await u.speicher.liste('sitzungen/')) {
    const s = await u.speicher.json<Sitzung>(key)
    if (s && abgelaufen(s)) await u.speicher.loesche(key)
  }
  for (const key of await u.speicher.liste('verbraucht/')) {
    const v = await u.speicher.json<{ bis: number }>(key)
    if (v && v.bis < Date.now()) await u.speicher.loesche(key)
  }
}

/** Änderungen am Zugang nur kurz nach einer Bestätigung mit Fingerabdruck, nicht allein mit einem offenen Handy. */
export function verlangeFrisch(s: Sitzung): void {
  if (Date.now() - s.erstellt > FRISCH_MS) throw new AppFehler(403, 'Bitte noch einmal bestätigen.', 'bestaetigen')
}

// --- Passkeys ---

export const lesePasskeys = async (u: Umgebung, email: string) => (await u.speicher.json<Passkey[]>(passkeyKey(email))) ?? []

/** Jede Aufgabe gilt nur einmal, eine mitgeschnittene Antwort ist wertlos. */
const geradeBenutzt = new Set<string>()
async function verbrauche(u: Umgebung, challenge: string): Promise<void> {
  const key = `verbraucht/${hash(challenge)}`
  if (geradeBenutzt.has(key) || await u.speicher.json(key)) throw ungueltig()
  geradeBenutzt.add(key)
  setTimeout(() => geradeBenutzt.delete(key), AUFGABE_SEKUNDEN * 1000).unref()
  await u.speicher.setzeJson(key, { bis: Date.now() + AUFGABE_SEKUNDEN * 1000 })
}
const ungueltig = () => new AppFehler(401, 'Die Bestätigung hat nicht geklappt. Bitte noch einmal versuchen.', 'passkey')

export async function anmeldeOptionen(ursprung: URL, erlaubt: Passkey[]) {
  return generateAuthenticationOptions({
    rpID: ursprung.hostname, userVerification: 'required', timeout: AUFGABE_SEKUNDEN * 1000,
    allowCredentials: erlaubt.map((p) => ({ id: p.id, ...(p.transporte ? { transports: p.transporte } : {}) })),
  })
}

export async function pruefeAnmeldung(u: Umgebung, ursprung: URL, aufgabe: Aufgabe | null, antwort: AuthenticationResponseJSON): Promise<Nutzer> {
  if (aufgabe?.zweck !== 'anmelden' || typeof antwort?.id !== 'string') throw ungueltig()
  for (const nutzer of u.konfiguration.nutzer) {
    if (aufgabe.email && aufgabe.email !== nutzer.email) continue
    const passkeys = await lesePasskeys(u, nutzer.email)
    const p = passkeys.find((x) => x.id === antwort.id)
    if (!p) continue
    const r = await verifyAuthenticationResponse({
      response: antwort, expectedChallenge: aufgabe.challenge, expectedOrigin: ursprung.origin, expectedRPID: ursprung.hostname,
      requireUserVerification: true,
      credential: { id: p.id, publicKey: new Uint8Array(Buffer.from(p.schluessel, 'base64url')), counter: p.zaehler },
    }).catch((e: Error) => { console.warn('Passkey abgelehnt:', e.message); return null })
    if (!r?.verified) throw ungueltig()
    await verbrauche(u, aufgabe.challenge)
    p.zaehler = r.authenticationInfo.newCounter
    p.zuletzt = Date.now()
    await u.speicher.setzeJson(passkeyKey(nutzer.email), passkeys)
    return nutzer
  }
  throw new AppFehler(401, 'Dieser Passkey ist hier nicht bekannt. Bitte zuerst mit Google anmelden.', 'passkey')
}

export async function neueOptionen(u: Umgebung, ursprung: URL, nutzer: Nutzer) {
  const da = await lesePasskeys(u, nutzer.email)
  if (da.length >= MAX_PASSKEYS) throw new AppFehler(409, `Höchstens ${MAX_PASSKEYS} Passkeys. Bitte erst einen entfernen.`)
  return generateRegistrationOptions({
    rpID: ursprung.hostname, rpName: 'Familienablage', userName: nutzer.email, userDisplayName: nutzer.name,
    userID: new Uint8Array(Buffer.from(hash(nutzer.email), 'hex')), attestationType: 'none', timeout: AUFGABE_SEKUNDEN * 1000,
    excludeCredentials: da.map((p) => ({ id: p.id })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
}

export async function speicherePasskey(
  u: Umgebung, ursprung: URL, nutzer: Nutzer, aufgabe: Aufgabe | null, antwort: RegistrationResponseJSON, geraet: string,
): Promise<void> {
  if (aufgabe?.zweck !== 'neu' || aufgabe.email !== nutzer.email) throw ungueltig()
  const r = await verifyRegistrationResponse({
    response: antwort, expectedChallenge: aufgabe.challenge, expectedOrigin: ursprung.origin, expectedRPID: ursprung.hostname,
    requireUserVerification: true,
  }).catch((e: Error) => { console.warn('Passkey abgelehnt:', e.message); return null })
  if (!r?.verified) throw ungueltig()
  await verbrauche(u, aufgabe.challenge)
  const c = r.registrationInfo.credential
  const da = await lesePasskeys(u, nutzer.email)
  if (da.some((p) => p.id === c.id)) throw ungueltig()
  const jetzt = Date.now()
  await u.speicher.setzeJson(passkeyKey(nutzer.email), [...da, {
    id: c.id, schluessel: Buffer.from(c.publicKey).toString('base64url'), zaehler: c.counter,
    ...(c.transports ? { transporte: c.transports as AuthenticatorTransport[] } : {}), name: geraet, erstellt: jetzt, zuletzt: jetzt,
  } satisfies Passkey])
}

export async function entfernePasskey(u: Umgebung, email: string, id: string): Promise<void> {
  const da = await lesePasskeys(u, email)
  const rest = da.filter((p) => p.id !== id)
  if (rest.length === da.length) throw new AppFehler(404, 'Passkey nicht gefunden.')
  if (!rest.length) throw new AppFehler(409, 'Der letzte Passkey lässt sich nicht entfernen. Bitte erst einen neuen anlegen.')
  await u.speicher.setzeJson(passkeyKey(email), rest)
}

export async function lage(u: Umgebung, email: string, aktuell: string): Promise<Sicherheitslage> {
  const [passkeys, sitzungen] = await Promise.all([lesePasskeys(u, email), sitzungenVon(u, email)])
  return {
    passkeys: passkeys.map(({ id, name, erstellt, zuletzt }) => ({ id, name, erstellt, zuletzt })),
    sitzungen: sitzungen.map(({ key, s }) => ({ geraet: s.geraet, erstellt: s.erstellt, zuletzt: s.zuletzt, aktuell: key === aktuell }))
      .sort((a, b) => b.zuletzt - a.zuletzt),
  }
}
