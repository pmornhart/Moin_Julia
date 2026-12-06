import { generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyKickSignature } from './stream-accounts.js';

describe('Kick-Webhook-Signatur', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const body = '{"message_id":"x","content":"hi"}';
  const sig = sign('RSA-SHA256', Buffer.from(`01ABC.2026-12-06T12:00:00Z.${body}`), privateKey).toString('base64');

  it('echte Signatur passt', () => {
    expect(verifyKickSignature(pem, '01ABC', '2026-12-06T12:00:00Z', body, sig)).toBe(true);
  });
  it('veränderter Inhalt, andere ID oder Unsinn passen nicht', () => {
    expect(verifyKickSignature(pem, '01ABC', '2026-12-06T12:00:00Z', body.replace('hi', 'ha'), sig)).toBe(false);
    expect(verifyKickSignature(pem, '01ABD', '2026-12-06T12:00:00Z', body, sig)).toBe(false);
    expect(verifyKickSignature(pem, '01ABC', '2026-12-06T12:00:00Z', body, 'kaputt')).toBe(false);
    expect(verifyKickSignature('kein-schluessel', '01ABC', '2026-12-06T12:00:00Z', body, sig)).toBe(false);
  });
});
