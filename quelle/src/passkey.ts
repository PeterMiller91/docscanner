import { browserSupportsWebAuthn, startAuthentication, startRegistration } from '@simplewebauthn/browser'
import { ApiFehler, rufe, sende } from './api.ts'

const GEMERKT = 'passkey-vorhanden'
export const moeglich = browserSupportsWebAuthn
/** Nur ein Hinweis für die Reihenfolge der Knöpfe, kein Geheimnis. */
export const schonBenutzt = () => { try { return localStorage.getItem(GEMERKT) === '1' } catch { return false } }
const merke = () => { try { localStorage.setItem(GEMERKT, '1') } catch { /* dann eben ohne */ } }

function verstaendlich(e: unknown): Error {
  if (e instanceof ApiFehler) return e
  const name = (e as Error).name
  if (name === 'NotAllowedError' || name === 'AbortError') return new Error('Abgebrochen oder zu lange gewartet. Bitte noch einmal versuchen.')
  if (name === 'InvalidStateError') return new Error('Auf diesem Gerät gibt es schon einen Passkey für die Ablage.')
  return new Error('Der Passkey hat nicht funktioniert. Ist auf dem Handy eine Bildschirmsperre eingerichtet?')
}

export async function bestaetige(): Promise<void> {
  try {
    const optionsJSON = await rufe<Parameters<typeof startAuthentication>[0]['optionsJSON']>('passkey/anmelden/start', { method: 'POST' })
    await rufe('passkey/anmelden', sende('POST', await startAuthentication({ optionsJSON })))
    merke()
  } catch (e) { throw verstaendlich(e) }
}

export async function richteEin(): Promise<void> {
  try {
    const optionsJSON = await rufe<Parameters<typeof startRegistration>[0]['optionsJSON']>('passkey/neu/start', { method: 'POST' })
    await rufe('passkey/neu', sende('POST', await startRegistration({ optionsJSON })))
    merke()
  } catch (e) { throw verstaendlich(e) }
}

/** Verlangt der Server eine frische Bestätigung, erst den Fingerabdruck holen und dann wiederholen. */
export async function mitBestaetigung(tue: () => Promise<unknown>): Promise<void> {
  try {
    await tue()
  } catch (e) {
    if (!(e instanceof ApiFehler) || e.code !== 'bestaetigen') throw e
    await bestaetige()
    await tue()
  }
}
