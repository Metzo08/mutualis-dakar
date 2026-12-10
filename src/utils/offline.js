// Helper IndexedDB pour le mode hors-ligne de MUTUALIS DAKAR.
// Stocke les données critiques (carte CMU, mutuelles, bénéficiaires) et
// met en file d'attente les actions effectuées hors-ligne pour sync ultérieure.

const DB_NAME = 'mutualis-dakar-offline';
const DB_VERSION = 1;
const STORES = {
  cache: 'cache',       // données mises en cache (mutuelles, locations, carte CMU)
  outbox: 'outbox'      // actions en attente de synchronisation
};

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORES.cache)) {
        db.createObjectStore(STORES.cache, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.outbox)) {
        const outbox = db.createObjectStore(STORES.outbox, { keyPath: 'id', autoIncrement: true });
        outbox.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

// --- Cache (lecture/écriture de données mises en cache) ---

export async function cacheSet(key, data) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.cache, 'readwrite');
      tx.objectStore(STORES.cache).put({ key, data, cachedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch { return false; }
}

export async function cacheGet(key) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.cache, 'readonly');
      const req = tx.objectStore(STORES.cache).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => reject(req.error);
    });
  } catch { return null; }
}

// --- Outbox (file d'attente des actions hors-ligne) ---

export async function outboxAdd(action, payload) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.outbox, 'readwrite');
      const req = tx.objectStore(STORES.outbox).add({
        action,
        payload,
        status: 'pending',
        createdAt: Date.now()
      });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('IndexedDB outboxAdd échoué :', err);
    return null;
  }
}

export async function outboxGetAll() {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.outbox, 'readonly');
      const req = tx.objectStore(STORES.outbox).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch { return []; }
}

export async function outboxDelete(id) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES.outbox, 'readwrite');
      tx.objectStore(STORES.outbox).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  } catch { return false; }
}

// --- Synchronisation : envoie les actions en attente vers le backend ---

