// Passkey-Gerät in Software, nur für Tests.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { isoCBOR } from '@simplewebauthn/server/helpers'

const b64 = (b: Uint8Array | string) => Buffer.from(b).toString('base64url')
const sha = (t: string | Uint8Array) => createHash('sha256').update(t).digest()

export class Geraet {
  readonly id = randomBytes(16)
  zaehler = 0
  private privat: KeyObject
  private cose: Uint8Array
  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
    const jwk = publicKey.export({ format: 'jwk' })
    this.privat = privateKey
    this.cose = isoCBOR.encode(new Map<number, number | Uint8Array>([
      [1, 2], [3, -7], [-1, 1], [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))], [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))],
    ]) as never)
  }
  /** 0x01 berührt, 0x04 Person geprüft, 0x40 mit Schlüsseldaten */
  private daten(rp: string, flags: number, rest: Uint8Array = new Uint8Array()) {
    const z = Buffer.alloc(4)
    z.writeUInt32BE(++this.zaehler)
    return Buffer.concat([sha(rp), Buffer.from([flags]), z, rest])
  }
  private klient = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))

  registriere(o: { challenge: string }, ursprung: string, geprueft = true) {
    const rest = Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, this.cose])
    const authData = this.daten(new URL(ursprung).hostname, geprueft ? 0x45 : 0x41, rest)
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([['fmt', 'none'], ['attStmt', new Map()], ['authData', new Uint8Array(authData)]]) as never)
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: b64(this.klient('webauthn.create', o.challenge, ursprung)), attestationObject: b64(attestationObject), transports: ['internal'] },
    }
  }
  bestaetige(o: { challenge: string }, ursprung: string, geprueft = true) {
    const authData = this.daten(new URL(ursprung).hostname, geprueft ? 0x05 : 0x01)
    const klient = this.klient('webauthn.get', o.challenge, ursprung)
    return {
      id: b64(this.id), rawId: b64(this.id), type: 'public-key', clientExtensionResults: {},
      response: { clientDataJSON: b64(klient), authenticatorData: b64(authData), signature: b64(sign('sha256', Buffer.concat([authData, sha(klient)]), this.privat)) },
    }
  }
}
