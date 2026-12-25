import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_ANFRAGE = 5_000_000

/** Übersetzt zwischen Node und den Web-Standards, mit denen api() arbeitet. null heißt: zu groß. */
export async function alsRequest(req: IncomingMessage, ursprung: string): Promise<Request | null> {
  const teile: Buffer[] = []
  let groesse = 0
  for await (const t of req) {
    groesse += (t as Buffer).length
    // Weiter lesen, aber nichts mehr behalten, damit der Browser die Antwort noch bekommt.
    if (groesse <= MAX_ANFRAGE) teile.push(t as Buffer)
  }
  if (groesse > MAX_ANFRAGE) return null
  const kopf = new Headers()
  for (const [name, wert] of Object.entries(req.headers)) {
    if (wert !== undefined) kopf.set(name, Array.isArray(wert) ? wert.join(', ') : wert)
  }
  const methode = req.method ?? 'GET'
  return new Request(ursprung + req.url, {
    method: methode, headers: kopf,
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
