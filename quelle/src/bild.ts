import { extractDocument, scanDocument, type CornerPoints } from 'scanic'
import modellUrl from 'scanic-ml/dist/doccornernet_lean.bin?url'
import { MAX_SEITEN, MAX_SEITE_BYTES } from '../shared/dokument.ts'

// iPhones brechen bei Zeichenflächen über rund 16 Megapixeln ab, deshalb wird früh verkleinert.
const MAX_AUFNAHME = 3200
const MAX_SEITE = 2300

function flaeche(breite: number, hoehe: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = Math.round(breite)
  c.height = Math.round(hoehe)
  const ctx = c.getContext('2d')
  if (!ctx) throw new Error('Zu wenig Speicher auf dem Gerät.')
  return [c, ctx]
}

function verkleinere(quelle: CanvasImageSource, b: number, h: number, max: number): HTMLCanvasElement {
  const f = Math.min(1, max / Math.max(b, h))
  const [c, ctx] = flaeche(b * f, h * f)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(quelle, 0, 0, c.width, c.height)
  return c
}

export async function ladeFoto(datei: Blob): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(datei)
  try {
    const bild = new Image()
    bild.src = url
    await bild.decode()
    return verkleinere(bild, bild.naturalWidth, bild.naturalHeight, MAX_AUFNAHME)
  } catch {
    throw new Error('Dieses Bild lässt sich nicht öffnen.')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function drehe(quelle: HTMLCanvasElement): HTMLCanvasElement {
  const [c, ctx] = flaeche(quelle.height, quelle.width)
  ctx.translate(c.width, 0)
  ctx.rotate(Math.PI / 2)
  ctx.drawImage(quelle, 0, 0)
  return c
}

export const ganzeSeite = (c: HTMLCanvasElement): CornerPoints => ({
  topLeft: { x: 0, y: 0 }, topRight: { x: c.width, y: 0 },
  bottomRight: { x: c.width, y: c.height }, bottomLeft: { x: 0, y: c.height },
})

/** Erst das neuronale Modell, dann die klassische Kantensuche. null heißt: Ecken von Hand setzen. */
export async function findeEcken(bild: HTMLCanvasElement): Promise<CornerPoints | null> {
  try {
    const r = await scanDocument(bild, { detector: 'ml', ml: { modelUrl: modellUrl } })
    if (r.success && r.corners) return r.corners
  } catch (e) {
    console.warn('Eckenmodell nicht verfügbar', e)
  }
  try {
    const r = await scanDocument(bild, { minDetectionConfidence: 0.5 })
    if (r.success && r.isValid && r.corners) return r.corners
  } catch (e) {
    console.warn('Kantensuche fehlgeschlagen', e)
  }
  return null
}

async function alsJpeg(c: HTMLCanvasElement): Promise<Blob> {
  for (const qualitaet of [0.85, 0.7, 0.5]) {
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', qualitaet))
    if (!b) break
    if (b.size <= MAX_SEITE_BYTES) return b
  }
  throw new Error('Die Seite konnte nicht gespeichert werden.')
}

export async function schneideZu(bild: HTMLCanvasElement, ecken: CornerPoints): Promise<Blob> {
  const r = await extractDocument(bild, ecken, { output: 'canvas' })
  if (!r.success || !(r.output instanceof HTMLCanvasElement)) throw new Error('Zuschneiden hat nicht geklappt. Bitte Ecken prüfen.')
  return alsJpeg(verkleinere(r.output, r.output.width, r.output.height, MAX_SEITE))
}

/** Für PDFs aus der Scan-Funktion des Handys: jede Seite wird zum Bild, ohne Zuschnitt. */
export async function ladePdf(datei: Blob, hoechstens = MAX_SEITEN): Promise<Blob[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const { default: worker } = await import('pdfjs-dist/legacy/build/pdf.worker.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker
  const auftrag = pdfjs.getDocument({ data: new Uint8Array(await datei.arrayBuffer()) })
  try {
    const pdf = await auftrag.promise
    if (pdf.numPages > hoechstens) throw new Error(`Das PDF hat zu viele Seiten (höchstens ${MAX_SEITEN} pro Dokument).`)
    const seiten: Blob[] = []
    for (let n = 1; n <= pdf.numPages; n++) {
      const seite = await pdf.getPage(n)
      const roh = seite.getViewport({ scale: 1 })
      const sicht = seite.getViewport({ scale: MAX_SEITE / Math.max(roh.width, roh.height) })
      const [c] = flaeche(sicht.width, sicht.height)
      await seite.render({ canvas: c, viewport: sicht }).promise
      seiten.push(await alsJpeg(c))
    }
    return seiten
  } finally {
    await auftrag.destroy()
  }
}
