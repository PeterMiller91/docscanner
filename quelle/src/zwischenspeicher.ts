// Seiten überstehen hier, dass Android den Browser beendet, während die Kamera offen ist, und Zeiten ohne Netz.
export interface Paket { id: string; seiten: Blob[]; ohneKi: boolean; person?: string }

const ENTWURF = 'entwurf'
let offen: Promise<IDBDatabase> | undefined

function datenbank(): Promise<IDBDatabase> {
  return (offen ??= new Promise((ja, nein) => {
    const r = indexedDB.open('ablage', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('entwurf')
      r.result.createObjectStore('pakete', { keyPath: 'id' })
    }
    r.onsuccess = () => ja(r.result)
    r.onerror = () => nein(r.error)
  }))
}

async function tue<T>(modus: IDBTransactionMode, was: (entwurf: IDBObjectStore, pakete: IDBObjectStore) => Pick<IDBRequest<T>, 'result'>): Promise<T> {
  const t = (await datenbank()).transaction(['entwurf', 'pakete'], modus)
  return new Promise((ja, nein) => {
    const r = was(t.objectStore('entwurf'), t.objectStore('pakete'))
    t.oncomplete = () => ja(r.result)
    t.onabort = () => nein(t.error)
  })
}

export const leseEntwurf = async () => ((await tue('readonly', (e) => e.get(ENTWURF))) ?? []) as Blob[]
export const merkeEntwurf = (seiten: Blob[]) =>
  tue<unknown>('readwrite', (e) => (seiten.length ? e.put(seiten, ENTWURF) : e.delete(ENTWURF)))
export const lesePakete = () => tue('readonly', (_, p) => p.getAll() as IDBRequest<Paket[]>)
export const loeschePaket = (id: string) => tue<unknown>('readwrite', (_, p) => p.delete(id))
/** Aus dem Entwurf wird in einem Schritt ein Paket, damit nie beides oder keines existiert. */
export const merkePaket = (paket: Paket) => tue<unknown>('readwrite', (e, p) => {
  e.delete(ENTWURF)
  return p.put(paket)
})
