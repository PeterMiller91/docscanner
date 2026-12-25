import {
  EINGANG, STANDARD_KATEGORIEN, dateiname, istDatum, jahresordner,
  type AbgelegtesDokument, type Felder, type Kategorie,
} from '../shared/dokument.ts'
import { Google, TABELLE } from './google.ts'
import { AppFehler, inhaber, type Umgebung } from './umgebung.ts'

const ABLAGE = 'einstellungen/ablage'
const KOPF = ['ID', 'Dokumentdatum', 'Absender', 'Titel', 'Kategorie', 'Person', 'Betrag', 'Frist',
  'Steuerrelevant', 'Dateiname', 'Link', 'Drive-ID', 'Erfasst von', 'Erfasst am']
const LETZTE = 'N'

interface Orte { wurzel: string; eingang: string; register: string }

export interface Registereintrag extends AbgelegtesDokument { driveId: string }

/** Legt Ordner, Register und Freigabe an. Kann gefahrlos wiederholt werden. */
export async function richteEin(u: Umgebung): Promise<void> {
  const g = new Google(u)
  const wurzel = await g.finde('Familienablage', 'root')
  const eingang = await g.finde(EINGANG, wurzel)
  const register = await g.finde('Dokumentenregister', wurzel, TABELLE)

  const blaetter = await g.blaetter(register)
  const titel = blaetter.map((b) => b.title)
  const aenderungen: unknown[] = []
  if (!titel.includes('Dokumente')) {
    aenderungen.push({ updateSheetProperties: {
      properties: { sheetId: blaetter[0]!.sheetId, title: 'Dokumente', gridProperties: { frozenRowCount: 1 } },
      fields: 'title,gridProperties.frozenRowCount',
    } })
  }
  if (!titel.includes('Kategorien')) aenderungen.push({ addSheet: { properties: { title: 'Kategorien' } } })
  if (aenderungen.length) await g.aendere(register, aenderungen)

  await g.schreibe(register, `Dokumente!A1:${LETZTE}1`, [KOPF])
  if ((await g.lese(register, 'Kategorien!A1:B200')).length === 0) {
    await g.schreibe(register, `Kategorien!A1:B${STANDARD_KATEGORIEN.length + 1}`,
      [['Kategorie', 'Was gehört hinein?'], ...STANDARD_KATEGORIEN.map((k) => [k.name, k.beschreibung])])
  }
  for (const k of await leseKategorien(g, register)) await g.finde(k.name, wurzel)
  for (const n of u.konfiguration.nutzer) {
    if (n.email !== inhaber(u.konfiguration).email) await g.teile(wurzel, n.email)
  }
  await u.speicher.setzeJson(ABLAGE, { wurzel, eingang, register } satisfies Orte)
}

export const leseOrte = (u: Umgebung) => u.speicher.json<Orte>(ABLAGE)

export async function orte(u: Umgebung): Promise<Orte> {
  const o = await leseOrte(u)
  if (!o) throw new AppFehler(409, 'Google Drive ist noch nicht eingerichtet.', 'drive_getrennt')
  return o
}

async function leseKategorien(g: Google, register: string): Promise<Kategorie[]> {
  const zeilen = await g.lese(register, 'Kategorien!A2:B200')
  const namen = new Set<string>([EINGANG])
  const ergebnis: Kategorie[] = []
  for (const [name, beschreibung] of zeilen) {
    const n = String(name ?? '').trim()
    if (!n || namen.has(n)) continue
    namen.add(n)
    ergebnis.push({ name: n, beschreibung: String(beschreibung ?? '').trim() })
  }
  return ergebnis.length ? ergebnis : STANDARD_KATEGORIEN
}

export async function kategorien(u: Umgebung): Promise<Kategorie[]> {
  return leseKategorien(new Google(u), (await orte(u)).register)
}

/** Von Hand bearbeitete Zellen können ein deutsches Datum enthalten. */
function datum(wert: unknown): string {
  const t = String(wert ?? '').trim()
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t)
  const iso = de ? `${de[3]}-${de[2]!.padStart(2, '0')}-${de[1]!.padStart(2, '0')}` : t
  return istDatum(iso) ? iso : ''
}

function alsEintrag(z: unknown[]): Registereintrag {
  const t = (i: number) => String(z[i] ?? '')
  return {
    id: t(0), dokumentdatum: datum(z[1]), absender: t(2), titel: t(3), kategorie: t(4), person: t(5),
    betrag: typeof z[6] === 'number' ? z[6] : null, frist: datum(z[7]), steuerrelevant: t(8) === 'ja',
    dateiname: t(9), link: t(10), driveId: t(11), erfasstVon: t(12), erfasstAm: t(13),
  }
}

export async function leseRegister(u: Umgebung): Promise<Registereintrag[]> {
  const zeilen = await new Google(u).lese((await orte(u)).register, `Dokumente!A2:${LETZTE}`)
  return zeilen.map(alsEintrag).filter((e) => e.id && e.driveId)
}

export async function legeAb(
  u: Umgebung, f: Felder,
  dok: { id: string; driveId: string; erfasstVon: string; erfasstAm: string },
): Promise<AbgelegtesDokument> {
  const g = new Google(u)
  const o = await orte(u)
  const name = dateiname(f)
  const ordner = await g.finde(jahresordner(f), await g.finde(f.kategorie, o.wurzel))
  const link = await g.verschiebe(dok.driveId, name, ordner)

  const zeile = [dok.id, f.dokumentdatum, f.absender, f.titel, f.kategorie, f.person, f.betrag ?? '', f.frist,
    f.steuerrelevant ? 'ja' : 'nein', name, link, dok.driveId, dok.erfasstVon, dok.erfasstAm]
  const ids = await g.lese(o.register, 'Dokumente!A1:A')
  const nr = ids.findIndex((z) => z[0] === dok.id) + 1
  if (nr > 0) await g.schreibe(o.register, `Dokumente!A${nr}:${LETZTE}${nr}`, [zeile])
  else await g.haengeAn(o.register, `Dokumente!A1:${LETZTE}1`, [zeile])
  const { driveId: _, ...rest } = alsEintrag(zeile)
  return rest
}
