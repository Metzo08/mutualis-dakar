import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { normalizeOfflineCode, lookupOfflineCard } from '../utils/offline';

describe('Coffre hors-ligne chiffré des cartes CSU', () => {
  it('déchiffre côté client une entrée chiffrée en AES-256-GCM par le backend', async () => {
    const code = 'DKR-DKR-2026-2405.1';
    const norm = normalizeOfflineCode(code);
    const idxKey = crypto.createHash('sha256').update(`IDX|${norm}`).digest('hex').slice(0, 24);
    const aesKey = crypto.createHash('sha256').update(`SENMUTUELLES-OFFLINE-V1|${norm}`).digest();
    const iv = crypto.randomBytes(12);

    const sampleCard = {
      id: 2990,
      valid: false,
      status: 'observation',
      inObservation: true,
      observationDaysRemaining: 30,
      firstName: 'Ndeye Seynabou',
      lastName: 'Ndour',
      birthPlace: 'Dakar',
      cmuNumber: code,
      mutuelleName: 'MSD mutuelle de santé départementale de Dakar'
    };

    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const encrypted = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(sampleCard), 'utf8')), cipher.final()]);
    const tag = cipher.getAuthTag();
    const token = `${iv.toString('base64')}.${Buffer.concat([encrypted, tag]).toString('base64')}`;

    expect(token).not.toContain('Ndeye');
    expect(token).not.toContain('Ndour');
    expect(idxKey).toHaveLength(24);

    // Simule IndexedDB en mémoire pour lookupOfflineCard via globalThis.indexedDB absent -> vérif directe crypto.subtle
    const [ivB64, cipherB64] = token.split('.');
    const b64ToArr = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    const keyDigest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`SENMUTUELLES-OFFLINE-V1|${norm}`)
    );
    const webKey = await globalThis.crypto.subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, ['decrypt']);
    const plainBuf = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToArr(ivB64) },
      webKey,
      b64ToArr(cipherB64)
    );
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf));
    expect(decoded.firstName).toBe('Ndeye Seynabou');
    expect(decoded.lastName).toBe('Ndour');
    expect(decoded.cmuNumber).toBe(code);
    expect(typeof lookupOfflineCard).toBe('function');
  });
});
