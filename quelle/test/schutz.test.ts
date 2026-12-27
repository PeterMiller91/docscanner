import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { Begrenzer, STIL_ECKEN, absender, istZugang } from '../server/schutz.ts'

it('glaubt nur dem hinteren Teil von X-Forwarded-For', () => {
  expect(absender({ 'x-forwarded-for': '1.1.1.1, 93.184.216.34, 127.0.0.1' }, '127.0.0.1')).toBe('93.184.216.34')
  expect(absender({ 'x-forwarded-for': 'quatsch' }, undefined)).toBeNull()
  expect(absender({ 'x-forwarded-for': '2a01:4f8:1:2:aaaa::1' }, undefined)).toBe(absender({ 'x-forwarded-for': '2a01:4f8:1:2:bbbb::9' }, undefined))
})
it('bremst einen Absender, ohne andere auszusperren, und gibt nach einer Minute wieder frei', () => {
  const b = new Begrenzer(3, 100)
  expect([1, 2, 3, 4].map(() => b.erlaubt('9.9.9.9', 0))).toEqual([true, true, true, false])
  expect(b.erlaubt('8.8.8.8', 0)).toBe(true)
  expect(b.erlaubt('9.9.9.9', 60_000)).toBe(true)
})
it('erlaubt genau das Stil-Element des Ecken-Editors', () => {
  const quelle = readFileSync('node_modules/scanic/dist/scanic.js', 'utf8')
  const css = JSON.parse(/createElement\("style"\);[^"]*?textContent=("(?:[^"\\]|\\.)*")/.exec(quelle)![1]!) as string
  expect(`sha256-${createHash('sha256').update(css).digest('base64')}`).toBe(STIL_ECKEN)
})
it('erkennt Anmeldeversuche in jeder Schreibweise', () => {
  for (const u of ['/api/anmelden', '/api//anmelden', '/api/./passkey/neu', '/api/x/../oauth/callback?a=b']) expect(istZugang(u)).toBe(true)
  for (const u of ['/', '/api/status', '/api/dokumente/passkey', '/?x=/api/anmelden']) expect(istZugang(u)).toBe(false)
})
