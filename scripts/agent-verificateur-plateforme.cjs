#!/usr/bin/env node
/**
 * ============================================================================
 * AGENT SIMULATEUR UTILISATEUR & VÉRIFICATEUR INTÉGRAL 360° — SENMUTUELLES
 * ============================================================================
 * Équipe : Ngone Cissé (Direction Production) · Fatou Sène (QA) · Ibrahima Ba (Sécurité)
 *
 * Vérifie automatiquement TOUTE la plateforme comme un vrai utilisateur sur
 * toutes les situations et tous les profils :
 *   1. Scan QR de 100% des assurés (titulaires .0 ET ayants droit .1/.2/.3/.4...)
 *      -> Garantie absolue : chaque code retourne UNIQUEMENT son propriétaire exact.
 *   2. Test anti-substitution (.99 inexistant -> DOIT retourner 404, JAMAIS .0).
 *   3. Vérification Santé serveur, Frontend SPA & Manifeste PWA.
 *   4. Parcours Structures sanitaires, Mutuelles, Pharmacies, Médecins, Couverture,
 *      Programmes CSU, Actualités, Blog, Galerie, Plaidoyers & Chatbot Zahara.
 *   5. Parcours Lettres de garantie, Bons de commande, Plaintes/Réclamations,
 *      Téléconsultation, Sinistres, Cotisations & Cloisonnement RBAC (401/403).
 *   6. Audit intégrité photos (SHA-256), téléphones, faux numéros & ménages .0.
 *
 * Usage :
 *   node scripts/agent-verificateur-plateforme.cjs
 *   node scripts/agent-verificateur-plateforme.cjs --remote=https://senmutuelles.cloud
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');
const REMOTE_ARG = process.argv.find((a) => a.startsWith('--remote='));
const REMOTE_URL = REMOTE_ARG ? REMOTE_ARG.split('=')[1].replace(/\/+$/, '') : null;

const FORBIDDEN_FALLBACK_PHONES = new Set(['776317173', '776128811']);

async function safeFetch(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const ms = Date.now() - started;
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, ms, text, json, headers: res.headers };
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - started, error: err.message, text: '', json: null };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { query } = require(path.join(ROOT, 'backend/db.js'));
  const report = {
    executedAt: new Date().toISOString(),
    mode: REMOTE_URL ? `REMOTE (${REMOTE_URL})` : 'LOCAL_EXPRESS_IN_PROCESS',
    summary: {
      totalBeneficiaries: 0,
      scansPassed: 0,
      scansFailed: 0,
      identityLeaks: 0,
      antiSubstitutionPassed: false,
      functionalChecksPassed: 0,
      functionalChecksFailed: 0,
      rbacPassed: 0,
      rbacFailed: 0,
      owaspHeadersPassed: 0,
      owaspHeadersFailed: 0,
      duplicatePhotoGroups: 0,
      missingPhotos: 0,
      missingPhones: 0,
      fakePhones: 0,
    },
    moduleChecks: [],
    rbacChecks: [],
    owaspChecks: [],
    criticalFailures: [],
    warnings: [],
  };

  // Charger 100% des bénéficiaires depuis PostgreSQL
  const allRes = await query(
    `SELECT id, cmu_number, first_name, last_name, phone, photo_url, status, card_status
     FROM beneficiaries
     ORDER BY id ASC`
  );
  const beneficiaries = allRes.rows;
  report.summary.totalBeneficiaries = beneficiaries.length;

  let baseUrl = REMOTE_URL;
  let tempServer = null;

  if (!baseUrl) {
    const express = require(path.join(ROOT, 'backend/node_modules/express'));
    const csuRoutes = require(path.join(ROOT, 'backend/csuRoutes.js'));
    const app = express();
    app.use(express.json());
    app.use(csuRoutes);
    tempServer = await new Promise((resolve) => {
      const srv = http.createServer(app).listen(0, '127.0.0.1', () => resolve(srv));
    });
    const { port } = tempServer.address();
    baseUrl = `http://127.0.0.1:${port}`;
  }

  console.log(`\n=== AGENT VÉRIFICATEUR 360° SENMUTUELLES (${report.mode}) ===`);
  console.log(`Cible : ${baseUrl} | Assurés à vérifier : ${beneficiaries.length}\n`);

  // ── 1. AUDIT INTÉGRITÉ PHOTOS & TÉLÉPHONES ────────────────────────────────
  const photoHashes = new Map();
  for (const b of beneficiaries) {
    const code = String(b.cmu_number || '').trim();
    const fullName = `${b.first_name || ''} ${b.last_name || ''}`.trim();
    const cleanPhone = String(b.phone || '').replace(/\D/g, '');

    if (!cleanPhone) {
      report.summary.missingPhones++;
    } else if (FORBIDDEN_FALLBACK_PHONES.has(cleanPhone)) {
      report.summary.fakePhones++;
      report.warnings.push(`FAKE_PHONE: ${code} (${fullName}) porte le numéro générique ${b.phone}`);
    }

    if (!b.photo_url || String(b.photo_url).trim().length < 20) {
      report.summary.missingPhotos++;
    } else {
      const hash = crypto.createHash('sha256').update(String(b.photo_url).trim()).digest('hex').slice(0, 16);
      if (!photoHashes.has(hash)) photoHashes.set(hash, []);
      photoHashes.get(hash).push({ id: b.id, code, fullName });
    }
  }

  for (const [hash, list] of photoHashes.entries()) {
    if (list.length > 1) {
      report.summary.duplicatePhotoGroups++;
      report.warnings.push(
        `DUPLICATE_PHOTO [${hash}]: partagée entre ${list.map((x) => `${x.code} (${x.fullName})`).join(' <-> ')}`
      );
    }
  }

  // ── 2. SIMULATION SCAN QR SUR 100% DES ASSURÉS ────────────────────────────
  const batchSize = REMOTE_URL ? 4 : 40;
  for (let i = 0; i < beneficiaries.length; i += batchSize) {
    const slice = beneficiaries.slice(i, i + batchSize);
    await Promise.all(
      slice.map(async (b) => {
        const expectedCode = String(b.cmu_number || '').trim().toUpperCase();
        if (!expectedCode) return;
        let r = await safeFetch(`${baseUrl}/api/cmu-card/${encodeURIComponent(expectedCode)}`);
        if (r.status === 503 || r.status === 429) {
          await new Promise((res) => setTimeout(res, 600));
          r = await safeFetch(`${baseUrl}/api/cmu-card/${encodeURIComponent(expectedCode)}`);
        }
        const data = r.json || {};
        const returnedCode = String(data.cmuNumber || '').trim().toUpperCase();
        const returnedId = Number(data.id);

        if (r.status !== 200) {
          report.summary.scansFailed++;
          report.criticalFailures.push(`SCAN_HTTP_${r.status}: ${expectedCode} (${b.first_name} ${b.last_name})`);
          return;
        }

        if (returnedCode !== expectedCode || (!REMOTE_URL && returnedId !== Number(b.id))) {
          report.summary.scansFailed++;
          report.summary.identityLeaks++;
          report.criticalFailures.push(
            `IDENTITY_LEAK: Scan de ${expectedCode} (${b.first_name} ${b.last_name}) a retourné ${returnedCode} (${data.firstName} ${data.lastName}) !`
          );
          return;
        }

        report.summary.scansPassed++;
      })
    );
    if (REMOTE_URL) {
      await new Promise((res) => setTimeout(res, 120));
    }
  }

  // ── 3. TEST ANTI-SUBSTITUTION (.99 INEXISTANT NE DOIT JAMAIS RETOURNER .0) ─
  const testFakeSuffix = 'DKR_260002.99';
  const rAnti = await safeFetch(`${baseUrl}/api/cmu-card/${encodeURIComponent(testFakeSuffix)}`);
  if (rAnti.status === 404) {
    report.summary.antiSubstitutionPassed = true;
  } else {
    const leaked = rAnti.json || {};
    report.criticalFailures.push(
      `ANTI_SUBSTITUTION_FAIL: ${testFakeSuffix} a renvoyé HTTP ${rAnti.status} (${leaked.cmuNumber} ${leaked.firstName} ${leaked.lastName}) au lieu de 404 !`
    );
  }

  // ── 4. TEST ISOLATION DÉVERROUILLAGE (PIN INVALIDE REJETÉ 401/403) ────────
  const rUnlock = await safeFetch(`${baseUrl}/api/cmu-card/DKR_260002.4/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accessCode: '0000' }),
  });
  if (rUnlock.status === 401 || rUnlock.status === 403) {
    report.summary.rbacPassed++;
    report.rbacChecks.push({ test: 'Rejet PIN invalide sur DKR_260002.4', status: rUnlock.status, result: 'PASS' });
  } else {
    report.summary.rbacFailed++;
    report.rbacChecks.push({ test: 'Rejet PIN invalide sur DKR_260002.4', status: rUnlock.status, result: 'FAIL' });
    report.criticalFailures.push(`UNLOCK_BYPASS: PIN '0000' sur DKR_260002.4 a renvoyé HTTP ${rUnlock.status}`);
  }

  // ── 5. TESTS PARCOURS COMPLETS PLATEFORME (EN MODE REMOTE / SERVEUR COMPLET)
  if (REMOTE_URL) {
    const publicEndpoints = [
      { label: 'Frontend Accueil SPA (/)', url: '/', expectType: 'html' },
      { label: 'Manifeste PWA (manifest-v2.webmanifest)', url: '/manifest-v2.webmanifest', expectType: 'json' },
      { label: 'Santé API (/api/health)', url: '/api/health', expectType: 'json' },
      { label: 'Structures & Mutuelles (/api/mutuelles)', url: '/api/mutuelles', expectType: 'json' },
      { label: 'Localisations sanitaires (/api/locations)', url: '/api/locations', expectType: 'json' },
      { label: 'Pharmacies partenaires (/api/pharmacies)', url: '/api/pharmacies', expectType: 'json' },
      { label: 'Régions pharmacies (/api/pharmacies/regions)', url: '/api/pharmacies/regions', expectType: 'json' },
      { label: 'Médecins & Téléconsultation (/api/doctors)', url: '/api/doctors', expectType: 'json' },
      { label: 'Couverture régionale (/api/coverage/regions)', url: '/api/coverage/regions', expectType: 'json' },
      { label: 'Prestations couvertes (/api/coverage-items)', url: '/api/coverage-items', expectType: 'json' },
      { label: 'Annuaire MSD WhatsApp (/api/whatsapp/msd-directory)', url: '/api/whatsapp/msd-directory', expectType: 'json' },
      { label: 'Programmes CSU (/api/csu/programs)', url: '/api/csu/programs', expectType: 'json' },
      { label: 'Actualités (/api/news)', url: '/api/news', expectType: 'json' },
      { label: 'Blog Experts (/api/blog/articles)', url: '/api/blog/articles', expectType: 'json' },
      { label: 'Galerie CSU (/api/gallery)', url: '/api/gallery', expectType: 'json' },
      { label: 'Plaidoyers (/api/plaidoyers)', url: '/api/plaidoyers', expectType: 'json' },
    ];

    for (const ep of publicEndpoints) {
      const r = await safeFetch(`${baseUrl}${ep.url}`);
      const ok = r.status === 200 && (ep.expectType === 'html' ? r.text.includes('<!doctype') || r.text.includes('<html') : r.json !== null);
      const countInfo = Array.isArray(r.json)
        ? `${r.json.length} éléments`
        : r.json && Array.isArray(r.json.data)
          ? `${r.json.data.length} éléments`
          : r.json && Array.isArray(r.json.pharmacies)
            ? `${r.json.pharmacies.length} pharmacies`
            : `${r.text.length} octets`;
      report.moduleChecks.push({
        module: ep.label,
        status: r.status,
        ms: r.ms,
        details: ok ? countInfo : r.error || `HTTP ${r.status}`,
        result: ok ? 'PASS' : 'FAIL',
      });
      if (ok) {
        report.summary.functionalChecksPassed++;
      } else {
        report.summary.functionalChecksFailed++;
        report.criticalFailures.push(`MODULE_FAIL: ${ep.label} -> HTTP ${r.status} (${r.error || 'réponse invalide'})`);
      }
    }

    // Test Chatbot Zahara (salutation rapide sans surcharger le quota)
    const rChat = await safeFetch(`${baseUrl}/api/chatbot`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Bonjour Zahara', language: 'fr' }),
    });
    const chatOk = rChat.status === 200 && Boolean(rChat.json && (rChat.json.reply || rChat.json.response || rChat.json.message));
    report.moduleChecks.push({
      module: 'Chatbot Zahara (POST /api/chatbot)',
      status: rChat.status,
      ms: rChat.ms,
      details: chatOk ? 'Réponse active' : `HTTP ${rChat.status}`,
      result: chatOk ? 'PASS' : 'FAIL',
    });
    if (chatOk) report.summary.functionalChecksPassed++;
    else {
      report.summary.functionalChecksFailed++;
      report.warnings.push(`CHATBOT_WARN: POST /api/chatbot a renvoyé HTTP ${rChat.status}`);
    }

    // Test validation formulaire Plaintes (payload invalide -> doit retourner 400 sans polluer la DB)
    const rComplaintVal = await safeFetch(`${baseUrl}/api/complaints`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const complaintValOk = rComplaintVal.status === 400 || rComplaintVal.status === 422;
    report.moduleChecks.push({
      module: 'Plaintes — Validation Zod (POST /api/complaints vide -> 400)',
      status: rComplaintVal.status,
      ms: rComplaintVal.ms,
      details: complaintValOk ? 'Validation stricte active' : `HTTP ${rComplaintVal.status}`,
      result: complaintValOk ? 'PASS' : 'FAIL',
    });
    if (complaintValOk) report.summary.functionalChecksPassed++;
    else {
      report.summary.functionalChecksFailed++;
      report.warnings.push(`COMPLAINT_VALIDATION: POST /api/complaints vide a renvoyé HTTP ${rComplaintVal.status}`);
    }

    // Vérification RBAC stricte : aucun anonyme ne doit accéder aux modules sensibles
    const protectedEndpoints = [
      { label: 'Lettres de garantie (GET /api/guarantees)', method: 'GET', url: '/api/guarantees' },
      { label: 'Demande Lettre de garantie (POST /api/guarantees)', method: 'POST', url: '/api/guarantees', body: {} },
      { label: 'Bons de commande (GET /api/purchase-orders)', method: 'GET', url: '/api/purchase-orders' },
      { label: 'Création Bon de commande (POST /api/purchase-orders)', method: 'POST', url: '/api/purchase-orders', body: {} },
      { label: 'Liste Plaintes (GET /api/complaints)', method: 'GET', url: '/api/complaints' },
      { label: 'Liste Assurés (GET /api/beneficiaries)', method: 'GET', url: '/api/beneficiaries' },
      { label: 'Liste Agents (GET /api/agents)', method: 'GET', url: '/api/agents' },
      { label: 'Prestations / Sinistres (GET /api/claims)', method: 'GET', url: '/api/claims' },
      { label: 'Cotisations (GET /api/cotisations)', method: 'GET', url: '/api/cotisations' },
      { label: 'Paiements (GET /api/payments)', method: 'GET', url: '/api/payments' },
      { label: 'Téléconsultation (GET /api/telemedicine/sessions)', method: 'GET', url: '/api/telemedicine/sessions' },
      { label: 'Rendez-vous médicaux (GET /api/appointments)', method: 'GET', url: '/api/appointments' },
      { label: 'Statistiques Dashboard (GET /api/dashboard/stats)', method: 'GET', url: '/api/dashboard/stats' },
      { label: 'Centre Sécurité (GET /api/security/overview)', method: 'GET', url: '/api/security/overview' },
    ];

    for (const ep of protectedEndpoints) {
      const r = await safeFetch(`${baseUrl}${ep.url}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : {},
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      const blocked = r.status === 401 || r.status === 403;
      report.rbacChecks.push({ test: ep.label, status: r.status, result: blocked ? 'PASS' : 'FAIL' });
      if (blocked) {
        report.summary.rbacPassed++;
      } else {
        report.summary.rbacFailed++;
        report.criticalFailures.push(`RBAC_EXPOSURE: ${ep.label} accessible en anonyme (HTTP ${r.status}) !`);
      }
    }

    // Audit défensif OWASP des en-têtes HTTP de sécurité (non destructif)
    const rSec = await safeFetch(`${baseUrl}/api/health`);
    const hdrs = rSec.headers;
    if (hdrs) {
      const checks = [
        { name: 'X-Content-Type-Options: nosniff', ok: String(hdrs.get('x-content-type-options') || '').toLowerCase() === 'nosniff', val: hdrs.get('x-content-type-options') || 'ABSENT' },
        { name: 'Strict-Transport-Security (HSTS)', ok: Boolean(hdrs.get('strict-transport-security')), val: hdrs.get('strict-transport-security') || 'ABSENT' },
        { name: 'X-Frame-Options ou CSP frame-ancestors', ok: Boolean(hdrs.get('x-frame-options')) || String(hdrs.get('content-security-policy') || '').includes('frame-ancestors'), val: hdrs.get('x-frame-options') || 'CSP' },
        { name: 'Content-Security-Policy (CSP)', ok: Boolean(hdrs.get('content-security-policy')), val: hdrs.get('content-security-policy') ? 'PRÉSENT' : 'ABSENT' },
        { name: 'Absence de fuite X-Powered-By', ok: !hdrs.get('x-powered-by'), val: hdrs.get('x-powered-by') || 'MASQUÉ (OK)' },
      ];
      for (const c of checks) {
        report.owaspChecks.push({ check: c.name, value: c.val, result: c.ok ? 'PASS' : 'WARN' });
        if (c.ok) report.summary.owaspHeadersPassed++;
        else {
          report.summary.owaspHeadersFailed++;
          report.warnings.push(`OWASP_HEADER: ${c.name} -> ${c.val}`);
        }
      }
    }
  }

  if (tempServer) {
    await new Promise((resolve) => tempServer.close(resolve));
  }

  // ── 6. ÉCRITURE DU RAPPORT MARKDOWN & JSON ────────────────────────────────
  const reportsDir = path.join(ROOT, 'backend/reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const jsonPath = path.join(reportsDir, 'audit-utilisateur-360.json');
  const mdPath = path.join(reportsDir, 'audit-utilisateur-360.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');

  const md = [
    `# Rapport Agent Vérificateur 360° — SenMutuelles`,
    `- **Date** : ${report.executedAt}`,
    `- **Mode** : ${report.mode}`,
    `- **Total assurés audités** : ${report.summary.totalBeneficiaries}`,
    `- **Scans QR exacts (PASS)** : ${report.summary.scansPassed} / ${report.summary.totalBeneficiaries}`,
    `- **Fuites d'identité (IDENTITY_LEAK)** : ${report.summary.identityLeaks}`,
    `- **Test anti-substitution (DKR_260002.99 -> 404)** : ${report.summary.antiSubstitutionPassed ? 'PASS' : 'FAIL'}`,
    `- **Contrôles fonctionnels (Structures, Pharmacies, Plaintes, Chatbot, PWA)** : ${report.summary.functionalChecksPassed} PASS / ${report.summary.functionalChecksFailed} FAIL`,
    `- **Contrôles RBAC (Lettres de garantie, Bons de commande, Plaintes, Données)** : ${report.summary.rbacPassed} PASS / ${report.summary.rbacFailed} FAIL`,
    `- **Groupes de photos dupliquées** : ${report.summary.duplicatePhotoGroups}`,
    `- **Assurés sans photo** : ${report.summary.missingPhotos}`,
    `- **Assurés sans téléphone** : ${report.summary.missingPhones}`,
    `- **Faux numéros génériques détectés** : ${report.summary.fakePhones}`,
    '',
    ...(report.moduleChecks.length
      ? [
          `## Contrôles Fonctionnels Plateforme (${report.moduleChecks.length})`,
          `| Module | HTTP | Temps | Détails | Statut |`,
          `|---|---|---|---|---|`,
          ...report.moduleChecks.map((m) => `| ${m.module} | ${m.status} | ${m.ms} ms | ${m.details} | **${m.result}** |`),
          '',
        ]
      : []),
    ...(report.rbacChecks.length
      ? [
          `## Contrôles Sécurité & RBAC (${report.rbacChecks.length})`,
          `| Route / Parcours | HTTP Anonyme | Statut |`,
          `|---|---|---|`,
          ...report.rbacChecks.map((c) => `| ${c.test} | ${c.status} | **${c.result}** |`),
          '',
        ]
      : []),
    ...(report.owaspChecks.length
      ? [
          `## Audit Défensif En-têtes OWASP (${report.owaspChecks.length})`,
          `| Contrôle OWASP | Valeur | Statut |`,
          `|---|---|---|`,
          ...report.owaspChecks.map((c) => `| ${c.check} | \`${c.value}\` | **${c.result}** |`),
          '',
        ]
      : []),
    `## Anomalies critiques (${report.criticalFailures.length})`,
    ...(report.criticalFailures.length ? report.criticalFailures.slice(0, 50).map((x) => `- ${x}`) : ['- Aucune anomalie critique.']),
    '',
    `## Avertissements qualité données (${report.warnings.length})`,
    ...(report.warnings.length ? report.warnings.slice(0, 50).map((x) => `- ${x}`) : ['- Aucun avertissement.']),
  ].join('\n');
  fs.writeFileSync(mdPath, md, 'utf8');

  console.log('=== RÉSUMÉ FINAL ===');
  console.table([report.summary]);
  if (report.criticalFailures.length > 0) {
    console.error('\n[ÉCHECS CRITIQUES]', report.criticalFailures.slice(0, 15));
    process.exit(1);
  }
  console.log(`\n[PASS 100%] Rapport généré : ${mdPath}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('ERREUR AGENT:', err);
  process.exit(1);
});
