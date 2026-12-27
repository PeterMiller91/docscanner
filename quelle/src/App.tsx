import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GEMEINSAM, type AbgelegtesDokument, type Status, type Uebersicht } from '../shared/dokument.ts'
import * as api from './api.ts'
import { Anmelden } from './Anmelden.tsx'
import { Sicherheit } from './Sicherheit.tsx'
import { Pruefen } from './Pruefen.tsx'
import { Scanner } from './Scanner.tsx'
import { leseEntwurf, lesePakete, loeschePaket, merkePaket, type Paket } from './zwischenspeicher.ts'

const MELDUNGEN: Record<string, string> = {
  abgelaufen: 'Die Anmeldung hat zu lange gedauert. Bitte noch einmal versuchen.',
  abgebrochen: 'Die Anmeldung wurde abgebrochen.',
  'nicht-erlaubt': 'Dieses Google-Konto ist für die Ablage nicht freigeschaltet.',
  'falsches-konto': 'Drive muss mit dem Konto verbunden werden, das die Ablage hält.',
  'drive-fehlt': 'Google hat den Zugriff auf Drive nicht erteilt. Bitte beim Verbinden das Häkchen setzen.',
}

const datumDe = (iso: string) => (iso ? iso.split('-').reverse().join('.') : 'ohne Datum')
const euro = (n: number) => n.toLocaleString('de-DE', { style: 'currency', currency: 'EUR' })

const ALLE = ''
const GEWAEHLT = 'person'
const leseAuswahl = () => { try { return localStorage.getItem(GEWAEHLT) ?? ALLE } catch { return ALLE } }

/** gemerkt: liegt auch im Zwischenspeicher des Handys und übersteht einen Neustart */
interface Sendung extends Paket { gesendet: number; fehler: string; gemerkt: boolean }
type Ansicht = { was: 'start' } | { was: 'scan' } | { was: 'test' } | { was: 'sicherheit' } | { was: 'pruefen'; id: string }

