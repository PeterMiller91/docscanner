import { createCornerEditor, type CornerEditor } from 'scanic'
import { useEffect, useRef, useState } from 'react'
import { MAX_SEITEN } from '../shared/dokument.ts'
import { leseEntwurf, merkeEntwurf } from './zwischenspeicher.ts'
import { drehe, findeEcken, ganzeSeite, ladeFoto, ladePdf, schneideZu } from './bild.ts'

interface Seite { id: number; blob: Blob; url: string }
let naechste = 1
const alsSeite = (blob: Blob): Seite => ({ id: naechste++, blob, url: URL.createObjectURL(blob) })

interface Props {
  /** Ohne Anmeldung: Ergebnis nur ansehen, nichts hochladen */
  test?: boolean
  senden: (seiten: Blob[], ohneKi: boolean) => void
  schliessen: () => void
}

export function Scanner({ test, senden, schliessen }: Props) {
  const [seiten, setSeiten] = useState<Seite[]>([])
  const [warten, setWarten] = useState<File[]>([])
  const [bild, setBild] = useState<HTMLCanvasElement | null>(null)
  const [arbeitet, setArbeitet] = useState('')
  const [fehler, setFehler] = useState('')
  const [ohneKi, setOhneKi] = useState(false)
  const alle = useRef<Seite[]>([])
  alle.current = seiten

  const [geladen, setGeladen] = useState(false)

  useEffect(() => () => alle.current.forEach((s) => URL.revokeObjectURL(s.url)), [])
  useEffect(() => {
    if (test) return setGeladen(true)
    leseEntwurf()
      .then((blobs) => setSeiten(blobs.map(alsSeite)), (e) => console.warn('Kein Zwischenspeicher', e))
      .finally(() => setGeladen(true))
  }, [test])
  useEffect(() => {
    if (geladen && !test) merkeEntwurf(seiten.map((s) => s.blob)).catch((e) => console.warn('Kein Zwischenspeicher', e))
  }, [seiten, geladen, test])

  async function naechstes(dateien: File[], schonDa: number) {
    setBild(null)
    setWarten(dateien.slice(1))
    const datei = dateien[0]
    if (!datei) return setArbeitet('')
    if (schonDa >= MAX_SEITEN) {
      setWarten([])
      setArbeitet('')
      return setFehler(`Mehr als ${MAX_SEITEN} Seiten passen nicht in ein Dokument.`)
    }
    setArbeitet('Wird geöffnet …')
    try {
      if (datei.type === 'application/pdf') {
        const neu = (await ladePdf(datei, MAX_SEITEN - schonDa)).map(alsSeite)
        setSeiten((s) => [...s, ...neu])
        return void naechstes(dateien.slice(1), schonDa + neu.length)
      }
      setBild(await ladeFoto(datei))
      setArbeitet('')
    } catch (e) {
      setFehler((e as Error).message)
      return void naechstes(dateien.slice(1), schonDa)
    }
  }

  function gewaehlt(e: React.ChangeEvent<HTMLInputElement>) {
    const dateien = [...(e.target.files ?? [])]
    e.target.value = ''
    setFehler('')
    if (dateien.length) void naechstes(dateien, seiten.length)
  }

  function entferne(id: number) {
    setSeiten((s) => s.filter((x) => {
      if (x.id === id) URL.revokeObjectURL(x.url)
      return x.id !== id
    }))
  }

  function zurueck() {
    if (!test && seiten.length && !confirm('Gescannte Seiten verwerfen?')) return
    if (!test) merkeEntwurf([]).catch(() => {})
    schliessen()
  }

  if (bild) {
    return (
      <Zuschnitt
        key={naechste}
        bild={bild}
        titel={`Seite ${seiten.length + 1}`}
        fertig={(blob) => {
          setSeiten((s) => [...s, alsSeite(blob)])
          void naechstes(warten, seiten.length + 1)
        }}
        gedreht={setBild}
        abbrechen={() => void naechstes(warten, seiten.length)}
      />
    )
  }

  return (
    <main className="seite">
      <header className="kopf">
        <button className="still" onClick={zurueck}>Zurück</button>
        <h1>{test ? 'Zuschnitt testen' : 'Neues Dokument'}</h1>
      </header>
      {fehler && <p className="meldung schlecht" role="alert">{fehler}</p>}
      {arbeitet && <p className="meldung" role="status">{arbeitet}</p>}
      {seiten.length === 0 && !arbeitet && (
        <p className="leer">Lege das Blatt auf einen dunklen, glatten Untergrund und fotografiere es von oben.</p>
      )}
      <ol className="stapel">
        {seiten.map((s, i) => (
          <li key={s.id}>
            <img src={s.url} alt={`Seite ${i + 1}`} />
            <span>Seite {i + 1}</span>
            <button className="still" onClick={() => entferne(s.id)} aria-label={`Seite ${i + 1} entfernen`}>Entfernen</button>
          </li>
        ))}
      </ol>
      <div className="reihe">
        <label className={`knopf ${seiten.length ? '' : 'haupt'}`}>
          {seiten.length ? 'Weitere Seite' : 'Seite fotografieren'}
          <input type="file" accept="image/*" capture="environment" onChange={gewaehlt} disabled={!!arbeitet || !geladen} />
        </label>
        <label className="knopf">
          Aus Dateien
          <input type="file" accept="image/*,application/pdf" multiple onChange={gewaehlt} disabled={!!arbeitet || !geladen} />
        </label>
      </div>
      {test && seiten.length > 0 && <p className="leise">Die Bilder bleiben auf diesem Gerät. Tippe lange auf eine Seite, um sie zu sichern.</p>}
      {!test && seiten.length > 0 && (
        <footer className="fuss">
          <label className="schalter">
            <input type="checkbox" checked={ohneKi} onChange={(e) => setOhneKi(e.target.checked)} />
            <span>Ohne KI ablegen<small>Für Befunde oder Ausweise. Du füllst die Angaben selbst aus.</small></span>
          </label>
          <button className="knopf haupt" disabled={!!arbeitet} onClick={() => senden(seiten.map((s) => s.blob), ohneKi)}>
            {seiten.length === 1 ? 'Seite sichern' : `${seiten.length} Seiten sichern`}
          </button>
        </footer>
      )}
    </main>
  )
}

