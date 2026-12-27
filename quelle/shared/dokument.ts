// Gemeinsame Regeln für Server und Oberfläche.

export const GEMEINSAM = 'Gemeinsam'
export const EINGANG = '00 Eingang'
export const MAX_SEITEN = 30
/** Hält Uploads auch im Mobilfunknetz kurz. */
export const MAX_SEITE_BYTES = 4_000_000

export interface Kategorie {
  name: string
  beschreibung: string
}

export const STANDARD_KATEGORIEN: Kategorie[] = [
  { name: '01 Wohnen & Energie', beschreibung: 'Miete, Nebenkosten, Strom, Gas, Wasser, Internet, Telefon, Rundfunkbeitrag. Hausratversicherung gehört zu Versicherungen.' },
  { name: '02 Bank & Finanzen', beschreibung: 'Kontoauszüge, Kredite, Depot, Sparverträge. Steuerbescheinigungen gehören zu Steuern.' },
  { name: '03 Versicherungen', beschreibung: 'Policen, Beitragsrechnungen, Schadensfälle, auch Kfz-Versicherung. Krankenkasse gehört zu Gesundheit.' },
  { name: '04 Steuern', beschreibung: 'Steuerbescheide, Steuerbescheinigungen, alle Schreiben vom Finanzamt.' },
  { name: '05 Gesundheit', beschreibung: 'Arzt, Zahnarzt, Befunde, Rezepte, Krankenkasse.' },
  { name: '06 Arbeit & Rente', beschreibung: 'Arbeitsverträge, Gehaltsabrechnungen, Zeugnisse, Rentenversicherung.' },
  { name: '07 Auto & Mobilität', beschreibung: 'Kaufvertrag, Werkstatt, TÜV, Bußgeld, Bahn. Kfz-Versicherung gehört zu Versicherungen.' },
  { name: '08 Käufe & Garantien', beschreibung: 'Rechnungen, Kassenbons und Garantiebelege für gekaufte Dinge.' },
  { name: '09 Behörden & Urkunden', beschreibung: 'Ausweise, Urkunden, Schreiben von Ämtern. Finanzamt gehört zu Steuern.' },
  { name: '10 Sonstiges', beschreibung: 'Nur wenn wirklich keine andere Kategorie passt.' },
]

export interface Felder {
  kategorie: string
  person: string
  absender: string
  titel: string
  /** JJJJ-MM-TT oder leer */
  dokumentdatum: string
  frist: string
  betrag: number | null
  steuerrelevant: boolean
}

export const LEERE_FELDER: Felder = {
  kategorie: '', person: '', absender: '', titel: '',
  dokumentdatum: '', frist: '', betrag: null, steuerrelevant: false,
}

export interface OffenesDokument {
  id: string
  status: 'verarbeitet' | 'pruefen'
  seiten: number
  erfasstVon: string
  erfasstAm: string
  vorschlag: Felder
  unleserlicheSeiten: number[]
  hinweis: string
}

export interface AbgelegtesDokument extends Felder {
  id: string
  dateiname: string
  link: string
  erfasstVon: string
  erfasstAm: string
}

export interface Uebersicht {
  offen: OffenesDokument[]
  abgelegt: AbgelegtesDokument[]
  kategorien: string[]
}

export interface Sicherheitslage {
  passkeys: { id: string; name: string; erstellt: number; zuletzt: number }[]
  sitzungen: { geraet: string; erstellt: number; zuletzt: number; aktuell: boolean }[]
}

export interface Status {
  angemeldet: boolean
  /** Google hat das Konto bestätigt, der Passkey fehlt noch. */
  zweiterSchritt?: 'bestaetigen' | 'einrichten'
  name?: string
  personen?: string[]
  istInhaber?: boolean
  inhaber?: string
  driveVerbunden?: boolean
  ordnerLink?: string
}

export function istDatum(wert: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false
  const d = new Date(`${wert}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(wert)
}

/** Entfernt alles, was in Dateinamen Ärger macht. Der Unterstrich trennt die Teile und ist deshalb tabu. */
function namensteil(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|_]+/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60)
    .replace(/^[-.]+|[-.]+$/g, '')
}

export function dateiname(f: Felder): string {
  return [
    f.dokumentdatum || 'ohne-Datum',
    namensteil(f.absender) || 'Unbekannt',
    namensteil(f.titel) || 'Dokument',
    namensteil(f.person),
  ].filter(Boolean).join('_') + '.pdf'
}

export function jahresordner(f: Felder): string {
  return f.dokumentdatum ? f.dokumentdatum.slice(0, 4) : 'Ohne Datum'
}

/** Liefert eine Fehlermeldung oder null. */
export function pruefeFelder(f: Felder, kategorien: string[], personen: string[]): string | null {
  if (!kategorien.includes(f.kategorie)) return 'Bitte eine Kategorie wählen.'
  if (!personen.includes(f.person)) return 'Bitte wählen, wem das Dokument gehört.'
  if (!f.absender.trim()) return 'Bitte einen Absender eintragen.'
  if (!f.titel.trim()) return 'Bitte einen Titel eintragen.'
  if (f.dokumentdatum && !istDatum(f.dokumentdatum)) return 'Das Dokumentdatum ist ungültig.'
  if (f.frist && !istDatum(f.frist)) return 'Die Frist ist kein gültiges Datum.'
  if (f.betrag !== null && !Number.isFinite(f.betrag)) return 'Der Betrag ist keine Zahl.'
  return null
}
