import { useState } from 'react'
import { pruefeFelder, type Felder } from '../shared/dokument.ts'
import * as api from './api.ts'

interface Props {
  id: string
  start: Felder
  kategorien: string[]
  personen: string[]
  /** 0, wenn das Dokument schon abgelegt ist */
  seiten: number
  unleserlich: number[]
  hinweis: string
  link?: string
  fertig: (meldung?: string) => void
}

export function Pruefen({ id, start, kategorien, personen, seiten, unleserlich, hinweis, link, fertig }: Props) {
  const [f, setF] = useState(start)
  const [betrag, setBetrag] = useState(start.betrag === null ? '' : start.betrag.toFixed(2).replace('.', ','))
  const [arbeitet, setArbeitet] = useState(false)
  const [fehler, setFehler] = useState('')
  const setze = <K extends keyof Felder>(k: K, w: Felder[K]) => setF((alt) => ({ ...alt, [k]: w }))

  async function tue(was: () => Promise<unknown>, meldung: string) {
    setArbeitet(true)
    setFehler('')
    try {
      await was()
      fertig(meldung)
    } catch (e) {
      setFehler((e as Error).message)
      setArbeitet(false)
    }
  }

  function ablegen(e: React.FormEvent) {
    e.preventDefault()
    // Deutsche Schreibweise: 1.234,56
    const roh = betrag.replace(/[€\s]/g, '')
    const zahl = roh === '' ? null : Number(roh.includes(',') ? roh.replace(/\./g, '').replace(',', '.') : roh)
    const felder = { ...f, betrag: zahl }
    const problem = pruefeFelder(felder, kategorien, personen)
    if (problem) return setFehler(problem)
    void tue(() => api.ablegen(id, felder), `Abgelegt unter ${felder.kategorie} (${felder.person})`)
  }

  return (
    <main className="seite">
      <header className="kopf">
        <button className="still" onClick={() => fertig()}>Zurück</button>
        <h1>{seiten ? 'Prüfen' : 'Ändern'}</h1>
      </header>
      {hinweis && <p className="meldung schlecht">{hinweis}</p>}
      {unleserlich.length > 0 && (
        <p className="meldung schlecht">
          Schlecht lesbar: Seite {unleserlich.join(', ')}. Am besten verwerfen und neu scannen.
        </p>
      )}
      {seiten > 0 && (
        <div className="vorschau">
          {Array.from({ length: seiten }, (_, i) => (
            <img key={i} src={api.seitenUrl(id, i + 1)} alt={`Seite ${i + 1}`} loading="lazy" />
          ))}
        </div>
      )}
      {link && <a className="knopf" href={link} target="_blank" rel="noreferrer">In Drive öffnen</a>}
      <form className="felder" onSubmit={ablegen}>
        <label>Kategorie
          <select value={f.kategorie} onChange={(e) => setze('kategorie', e.target.value)}>
            <option value="">Bitte wählen</option>
            {kategorien.map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <fieldset>
          <legend>Gehört zu</legend>
          {personen.map((p) => (
            <label key={p} className="wahl">
              <input type="radio" name="person" checked={f.person === p} onChange={() => setze('person', p)} />
              <span>{p}</span>
            </label>
          ))}
        </fieldset>
        <label>Absender<input value={f.absender} maxLength={100} onChange={(e) => setze('absender', e.target.value)} /></label>
        <label>Titel<input value={f.titel} maxLength={100} onChange={(e) => setze('titel', e.target.value)} /></label>
        <div className="paar">
          <label>Datum<input type="date" value={f.dokumentdatum} onChange={(e) => setze('dokumentdatum', e.target.value)} /></label>
          <label>Frist<input type="date" value={f.frist} onChange={(e) => setze('frist', e.target.value)} /></label>
        </div>
        <label>Betrag in Euro<input inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} /></label>
        <label className="schalter">
          <input type="checkbox" checked={f.steuerrelevant} onChange={(e) => setze('steuerrelevant', e.target.checked)} />
          <span>Für die Steuer merken</span>
        </label>
        {fehler && <p className="meldung schlecht" role="alert">{fehler}</p>}
        <button className="knopf haupt" disabled={arbeitet}>{arbeitet ? 'Moment …' : seiten ? 'Passt, ablegen' : 'Änderung speichern'}</button>
      </form>
      {seiten > 0 && (
        <div className="reihe">
          <button className="knopf" disabled={arbeitet} onClick={() => void tue(() => api.erneut(id), 'Wird erneut verarbeitet')}>Erneut versuchen</button>
          <button className="knopf warnung" disabled={arbeitet} onClick={() => {
            if (confirm('Dokument verwerfen? Das PDF landet im Papierkorb von Google Drive.')) void tue(() => api.verwerfen(id), 'Verworfen')
          }}>Verwerfen</button>
        </div>
      )}
    </main>
  )
}
