import Anthropic from '@anthropic-ai/sdk'
import { expect, it } from 'vitest'
import { erstelleErkenner } from '../server/erkennung.ts'
import { STANDARD_KATEGORIEN } from '../shared/dokument.ts'

const gut = { kategorie: '04 Steuern', person: 'Ben', absender: 'Finanzamt', titel: 'Bescheid', dokumentdatum: '2026-01-02', frist: null, betrag: null, steuerrelevant: true, unleserliche_seiten: [] }

/** Echtes SDK, nur die Leitung ist ersetzt: geprüft wird die Anfrage, wie sie hinausgeht. */
function mitAntworten(...antworten: { stop_reason: string; text: string }[]) {
  const anfragen: { body: any; kopf: Headers }[] = []
  const client = new Anthropic({
    apiKey: 'test', maxRetries: 0,
    fetch: async (_url, init) => {
      anfragen.push({ body: JSON.parse(String(init?.body)), kopf: new Headers(init?.headers as HeadersInit) })
      const a = antworten.shift()!
      return Response.json({ id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: a.stop_reason, stop_sequence: null, content: [{ type: 'text', text: a.text }], usage: { input_tokens: 1, output_tokens: 1 } })
    },
  })
  return { client, anfragen }
}
const eingabe = { seiten: [new Uint8Array([255, 216]), new Uint8Array([255, 216])], gesamt: 12, kategorien: STANDARD_KATEGORIEN, personen: ['Anna', 'Ben', 'Gemeinsam'] }

it('schickt Bilder, Kategorien und festes Antwortformat', async () => {
  const { client, anfragen } = mitAntworten({ stop_reason: 'end_turn', text: JSON.stringify(gut) })
  expect(await erstelleErkenner({ client })(eingabe)).toEqual(gut)
  const { body, kopf } = anfragen[0]!
  expect(body.model).toBe('claude-opus-5-6')
  expect(body.messages[0].content.filter((b: any) => b.type === 'image')).toHaveLength(2)
  expect(body.messages[0].content.at(-1).text).toContain('12 Seiten')
  expect(JSON.stringify(body.output_config.format.schema)).toContain('04 Steuern')
  expect(kopf.get('anthropic-beta')).toContain('server-side-fallback')
})
it('lässt den Ausweichweg bei Haiku weg', async () => {
  const { client, anfragen } = mitAntworten({ stop_reason: 'end_turn', text: JSON.stringify(gut) })
  await erstelleErkenner({ modell: 'claude-haiku-5-5', client })(eingabe)
  expect(anfragen[0]!.body.fallbacks).toBeUndefined()
  expect(anfragen[0]!.kopf.get('anthropic-beta')).toBeNull()
})
it('wiederholt einmal bei verletztem Format und bricht sonst ab', async () => {
  const a = mitAntworten({ stop_reason: 'schema_enforcement_failed', text: '{' }, { stop_reason: 'end_turn', text: JSON.stringify(gut) })
  expect(await erstelleErkenner({ client: a.client })(eingabe)).toEqual(gut)
  const b = mitAntworten({ stop_reason: 'refusal', text: '' })
  await expect(erstelleErkenner({ client: b.client })(eingabe)).rejects.toThrow('refusal')
})
it('nennt den fehlenden Schlüssel beim Namen', async () => {
  await expect(erstelleErkenner({})(eingabe)).rejects.toThrow('ANTHROPIC_API_KEY')
})
