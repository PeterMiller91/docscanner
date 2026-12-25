import type { Status } from '../shared/dokument.ts'
import { GEMEINSAM } from '../shared/dokument.ts'

export class AppFehler extends Error {
  constructor(public status: number, message: string, public code = 'fehler') {
    super(message)
  }
}

export interface Speicher {
  json<T>(schluessel: string): Promise<T | null>
  setzeJson(schluessel: string, wert: unknown): Promise<void>
  bytes(schluessel: string): Promise<Uint8Array | null>
  setzeBytes(schluessel: string, wert: Uint8Array): Promise<void>
  liste(praefix: string): Promise<string[]>
  loesche(schluessel: string): Promise<void>
}

export interface Nutzer { email: string; name: string }

export interface Konfiguration {
  nutzer: Nutzer[]
  clientId: string
  clientSecret: string
  schluessel: string
}

export interface Umgebung {
  konfiguration: Konfiguration
  speicher: Speicher
  /** Für alle Google-Aufrufe, damit Tests und Demo ohne Google laufen. */
  fetch: typeof fetch
  erkenne: Erkenner
  /** Stößt die Verarbeitung im Hintergrund an. */
  starteVerarbeitung(id: string): Promise<void>
}

export interface Erkennung {
  kategorie: string | null
  person: string | null
  absender: string | null
  titel: string | null
  dokumentdatum: string | null
  frist: string | null
  betrag: number | null
  steuerrelevant: boolean
  unleserliche_seiten: number[]
}

export type Erkenner = (eingabe: {
  seiten: Uint8Array[]
  gesamt: number
  kategorien: { name: string; beschreibung: string }[]
  personen: string[]
}) => Promise<Erkennung>

export function leseKonfiguration(env: (name: string) => string | undefined): Konfiguration {
  const pflicht = (name: string) => {
    const wert = env(name)?.trim()
    if (!wert) throw new AppFehler(500, `Die Umgebungsvariable ${name} fehlt.`, 'konfiguration')
    return wert
  }
  const nutzer = pflicht('NUTZER').split(',').map((eintrag) => {
    const [email = '', name = ''] = eintrag.split(':').map((t) => t.trim())
    if (!email.includes('@') || !name) {
      throw new AppFehler(500, 'NUTZER muss so aussehen: adresse:Name,adresse:Name', 'konfiguration')
    }
    return { email: email.toLowerCase(), name }
  })
  const schluessel = pflicht('SITZUNGS_SCHLUESSEL')
  if (schluessel.length < 32) {
    throw new AppFehler(500, 'SITZUNGS_SCHLUESSEL braucht mindestens 32 Zeichen.', 'konfiguration')
  }
  return { nutzer, schluessel, clientId: pflicht('GOOGLE_CLIENT_ID'), clientSecret: pflicht('GOOGLE_CLIENT_SECRET') }
}

export const personen = (k: Konfiguration) => [...k.nutzer.map((n) => n.name), GEMEINSAM]
export const inhaber = (k: Konfiguration) => k.nutzer[0]!
export type { Status }
