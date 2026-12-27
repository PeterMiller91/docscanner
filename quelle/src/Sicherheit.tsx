import { useCallback, useEffect, useState } from 'react'
import type { Sicherheitslage } from '../shared/dokument.ts'
import { andereAbmelden, entfernePasskey, holeSicherheit } from './api.ts'
import { mitBestaetigung, richteEin } from './passkey.ts'

const wann = (ms: number) => new Date(ms).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })

export function Sicherheit({ zurueck }: { zurueck: () => void }) {
  const [lage, setLage] = useState<Sicherheitslage | null>(null)
  const [meldung, setMeldung] = useState('')
  const [fehler, setFehler] = useState('')
  const [laeuft, setLaeuft] = useState(false)
  const lade = useCallback(() => holeSicherheit().then(setLage, (e: Error) => setFehler(e.message)), [])
  useEffect(() => { void lade() }, [lade])

  const starte = async (tue: () => Promise<unknown>, gut: string) => {
    setLaeuft(true); setFehler(''); setMeldung('')
    try { await mitBestaetigung(tue); setMeldung(gut) } catch (e) { setFehler((e as Error).message) } finally { setLaeuft(false) }
    await lade()
  }

  return (
    <main className="seite">
      <header className="kopf"><button className="still" onClick={zurueck}>Zurück</button><h1>Sicherheit</h1></header>
      {meldung && <p className="meldung gut" role="status">{meldung}</p>}
      {fehler && <p className="meldung schlecht" role="alert">{fehler}</p>}
      {lage && (
        <>
          <section>
            <h2>Passkeys</h2>
            <ul className="liste">
              {lage.passkeys.map((p) => (
                <li key={p.id}>
                  <div><strong>{p.name}</strong><small>Angelegt {wann(p.erstellt)}, zuletzt benutzt {wann(p.zuletzt)}</small></div>
                  {lage.passkeys.length > 1 && (
                    <button className="still warnung" disabled={laeuft} onClick={() => {
                      if (confirm(`Passkey „${p.name}“ entfernen? Alle anderen Geräte werden abgemeldet.`)) void starte(() => entfernePasskey(p.id), 'Passkey entfernt.')
                    }}>Entfernen</button>
                  )}
                </li>
              ))}
            </ul>
          </section>
          <button className="knopf" disabled={laeuft} onClick={() => void starte(richteEin, 'Passkey angelegt.')}>Weiteren Passkey anlegen</button>
          <p className="leise">Mit einem zweiten Passkey, zum Beispiel auf dem PC, kommst du auch dann noch hinein, wenn das Handy weg ist.</p>
          <section>
            <h2>Angemeldete Geräte</h2>
            <ul className="liste">
              {lage.sitzungen.map((s) => (
                <li key={`${s.erstellt}-${s.geraet}`}>
                  <div><strong>{s.geraet}{s.aktuell && ' (dieses Gerät)'}</strong><small>Angemeldet {wann(s.erstellt)}, zuletzt aktiv {wann(s.zuletzt)}</small></div>
                </li>
              ))}
            </ul>
          </section>
          {lage.sitzungen.length > 1 && (
            <button className="knopf warnung" disabled={laeuft} onClick={() => void starte(andereAbmelden, 'Alle anderen Geräte sind abgemeldet.')}>Alle anderen Geräte abmelden</button>
          )}
        </>
      )}
    </main>
  )
}
