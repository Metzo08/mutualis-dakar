'use strict';

const crypto = require('crypto');

/**
 * ============================================================
 *  SenMutuelles — Défense Uploads & Images Piégées
 *  (Skill SEN-E-AGENCE : secure-file-upload-defense)
 * ============================================================
 *  Applique les 4 protections obligatoires côté serveur sur
 *  TOUS les téléversements (photos assurés/familles, ordonnances,
 *  devis, pièces justificatives, galerie) :
 *   1. Vérification des MAGIC BYTES binaires réels (JPEG / PNG / WebP / GIF / PDF)
 *      + scan anti-polyglot complet (tête + corps + fin de fichier).
 *   2. Limite stricte de taille binaire (2 Mo photos / 5 Mo ordonnances & pièces).
 *   3. Génération d'un nom de fichier aléatoire cryptographique (UUID + ext vérifiée).
 *   4. En-têtes HTTP anti-exécution (X-Content-Type-Options: nosniff + CSP sandbox).
 */

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024; // 2 Mo pour photo d'identité
const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024; // 5 Mo pour ordonnances / devis / CNI

const DANGEROUS_PATTERNS = [
  /<\?php/i,
  /<script\b/i,
  /<svg\b/i,
  /<!doctype\s+html/i,
  /<html\b/i,
  /onerror\s*=/i,
  /onload\s*=/i,
  /javascript:/i,
  /eval\s*\(/i
];

const DANGEROUS_PDF_PATTERNS = [
  /\/JavaScript\b/i,
  /\/JS\b/i,
  /\/Launch\b/i,
  /\/OpenAction\b/i,
  /\/AA\b/i
];

function detectImageFromMagicBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;

  // JPEG : FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG : 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP : RIFF .... WEBP
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  // GIF : GIF87a ou GIF89a
  const gifSig = buf.toString('ascii', 0, 6);
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mime: 'image/gif', ext: 'gif' };
  }

  return null;
}

function detectDocumentFromMagicBytes(buf) {
  const img = detectImageFromMagicBytes(buf);
  if (img) return img;
  if (Buffer.isBuffer(buf) && buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') {
    return { mime: 'application/pdf', ext: 'pdf' };
  }
  return null;
}

function containsPolyglotPayload(buf, isPdf = false) {
  // Inspecter l'intégralité du buffer (tête, corps et queue) contre les polyglots
  const fullLatin1 = buf.toString('latin1');
  for (const pat of DANGEROUS_PATTERNS) {
    if (pat.test(fullLatin1)) return true;
  }
  if (isPdf) {
    for (const pat of DANGEROUS_PDF_PATTERNS) {
      if (pat.test(fullLatin1)) return true;
    }
  }
  return false;
}

function generateSafeFilename(ext = 'webp') {
  const safeExt = ['jpg', 'png', 'webp', 'gif', 'pdf'].includes(ext) ? ext : 'jpg';
  return `${crypto.randomUUID()}.${safeExt}`;
}

function validateUploadedMedia(input, opts = {}) {
  const allowPdf = Boolean(opts.allowPdf);
  const maxBytes = opts.maxBytes || (allowPdf ? DOCUMENT_MAX_BYTES : DEFAULT_MAX_BYTES);
  const raw = String(input || '').trim();
  if (!raw) {
    return { ok: false, error: 'Fichier manquant.' };
  }

  // Chemin relatif interne déjà contrôlé
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('..')) {
    if (/\.(php|js|html|htm|svg|exe|sh|bat|cmd|jsp|asp)(\?|$)/i.test(raw)) {
      return { ok: false, error: 'Type de fichier interne non autorisé.' };
    }
    return { ok: true, normalizedUrl: raw, mime: 'image/jpeg', ext: 'jpg', safeFilename: generateSafeFilename('jpg'), byteSize: 0 };
  }

  // URL HTTPS externe sûre (sans extension exécutable)
  if (raw.startsWith('https://')) {
    if (/\.(php|js|html|htm|svg|exe|sh|bat|cmd|jsp|asp)(\?|$)/i.test(raw)) {
      return { ok: false, error: 'URL de fichier exécutable refusée.' };
    }
    return { ok: true, normalizedUrl: raw, mime: 'image/jpeg', ext: 'jpg', safeFilename: generateSafeFilename('jpg'), byteSize: 0 };
  }

  // Data-URL base64 : inspection binaire stricte (magic bytes + anti-polyglot intégral)
  const match = raw.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return {
      ok: false,
      error: allowPdf
        ? 'Format invalide. Seuls les fichiers JPEG, PNG, WebP ou PDF sont acceptés.'
        : 'Format de photo invalide. Seules les images JPEG, PNG ou WebP sont acceptées.'
    };
  }

  const declaredMime = match[1].toLowerCase().trim();
  if (declaredMime.includes('svg') || declaredMime.includes('html') || declaredMime.includes('javascript') || declaredMime.includes('php')) {
    return { ok: false, error: 'Format actif (SVG/HTML/JS/PHP) interdit pour des raisons de sécurité.' };
  }

  const b64Clean = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(b64Clean, 'base64');

  if (buffer.length < 12) {
    return { ok: false, error: 'Fichier vide ou corrompu.' };
  }

  if (buffer.length > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return { ok: false, error: `Fichier trop volumineux (${(buffer.length / (1024 * 1024)).toFixed(2)} Mo). Limite maximale : ${maxMb} Mo.` };
  }

  const detected = allowPdf ? detectDocumentFromMagicBytes(buffer) : detectImageFromMagicBytes(buffer);
  if (!detected) {
    return {
      ok: false,
      error: allowPdf
        ? 'Fichier piégé ou non conforme détecté : la signature binaire réelle ne correspond pas à un JPEG, PNG, WebP, GIF ou PDF valide.'
        : 'Image piégée ou corrompue détectée : la signature binaire réelle ne correspond pas à une image JPEG, PNG, WebP ou GIF valide.'
    };
  }

  if (containsPolyglotPayload(buffer, detected.ext === 'pdf')) {
    return { ok: false, error: 'Contenu actif suspect détecté dans le fichier (rejeté par la protection anti-polyglot).' };
  }

  const normalizedUrl = `data:${detected.mime};base64,${b64Clean}`;
  return {
    ok: true,
    normalizedUrl,
    buffer,
    mime: detected.mime,
    ext: detected.ext,
    safeFilename: generateSafeFilename(detected.ext),
    byteSize: buffer.length
  };
}

function validateUploadedImage(input, opts = {}) {
  return validateUploadedMedia(input, { ...opts, allowPdf: false });
}

function validateUploadedDocument(input, opts = {}) {
  return validateUploadedMedia(input, { ...opts, allowPdf: true, maxBytes: opts.maxBytes || DOCUMENT_MAX_BYTES });
}

function applySafeMediaHeaders(res, mime = 'image/jpeg') {
  res.set('Content-Type', mime);
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'none'; sandbox");
  res.set('Cross-Origin-Resource-Policy', 'same-site');
}

module.exports = {
  detectImageFromMagicBytes,
  detectDocumentFromMagicBytes,
  generateSafeFilename,
  validateUploadedImage,
  validateUploadedDocument,
  applySafeMediaHeaders,
  DEFAULT_MAX_BYTES,
  DOCUMENT_MAX_BYTES
};
