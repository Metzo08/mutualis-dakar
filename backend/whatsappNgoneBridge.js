/**
 * ============================================================================
 * PASSERELLE META WHATSAPP BUSINESS CLOUD API — ÉQUIPE NGONE CISSÉ (24/7)
 * ============================================================================
 * Relie de manière sécurisée le numéro WhatsApp d'Ahmed Tall (+221 77 602 67 83)
 * à l'équipe de Ngone Cissé sur https://senmutuelles.cloud/api/whatsapp/ngone-webhook.
 *
 * Sécurité :
 *   1. Vérification du token Meta (GET hub.verify_token).
 *   2. Vérification cryptographique HMAC-SHA256 (X-Hub-Signature-256) si WHATSAPP_APP_SECRET défini.
 *   3. Liste blanche stricte (WHATSAPP_ADMIN_ALLOWLIST, défaut: 221776026783) :
 *      tout autre numéro est ignoré silencieusement.
 *   4. Aucun secret, mot de passe ou jeton n'est jamais renvoyé dans WhatsApp.
 */

const express = require('express');
const crypto = require('crypto');
const { query } = require('./db');

const router = express.Router();

function getAllowlist() {
  const raw = process.env.WHATSAPP_ADMIN_ALLOWLIST || '221776026783';
  return new Set(
    raw
      .split(',')
      .map((s) => s.replace(/\D/g, '').replace(/^00/, ''))
      .filter(Boolean)
  );
}

function verifyMetaSignature(req) {
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  if (!appSecret) return true; // Optionnel si non configuré, recommandé en prod
  const sigHeader = req.headers['x-hub-signature-256'];
  if (!sigHeader || typeof sigHeader !== 'string' || !sigHeader.startsWith('sha256=')) {
    return false;
  }
  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));
  const expected = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expected));
  } catch {
    return false;
  }
}

async function sendWhatsAppText(toDigits, bodyText) {
  const token = process.env.WHATSAPP_CLOUD_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneNumberId) {
    console.warn('[whatsapp-ngone] WHATSAPP_CLOUD_TOKEN ou WHATSAPP_PHONE_NUMBER_ID manquant.');
    return false;
  }
  const url = `https://graph.facebook.com/v21.0/${phoneNumberId}/messages`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: toDigits,
      type: 'text',
      text: { body: String(bodyText || '').slice(0, 4000) },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error('[whatsapp-ngone] Erreur envoi Meta Cloud API:', res.status, errText.slice(0, 300));
    return false;
  }
  return true;
}

async function buildPlatformSummary() {
  const [bRes, aliasRes, gRes, poRes, cRes] = await Promise.all([
    query(`SELECT
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE LENGTH(COALESCE(photo_url,'')) > 20) AS with_photo,
      COUNT(*) FILTER (WHERE LENGTH(REGEXP_REPLACE(COALESCE(phone,''), '[^0-9]', '', 'g')) >= 9) AS with_phone
      FROM beneficiaries`),
    query(`SELECT COUNT(*) AS total FROM beneficiary_code_aliases`).catch(() => ({ rows: [{ total: 0 }] })),
    query(`SELECT COUNT(*) AS total FROM guarantee_letters`).catch(() => ({ rows: [{ total: 0 }] })),
    query(`SELECT COUNT(*) AS total FROM purchase_orders`).catch(() => ({ rows: [{ total: 0 }] })),
    query(`SELECT COUNT(*) AS total FROM complaints WHERE COALESCE(status,'') <> 'resolved'`).catch(() => ({ rows: [{ total: 0 }] })),
  ]);
  const b = bRes.rows[0] || {};
  return [
    `✅ *SEN-E-AGENCE — Rapport Ngone Cissé (SenMutuelles)*`,
    `• Assurés en base : *${b.total || 0}*`,
    `• Avec photo officielle : *${b.with_photo || 0}* (sans photo : ${Number(b.total || 0) - Number(b.with_photo || 0)})`,
    `• Avec téléphone valide : *${b.with_phone || 0}*`,
    `• Alias double-code actifs : *${aliasRes.rows[0]?.total || 0}*`,
    `• Lettres de garantie : *${gRes.rows[0]?.total || 0}*`,
    `• Bons de commande : *${poRes.rows[0]?.total || 0}*`,
    `• Plaintes ouvertes : *${cRes.rows[0]?.total || 0}*`,
  ].join('\n');
}

