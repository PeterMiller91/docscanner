import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_SEITE = 5_000_000
const MAX_KLEIN = 64_000

/** Übersetzt zwischen Node und den Web-Standards, mit denen api() arbeitet. */
export function kopfzeilen(req: IncomingMessage, ursprung: string): Request {
  const kopf = new Headers()
  for (const [name, wert] of Object.entries(req.headers)) {
    if (wert !== undefined) kopf.set(name, Array.isArray(wert) ? wert.join(', ') : wert)
  }
  return new Request(ursprung + req.url, { headers: kopf })
}

/** Große Inhalte nimmt der Server nur von Angemeldeten an. null heißt: zu groß. */
export async function alsRequest(req: IncomingMessage, ursprung: string, angemeldet: boolean): Promise<Request | null> {
  const MAX_ANFRAGE = angemeldet && req.method === 'PUT' ? MAX_SEITE : MAX_KLEIN
  const teile: Buffer[] = []
  let groesse = 0
  for await (const t of req) {
    groesse += (t as Buffer).length
    // Etwas weiter lesen, ohne es zu behalten, damit der Browser die Antwort noch bekommt. Dann ist Schluss.
    if (groesse > 2 * MAX_SEITE) { req.destroy(); return null }
    if (groesse <= MAX_ANFRAGE) teile.push(t as Buffer)
  }
  if (groesse > MAX_ANFRAGE) return null
  const methode = req.method ?? 'GET'
  return new Request(ursprung + req.url, {
    method: methode, headers: kopfzeilen(req, ursprung).headers,
    ...(methode === 'GET' || methode === 'HEAD' || !groesse ? {} : { body: Buffer.concat(teile) }),
  })
}

export async function sendeAntwort(res: ServerResponse, antwort: Response): Promise<void> {
  res.statusCode = antwort.status
  antwort.headers.forEach((wert, name) => { if (name !== 'set-cookie') res.setHeader(name, wert) })
  const cookies = antwort.headers.getSetCookie()
  if (cookies.length) res.setHeader('Set-Cookie', cookies)
  res.end(Buffer.from(await antwort.arrayBuffer()))
}
