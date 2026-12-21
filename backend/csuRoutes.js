// Routes API CSU (Couverture Santé Universelle) pour MUTUALIS DAKAR.
// Programmes CSU, demandes de prise en charge (claims), notifications SMS/WhatsApp,
// tableau de bord agent (KPIs), et carte CMU numérique vérifiable.
const express = require('express');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const rateLimitModule = require('express-rate-limit');
const rateLimit = rateLimitModule.rateLimit || rateLimitModule;
const ipKeyGenerator = rateLimitModule.ipKeyGenerator;
const { query } = require('./db');

// Masquage strict du numéro de téléphone sur les vues publiques (anti-usurpation 4 derniers chiffres)
function maskPhonePublic(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return `${digits.slice(0, 2)} *** ** **`;
}

// Vérifie si l'appelant porte un JWT valide (agent/admin ou titulaire de la carte)
function resolveAuthorizedCardViewer(req, beneficiary) {
  const authHeader = String(req.headers['authorization'] || '');
  if (!authHeader.startsWith('Bearer ')) return { isPrivileged: false, isOwner: false };
  try {
    const decoded = jwt.verify(authHeader.slice(7).trim(), JWT_SECRET);
    const role = normalizeRole(decoded && decoded.role);
    const isPrivileged = ['admin', 'agent', 'partner'].includes(role);
    const tokenCmu = String((decoded && decoded.cmuNumber) || '').trim().toUpperCase();
    const dbCmu = String((beneficiary && beneficiary.cmu_number) || '').trim().toUpperCase();
    const isOwner = Boolean(
      (decoded && decoded.id && beneficiary && Number(decoded.id) === Number(beneficiary.id)) ||
      (tokenCmu && dbCmu && tokenCmu === dbCmu)
    );
    return { isPrivileged, isOwner };
  } catch {
    return { isPrivileged: false, isOwner: false };
  }
}

// Rate-limiter strict anti-brute-force pour les codes PIN / activation de carte (10 essais / 15 min)
const pinAccessLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const ip = typeof ipKeyGenerator === 'function'
      ? ipKeyGenerator(req.ip || '')
      : (req.ip || req.connection?.remoteAddress || 'unknown');
    const cmu = String(req.params?.cmuNumber || '').trim().toUpperCase();
    return `${ip}|${cmu}`;
  },
  message: { ok: false, error: 'Trop de tentatives sur cette carte. Patientez 15 minutes ou contactez votre MSD.' }
});
const { validate } = require('./validateMiddleware');
const { parsePagination } = require('./pagination');
const { authenticateToken, requireRole, normalizeRole, JWT_SECRET } = require('./rbac');
const {
  householdBase,
  buildHouseholdDependents,
  fetchHouseholdSiblings,
  fetchHouseholdSiblingsBatch
} = require('./householdHelper');
const {
  claimCreateSchema,
  claimStatusSchema,
  csuProgramCreateSchema,
  notificationSendSchema,
  sponsorLogoSchema
} = require('./validators');

const router = express.Router();

let pinChangedColReady = false;
async function ensurePinChangedColumn() {
  if (pinChangedColReady) return;
  try {
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS pin_changed_at TIMESTAMP DEFAULT NULL');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS access_code VARCHAR(32)');
    pinChangedColReady = true;
  } catch { /* ignore */ }
}

// ============================================================================
// PROGRAMMES CSU (gratuités nationales)
// ============================================================================