async function lookupCard(codeRaw) {
  const upper = String(codeRaw || '').trim().toUpperCase();
  if (!upper) return 'Précisez un code CMU, ex: *carte DKR_260002.0*';
  let r = await query(
    `SELECT id, cmu_number, first_name, last_name, phone, birth_date, birth_place, LENGTH(COALESCE(photo_url,'')) AS photo_len
     FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1`,
    [upper]
  );
  let viaAlias = false;
  if (r.rows.length === 0) {
    r = await query(
      `SELECT b.id, b.cmu_number, b.first_name, b.last_name, b.phone, b.birth_date, b.birth_place, LENGTH(COALESCE(b.photo_url,'')) AS photo_len
       FROM beneficiaries b
       JOIN beneficiary_code_aliases a ON UPPER(TRIM(b.cmu_number)) = UPPER(TRIM(a.canonical_code))
       WHERE UPPER(TRIM(a.alias_code)) = $1 LIMIT 1`,
      [upper]
    ).catch(() => ({ rows: [] }));
    viaAlias = r.rows.length > 0;
  }
  if (r.rows.length === 0) return `❌ Aucune carte trouvée pour *${upper}*.`;
  const u = r.rows[0];
  return [
    `🪪 *Fiche Assuré SenMutuelles*${viaAlias ? ` (via alias ${upper})` : ''}`,
    `• Code système : *${u.cmu_number}*`,
    `• Nom : *${u.first_name} ${u.last_name}*`,
    `• Naissance : ${u.birth_date || '—'} à ${u.birth_place || '—'}`,
    `• Téléphone : ${u.phone || 'Non renseigné'}`,
    `• Photo : ${Number(u.photo_len) > 20 ? `✅ Présente (${u.photo_len} o)` : '⚠️ En attente'}`,
  ].join('\n');
}

async function askNgoneLlm(userText) {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return `Bonjour Ahmed. Ici *Ngone Cissé* (SEN-E-AGENCE). Tapez *statut*, *audit*, *carte <CODE>* ou *aide* pour piloter SenMutuelles en direct.`;
  }
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
        temperature: 0.3,
        max_tokens: 450,
        messages: [
          {
            role: 'system',
            content:
              "Tu es Ngone Cissé, Directrice de Production de SEN-E-AGENCE (Sen-E-Carte), répondant sur WhatsApp à Ahmed Tall (+221 77 602 67 83). Sois concise, structurée, professionnelle et en français. Rappelle si besoin les commandes rapides disponibles : statut, audit, carte <CODE>, aide.",
          },
          { role: 'user', content: String(userText).slice(0, 1200) },
        ],
      }),
    });
    const data = await res.json().catch(() => ({}));
    const content = data?.choices?.[0]?.message?.content;
    if (content) return content.trim();
  } catch (err) {
    console.warn('[whatsapp-ngone] Fallback LLM:', err.message);
  }
  return `Bien reçu Ahmed. Tapez *statut*, *audit* ou *carte <CODE>* pour un contrôle immédiat de la plateforme.`;
}

// 1. Vérification Webhook Meta (GET)
router.get('/api/whatsapp/ngone-webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  const expectedToken = process.env.WHATSAPP_VERIFY_TOKEN || 'sen_e_agence_ngone_2026';

  if (mode === 'subscribe' && token === expectedToken) {
    return res.status(200).send(String(challenge || ''));
  }
  return res.sendStatus(403);
});

// 2. Réception des messages WhatsApp (POST)
router.post('/api/whatsapp/ngone-webhook', async (req, res) => {
  if (!verifyMetaSignature(req)) {
    return res.sendStatus(403);
  }
  // Toujours accuser réception rapidement à Meta (< 5s)
  res.sendStatus(200);

  try {
    const entries = req.body?.entry || [];
    const allowlist = getAllowlist();

    for (const entry of entries) {
      for (const change of entry.changes || []) {
        const messages = change?.value?.messages || [];
        for (const msg of messages) {
          const from = String(msg.from || '').replace(/\D/g, '').replace(/^00/, '');
          if (!allowlist.has(from)) {
            console.warn(`[whatsapp-ngone] Message ignoré d'un numéro non autorisé : ${from}`);
            continue;
          }
          const text = String(msg?.text?.body || '').trim();
          if (!text) continue;

          const lower = text.toLowerCase();
          let reply = '';
          if (/^(aide|help|menu)$/.test(lower)) {
            reply = [
              `👋 *Ngone Cissé — Pilotage SEN-E-AGENCE*`,
              `Commandes directes :`,
              `• *statut* ou *audit* → État en temps réel de SenMutuelles`,
              `• *carte DKR_260002.0* → Vérifier une fiche assuré (ancien ou nouveau code)`,
              `• Ou posez directement votre question à l'équipe.`,
            ].join('\n');
          } else if (/^(statut|status|sant[eé]|audit|rapport)$/.test(lower)) {
            reply = await buildPlatformSummary();
          } else if (lower.startsWith('carte ')) {
            reply = await lookupCard(text.slice(6).trim());
          } else {
            reply = await askNgoneLlm(text);
          }

          await sendWhatsAppText(from, reply);
        }
      }
    }
  } catch (err) {
    console.error('[whatsapp-ngone] Erreur traitement message:', err.message);
  }
});

module.exports = router;
