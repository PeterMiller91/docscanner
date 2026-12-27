import { PDFDocument } from 'pdf-lib'
import { LEERE_FELDER, istDatum, type Felder } from '../shared/dokument.ts'
import { kategorien, leseRegister, orte } from './ablage.ts'
import { MAX_KI_SEITEN } from './erkennung.ts'
import { Google } from './google.ts'
import { AppFehler, personen, type Erkennung, type Umgebung } from './umgebung.ts'

export interface Vorgang {
  id: string
  status: 'laedt' | 'verarbeitet' | 'pruefen'
  seiten: number
  ohneKi: boolean
  /** Beim Scannen gewählte Person, geht dem Vorschlag der KI vor */
  person?: string
  erfasstVon: string
  erfasstAm: string
  /** Beginn der laufenden Verarbeitung, um hängende Vorgänge zu erkennen */
  seit: number
  driveId: string
  inDrive: boolean
  vorschlag: Felder
  unleserlicheSeiten: number[]
  hinweis: string
}

export const vorgangKey = (id: string) => `vorgaenge/${id}`
export const seitenPraefix = (id: string) => `seiten/${id}/`
export const seiteKey = (id: string, n: number) => `${seitenPraefix(id)}${String(n).padStart(3, '0')}`

export async function raeumeAuf(u: Umgebung, id: string): Promise<void> {
  await Promise.all((await u.speicher.liste(seitenPraefix(id))).map((k) => u.speicher.loesche(k)))
  await u.speicher.loesche(vorgangKey(id))
}

async function seite(u: Umgebung, id: string, n: number): Promise<Uint8Array> {
  const s = await u.speicher.bytes(seiteKey(id, n))
  if (!s) throw new AppFehler(409, `Seite ${n} fehlt. Bitte neu scannen.`)
  return s
}

/** Schreibt das PDF in den Eingang. Mehrfach aufrufbar, weil die Drive-ID vorher feststeht. */
async function sichere(u: Umgebung, v: Vorgang, bilder: Uint8Array[]): Promise<void> {
  if (v.inDrive) return
  const g = new Google(u)
  const { eingang } = await orte(u)
  if (!v.driveId) {
    v.driveId = await g.neueId()
    await u.speicher.setzeJson(vorgangKey(v.id), v)
  }
  const pdf = await PDFDocument.create()
  pdf.setCreator('Dokumenten-Scanner')
  for (const b of bilder) {
    const bild = await pdf.embedJpg(b)
    // Lange Kante auf A4-Höhe, damit Ausdrucke stimmen.
    const f = 841.89 / Math.max(bild.width, bild.height)
    const groesse: [number, number] = [bild.width * f, bild.height * f]
    pdf.addPage(groesse).drawImage(bild, { x: 0, y: 0, width: groesse[0], height: groesse[1] })
  }
  await g.ladeHoch(v.driveId, `${v.erfasstAm.slice(0, 10)}_ungeprueft_${v.id.slice(0, 8)}.pdf`, eingang, await pdf.save())
  v.inDrive = true
  await u.speicher.setzeJson(vorgangKey(v.id), v)
}

/** Nichts aus der KI-Antwort wird ungeprüft übernommen. */
export function bereinige(e: Erkennung, kats: string[], pers: string[], seiten: number) {
  const text = (t: string | null) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 100)
  const vorschlag: Felder = {
    kategorie: e.kategorie && kats.includes(e.kategorie) ? e.kategorie : '',
    person: e.person && pers.includes(e.person) ? e.person : '',
    absender: text(e.absender),
    titel: text(e.titel),
    dokumentdatum: e.dokumentdatum && istDatum(e.dokumentdatum) ? e.dokumentdatum : '',
    frist: e.frist && istDatum(e.frist) ? e.frist : '',
    betrag: typeof e.betrag === 'number' && Number.isFinite(e.betrag) ? Math.round(e.betrag * 100) / 100 : null,
    steuerrelevant: e.steuerrelevant === true,
  }
  const unleserlicheSeiten = [...new Set(e.unleserliche_seiten)].filter((n) => Number.isInteger(n) && n >= 1 && n <= seiten)
  return { vorschlag, unleserlicheSeiten }
}

export async function verarbeite(u: Umgebung, id: string): Promise<void> {
  const v = await u.speicher.json<Vorgang>(vorgangKey(id))
  if (!v || v.status !== 'verarbeitet') return
  const seit = v.seit
  let ergebnis: Pick<Vorgang, 'vorschlag' | 'unleserlicheSeiten' | 'hinweis'>
  try {
    // Ein Handy kann ein Paket nach einem Absturz erneut senden, obwohl es längst abgelegt ist.
    if (!v.driveId && (await leseRegister(u)).some((e) => e.id === id)) return await raeumeAuf(u, id)
    const bilder = await Promise.all(Array.from({ length: v.seiten }, (_, i) => seite(u, id, i + 1)))
    await sichere(u, v, bilder)
    if (v.ohneKi) {
      ergebnis = { vorschlag: LEERE_FELDER, unleserlicheSeiten: [], hinweis: '' }
    } else {
      const kats = await kategorien(u)
      const pers = personen(u.konfiguration)
      const auswahl = bilder.slice(0, MAX_KI_SEITEN)
      const e = await u.erkenne({ seiten: auswahl, gesamt: v.seiten, kategorien: kats, personen: pers })
      ergebnis = { ...bereinige(e, kats.map((k) => k.name), pers, auswahl.length), hinweis: '' }
    }
  } catch (fehler) {
    console.error('Verarbeitung fehlgeschlagen', id, fehler)
    const grund = fehler instanceof AppFehler ? fehler.message : 'Die automatische Erkennung hat nicht geklappt.'
    ergebnis = {
      vorschlag: LEERE_FELDER, unleserlicheSeiten: [],
      hinweis: v.inDrive ? `${grund} Das PDF liegt sicher im Eingang.` : `${grund} Bitte erneut versuchen.`,
    }
  }
  if (v.person) ergebnis.vorschlag = { ...ergebnis.vorschlag, person: v.person }
  // Wurde der Vorgang inzwischen verworfen oder neu gestartet, gewinnt der neuere Stand.
  const jetzt = await u.speicher.json<Vorgang>(vorgangKey(id))
  if (!jetzt || jetzt.status !== 'verarbeitet' || jetzt.seit !== seit) return
  await u.speicher.setzeJson(vorgangKey(id), { ...v, ...ergebnis, status: 'pruefen' } satisfies Vorgang)
}
