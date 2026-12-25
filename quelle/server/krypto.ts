import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'

const ableiten = (schluessel: string, zweck: string) =>
  Buffer.from(hkdfSync('sha256', schluessel, '', zweck, 32))

export function mac(schluessel: string, zweck: string, text: string): string {
  return createHmac('sha256', ableiten(schluessel, zweck)).update(text).digest('base64url')
}

export function gleich(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

/** Signiertes, ablaufendes Token für Cookies. */
export function signiere(schluessel: string, zweck: string, daten: object, sekunden: number): string {
  const inhalt = Buffer.from(JSON.stringify({ ...daten, bis: Date.now() + sekunden * 1000 })).toString('base64url')
  return `${inhalt}.${mac(schluessel, zweck, inhalt)}`
}

export function pruefe<T>(schluessel: string, zweck: string, token: string | undefined): T | null {
  const [inhalt, sig] = (token ?? '').split('.')
  if (!inhalt || !sig || !gleich(sig, mac(schluessel, zweck, inhalt))) return null
  const daten = JSON.parse(Buffer.from(inhalt, 'base64url').toString()) as T & { bis: number }
  return daten.bis > Date.now() ? daten : null
}

export function verschluessle(schluessel: string, text: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', ableiten(schluessel, 'ablage'), iv)
  const daten = Buffer.concat([c.update(text, 'utf8'), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), daten]).toString('base64')
}

export function entschluessle(schluessel: string, wert: string): string {
  const b = Buffer.from(wert, 'base64')
  const d = createDecipheriv('aes-256-gcm', ableiten(schluessel, 'ablage'), b.subarray(0, 12))
  d.setAuthTag(b.subarray(12, 28))
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')
}
