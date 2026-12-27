import type { IncomingHttpHeaders } from 'node:http'
import { isIP } from 'node:net'

/** Prüfsumme des einen Stil-Elements, das der Ecken-Editor von scanic einfügt. Ein Test meldet, wenn sie nach einem Update nicht mehr passt. */
export const STIL_ECKEN = 'sha256-C+irDM9C/WuqZ3RbrLrGijWUheWTwvwL8uAwahFJhh0='

/** Gilt für jede Antwort. Fremde Skripte, Einbettung in andere Seiten und Klartext-Verbindungen sind damit ausgeschlossen. */
export const SCHUTZKOPF: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", `style-src 'self' '${STIL_ECKEN}'`, "img-src 'self' blob: data:",
    "connect-src 'self' blob: data:", "worker-src 'self' blob:", "manifest-src 'self'", "font-src 'self' data:",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)',
  'X-Robots-Tag': 'noindex, nofollow',
}

const privat = (ip: string) => /^(::1$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|f[cd]|fe80|::ffff:(127|10|192\.168)\.)/i.test(ip)

/** Von rechts lesen: Die hinteren Einträge stammen vom eigenen Webserver, die vorderen kann jeder erfinden. */
export function absender(kopf: IncomingHttpHeaders, verbindung: string | undefined): string | null {
  const kette = [...String(kopf['x-forwarded-for'] ?? '').split(',').map((t) => t.trim()), ...(verbindung ? [verbindung] : [])]
  const ip = kette.reverse().find((t) => isIP(t) && !privat(t))
  if (!ip) return null
  // Ein IPv6-Anschluss hat ein ganzes /64-Netz, deshalb zählt nur dieser Teil.
  return isIP(ip) === 6 && !ip.startsWith('::ffff:') ? ip.split(':').slice(0, 4).join(':') : ip
}

/** Zerlegt den Pfad genauso wie api(), damit Schreibweisen wie /api//anmelden nicht an der Bremse vorbeikommen. */
export function istZugang(url: string): boolean {
  const pfad = URL.canParse(url, 'http://x') ? new URL(url, 'http://x').pathname : ''
  return pfad.startsWith('/api/') && ['anmelden', 'oauth', 'passkey'].includes(pfad.split('/').filter(Boolean)[1] ?? '')
}

/** Zählt Anfragen pro Absender in festen Zeitfenstern von einer Minute. */
export class Begrenzer {
  private zaehler = new Map<string, number>()
  private fenster = 0
  constructor(private hoechstens: number, private ohneAbsender: number) {}

  erlaubt(ip: string | null, jetzt = Date.now()): boolean {
    const f = Math.floor(jetzt / 60_000)
    if (f !== this.fenster) { this.fenster = f; this.zaehler.clear() }
    // Zu viele verschiedene Absender auf einmal: gemeinsam zählen, damit der Speicher nicht vollläuft.
    const key = ip !== null && (this.zaehler.has(ip) || this.zaehler.size < 10_000) ? ip : ''
    const n = (this.zaehler.get(key) ?? 0) + 1
    this.zaehler.set(key, n)
    return n <= (key ? this.hoechstens : this.ohneAbsender)
  }
}