interface ZuschnittProps {
  bild: HTMLCanvasElement
  titel: string
  fertig: (blob: Blob) => void
  gedreht: (bild: HTMLCanvasElement) => void
  abbrechen: () => void
}

function Zuschnitt({ bild, titel, fertig, gedreht, abbrechen }: ZuschnittProps) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<CornerEditor | null>(null)
  const [stand, setStand] = useState<'sucht' | 'gefunden' | 'vonHand' | 'speichert'>('sucht')
  const [fehler, setFehler] = useState('')

  useEffect(() => {
    let aktiv = true
    setStand('sucht')
    void findeEcken(bild).then((ecken) => {
      if (!aktiv || !host.current) return
      editor.current = createCornerEditor({
        container: host.current, image: bild, ...(ecken ? { corners: ecken } : {}),
        toolbar: { enabled: false }, magnifier: { size: 120, zoom: 2 },
        theme: { accent: '#2f9e76', handleSize: 26 }, handleHitArea: 56,
      })
      setStand(ecken ? 'gefunden' : 'vonHand')
    })
    return () => {
      aktiv = false
      editor.current?.destroy()
      editor.current = null
    }
  }, [bild])

  async function uebernehmen() {
    if (!editor.current) return
    const vorher = stand
    setStand('speichert')
    try {
      fertig(await schneideZu(bild, editor.current.getCorners()))
    } catch (e) {
      setFehler((e as Error).message)
      setStand(vorher)
    }
  }

  const text = {
    sucht: 'Blatt wird gesucht …', gefunden: 'Ecken stimmen? Sonst verschieben.',
    vonHand: 'Blatt nicht erkannt. Bitte die Ecken selbst setzen.', speichert: 'Wird zugeschnitten …',
  }[stand]
  const gesperrt = stand === 'sucht' || stand === 'speichert'
  return (
    <main className="zuschnitt">
      <header className="kopf">
        <button className="still" onClick={abbrechen}>Neu aufnehmen</button>
        <h1>{titel}</h1>
      </header>
      <p className="hinweis" role="status">{fehler || text}</p>
      <div className="editor" ref={host} />
      <footer className="reihe">
        <button className="knopf" disabled={gesperrt} onClick={() => gedreht(drehe(bild))}>Drehen</button>
        <button className="knopf" disabled={gesperrt} onClick={() => editor.current?.setCorners(ganzeSeite(bild))}>Ganzes Bild</button>
        <button className="knopf haupt" disabled={gesperrt} onClick={() => void uebernehmen()}>Übernehmen</button>
      </footer>
    </main>
  )
}
