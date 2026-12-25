import { mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { dateispeicher } from '../server/dateispeicher.ts'

let ordner: string
beforeEach(async () => { ordner = await mkdtemp(join(tmpdir(), 'ablage-')) })
afterEach(() => rm(ordner, { recursive: true }))

it('verhält sich wie der Speicher, den die App erwartet', async () => {
  const s = dateispeicher(ordner)
  expect(await s.json('vorgaenge/a')).toBeNull()
  expect(await s.liste('seiten/a/')).toEqual([])
  await s.setzeJson('vorgaenge/a', { titel: 'Müller' })
  await s.setzeBytes('seiten/a/002', new Uint8Array([2]))
  await s.setzeBytes('seiten/a/001', new Uint8Array([1]))
  expect(await s.json('vorgaenge/a')).toEqual({ titel: 'Müller' })
  expect(await s.liste('seiten/a/')).toEqual(['seiten/a/001', 'seiten/a/002'])
  expect(await s.bytes('seiten/a/002')).toEqual(new Uint8Array([2]))
  expect((await stat(join(ordner, 'vorgaenge/a'))).mode & 0o077).toBe(0)
  for (const k of await s.liste('seiten/a/')) await s.loesche(k)
  expect(await readdir(join(ordner, 'seiten'))).toEqual([])
  await s.loesche('seiten/a/001')
})
it('lässt sich nicht aus dem Ordner locken', async () => {
  await expect(async () => dateispeicher(ordner).bytes('seiten/../../geheim')).rejects.toThrow('Ungültiger')
})
it('zeigt bei gleichzeitigem Schreiben nie halbe Dateien', async () => {
  const s = dateispeicher(ordner)
  const werte = Array.from({ length: 20 }, (_, i) => ({ i, text: String(i).repeat(50_000) }))
  await s.setzeJson('vorgaenge/a', werte[0])
  await Promise.all(werte.flatMap((w) => [s.setzeJson('vorgaenge/a', w), s.json('vorgaenge/a')]))
  expect(await s.liste('vorgaenge/')).toEqual(['vorgaenge/a'])
})
