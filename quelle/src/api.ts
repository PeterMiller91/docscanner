import type { AbgelegtesDokument, Felder, Sicherheitslage, Status, Uebersicht } from '../shared/dokument.ts'
import type { Paket } from './zwischenspeicher.ts'

export class ApiFehler extends Error {
  constructor(message: string, public code: string) { super(message) }
}

export async function rufe<T>(pfad: string, init?: RequestInit): Promise<T> {
  let r: Response
  try {
    r = await fetch(`/api/${pfad}`, init)
  } catch {
    throw new ApiFehler('Keine Verbindung. Bitte Internet prüfen.', 'offline')
  }
  const daten = await r.json().catch(() => null)
  if (!r.ok || daten === null) {
    throw new ApiFehler(daten?.fehler ?? `Der Server antwortet nicht richtig (${r.status}).`, daten?.code ?? 'fehler')
  }
  return daten as T
}

export const sende = (methode: string, daten: unknown): RequestInit =>
  ({ method: methode, body: JSON.stringify(daten), headers: { 'Content-Type': 'application/json' } })

export const holeStatus = () => rufe<Status>('status')
export const holeUebersicht = () => rufe<Uebersicht>('dokumente')
export const abmelden = () => rufe('abmelden', { method: 'POST' })
export const holeSicherheit = () => rufe<Sicherheitslage>('sicherheit')
export const andereAbmelden = () => rufe('sicherheit/andere-abmelden', { method: 'POST' })
export const entfernePasskey = (id: string) => rufe(`passkey/liste/${id}`, { method: 'DELETE' })
export const erneut = (id: string) => rufe(`dokumente/${id}/erneut`, { method: 'POST' })
export const verwerfen = (id: string) => rufe(`dokumente/${id}`, { method: 'DELETE' })
export const ablegen = (id: string, f: Felder) => rufe<AbgelegtesDokument>(`dokumente/${id}/ablegen`, sende('POST', f))
export const seitenUrl = (id: string, n: number) => `/api/dokumente/${id}/seiten/${n}`

/** Wiederholbar: gleiche ID, bereits gesendete Seiten werden übersprungen. */
export async function sendeScan({ id, seiten, ohneKi, person }: Paket, ab: number, fortschritt: (n: number) => void) {
  for (let i = ab; i < seiten.length; i++) {
    await rufe(`dokumente/${id}/seiten/${i + 1}`, { method: 'PUT', body: seiten[i]!, headers: { 'Content-Type': 'image/jpeg' } })
    fortschritt(i + 1)
  }
  await rufe(`dokumente/${id}/fertig`, sende('POST', { seiten: seiten.length, ohneKi, person }))
}