// Liste publique des programmes CSU actifs
router.get('/api/csu/programs', async (req, res) => {
  try {
    const result = await query(
      `SELECT * FROM csu_programs WHERE is_active = TRUE ORDER BY display_order ASC, id ASC`
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur récupération programmes CSU :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// Détail d'un programme par slug (public)
router.get('/api/csu/programs/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const result = await query('SELECT * FROM csu_programs WHERE slug = $1 LIMIT 1', [slug]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Programme introuvable.' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('Erreur détail programme CSU :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// Création / mise à jour d'un programme (admin uniquement)
router.post('/api/csu/programs', authenticateToken, requireRole('admin'), validate(csuProgramCreateSchema), async (req, res) => {
  try {
    const { slug, titleFr, titleWo, descriptionFr, descriptionWo, icon, targetAudience, coverageRate, displayOrder } = req.body;
    const result = await query(
      `INSERT INTO csu_programs (slug, title_fr, title_wo, description_fr, description_wo, icon, target_audience, coverage_rate, display_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (slug) DO UPDATE SET title_fr=$2, title_wo=$3, description_fr=$4, description_wo=$5, icon=$6, target_audience=$7, coverage_rate=$8, display_order=$9, updated_at=NOW()
       RETURNING *`,
      [slug, titleFr, titleWo || null, descriptionFr, descriptionWo || null, icon, targetAudience || null, coverageRate, displayOrder]
    );
    res.status(201).json({ success: true, program: result.rows[0] });
  } catch (err) {
    console.error('Erreur création programme CSU :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// Désactivation d'un programme (admin)
router.delete('/api/csu/programs/:id', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    await query('UPDATE csu_programs SET is_active = FALSE, updated_at = NOW() WHERE id = $1', [id]);
    res.json({ success: true, message: 'Programme désactivé.' });
  } catch (err) {
    console.error('Erreur désactivation programme :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// ============================================================================
// DEMANDES DE PRISE EN CHARGE (claims / remboursements / tiers-payant)
// ============================================================================

// Dépôt d'une demande de prise en charge (authentification obligatoire + plafonnement serveur du taux)
router.post('/api/claims', authenticateToken, validate(claimCreateSchema), async (req, res) => {
  try {
    const {
      beneficiaryId, beneficiaryName, phone, structureName, careType,
      careDescription, amount, coverageRate, treatmentDate
    } = req.body;
    const role = normalizeRole(req.user && req.user.role);
    const isStaff = ['agent', 'admin', 'partner'].includes(role);
    const effectiveBeneficiaryId = isStaff ? (beneficiaryId || null) : req.user.id;
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0 || numericAmount > 50000000) {
      return res.status(400).json({ error: 'Montant de soin invalide.' });
    }
    const isPharmacy = /pharma|m[eé]dic|ordonnance/i.test(String(careType || ''));
    const maxAllowedRate = isPharmacy ? 50 : 80;
    const safeCoverageRate = Math.min(maxAllowedRate, Math.max(0, Number(coverageRate) || maxAllowedRate));
    const reimbursedAmount = Math.round((numericAmount * safeCoverageRate) / 100);
    const result = await query(
      `INSERT INTO claims (beneficiary_id, beneficiary_name, phone, structure_name, care_type, care_description, amount, coverage_rate, reimbursed_amount, status, treatment_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10) RETURNING id, reimbursed_amount`,
      [
        effectiveBeneficiaryId, beneficiaryName, phone, structureName, careType,
        careDescription || '', numericAmount, safeCoverageRate, reimbursedAmount,
        treatmentDate || null
      ]
    );
    // Notification (best-effort)
    try {
      await query(
        `INSERT INTO notifications (beneficiary_id, channel, recipient, type, title, body, status)
         VALUES ($1, 'sms', $2, 'prise_en_charge', 'Demande reçue', $3, 'pending')`,
        [beneficiaryId || null, phone, `Votre demande de prise en charge (#${result.rows[0].id}) a été reçue. Montant estimé pris en charge : ${reimbursedAmount} FCFA.`]
      );
    } catch (nErr) { /* non bloquant */ }

    res.status(201).json({
      success: true,
      claimId: result.rows[0].id,
      reimbursedAmount: result.rows[0].reimbursed_amount,
      message: 'Demande de prise en charge enregistrée. Elle sera traitée par un agent.'
    });
  } catch (err) {
    console.error('Erreur dépôt claim :', err);
    res.status(500).json({ error: 'Erreur lors de la demande de prise en charge.' });
  }
});

// Liste des demandes (agent/admin : tout ; citoyen : seulement les siennes)
router.get('/api/claims', authenticateToken, async (req, res) => {
  try {
    const { status } = req.query;
    const { page, limit, offset } = parsePagination(req);
    const isAgent = ['agent', 'admin'].includes(normalizeRole(req.user.role)); // libellés historiques ('Super Admin', 'Admin Régional') normalisés
    let whereSql = ' WHERE 1=1';
    const params = [];
    let paramIdx = 1;

    // Un citoyen ne voit que ses propres demandes
    if (!isAgent) {
      whereSql += ` AND beneficiary_id = $${paramIdx}`;
      params.push(req.user.id);
      paramIdx++;
    } else if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      whereSql += ` AND beneficiary_id IN (SELECT id FROM beneficiaries WHERE msd_code = $${paramIdx})`;
      params.push(req.user.msdCode);
      paramIdx++;
    }
    if (status) {
      whereSql += ` AND status = $${paramIdx}`;
      params.push(status);
      paramIdx++;
    }

    const countRes = await query(`SELECT COUNT(*) FROM claims${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count || '0', 10);
    const dataRes = await query(
      `SELECT * FROM claims${whereSql} ORDER BY submitted_at DESC LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
      [...params, limit, offset]
    );
    res.json({
      data: dataRes.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1, hasNext: page * limit < total, hasPrev: page > 1 }
    });
  } catch (err) {
    console.error('Erreur liste claims :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// Traitement d'une demande (agent/admin)
router.put('/api/claims/:id', authenticateToken, requireRole('agent', 'admin'), validate(claimStatusSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, reimbursedAmount, rejectionReason } = req.body;
    const processedBy = req.user.username || 'agent';
    const processedAt = new Date();
    const result = await query(
      `UPDATE claims SET status=$1, reimbursed_amount=COALESCE($2, reimbursed_amount), rejection_reason=$3, processed_by=$4, processed_at=$5
       WHERE id=$6 RETURNING beneficiary_id, phone, beneficiary_name`,
      [status, reimbursedAmount ?? null, rejectionReason || null, processedBy, processedAt, id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Demande introuvable.' });

    // Notification au bénéficiaire (best-effort)
    const c = result.rows[0];
    try {
      const msg = status === 'approved' || status === 'paid'
        ? `Votre demande de prise en charge #${id} a été ${status === 'paid' ? 'remboursée' : 'approuvée'}.`
        : status === 'rejected'
          ? `Votre demande de prise en charge #${id} a été refusée. Motif : ${rejectionReason || 'non précisé'}.`
          : `Le statut de votre demande #${id} est : ${status}.`;
      await query(
        `INSERT INTO notifications (beneficiary_id, channel, recipient, type, title, body, status)
         VALUES ($1, 'sms', $2, 'prise_en_charge', 'Mise à jour', $3, 'pending')`,
        [c.beneficiary_id, c.phone, msg]
      );
    } catch (nErr) { /* non bloquant */ }

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['TRAITEMENT_PRISE_EN_CHARGE', processedBy, `Demande #${id} (${c.beneficiary_name}) passée au statut ${status}.`]
    );
    res.json({ success: true, message: 'Demande mise à jour.' });
  } catch (err) {
    console.error('Erreur traitement claim :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// ============================================================================
// NOTIFICATIONS (SMS / WhatsApp) — envoi simulé, journalisation en DB
// ============================================================================

// Envoi manuel d'une notification (agent/admin)
router.post('/api/notifications', authenticateToken, requireRole('agent', 'admin'), validate(notificationSendSchema), async (req, res) => {
  try {
    const { beneficiaryId, channel, recipient, type, title, body } = req.body;
    // Simulation d'envoi : en production, intégrer l'API d'un opérateur (Orange SMS, Twilio, WhatsApp Business)
    const sentAt = new Date();
    await query(
      `INSERT INTO notifications (beneficiary_id, channel, recipient, type, title, body, status, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'sent', $7)`,
      [beneficiaryId || null, channel, recipient, type, title || null, body, sentAt]
    );
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['ENVOI_NOTIFICATION', req.user.username || 'agent', `Notification ${channel} envoyée à ${recipient} (${type}).`]
    );
    res.status(201).json({ success: true, message: `Notification ${channel.toUpperCase()} envoyée à ${recipient}.` });
  } catch (err) {
    console.error('Erreur envoi notification :', err);
    res.status(500).json({ error: 'Erreur lors de l\'envoi.' });
  }
});

// Fil réel de la cloche (citoyen : ses dossiers ; agent : sa MSD ; Super Admin : tout)
router.get('/api/notifications/feed', authenticateToken, require('./notificationFeed').notificationFeedHandler);

// Historique des notifications (agent/admin : tout ; citoyen : seulement les siennes)
router.get('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req);
    const isAgent = ['agent', 'admin'].includes(normalizeRole(req.user.role)); // libellés historiques ('Super Admin', 'Admin Régional') normalisés
    let whereSql = ' WHERE 1=1';
    const params = [];
    let paramIdx = 1;
    if (!isAgent) {
      whereSql += ` AND beneficiary_id = $${paramIdx}`;
      params.push(req.user.id);
      paramIdx++;
    } else if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      whereSql += ` AND beneficiary_id IN (SELECT id FROM beneficiaries WHERE msd_code = $${paramIdx})`;
      params.push(req.user.msdCode);
      paramIdx++;
    }
    const countRes = await query(`SELECT COUNT(*) FROM notifications${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count || '0', 10);
    const dataRes = await query(
      `SELECT * FROM notifications${whereSql} ORDER BY created_at DESC LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
      [...params, limit, offset]
    );
    res.json({
      data: dataRes.rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1, hasNext: page * limit < total, hasPrev: page > 1 }
    });
  } catch (err) {
    console.error('Erreur liste notifications :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// ============================================================================
// CARTE CMU NUMÉRIQUE (vérifiable publiquement par le numéro CMU)
// ============================================================================

// Vérification publique d'une carte CMU par son numéro (pour les structures de soins & espace mobile assuré)
router.get('/api/cmu-card/:cmuNumber', async (req, res) => {
  try {
    await ensurePinChangedColumn();
    const rawParam = decodeURIComponent(String(req.params.cmuNumber || '')).trim();
    const cleanCode = rawParam.split('?')[0].trim();
    const upperCode = cleanCode.toUpperCase();
    const normCode = upperCode.replace(/[^A-Z0-9]/g, '');
    // SÉCURITÉ CRITIQUE : Si le code comporte un suffixe individuel (.0, .1, .4, .M1...),
    // on n'autorise JAMAIS de repli vers le chef de ménage (.0). Un ayant droit ne doit
    // accéder qu'à SA propre carte et jamais à celle d'un autre bénéficiaire.
    const hasExplicitSuffix = /\.(0|M\d+|\d+)$/i.test(upperCode);
    const bareWithZero = hasExplicitSuffix ? '__NO_FALLBACK__' : `${upperCode}.0`;

    let b = null;
    let familyRows = [];
    let siblingRows = [];
    let cotisationsRows = [];
    let guaranteeRows = [];
    let orderRows = [];

    try {
      let bRes = await query(
        `SELECT *
         FROM beneficiaries
         WHERE UPPER(TRIM(cmu_number)) = $1
            OR REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2
            OR UPPER(TRIM(cmu_number)) = $3
         ORDER BY CASE
           WHEN UPPER(TRIM(cmu_number)) = $1 THEN 0
           WHEN REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2 THEN 1
           ELSE 2
         END ASC
         LIMIT 1`,
        [upperCode, normCode, bareWithZero]
      );
      if (bRes.rows.length === 0) {
        // Recherche optionnelle par table d'alias (si migrée)
        try {
          bRes = await query(
            `SELECT b.*
             FROM beneficiaries b
             JOIN beneficiary_code_aliases a
               ON UPPER(TRIM(b.cmu_number)) = UPPER(TRIM(a.canonical_code))
             WHERE UPPER(TRIM(a.alias_code)) = $1
             LIMIT 1`,
            [upperCode]
          );
        } catch { /* table beneficiary_code_aliases absente : ignorer */ }
      }
      if (bRes.rows.length > 0) {
        b = bRes.rows[0];
        const [fRes, sibRes, cRes, gRes, oRes] = await Promise.all([
          query('SELECT id, name, relation, age FROM family_members WHERE beneficiary_id = $1 ORDER BY id ASC', [b.id]).catch(() => ({ rows: [] })),
          fetchHouseholdSiblings(query, b.cmu_number || cleanCode).catch(() => []),
          query('SELECT id, amount, payment_method, period_start, period_end, status, created_at FROM cotisations WHERE beneficiary_id = $1 ORDER BY created_at DESC LIMIT 5', [b.id]).catch(() => ({ rows: [] })),
          query('SELECT id, validation_code, medical_act, estimated_amount, guaranteed_percentage, max_amount, status, created_at FROM guarantee_letters WHERE beneficiary_id = $1 ORDER BY created_at DESC LIMIT 5', [b.id]).catch(() => ({ rows: [] })),
          query('SELECT id, total_amount, status, created_at FROM purchase_orders WHERE beneficiary_id = $1 ORDER BY created_at DESC LIMIT 5', [b.id]).catch(() => ({ rows: [] }))
        ]);
        familyRows = fRes.rows || [];
        siblingRows = sibRes || [];
        cotisationsRows = cRes.rows || [];
        guaranteeRows = gRes.rows || [];
        orderRows = oRes.rows || [];
      }
    } catch (dbLookupErr) {
      console.warn('[cmu-card] Fallback store utilisé suite erreur DB :', dbLookupErr.message);
    }

    // Repli sur fallbackStore (store.json) si introuvable en base ou DB indisponible
    if (!b) {
      try {
        const fsStore = require('./fallbackStore');
        const all = typeof fsStore.getAllBeneficiaries === 'function' ? fsStore.getAllBeneficiaries() : [];
        const match = all.find((item) => {
          const candidates = [item.cmu_number, item.cmuNumber, item.numero_adherent, item.source_code, item.id]
            .filter(Boolean)
            .map((v) => String(v).trim().toUpperCase());
          return candidates.some((c) => c === upperCode || c === bareWithZero || c.replace(/[^A-Z0-9]/g, '') === normCode);
        });
        if (match) {
          b = match;
          familyRows = match.family_members || match.familyMembers || [];
          const matchBase = householdBase(match.cmu_number || match.cmuNumber);
          siblingRows = matchBase
            ? all.filter((item) => householdBase(item.cmu_number || item.cmuNumber) === matchBase)
            : [];
        }
      } catch (fbErr) {
        console.warn('[cmu-card] fallbackStore indisponible :', fbErr.message);
      }
    }

    if (!b) {
      return res.status(404).json({ valid: false, error: 'Carte CMU introuvable.' });
    }

    const isCardBlocked = String(b.card_status || '').toLowerCase() === 'blocked' || String(b.card_status || '').toLowerCase() === 'revoked';
    const rawStatus = String(b.status || 'active').toLowerCase();

    // Calcul de la période d'observation légale (30 jours à partir du 1er jour de cotisation)
    const OBSERVATION_DAYS = 30;
    const paidCotisations = (cotisationsRows || []).filter((c) => String(c.status || '').toLowerCase() === 'paid');
    const earliestCot = paidCotisations.length > 0 ? paidCotisations[paidCotisations.length - 1] : null;
    const obsStartRaw = (earliestCot && (earliestCot.period_start || earliestCot.created_at)) || b.created_at || null;
    const obsStartDate = obsStartRaw ? new Date(obsStartRaw) : null;
    const hasValidObsStart = obsStartDate && !Number.isNaN(obsStartDate.getTime());
    const daysElapsed = hasValidObsStart ? Math.max(0, Math.floor((Date.now() - obsStartDate.getTime()) / 86400000)) : 0;
    const daysRemaining = Math.max(0, OBSERVATION_DAYS - daysElapsed);
    const obsEndDate = hasValidObsStart ? new Date(obsStartDate.getTime() + OBSERVATION_DAYS * 86400000) : null;

    let effectiveStatus = isCardBlocked ? 'suspended' : rawStatus;
    let inObservation = false;
    if (!isCardBlocked && (rawStatus === 'observation' || rawStatus === 'pending')) {
      if (daysRemaining > 0) {
        effectiveStatus = 'observation';
        inObservation = true;
      } else {
        effectiveStatus = 'active';
      }
    }
    const isValid = effectiveStatus === 'active' && !isCardBlocked;

    // Fusion unifiée des ayants droit mineurs (fiches sœurs du ménage dans beneficiaries + table family_members)
    const {
      familyMembers: resolvedFamily,
      dependents: resolvedDependents,
      minorDependents: resolvedMinors
    } = buildHouseholdDependents(b, siblingRows, familyRows);

    const { isPrivileged, isOwner } = resolveAuthorizedCardViewer(req, b);
    const canViewPrivatePii = isPrivileged || isOwner;

    res.json({
      id: b.id,
      valid: isValid,
      status: effectiveStatus,
      inObservation,
      observationDaysTotal: OBSERVATION_DAYS,
      observationDaysElapsed: Math.min(OBSERVATION_DAYS, daysElapsed),
      observationDaysRemaining: inObservation ? daysRemaining : 0,
      observationStartDate: hasValidObsStart ? obsStartDate.toISOString().split('T')[0] : null,
      observationEndDate: obsEndDate ? obsEndDate.toISOString().split('T')[0] : null,
      cardStatus: b.card_status || 'active',
      firstName: b.first_name || b.firstName || '',
      lastName: b.last_name || b.lastName || '',
      birthDate: canViewPrivatePii ? (b.birth_date || b.birthDate || '') : '',
      birthPlace: canViewPrivatePii ? (b.birth_place || b.birthPlace || '') : '',
      gender: b.gender || '',
      bloodGroup: canViewPrivatePii ? (b.blood_group || b.bloodGroup || 'Non renseigné') : 'Protégé',
      phone: canViewPrivatePii ? (b.phone || '') : maskPhonePublic(b.phone),
      address: canViewPrivatePii ? (b.address || '') : '',
      mutuelleName: b.mutuelle_name || b.mutuelleName || 'Mutuelle de santé départementale de Dakar',
      department: b.department || 'Dakar',
      msdCode: b.msd_code || b.msdCode || 'DKR',
      packageType: b.package_type || b.packageType || 'Tiers-payant 80%',
      cmuNumber: b.cmu_number || b.cmuNumber || cleanCode,
      adherentCode: b.numero_adherent || b.cmu_number || b.cmuNumber || cleanCode,
      schoolName: b.school_name || b.schoolName || '',
      photoUrl: b.photo_url || b.photoUrl || null,
      mustChangePin: !b.pin_changed_at,
      familyMembers: resolvedFamily,
      dependents: resolvedDependents,
      minorDependents: resolvedMinors,
      cotisations: canViewPrivatePii ? cotisationsRows : [],
      guaranteeLetters: canViewPrivatePii ? guaranteeRows : [],
      purchaseOrders: canViewPrivatePii ? orderRows : [],
      checkedAt: new Date().toISOString()
    });
  } catch (err) {
    console.error('Erreur vérification carte CMU :', err);
    res.status(500).json({ valid: false, error: 'Erreur interne du serveur.' });
  }
});

// Coffre-fort chiffré hors-ligne des cartes CSU (aucune donnée personnelle en clair dans la réponse).
// Chaque carte est chiffrée individuellement en AES-256-GCM avec son propre code normalisé comme clé :
// seul un agent/téléphone ayant scanné ou saisi le code exact de la carte peut déchiffrer la fiche sans connexion.
let offlineVaultCache = { builtAt: 0, payload: null };

router.get('/api/offline-cards-vault', authenticateToken, async (req, res) => {
  try {
    const callerRole = normalizeRole(req.user && req.user.role);
    if (!['admin', 'agent', 'partner'].includes(callerRole)) {
      return res.status(403).json({ error: 'Accès réservé aux agents MSD, prestataires de santé et administrateurs.' });
    }
    const now = Date.now();
    if (offlineVaultCache.payload && (now - offlineVaultCache.builtAt) < 30 * 1000) {
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json(offlineVaultCache.payload);
    }

    const bRes = await query(
      `SELECT b.id, b.first_name, b.last_name, b.birth_date, b.birth_place, b.gender, b.blood_group,
              b.phone, b.address, b.mutuelle_name, b.department, b.msd_code, b.package_type,
              b.cmu_number, b.numero_adherent, b.school_name, b.status, b.card_status, b.created_at,
              (b.photo_url IS NOT NULL AND b.photo_url <> '') AS has_photo,
              MIN(COALESCE(NULLIF(TRIM(c.period_start::text), ''), c.created_at::text)) FILTER (WHERE LOWER(COALESCE(c.status, '')) = 'paid') AS first_paid_at
       FROM beneficiaries b
       LEFT JOIN cotisations c ON c.beneficiary_id = b.id
       WHERE COALESCE(TRIM(b.merged_into), '') = ''
       GROUP BY b.id
       ORDER BY b.id ASC`
    );

    const fRes = await query('SELECT beneficiary_id, id, name, relation, age FROM family_members ORDER BY id ASC').catch(() => ({ rows: [] }));
    const famByBenef = new Map();
    for (const f of (fRes.rows || [])) {
      if (!famByBenef.has(f.beneficiary_id)) famByBenef.set(f.beneficiary_id, []);
      famByBenef.get(f.beneficiary_id).push(f);
    }

    const aliasesByCanonical = new Map();
    try {
      const aRes = await query('SELECT canonical_code, alias_code FROM beneficiary_code_aliases');
      for (const row of (aRes.rows || [])) {
        const canon = String(row.canonical_code || '').trim().toUpperCase();
        const alias = String(row.alias_code || '').trim();
        if (!canon || !alias) continue;
        if (!aliasesByCanonical.has(canon)) aliasesByCanonical.set(canon, []);
        aliasesByCanonical.get(canon).push(alias);
      }
    } catch { /* table optionnelle absente */ }

    const siblingsByBase = new Map();
    for (const row of (bRes.rows || [])) {
      const base = householdBase(row.cmu_number);
      if (!base) continue;
      if (!siblingsByBase.has(base)) siblingsByBase.set(base, []);
      siblingsByBase.get(base).push(row);
    }

    const OBSERVATION_DAYS = 30;
    const entries = {};
    let totalCards = 0;

    for (const b of (bRes.rows || [])) {
      const primaryCode = String(b.cmu_number || b.numero_adherent || '').trim();
      if (!primaryCode) continue;
      totalCards += 1;

      const isCardBlocked = String(b.card_status || '').toLowerCase() === 'blocked' || String(b.card_status || '').toLowerCase() === 'revoked';
      const rawStatus = String(b.status || 'active').toLowerCase();
      const obsStartRaw = b.first_paid_at || b.created_at || null;
      const obsStartDate = obsStartRaw ? new Date(obsStartRaw) : null;
      const hasValidObsStart = obsStartDate && !Number.isNaN(obsStartDate.getTime());
      const daysElapsed = hasValidObsStart ? Math.max(0, Math.floor((now - obsStartDate.getTime()) / 86400000)) : 0;
      const daysRemaining = Math.max(0, OBSERVATION_DAYS - daysElapsed);
      const obsEndDate = hasValidObsStart ? new Date(obsStartDate.getTime() + OBSERVATION_DAYS * 86400000) : null;

      let effectiveStatus = isCardBlocked ? 'suspended' : rawStatus;
      let inObservation = false;
      if (!isCardBlocked && (rawStatus === 'observation' || rawStatus === 'pending')) {
        if (daysRemaining > 0) {
          effectiveStatus = 'observation';
          inObservation = true;
        } else {
          effectiveStatus = 'active';
        }
      }
      const isValid = effectiveStatus === 'active' && !isCardBlocked;

      const base = householdBase(b.cmu_number);
      const siblingRows = base ? (siblingsByBase.get(base) || []) : [];
      const familyRows = famByBenef.get(b.id) || [];
      const {
        familyMembers: resolvedFamily,
        dependents: resolvedDependents,
        minorDependents: resolvedMinors
      } = buildHouseholdDependents(b, siblingRows, familyRows);

      const cardPayload = {
        id: b.id,
        valid: isValid,
        status: effectiveStatus,
        inObservation,
        observationDaysTotal: OBSERVATION_DAYS,
        observationDaysElapsed: Math.min(OBSERVATION_DAYS, daysElapsed),
        observationDaysRemaining: inObservation ? daysRemaining : 0,
        observationStartDate: hasValidObsStart ? obsStartDate.toISOString().split('T')[0] : null,
        observationEndDate: obsEndDate ? obsEndDate.toISOString().split('T')[0] : null,
        cardStatus: b.card_status || 'active',
        firstName: String(b.first_name || '').trim(),
        lastName: String(b.last_name || '').trim(),
        birthDate: b.birth_date || '',
        birthPlace: b.birth_place || '',
        gender: b.gender || '',
        bloodGroup: b.blood_group || 'Non renseigné',
        phone: maskPhonePublic(b.phone),
        address: '',
        mutuelleName: b.mutuelle_name || 'MSD mutuelle de santé départementale de Dakar',
        department: b.department || 'Dakar',
        msdCode: b.msd_code || 'DKR',
        packageType: b.package_type || 'Tiers-payant 80%',
        cmuNumber: primaryCode,
        adherentCode: b.numero_adherent || primaryCode,
        schoolName: b.school_name || '',
        photoUrl: b.has_photo ? `/api/beneficiaries/${b.id}/photo` : null,
        familyMembers: resolvedFamily,
        dependents: resolvedDependents,
        minorDependents: resolvedMinors
      };

      const jsonBuf = Buffer.from(JSON.stringify(cardPayload), 'utf8');
      const codeKeys = new Set([primaryCode]);
      if (b.numero_adherent && String(b.numero_adherent).trim()) {
        codeKeys.add(String(b.numero_adherent).trim());
      }
      const extraAliases = aliasesByCanonical.get(primaryCode.toUpperCase()) || [];
      for (const al of extraAliases) codeKeys.add(al);

      for (const rawCodeKey of codeKeys) {
        const norm = String(rawCodeKey).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
        if (!norm) continue;
        const idxKey = crypto.createHash('sha256').update(`IDX|${norm}`).digest('hex').slice(0, 24);
        const aesKey = crypto.createHash('sha256').update(`SENMUTUELLES-OFFLINE-V1|${norm}`).digest();
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
        const encrypted = Buffer.concat([cipher.update(jsonBuf), cipher.final()]);
        const tag = cipher.getAuthTag();
        entries[idxKey] = `${iv.toString('base64')}.${Buffer.concat([encrypted, tag]).toString('base64')}`;
      }
    }

    const payload = {
      version: 1,
      syncedAt: new Date(now).toISOString(),
      count: totalCards,
      entries
    };
    offlineVaultCache = { builtAt: now, payload };
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json(payload);
  } catch (err) {
    console.error('[offline-cards-vault] Erreur :', err);
    return res.status(500).json({ error: 'Erreur construction coffre hors-ligne.' });
  }
});


// Déverrouillage sécurisé de l'espace mobile assuré après scan du QR code
// Vérifie le code d'accès personnel (pin_code bcrypt/legacy ou code temporaire émis par l'agent MSD)
router.post('/api/cmu-card/:cmuNumber/unlock', pinAccessLimiter, async (req, res) => {
  try {
    await ensurePinChangedColumn();
    const bcrypt = require('bcrypt');
    const jwt = require('jsonwebtoken');
    const rawParam = decodeURIComponent(String(req.params.cmuNumber || '')).trim();
    const cleanCode = rawParam.split('?')[0].trim();
    const upperCode = cleanCode.toUpperCase();
    const normCode = upperCode.replace(/[^A-Z0-9]/g, '');
    const hasExplicitSuffix = /\.(0|M\d+|\d+)$/i.test(upperCode);
    const bareWithZero = hasExplicitSuffix ? '__NO_FALLBACK__' : `${upperCode}.0`;

    const accessCode = String((req.body && (req.body.accessCode || req.body.pinCode || req.body.code)) || '').trim();
    if (!accessCode || accessCode.length < 4) {
      return res.status(400).json({ ok: false, error: "Veuillez saisir votre code d'accès (4 caractères minimum)." });
    }

    let b = null;
    try {
      let bRes = await query(
        `SELECT *
         FROM beneficiaries
         WHERE UPPER(TRIM(cmu_number)) = $1
            OR REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2
            OR UPPER(TRIM(cmu_number)) = $3
         ORDER BY CASE
           WHEN UPPER(TRIM(cmu_number)) = $1 THEN 0
           WHEN REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2 THEN 1
           ELSE 2
         END ASC
         LIMIT 1`,
        [upperCode, normCode, bareWithZero]
      );
      if (bRes.rows.length === 0) {
        try {
          bRes = await query(
            `SELECT b.*
             FROM beneficiaries b
             JOIN beneficiary_code_aliases a
               ON UPPER(TRIM(b.cmu_number)) = UPPER(TRIM(a.canonical_code))
             WHERE UPPER(TRIM(a.alias_code)) = $1
             LIMIT 1`,
            [upperCode]
          );
        } catch { /* table beneficiary_code_aliases absente : ignorer */ }
      }
      if (bRes.rows.length > 0) b = bRes.rows[0];
    } catch (dbErr) {
      console.warn('[cmu-card/unlock] Fallback store :', dbErr.message);
    }

    if (!b) {
      try {
        const fsStore = require('./fallbackStore');
        const all = typeof fsStore.getAllBeneficiaries === 'function' ? fsStore.getAllBeneficiaries() : [];
        b = all.find((item) => {
          const candidates = [item.cmu_number, item.cmuNumber, item.numero_adherent, item.source_code, item.id]
            .filter(Boolean)
            .map((v) => String(v).trim().toUpperCase());
          return candidates.some((c) => c === upperCode || c === bareWithZero || c.replace(/[^A-Z0-9]/g, '') === normCode);
        }) || null;
      } catch { /* ignore */ }
    }

    if (!b) {
      return res.status(404).json({ ok: false, error: 'Carte assuré introuvable.' });
    }

    // Bloquer tout déverrouillage sur une carte non active, en attente, bloquée, révoquée ou détruite
    const cardState = String(b.card_status || '').trim().toLowerCase();
    const dossierState = String(b.status || '').trim().toLowerCase();
    const blockedStates = ['blocked', 'revoked', 'destroyed', 'suspended', 'inactive', 'pending', 'observation', 'refused', 'rejected'];
    if (blockedStates.includes(cardState) || blockedStates.includes(dossierState)) {
      return res.status(403).json({
        ok: false,
        error: "Cette carte CSU n'est pas encore active ou a été suspendue/révoquée. Rapprochez-vous de votre Mutuelle de Santé Départementale (MSD)."
      });
    }

    let valid = false;

    // 1. Vérification du code d'accès explicite (access_code) défini/consulté par l'agent MSD ou le Super Admin
    const explicitAccessCode = String(b.access_code || b.accessCode || '').trim();
    if (explicitAccessCode && explicitAccessCode.toUpperCase() === accessCode.toUpperCase()) {
      valid = true;
    }

    // 2. Vérification du pin_code enregistré sur la fiche assuré (bcrypt ou clair)
    const storedPin = b.pin_code || b.pinCode || null;
    if (!valid && storedPin) {
      if (typeof storedPin === 'string' && storedPin.startsWith('$2')) {
        valid = await bcrypt.compare(accessCode, storedPin);
      } else {
        valid = String(storedPin).trim().toUpperCase() === accessCode.toUpperCase();
      }
    }

    // 3. Vérification d'un code temporaire émis par l'agent MSD / Super Admin
    let unlockedViaResetCode = false;
    if (!valid && b.cmu_number) {
      try {
        const rRes = await query(
          `SELECT id, code_hash, expires_at FROM card_reset_codes
           WHERE UPPER(TRIM(cmu_number)) = $1 AND used_at IS NULL AND expires_at > NOW()
           ORDER BY created_at DESC LIMIT 3`,
          [String(b.cmu_number).trim().toUpperCase()]
        );
        for (const row of (rRes.rows || [])) {
          const match = await bcrypt.compare(accessCode, row.code_hash).catch(() => false);
          if (match) {
            valid = true;
            unlockedViaResetCode = true;
            await query('UPDATE card_reset_codes SET used_at = NOW() WHERE id = $1', [row.id]).catch(() => {});
            break;
          }
        }
      } catch { /* table absente sur anciennes DB */ }
    }

    const hasChangedPin = Boolean(b.pin_changed_at);

    // 4. Premier accès : tant que l'assuré n'a pas encore défini son mot de passe personnel (pin_changed_at IS NULL),
    // accepter les 4 derniers chiffres du téléphone pour le premier déverrouillage (puis changement obligatoire)
    if (!valid && !hasChangedPin) {
      const phoneDigits = String(b.phone || '').replace(/[^0-9]/g, '');
      if (phoneDigits.length >= 4 && accessCode === phoneDigits.slice(-4)) {
        valid = true;
      }
    }

    if (!valid) {
      return res.status(401).json({
        ok: false,
        error: "Code d'accès incorrect. Demandez votre code personnel à votre agent MSD."
      });
    }

    const token = jwt.sign(
      {
        id: b.id,
        cmuNumber: b.cmu_number || b.cmuNumber || cleanCode,
        phone: b.phone || '',
        role: 'citizen'
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      ok: true,
      unlocked: true,
      mustChangePin: !hasChangedPin || unlockedViaResetCode,
      token,
      cmuNumber: b.cmu_number || b.cmuNumber || cleanCode
    });
  } catch (err) {
    console.error('[cmu-card/unlock] Erreur :', err.message);
    return res.status(500).json({ ok: false, error: 'Impossible de vérifier le code pour le moment.' });
  }
});

// Génération d'un code temporaire 1er accès (valable 24h) par un Agent MSD ou Super Admin
// Indispensable pour les assurés sans numéro de téléphone ou ayant oublié leur mot de passe
router.post('/api/cmu-card/:cmuNumber/reset-code', authenticateToken, requireRole('agent', 'admin', 'super_admin'), async (req, res) => {
  try {
    const crypto = require('crypto');
    const bcrypt = require('bcrypt');
    const rawParam = decodeURIComponent(String(req.params.cmuNumber || '')).trim();
    const cleanCode = rawParam.split('?')[0].trim().toUpperCase();
    if (!cleanCode) {
      return res.status(400).json({ ok: false, error: 'Code CSU requis.' });
    }

    const bRes = await query(
      `SELECT id, cmu_number, first_name, last_name
       FROM beneficiaries
       WHERE UPPER(TRIM(cmu_number)) = $1
       LIMIT 1`,
      [cleanCode]
    );
    if (bRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Assuré introuvable.' });
    }
    const b = bRes.rows[0];
    const canonicalCode = String(b.cmu_number).trim().toUpperCase();

    await query(`
      CREATE TABLE IF NOT EXISTS card_reset_codes (
        id SERIAL PRIMARY KEY,
        cmu_number VARCHAR(64) NOT NULL,
        code_hash TEXT NOT NULL,
        created_by VARCHAR(128),
        expires_at TIMESTAMP NOT NULL,
        used_at TIMESTAMP DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const plainCode = String(crypto.randomInt(100000, 999999));
    const codeHash = await bcrypt.hash(plainCode, 10);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const actor = (req.user && (req.user.username || req.user.fullName || req.user.role)) || 'agent';

    await query(
      `INSERT INTO card_reset_codes (cmu_number, code_hash, created_by, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [canonicalCode, codeHash, actor, expiresAt.toISOString()]
    );

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      [
        'CODE_TEMPORAIRE_GENERE',
        actor,
        `Code temporaire 1er accès (24h) généré pour ${b.first_name} ${b.last_name} (${canonicalCode}).`
      ]
    ).catch(() => {});

    return res.json({
      ok: true,
      cmuNumber: canonicalCode,
      beneficiaryName: `${b.first_name || ''} ${b.last_name || ''}`.trim(),
      code: plainCode,
      expiresAt: expiresAt.toISOString(),
      validHours: 24
    });
  } catch (err) {
    console.error('[cmu-card/reset-code] Erreur :', err.message);
    return res.status(500).json({ ok: false, error: 'Impossible de générer le code temporaire.' });
  }
});

// Définition / modification du code d'accès (mot de passe / PIN) par l'assuré depuis sa carte QR scannée
router.post('/api/cmu-card/:cmuNumber/set-pin', pinAccessLimiter, async (req, res) => {
  try {
    await ensurePinChangedColumn();
    const bcrypt = require('bcrypt');
    const jwt = require('jsonwebtoken');
    const rawParam = decodeURIComponent(String(req.params.cmuNumber || '')).trim();
    const cleanCode = rawParam.split('?')[0].trim();
    const upperCode = cleanCode.toUpperCase();
    const normCode = upperCode.replace(/[^A-Z0-9]/g, '');
    const hasExplicitSuffix = /\.(0|M\d+|\d+)$/i.test(upperCode);
    const bareWithZero = hasExplicitSuffix ? '__NO_FALLBACK__' : `${upperCode}.0`;

    const { currentCode, newPassword, newPin } = req.body || {};
    const desiredSecret = String(newPassword || newPin || '').trim();
    if (!desiredSecret || desiredSecret.length < 4 || desiredSecret.length > 64) {
      return res.status(400).json({ ok: false, error: 'Le nouveau mot de passe / code PIN doit contenir entre 4 et 64 caractères.' });
    }

    let bRes = await query(
      `SELECT *
       FROM beneficiaries
       WHERE UPPER(TRIM(cmu_number)) = $1
          OR REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2
          OR UPPER(TRIM(cmu_number)) = $3
       ORDER BY CASE
         WHEN UPPER(TRIM(cmu_number)) = $1 THEN 0
         WHEN REGEXP_REPLACE(UPPER(COALESCE(cmu_number, '')), '[^A-Z0-9]', '', 'g') = $2 THEN 1
         ELSE 2
       END ASC
       LIMIT 1`,
      [upperCode, normCode, bareWithZero]
    );

    if (bRes.rows.length === 0) {
      try {
        bRes = await query(
          `SELECT b.*
           FROM beneficiaries b
           JOIN beneficiary_code_aliases a
             ON UPPER(TRIM(b.cmu_number)) = UPPER(TRIM(a.canonical_code))
           WHERE UPPER(TRIM(a.alias_code)) = $1
           LIMIT 1`,
          [upperCode]
        );
      } catch { /* table beneficiary_code_aliases absente : ignorer */ }
    }

    if (bRes.rows.length === 0) {
      return res.status(404).json({ ok: false, error: 'Carte assuré introuvable.' });
    }
    const b = bRes.rows[0];
    let authorized = false;

    // 1. Autorisation via le jeton Bearer délivré juste après le déverrouillage de la carte QR
    const authHeader = req.headers['authorization'];
    const bearer = authHeader && authHeader.split(' ')[1];
    if (bearer) {
      try {
        const decoded = jwt.verify(bearer, JWT_SECRET);
        const tokenCmu = String(decoded.cmuNumber || '').trim().toUpperCase();
        const dbCmu = String(b.cmu_number || '').trim().toUpperCase();
        if ((decoded.id && Number(decoded.id) === Number(b.id)) || (tokenCmu && tokenCmu === dbCmu)) {
          authorized = true;
        }
      } catch { /* fallback sur currentCode */ }
    }

    // 2. Sinon, vérification via l'ancien code / code MSD / 4 derniers chiffres du téléphone (si premier accès)
    if (!authorized && currentCode) {
      const provided = String(currentCode).trim();
      const explicitAccessCode = String(b.access_code || '').trim();
      const storedPin = b.pin_code || null;

      if (explicitAccessCode && explicitAccessCode.toUpperCase() === provided.toUpperCase()) {
        authorized = true;
      } else if (storedPin) {
        if (typeof storedPin === 'string' && storedPin.startsWith('$2')) {
          authorized = await bcrypt.compare(provided, storedPin);
        } else {
          authorized = String(storedPin).trim().toUpperCase() === provided.toUpperCase();
        }
      }
      if (!authorized && !b.pin_changed_at) {
        const phoneDigits = String(b.phone || '').replace(/[^0-9]/g, '');
        if (phoneDigits.length >= 4 && provided === phoneDigits.slice(-4)) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      return res.status(401).json({
        ok: false,
        error: 'Code actuel incorrect ou session expirée. Déverrouillez d\'abord votre carte avec votre code actuel (ou les 4 derniers chiffres de votre téléphone).'
      });
    }

    // Interdire de conserver les 4 derniers chiffres du numéro de téléphone comme mot de passe personnel
    const phoneDigits = String(b.phone || '').replace(/[^0-9]/g, '');
    if (phoneDigits.length >= 4 && desiredSecret === phoneDigits.slice(-4)) {
      return res.status(400).json({
        ok: false,
        error: 'Pour votre sécurité, votre nouveau mot de passe doit être différent des 4 derniers chiffres de votre numéro de téléphone (visibles sur votre carte).'
      });
    }

    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(desiredSecret, salt);

    await query(
      `UPDATE beneficiaries
       SET pin_code = $1, access_code = NULL, pin_changed_at = NOW()
       WHERE id = $2`,
      [hashed, b.id]
    ).catch(async () => {
      await query('UPDATE beneficiaries SET pin_code = $1, pin_changed_at = NOW() WHERE id = $2', [hashed, b.id]);
    });

    const freshToken = jwt.sign(
      {
        id: b.id,
        cmuNumber: b.cmu_number || cleanCode,
        phone: b.phone || '',
        role: 'citizen'
      },
      JWT_SECRET,
      { expiresIn: '12h' }
    );

    return res.json({
      ok: true,
      mustChangePin: false,
      token: freshToken,
      cmuNumber: b.cmu_number || cleanCode,
      message: 'Votre mot de passe / code PIN personnel a été enregistré. Vous pouvez désormais vous connecter à votre espace assuré.'
    });
  } catch (err) {
    console.error('[cmu-card/set-pin] Erreur :', err.message);
    return res.status(500).json({ ok: false, error: 'Impossible d\'enregistrer votre nouveau code pour le moment.' });
  }
});

// ============================================================================
// TABLEAU DE BORD AGENT — KPIs CSU
// ============================================================================

// Endpoint PUBLIC (sans auth) pour le mode démo — retourne les vraies données agrégées.
// Sécurité : ne renvoie que des compteurs et sommes, jamais de données personnelles.
router.get('/api/dashboard/demo-stats', async (req, res) => {
  try {
    const totalBeneficiaries = await query('SELECT COUNT(*) FROM beneficiaries');
    const activeBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'active'");
    const pendingBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'pending'");
    const totalMutuelles = await query('SELECT COUNT(*) FROM mutuelles');
    const totalDonations = await query('SELECT COALESCE(SUM(amount),0) AS sum FROM donations');
    const totalCotisations = await query("SELECT COALESCE(SUM(amount),0) AS sum FROM cotisations WHERE status = 'paid'");

    const claimsByStatus = await query('SELECT status, COUNT(*) AS count FROM claims GROUP BY status ORDER BY count DESC');
    const claimsTotal = await query('SELECT COUNT(*) FROM claims');
    const claimsAmount = await query("SELECT COALESCE(SUM(reimbursed_amount),0) AS sum FROM claims WHERE status IN ('approved','paid')");

    const byPackage = await query('SELECT package_type, COUNT(*) AS count FROM beneficiaries GROUP BY package_type ORDER BY count DESC');
    const byMutuelle = await query('SELECT mutuelle_name, COUNT(*) AS count FROM beneficiaries GROUP BY mutuelle_name ORDER BY count DESC LIMIT 10');
    const byCommune = await query("SELECT m.commune, COUNT(b.id) AS count FROM beneficiaries b LEFT JOIN mutuelles m ON b.mutuelle_name = m.name GROUP BY m.commune ORDER BY count DESC LIMIT 10");
    const adhesionsTrend = await query("SELECT DATE(created_at) AS date, COUNT(*) AS count FROM beneficiaries WHERE created_at >= NOW() - INTERVAL '30 days' GROUP BY DATE(created_at) ORDER BY date ASC");
    const complaintsByStatus = await query('SELECT status, COUNT(*) AS count FROM complaints GROUP BY status');

    // Parrainage
    const sponsorsRes = await query("SELECT COUNT(*) FROM beneficiaries WHERE package_type = 'parrainage'");
    const sponsoredRes = await query("SELECT COUNT(*) FROM beneficiaries WHERE sponsor_phone IS NOT NULL AND package_type != 'parrainage'");

    res.json({
      beneficiaries: {
        total: parseInt(totalBeneficiaries.rows[0].count),
        active: parseInt(activeBeneficiaries.rows[0].count),
        pending: parseInt(pendingBeneficiaries.rows[0].count)
      },
      mutuelles: parseInt(totalMutuelles.rows[0].count),
      cotisationsAmount: parseInt(totalCotisations.rows[0].sum),
      donations: parseInt(totalDonations.rows[0].sum),
      byPackage: byPackage.rows.map(r => ({ package: r.package_type || 'Non spécifié', count: parseInt(r.count) })),
      byMutuelle: byMutuelle.rows.map(r => ({ name: r.mutuelle_name || 'Non spécifié', count: parseInt(r.count) })),
      byCommune: byCommune.rows.map(r => ({ commune: r.commune || 'Non spécifié', count: parseInt(r.count) })),
      adhesionsTrend: adhesionsTrend.rows.map(r => ({ date: r.date, count: parseInt(r.count) })),
      claims: {
        total: parseInt(claimsTotal.rows[0].count),
        reimbursedAmount: parseInt(claimsAmount.rows[0].sum),
        byStatus: claimsByStatus.rows.map(r => ({ status: r.status, count: parseInt(r.count) }))
      },
      claimsByStatus: claimsByStatus.rows.map(r => ({ status: r.status, count: parseInt(r.count) })),
      complaintsByStatus: complaintsByStatus.rows.map(r => ({ status: r.status, count: parseInt(r.count) })),
      parrainage: {
        sponsorsCount: parseInt(sponsorsRes.rows[0].count),
        sponsoredCount: parseInt(sponsoredRes.rows[0].count),
        totalAmount: 0
      }
    });
  } catch (err) {
    console.error('[demo-stats] Erreur:', err.message);
    res.status(500).json({ error: 'Erreur lors de la récupération des statistiques.' });
  }
});

router.get('/api/dashboard/stats', authenticateToken, requireRole('agent', 'admin', 'Super Admin'), async (req, res) => {
  try {
    const isAgent = ['agent', 'admin'].includes(normalizeRole(req.user.role)); // libellés historiques ('Super Admin', 'Admin Régional') normalisés
    const isSuperAdmin = req.user.role === 'Super Admin';
    const dept = (isAgent && !isSuperAdmin && req.user.msdCode) ? req.user.msdCode : null;

    let totalBeneficiaries, activeBeneficiaries, pendingBeneficiaries, totalMutuelles, totalDonations, totalCotisations;
    let claimsByStatus, claimsTotal, claimsAmount, byPackage, byMutuelle, byCommune, adhesionsTrend, complaintsByStatus;

    if (dept) {
      // Filtré par département
      totalBeneficiaries = await query('SELECT COUNT(*) FROM beneficiaries WHERE msd_code = $1', [dept]);
      activeBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'active' AND msd_code = $1", [dept]);
      pendingBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'pending' AND msd_code = $1", [dept]);
      totalMutuelles = await query('SELECT COUNT(*) FROM mutuelles');
      totalDonations = await query('SELECT COALESCE(SUM(amount),0) AS sum FROM donations');
      totalCotisations = await query(
        `SELECT COALESCE(SUM(c.amount),0) AS sum 
         FROM cotisations c 
         JOIN beneficiaries b ON c.beneficiary_id = b.id 
         WHERE c.status = 'paid' AND b.msd_code = $1`,
        [dept]
      );

      claimsByStatus = await query(
        `SELECT c.status, COUNT(*) AS count FROM claims c JOIN beneficiaries b ON c.beneficiary_id = b.id WHERE b.msd_code = $1 GROUP BY c.status ORDER BY count DESC`,
        [dept]
      );
      claimsTotal = await query('SELECT COUNT(*) FROM claims c JOIN beneficiaries b ON c.beneficiary_id = b.id WHERE b.msd_code = $1', [dept]);
      claimsAmount = await query(
        "SELECT COALESCE(SUM(c.reimbursed_amount),0) AS sum FROM claims c JOIN beneficiaries b ON c.beneficiary_id = b.id WHERE c.status IN ('approved','paid') AND b.msd_code = $1",
        [dept]
      );

      byPackage = await query(
        `SELECT package_type, COUNT(*) AS count FROM beneficiaries WHERE msd_code = $1 GROUP BY package_type ORDER BY count DESC`,
        [dept]
      );
      byMutuelle = await query(
        `SELECT mutuelle_name, COUNT(*) AS count FROM beneficiaries WHERE msd_code = $1 GROUP BY mutuelle_name ORDER BY count DESC LIMIT 10`,
        [dept]
      );
      byCommune = await query(
        `SELECT m.commune, COUNT(b.id) AS count
         FROM beneficiaries b LEFT JOIN mutuelles m ON b.mutuelle_name = m.name
         WHERE b.msd_code = $1
         GROUP BY m.commune ORDER BY count DESC LIMIT 10`,
        [dept]
      );
      adhesionsTrend = await query(
        `SELECT DATE(created_at) AS date, COUNT(*) AS count
         FROM beneficiaries WHERE created_at >= NOW() - INTERVAL '30 days' AND msd_code = $1
         GROUP BY DATE(created_at) ORDER BY date ASC`,
        [dept]
      );
      complaintsByStatus = await query(
        `SELECT c.status, COUNT(*) AS count FROM complaints c JOIN beneficiaries b ON c.phone = b.phone WHERE b.msd_code = $1 GROUP BY c.status`,
        [dept]
      );
    } else {
      // Super Admin ou Global
      totalBeneficiaries = await query('SELECT COUNT(*) FROM beneficiaries');
      activeBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'active'");
      pendingBeneficiaries = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'pending'");
      totalMutuelles = await query('SELECT COUNT(*) FROM mutuelles');
      totalDonations = await query('SELECT COALESCE(SUM(amount),0) AS sum FROM donations');
      totalCotisations = await query("SELECT COALESCE(SUM(amount),0) AS sum FROM cotisations WHERE status = 'paid'");

      claimsByStatus = await query(
        `SELECT status, COUNT(*) AS count FROM claims GROUP BY status ORDER BY count DESC`
      );
      claimsTotal = await query('SELECT COUNT(*) FROM claims');
      claimsAmount = await query("SELECT COALESCE(SUM(reimbursed_amount),0) AS sum FROM claims WHERE status IN ('approved','paid')");

      byPackage = await query(
        `SELECT package_type, COUNT(*) AS count FROM beneficiaries GROUP BY package_type ORDER BY count DESC`
      );
      byMutuelle = await query(
        `SELECT mutuelle_name, COUNT(*) AS count FROM beneficiaries GROUP BY mutuelle_name ORDER BY count DESC LIMIT 10`
      );
      byCommune = await query(
        `SELECT m.commune, COUNT(b.id) AS count
         FROM beneficiaries b LEFT JOIN mutuelles m ON b.mutuelle_name = m.name
         GROUP BY m.commune ORDER BY count DESC LIMIT 10`
      );
      adhesionsTrend = await query(
        `SELECT DATE(created_at) AS date, COUNT(*) AS count
         FROM beneficiaries WHERE created_at >= NOW() - INTERVAL '30 days'
         GROUP BY DATE(created_at) ORDER BY date ASC`
      );
      complaintsByStatus = await query(
        `SELECT status, COUNT(*) AS count FROM complaints GROUP BY status`
      );
    }

    // Calculate parrainage statistics (Sponsors, Filleuls, and Total Amount)
    let sponsorsQuery = "SELECT id, phone, mutuelle_name FROM beneficiaries WHERE package_type = 'parrainage'";
    let sponsoredQuery = "SELECT id, sponsor_phone, cmu_number, school_name FROM beneficiaries WHERE sponsor_phone IS NOT NULL AND package_type != 'parrainage'";
    const sponsorsParams = [];
    const sponsoredParams = [];
    
    if (dept) {
      sponsorsQuery += " AND msd_code = $1";
      sponsorsParams.push(dept);
      sponsoredQuery += " AND msd_code = $1";
      sponsoredParams.push(dept);
    }
    
    const sponsorsRes = await query(sponsorsQuery, sponsorsParams);
    const sponsoredRes = await query(sponsoredQuery, sponsoredParams);
    
    let sponsorsCount = sponsorsRes.rows.length;
    let sponsoredCount = sponsoredRes.rows.length;
    let parrainageTotalAmount = 0;
    
    // Group sponsored members by sponsor phone
    let sponsoredBySponsor = new Map();
    for (const b of sponsoredRes.rows) {
      if (!sponsoredBySponsor.has(b.sponsor_phone)) {
        sponsoredBySponsor.set(b.sponsor_phone, []);
      }
      sponsoredBySponsor.get(b.sponsor_phone).push(b);
    }
    
    // Reconstruct/compute cost for each sponsor
    for (const sponsor of sponsorsRes.rows) {
      const sponsoredList = sponsoredBySponsor.get(sponsor.phone) || [];
      if (sponsoredList.length === 0) continue;
      
      let detectedType = 'individuel';
      const firstCmu = sponsoredList[0].cmu_number || '';
      if (firstCmu.startsWith('SN-DK-EDU')) detectedType = 'eleves';
      else if (firstCmu.startsWith('SN-DK-COL')) detectedType = 'collectif';
      else if (firstCmu.includes('-HH-')) detectedType = 'menages';
      
      let amount = 0;
      if (detectedType === 'menages') {
        const chefIds = sponsoredList.map(chef => chef.id);
        const [fRes, sibMap] = await Promise.all([
          query("SELECT beneficiary_id, id, name, relation, age FROM family_members WHERE beneficiary_id = ANY($1::int[])", [chefIds]).catch(() => ({ rows: [] })),
          fetchHouseholdSiblingsBatch(query, sponsoredList).catch(() => new Map())
        ]);
        const famById = new Map();
        for (const r of (fRes.rows || [])) {
          if (!famById.has(r.beneficiary_id)) famById.set(r.beneficiary_id, []);
          famById.get(r.beneficiary_id).push(r);
        }
        let familyCount = 0;
        for (const chef of sponsoredList) {
          const base = householdBase(chef.cmu_number);
          const { dependents } = buildHouseholdDependents(chef, base ? (sibMap.get(base) || []) : [], famById.get(chef.id) || []);
          familyCount += dependents.length;
        }
        amount = sponsoredList.length * 1000 + (familyCount + sponsoredList.length) * 3500;
      } else if (detectedType === 'eleves' || detectedType === 'collectif') {
        amount = sponsoredList.length * 1000;
      } else {
        amount = sponsoredList.length * 4500;
      }
      parrainageTotalAmount += amount;
    }

    res.json({
      beneficiaries: {
        total: parseInt(totalBeneficiaries.rows[0].count || '0', 10),
        active: parseInt(activeBeneficiaries.rows[0].count || '0', 10),
        pending: parseInt(pendingBeneficiaries.rows[0].count || '0', 10),
        coverageRate: 0 // calculé côté frontend
      },
      mutuelles: parseInt(totalMutuelles.rows[0].count || '0', 10),
      donations: parseInt(totalDonations.rows[0].sum || '0', 10),
      cotisationsAmount: parseInt(totalCotisations.rows[0].sum || '0', 10),
      claims: {
        total: parseInt(claimsTotal.rows[0].count || '0', 10),
        byStatus: claimsByStatus.rows,
        reimbursedAmount: parseInt(claimsAmount.rows[0].sum || '0', 10)
      },
      parrainage: {
        sponsorsCount,
        sponsoredCount,
        totalAmount: parrainageTotalAmount
      },
      // Ces agrégats sont des TABLEAUX d'objets. Ne jamais renvoyer les
      // lignes SQL brutes : le frontend appelle .map() dessus, et un objet
      // { package_type, count } non normalisé ferait planter React.
      byPackage: byPackage.rows.map(r => ({
        package: r.package_type || 'Non spécifié',
        count: parseInt(r.count || 0, 10)
      })),
      byMutuelle: byMutuelle.rows.map(r => ({
        name: r.mutuelle_name || 'Non spécifié',
        count: parseInt(r.count || 0, 10)
      })),
      byCommune: byCommune.rows.map(r => ({
        commune: r.commune || 'Non spécifié',
        count: parseInt(r.count || 0, 10)
      })),
      adhesionsTrend: adhesionsTrend.rows.map(r => ({
        date: r.date,
        count: parseInt(r.count || 0, 10)
      })),
      complaintsByStatus: complaintsByStatus.rows.map(r => ({
        status: r.status,
        count: parseInt(r.count || 0, 10)
      }))
    });
  } catch (err) {
    console.error('Erreur dashboard stats :', err);
    res.status(500).json({ error: 'Erreur interne du serveur.' });
  }
});

// Export CSV des bénéficiaires (agent/admin)
router.get('/api/dashboard/export/beneficiaries', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const result = await query(
      `SELECT id, first_name, last_name, phone, email, mutuelle_name, package_type, cmu_number, status, created_at
       FROM beneficiaries ORDER BY id DESC LIMIT 5000`
    );
    const headers = ['ID', 'Prenom', 'Nom', 'Telephone', 'Email', 'Mutuelle', 'Formule', 'CMU', 'Statut', 'DateAdhesion'];
    const rows = result.rows.map((b) => [
      b.id, b.first_name, b.last_name, b.phone, b.email, b.mutuelle_name, b.package_type, b.cmu_number, b.status,
      b.created_at ? new Date(b.created_at).toISOString() : ''
    ]);
    const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="beneficiaires_csu.csv"');
    res.send(csv);
  } catch (err) {
    console.error('Erreur export CSV :', err);
    res.status(500).json({ error: 'Erreur lors de l\'export.' });
  }
});

// GET /api/parrainages/demo-sponsors (PUBLIC — sans auth, pour mode démo)
router.get('/api/parrainages/demo-sponsors', async (req, res) => {
  try {
    const result = await query(
      `SELECT b.id, b.first_name, b.last_name, b.phone, b.cmu_number, b.mutuelle_name,
              b.package_type, b.status, b.created_at, b.sponsor_logo,
              COUNT(f.id) AS filleul_count
       FROM beneficiaries b
       LEFT JOIN beneficiaries f ON f.sponsor_phone = b.phone AND f.package_type != 'parrainage'
       WHERE b.package_type = 'parrainage'
       GROUP BY b.id
       ORDER BY filleul_count DESC`
    );
    res.json(result.rows.map(r => ({
      id: r.id,
      firstName: r.first_name,
      lastName: r.last_name,
      phone: r.phone,
      cmuNumber: r.cmu_number,
      mutuelleName: r.mutuelle_name,
      packageType: r.package_type,
      status: r.status,
      created_at: r.created_at,
      sponsorLogo: r.sponsor_logo || null,
      filleulCount: parseInt(r.filleul_count)
    })));
  } catch (err) {
    console.error('[demo-sponsors] Erreur:', err.message);
    res.status(500).json({ error: 'Erreur lors de la récupération des sponsors.' });
  }
});

// GET /api/parrainages/sponsors (List of sponsors for agent dashboard)
router.get('/api/parrainages/sponsors', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const isAgent = ['agent', 'admin'].includes(normalizeRole(req.user.role)); // libellés historiques ('Super Admin', 'Admin Régional') normalisés
    const isSuperAdmin = req.user.role === 'Super Admin';
    const dept = (isAgent && !isSuperAdmin && req.user.msdCode) ? req.user.msdCode : null;

    let sponsorsSql = "SELECT * FROM beneficiaries WHERE package_type = 'parrainage'";
    const params = [];
    if (dept) {
      sponsorsSql += " AND msd_code = $1";
      params.push(dept);
    }
    sponsorsSql += " ORDER BY id DESC";

    const sponsorsRes = await query(sponsorsSql, params);
    
    // For each sponsor, calculate their filleuls count and total amount
    const sponsors = [];
    for (const sponsor of sponsorsRes.rows) {
      const filleulsRes = await query(
        "SELECT id, cmu_number FROM beneficiaries WHERE sponsor_phone = $1 AND package_type != 'parrainage'",
        [sponsor.phone]
      );
      const filleuls = filleulsRes.rows;
      const count = filleuls.length;

      let detectedType = 'individuel';
      if (count > 0) {
        const firstCmu = filleuls[0].cmu_number || '';
        if (firstCmu.startsWith('SN-DK-EDU')) detectedType = 'eleves';
        else if (firstCmu.startsWith('SN-DK-COL')) detectedType = 'collectif';
        else if (firstCmu.includes('-HH-')) detectedType = 'menages';
      }

      let amount = 0;
      if (count > 0) {
        if (detectedType === 'menages') {
          const chefIds = filleuls.map(chef => chef.id);
          const [fRes, sibMap] = await Promise.all([
            query("SELECT beneficiary_id, id, name, relation, age FROM family_members WHERE beneficiary_id = ANY($1::int[])", [chefIds]).catch(() => ({ rows: [] })),
            fetchHouseholdSiblingsBatch(query, filleuls).catch(() => new Map())
          ]);
          const famById = new Map();
          for (const r of (fRes.rows || [])) {
            if (!famById.has(r.beneficiary_id)) famById.set(r.beneficiary_id, []);
            famById.get(r.beneficiary_id).push(r);
          }
          let familyCount = 0;
          for (const chef of filleuls) {
            const base = householdBase(chef.cmu_number);
            const { dependents } = buildHouseholdDependents(chef, base ? (sibMap.get(base) || []) : [], famById.get(chef.id) || []);
            familyCount += dependents.length;
          }
          amount = count * 1000 + (familyCount + count) * 3500;
        } else if (detectedType === 'eleves' || detectedType === 'collectif') {
          amount = count * 1000;
        } else {
          amount = count * 4500;
        }
      }

      sponsors.push({
        ...sponsor,
        sponsorLogo: sponsor.sponsor_logo || null,
        filleulsCount: count,
        parrainageType: detectedType,
        totalAmount: amount
      });
    }

    res.json(sponsors);
  } catch (err) {
    console.error('Erreur récupération sponsors :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// GET /api/parrainages/sponsors/:phone/filleuls (Get all filleuls for a sponsor)
router.get('/api/parrainages/sponsors/:phone/filleuls', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { phone } = req.params;
    const filleulsRes = await query(
      "SELECT * FROM beneficiaries WHERE sponsor_phone = $1 AND package_type != 'parrainage' ORDER BY id ASC",
      [phone]
    );

    const filleuls = [];
    const sibMap = await fetchHouseholdSiblingsBatch(query, filleulsRes.rows).catch(() => new Map());
    for (const f of filleulsRes.rows) {
      const famRes = await query("SELECT * FROM family_members WHERE beneficiary_id = $1", [f.id]).catch(() => ({ rows: [] }));
      const base = householdBase(f.cmu_number);
      const { familyMembers, dependents, minorDependents } = buildHouseholdDependents(
        f,
        base ? (sibMap.get(base) || []) : [],
        famRes.rows || []
      );
      filleuls.push({
        ...f,
        familyMembers,
        dependents,
        minorDependents
      });
    }

    res.json(filleuls);
  } catch (err) {
    console.error('Erreur récupération filleuls :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// ============================================================================
// PERSONNALISATION DES CARTES — LOGO DU PARRAIN
// Le parrain (beneficiaries.package_type = 'parrainage') peut apposer son logo
// sur les cartes des bénéficiaires qu'il a parrainés. Le logo est stocké dans
// beneficiaries.sponsor_logo : data URL image (upload) ou chemin public.
// Lecture publique (studio des cartes) — écriture réservée agent & admin.
// ============================================================================

// GET /api/parrainages/sponsors/:phone/logo (PUBLIC)
router.get('/api/parrainages/sponsors/:phone/logo', async (req, res) => {
  try {
    const { phone } = req.params;
    const result = await query(
      "SELECT phone, first_name, last_name, sponsor_logo FROM beneficiaries WHERE phone = $1 AND package_type = 'parrainage' LIMIT 1",
      [phone]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Parrain introuvable.' });
    }
    const sponsor = result.rows[0];
    res.json({
      phone: sponsor.phone,
      sponsorName: `${sponsor.first_name} ${sponsor.last_name}`.trim(),
      sponsorLogo: sponsor.sponsor_logo || null
    });
  } catch (err) {
    console.error('Erreur lecture logo parrain :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// PUT /api/parrainages/sponsors/:phone/logo (agent & admin)
// Body : { logoUrl } — data URL image (500 Ko max) ou chemin public.
router.put(
  '/api/parrainages/sponsors/:phone/logo',
  authenticateToken,
  requireRole('agent', 'admin'),
  validate(sponsorLogoSchema),
  async (req, res) => {
    try {
      const { phone } = req.params;
      const { logoUrl } = req.body;
      // On cible le parrain par son numéro, en privilégiant la fiche de
      // parrainage : un sponsor géré depuis le studio peut avoir une autre
      // valeur de package_type, son logo doit malgré tout être enregistré.
      const result = await query(
        `UPDATE beneficiaries SET sponsor_logo = $1
         WHERE id = (
           SELECT id FROM beneficiaries
           WHERE phone = $2
           ORDER BY CASE WHEN package_type = 'parrainage' THEN 0 ELSE 1 END, id
           LIMIT 1
         )
         RETURNING id, first_name, last_name`,
        [logoUrl ? logoUrl : null, phone]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Parrain introuvable pour ce numéro.' });
      }
      const sponsor = result.rows[0];
      res.json({
        success: true,
        phone,
        sponsorName: `${sponsor.first_name} ${sponsor.last_name}`.trim(),
        sponsorLogo: logoUrl ? logoUrl : null
      });
    } catch (err) {
      console.error('Erreur enregistrement logo parrain :', err);
      res.status(500).json({ error: 'Erreur interne du serveur' });
    }
  }
);

// DELETE /api/parrainages/sponsors/:phone/logo (agent & admin)
router.delete(
  '/api/parrainages/sponsors/:phone/logo',
  authenticateToken,
  requireRole('agent', 'admin'),
  async (req, res) => {
    try {
      const { phone } = req.params;
      const result = await query(
        `UPDATE beneficiaries SET sponsor_logo = NULL
         WHERE id = (
           SELECT id FROM beneficiaries
           WHERE phone = $1
           ORDER BY CASE WHEN package_type = 'parrainage' THEN 0 ELSE 1 END, id
           LIMIT 1
         )
         RETURNING id`,
        [phone]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Parrain introuvable pour ce numéro.' });
      }
      res.json({ success: true, phone, sponsorLogo: null });
    } catch (err) {
      console.error('Erreur suppression logo parrain :', err);
      res.status(500).json({ error: 'Erreur interne du serveur' });
    }
  }
);

module.exports = router;