export function App() {
  const [status, setStatus] = useState<Status | null>(null)
  const [daten, setDaten] = useState<Uebersicht | null>(null)
  const [ansicht, setAnsicht] = useState<Ansicht>({ was: new URLSearchParams(location.search).has('test') ? 'test' : 'start' })
  const [meldung, setMeldung] = useState('')
  const [fehler, setFehler] = useState('')
  const [sendungen, setSendungen] = useState<Sendung[]>([])

  const [auswahl, setAuswahl] = useState(leseAuswahl)
  // Ein gemerkter Name kann aus den Einstellungen verschwunden sein.
  const person = status?.personen?.includes(auswahl) ? auswahl : ALLE
  const waehle = (p: string) => {
    setAuswahl(p)
    try { localStorage.setItem(GEWAEHLT, p) } catch { /* dann nur bis zum Schließen */ }
  }

  const lade = useCallback(async () => {
    try {
      const s = await api.holeStatus()
      setStatus(s)
      if (s.driveVerbunden) setDaten(await api.holeUebersicht())
      setFehler('')
    } catch (e) {
      const f = e as api.ApiFehler
      if (f.code === 'abgemeldet') setStatus({ angemeldet: false })
      else if (f.code === 'drive_getrennt') setStatus((s) => s && { ...s, driveVerbunden: false })
      else setFehler(f.message)
    }
  }, [])

  useEffect(() => {
    const m = new URLSearchParams(location.search).get('meldung')
    if (m) {
      setMeldung(Object.hasOwn(MELDUNGEN, m) ? MELDUNGEN[m]! : '')
      history.replaceState(null, '', '/')
    }
    void lade()
    const sichtbar = () => { if (document.visibilityState === 'visible') void lade() }
    document.addEventListener('visibilitychange', sichtbar)
    return () => document.removeEventListener('visibilitychange', sichtbar)
  }, [lade])

  const wartet = daten?.offen.some((d) => d.status === 'verarbeitet') ?? false
  useEffect(() => {
    if (!wartet) return
    const t = setInterval(() => void lade(), 3000)
    return () => clearInterval(t)
  }, [wartet, lade])

  const ungesendet = sendungen.some((s) => !s.gemerkt)
  useEffect(() => {
    if (!ungesendet) return
    const warne = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warne)
    return () => removeEventListener('beforeunload', warne)
  }, [ungesendet])

  const unterwegs = useRef(new Set<string>())
  async function sende(s: Sendung) {
    if (unterwegs.current.has(s.id)) return
    unterwegs.current.add(s.id)
    let gesendet = s.gesendet
    const aendere = (teil: Partial<Sendung>) => setSendungen((alt) => alt.map((x) => (x.id === s.id ? { ...x, ...teil } : x)))
    aendere({ fehler: '' })
    try {
      await api.sendeScan(s, gesendet, (n) => { gesendet = n; aendere({ gesendet: n }) })
      await loeschePaket(s.id).catch(() => {})
      setSendungen((alt) => alt.filter((x) => x.id !== s.id))
      await lade()
    } catch (e) {
      aendere({ fehler: (e as Error).message, gesendet })
    } finally {
      unterwegs.current.delete(s.id)
    }
  }

  // Nach einem Neustart weitermachen: unfertigen Scan öffnen, liegengebliebene Pakete senden.
  const bereit = status?.driveVerbunden === true
  useEffect(() => {
    if (!bereit) return
    void (async () => {
      const [entwurf, pakete] = await Promise.all([leseEntwurf(), lesePakete()])
      if (entwurf.length) setAnsicht((a) => (a.was === 'start' ? { was: 'scan' } : a))
      const neu = pakete.map((p) => ({ ...p, gesendet: 0, fehler: '', gemerkt: true }))
      setSendungen((alt) => [...alt, ...neu.filter((n) => !alt.some((a) => a.id === n.id))])
      for (const s of neu) void sende(s)
    })().catch((e) => console.warn('Kein Zwischenspeicher', e))
  }, [bereit])

  const liegengeblieben = useRef<Sendung[]>([])
  liegengeblieben.current = sendungen.filter((s) => s.fehler)
  useEffect(() => {
    const wiederDa = () => liegengeblieben.current.forEach((s) => void sende(s))
    addEventListener('online', wiederDa)
    return () => removeEventListener('online', wiederDa)
  }, [])

  const start = () => setAnsicht({ was: 'start' })

  if (ansicht.was === 'test') return <Scanner test senden={start} schliessen={start} />
  if (!status) {
    return (
      <main className="mitte">
        {fehler ? <><p className="meldung schlecht">{fehler}</p><button className="knopf" onClick={() => void lade()}>Erneut versuchen</button></> : <p role="status">Wird geladen …</p>}
      </main>
    )
  }
  if (!status.angemeldet) {
    return <Anmelden schritt={status.zweiterSchritt} meldung={meldung} testen={() => setAnsicht({ was: 'test' })}
      fertig={async () => { setMeldung(''); await lade() }} />
  }
  if (ansicht.was === 'sicherheit') return <Sicherheit zurueck={() => { start(); void lade() }} />
  if (!status.driveVerbunden) {
    return (
      <main className="mitte">
        <h1>Drive verbinden</h1>
        {meldung && <p className="meldung schlecht">{meldung}</p>}
        {status.istInhaber ? (
          <>
            <p>Die App legt in deinem Google Drive den Ordner „Familienablage“ an und gibt ihn für die anderen eingetragenen Nutzer frei. Deine übrigen Dateien sieht sie nicht.</p>
            <a className="knopf haupt" href="/api/drive-verbinden">Google Drive verbinden</a>
          </>
        ) : (
          <>
            <p>{status.inhaber} muss sich einmal anmelden und Google Drive verbinden. Danach kannst du loslegen.</p>
            <button className="knopf" onClick={() => void lade()}>Noch einmal prüfen</button>
          </>
        )}
      </main>
    )
  }

  if (ansicht.was === 'scan') {
    return <Scanner schliessen={start} senden={(seiten, ohneKi) => {
      const paket: Paket = { id: crypto.randomUUID(), seiten, ohneKi, ...(person ? { person } : {}) }
      void merkePaket(paket).then(() => true, () => false).then((gemerkt) => {
        const s: Sendung = { ...paket, gesendet: 0, fehler: '', gemerkt }
        setSendungen((alt) => [...alt, s])
        start()
        void sende(s)
      })
    }} />
  }
  if (ansicht.was === 'pruefen' && daten) {
    const offen = daten.offen.find((d) => d.id === ansicht.id)
    const alt = daten.abgelegt.find((d) => d.id === ansicht.id)
    const zurueck = (m?: string) => { setMeldung(m ?? ''); start(); if (m) void lade() }
    const gemeinsam = { kategorien: daten.kategorien, personen: status.personen ?? [], fertig: zurueck }
    if (offen) return <Pruefen key={offen.id} id={offen.id} start={offen.vorschlag} seiten={offen.seiten} unleserlich={offen.unleserlicheSeiten} hinweis={offen.hinweis} {...gemeinsam} />
    if (alt) return <Pruefen key={alt.id} id={alt.id} start={alt} seiten={0} unleserlich={[]} hinweis="" link={alt.link} {...gemeinsam} />
  }

  return (
    <main className="seite">
      <header className="kopf">
        <h1>Familienablage</h1>
        <button className="still" onClick={() => setAnsicht({ was: 'sicherheit' })}>Sicherheit</button>
        <button className="still" onClick={() => void api.abmelden().then(() => { setDaten(null); return lade() }, (e: Error) => setFehler(e.message))}>Abmelden</button>
      </header>
      {meldung && <p className="meldung gut" role="status">{meldung}</p>}
      {fehler && <p className="meldung schlecht" role="alert">{fehler}</p>}
      <div className="umschalter" role="group" aria-label="Dokumente von">
        {[ALLE, ...(status.personen ?? [])].map((p) => (
          <button key={p} aria-pressed={p === person} onClick={() => waehle(p)}>{p || 'Alle'}</button>
        ))}
      </div>
      <button className="scannen" onClick={() => { setMeldung(''); setAnsicht({ was: 'scan' }) }}>
        Dokument scannen
        {person && <span>{person === GEMEINSAM ? 'für euch beide' : `für ${person}`}</span>}
      </button>

      {sendungen.map((s) => (
        <div key={s.id} className="meldung" role="status">
          {s.fehler
            ? <>Noch nicht gesichert: {s.fehler} {s.gemerkt ? 'Die Seiten sind auf dem Handy gespeichert.' : 'Bitte die App offen lassen.'} <button className="knopf" onClick={() => void sende(s)}>Erneut senden</button></>
            : `Wird gesichert: ${s.gesendet} von ${s.seiten.length} Seiten`}
        </div>
      ))}

      {daten && daten.offen.length > 0 && (
        <section>
          <h2>Zu prüfen ({daten.offen.length})</h2>
          <ul className="liste">
            {daten.offen.map((d) => (
              <li key={d.id}>
                <button disabled={d.status === 'verarbeitet'} onClick={() => setAnsicht({ was: 'pruefen', id: d.id })}>
                  <strong>{d.status === 'verarbeitet' ? 'Wird erkannt …' : d.vorschlag.absender || 'Angaben ergänzen'}</strong>
                  <span>{d.vorschlag.titel || `${d.seiten} ${d.seiten === 1 ? 'Seite' : 'Seiten'}, gescannt von ${d.erfasstVon}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {daten && <Archiv person={person} dokumente={daten.abgelegt} kategorien={daten.kategorien} oeffne={(id) => setAnsicht({ was: 'pruefen', id })} />}
      {status.ordnerLink && <a className="still" href={status.ordnerLink} target="_blank" rel="noreferrer">Ganze Ablage in Drive öffnen</a>}
    </main>
  )
}

function Archiv({ person, dokumente, kategorien, oeffne }: { person: string; dokumente: AbgelegtesDokument[]; kategorien: string[]; oeffne: (id: string) => void }) {
  const [suche, setSuche] = useState('')
  const [kategorie, setKategorie] = useState('')
  const treffer = useMemo(() => {
    const worte = suche.toLocaleLowerCase('de').split(/\s+/).filter(Boolean)
    return dokumente.filter((d) => {
      if (person && d.person !== person) return false
      if (kategorie && d.kategorie !== kategorie) return false
      const text = [d.absender, d.titel, d.kategorie, d.person, d.dokumentdatum, datumDe(d.dokumentdatum)].join(' ').toLocaleLowerCase('de')
      return worte.every((w) => text.includes(w))
    })
  }, [dokumente, person, suche, kategorie])
  if (!dokumente.length) return <p className="leer">Noch nichts abgelegt. Der erste Brief dauert keine Minute.</p>
  const gefiltert = suche || kategorie
  const sichtbar = gefiltert ? treffer.slice(0, 100) : treffer.slice(0, 15)
  return (
    <section>
      <h2>Abgelegt{person && `: ${person}`} ({treffer.length})</h2>
      <div className="suche">
        <input type="search" placeholder="Suchen" aria-label="Suchen" value={suche} onChange={(e) => setSuche(e.target.value)} />
        <select aria-label="Kategorie" value={kategorie} onChange={(e) => setKategorie(e.target.value)}>
          <option value="">Alle Kategorien</option>
          {kategorien.map((k) => <option key={k}>{k}</option>)}
        </select>
      </div>
      {treffer.length === 0 && <p className="leer">{gefiltert ? 'Nichts gefunden.' : `Für ${person} ist noch nichts abgelegt.`}</p>}
      <ul className="liste">
        {sichtbar.map((d) => (
          <li key={d.id}>
            <a href={d.link} target="_blank" rel="noreferrer">
              <strong>{d.absender}</strong>
              <span>{d.titel}</span>
              <small>{datumDe(d.dokumentdatum)} · {d.person}{d.betrag !== null && ` · ${euro(d.betrag)}`}</small>
              {d.frist && <small>Frist {datumDe(d.frist)}</small>}
            </a>
            <button className="still" onClick={() => oeffne(d.id)} aria-label={`${d.absender} ${d.titel} ändern`}>Ändern</button>
          </li>
        ))}
      </ul>
      {treffer.length > sichtbar.length && <p className="leise">{treffer.length - sichtbar.length} weitere. Suche verfeinern, um sie zu sehen.</p>}
    </section>
  )
}