export async function syncOutbox() {
  const items = await outboxGetAll();
  if (items.length === 0) return { synced: 0, failed: 0 };

  const token = localStorage.getItem('cmu-token') || '';
  let synced = 0;
  let failed = 0;

  for (const item of items) {
    try {
      const res = await fetch(`${window.API_BASE_URL}/api/sync/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          deviceId: getDeviceId(),
          action: item.action,
          payload: item.payload
        })
      });
      if (res.ok) {
        await outboxDelete(item.id);
        synced++;
      } else {
        failed++;
      }
    } catch {
      failed++;
    }
  }
  return { synced, failed };
}

// Identifiant de device (généré une fois, stocké en localStorage)
function getDeviceId() {
  let id = localStorage.getItem('cmu-device-id');
  if (!id) {
    id = 'dev-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem('cmu-device-id', id);
  }
  return id;
}

// Nombre d'actions en attente (pour badge dans l'UI)
export async function outboxCount() {
  const items = await outboxGetAll();
  return items.filter((i) => i.status === 'pending').length;
}

// --- Coffre-fort chiffré des cartes CSU pour vérification hors-ligne ---

const OFFLINE_VAULT_KEY = 'offline_cards_vault';
const OFFLINE_VERIFIED_KEY = 'offline_verified_cards';
const OFFLINE_META_LS = 'senmutuelles_offline_vault_meta';
const VAULT_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

export function normalizeOfflineCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function getOfflineVaultMeta() {
  try {
    const raw = localStorage.getItem(OFFLINE_META_LS);
    if (!raw) return { count: 0, syncedAt: null };
    const parsed = JSON.parse(raw);
    return {
      count: Number(parsed?.count || 0),
      syncedAt: parsed?.syncedAt || null
    };
  } catch {
    return { count: 0, syncedAt: null };
  }
}

async function sha256Bytes(text) {
  const enc = new TextEncoder().encode(text);
  const digest = await window.crypto.subtle.digest('SHA-256', enc);
  return new Uint8Array(digest);
}

async function sha256Hex(text) {
  const bytes = await sha256Bytes(text);
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export async function syncOfflineCardsVault(apiBase = '', { force = false } = {}) {
  const currentMeta = getOfflineVaultMeta();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, offline: true, ...currentMeta };
  }
  if (!force && currentMeta.count > 0 && currentMeta.syncedAt) {
    const ageMs = Date.now() - new Date(currentMeta.syncedAt).getTime();
    if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < VAULT_REFRESH_INTERVAL_MS) {
      return { ok: true, cached: true, ...currentMeta };
    }
  }

  try {
    const base = String(apiBase || '').replace(/\/+$/, '');
    const res = await fetch(`${base}/api/offline-cards-vault`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (!payload || !payload.entries) throw new Error('Coffre vide');

    await cacheSet(OFFLINE_VAULT_KEY, {
      syncedAt: payload.syncedAt || new Date().toISOString(),
      count: Number(payload.count || 0),
      entries: payload.entries
    });
    const meta = {
      count: Number(payload.count || 0),
      syncedAt: payload.syncedAt || new Date().toISOString()
    };
    try {
      localStorage.setItem(OFFLINE_META_LS, JSON.stringify(meta));
    } catch { /* ignore */ }
    return { ok: true, ...meta };
  } catch (err) {
    return { ok: false, error: err?.message || 'Erreur synchro hors-ligne', ...currentMeta };
  }
}

export async function cacheSingleVerifiedCard(card) {
  if (!card || !card.cmuNumber) return false;
  const norm = normalizeOfflineCode(card.cmuNumber);
  if (!norm) return false;
  try {
    const existing = (await cacheGet(OFFLINE_VERIFIED_KEY)) || {};
    const compactPhoto = (typeof card.photoUrl === 'string' && card.photoUrl.length <= 120000)
      ? card.photoUrl
      : (card.id ? `/api/beneficiaries/${card.id}/photo` : null);
    const updated = {
      ...existing,
      [norm]: { ...card, photoUrl: compactPhoto, cachedAt: new Date().toISOString() }
    };
    const keys = Object.keys(updated);
    if (keys.length > 250) {
      delete updated[keys[0]];
    }
    await cacheSet(OFFLINE_VERIFIED_KEY, updated);
    return true;
  } catch {
    return false;
  }
}

export async function lookupOfflineCard(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (!clean) return null;

  const hasExplicitSuffix = /\.(0|M\d+|\d+)$/i.test(clean);
  const candidates = hasExplicitSuffix ? [clean] : [clean, `${clean}.0`];

  try {
    const singleMap = (await cacheGet(OFFLINE_VERIFIED_KEY)) || {};
    for (const c of candidates) {
      const norm = normalizeOfflineCode(c);
      if (norm && singleMap[norm]) {
        return { ...singleMap[norm], verifiedOffline: true };
      }
    }
  } catch { /* ignore */ }

  if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
    return null;
  }

  try {
    const vault = await cacheGet(OFFLINE_VAULT_KEY);
    if (!vault || !vault.entries) return null;

    for (const c of candidates) {
      const norm = normalizeOfflineCode(c);
      if (!norm) continue;
      const idxKey = (await sha256Hex(`IDX|${norm}`)).slice(0, 24);
      const token = vault.entries[idxKey];
      if (!token || !token.includes('.')) continue;

      const [ivB64, cipherB64] = token.split('.');
      const keyBytes = await sha256Bytes(`SENMUTUELLES-OFFLINE-V1|${norm}`);
      const aesKey = await window.crypto.subtle.importKey(
        'raw',
        keyBytes,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );
      const decrypted = await window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(ivB64) },
        aesKey,
        base64ToBytes(cipherB64)
      );
      const parsed = JSON.parse(new TextDecoder().decode(decrypted));
      return {
        ...parsed,
        verifiedOffline: true,
        offlineSyncedAt: vault.syncedAt || null
      };
    }
  } catch {
    return null;
  }

  return null;
}
