import { useState } from 'react'
import type { Status } from '../shared/dokument.ts'
import { bestaetige, moeglich, richteEin, schonBenutzt } from './passkey.ts'

interface Props { schritt: Status['zweiterSchritt']; meldung: string; fertig: () => Promise<void>; testen: () => void }

export function Anmelden({ schritt, meldung, fertig, testen }: Props) {
  const [fehler, setFehler] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const starte = (tue: () => Promise<void>) => async () => {
    setLaeuft(true)
    setFehler('')
    try { await tue(); await fertig() } catch (e) { setFehler((e as Error).message) } finally { setLaeuft(false) }
  }
  const hinweis = (fehler || meldung) && <p className="meldung schlecht" role="alert">{fehler || meldung}</p>

  if (schritt && !moeglich()) {
    return (
      <main className="mitte">
        <h1>Browser zu alt</h1>
        <p>Dieser Browser unterstützt keine Passkeys. Bitte die App in einem aktuellen Chrome öffnen.</p>
      </main>
    )
  }
  if (schritt === 'einrichten') {
    return (
      <main className="mitte">
        <h1>Dieses Handy absichern</h1>
        <p>Lege jetzt einen Passkey an. Danach öffnest du die Ablage mit Fingerabdruck, Gesicht oder Bildschirm-PIN. Ein Google-Passwort allein reicht dann nicht mehr.</p>
        {hinweis}
        <button className="knopf haupt" disabled={laeuft} onClick={starte(richteEin)}>Passkey anlegen</button>
      </main>
    )
  }
  if (schritt === 'bestaetigen') {
    return (
      <main className="mitte">
        <h1>Noch ein Schritt</h1>
        <p>Dein Google-Konto ist bestätigt. Bestätige jetzt mit deinem Passkey, dass du es bist.</p>
        {hinweis}
        <button className="knopf haupt" disabled={laeuft} onClick={starte(bestaetige)}>Mit Passkey bestätigen</button>
        <a className="still" href="/api/anmelden">Anderes Google-Konto verwenden</a>
      </main>
    )
  }
  const zuerstPasskey = schonBenutzt()
  const passkey = moeglich() && (
    <button className={zuerstPasskey ? 'knopf haupt' : 'knopf'} disabled={laeuft} onClick={starte(bestaetige)}>Mit Passkey anmelden</button>
  )
  return (
    <main className="mitte">
      <h1>Familienablage</h1>
      <p>Brief fotografieren, kurz prüfen, fertig in Google Drive abgelegt.</p>
      {hinweis}
      {zuerstPasskey && passkey}
      <a className={zuerstPasskey ? 'knopf' : 'knopf haupt'} href="/api/anmelden">Mit Google anmelden</a>
      {!zuerstPasskey && passkey}
      <button className="still" onClick={testen}>Zuschnitt ohne Anmeldung testen</button>
    </main>
  )
}
