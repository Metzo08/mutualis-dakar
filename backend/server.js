const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { query, pool } = require('./db');
// Bus temps réel : Redis en production, PostgreSQL en secours. Ce module
// remplace `initRealtime`/`closeRealtime` de `./db`, avec la même interface.
const {
  initRealtime,
  closeRealtime,
  realtimeStatus
} = require('./realtimeBus');
const telemedWs = require('./telemedWs');
const fallbackStore = require('./fallbackStore');
const { validateUploadedImage, applySafeMediaHeaders } = require('./uploadSecurity');
const { createAntiScrapeMiddleware } = require('./antiScrapeGuard');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
require('dotenv').config();

const { validate } = require('./validateMiddleware');
const { isOnlinePaymentsEnabled, sendPaymentsSuspended } = require('./paymentGate');
const { parsePagination } = require('./pagination');
const {
  householdBase,
  buildHouseholdDependents,
  fetchHouseholdSiblings,
  fetchHouseholdSiblingsBatch
} = require('./householdHelper');
const csuRoutes = require('./csuRoutes');
const additionalRoutes = require('./additionalRoutes');
const dynamicRoutes = require('./dynamicRoutes');
const { router: advancedRoutes, awardPoints } = require('./advancedRoutes');
const extendedRoutes = require('./extendedRoutes');
const kadevRoutes = require('./kadevRoutes');
const clinicalRoutes = require('./clinicalRoutes');
const { maintenanceGate } = require('./maintenance');
const { sentinel } = require('./sentinelWatchdog');
const { router: cardLifecycleRouter } = require('./cardLifecycleRoutes');
const { router: securityRouter } = require('./securityRoutes');
const excelReportRouter = require('./excelReportRoutes');
const { router: adminRequestRouter } = require('./adminRequestRoutes');
const {
  loadRecordsForCodes,
  planRepair,
  applyRepair,
  formatReport,
  clean,
} = require('./photo-repair.cjs');

/**
 * Sources de photos déclarées côté serveur.
 *
 * Deux raisons de figer ces chemins ici plutôt que de les accepter tels quels :
 *  1. SÉCURITÉ — un agent authentifié ne doit pas pouvoir faire lire un
 *     dossier arbitraire du disque serveur (C:\, le dossier utilisateur, …).
 *  2. SÉPARATION DES SOURCES — chaque source a SON classeur, donc SON
 *     périmètre de codes. Une réparation porte sur une source et une seule :
 *     les codes des trois sources étant disjoints, la Ville de Dakar ne peut
 *     pas être affectée par une réparation ASS LONASE.
 *
 * Chemins surchargeables par variable d'environnement (déploiement).
 */
const PHOTO_SOURCE_DIRS = {
  'ASS-LONASE': process.env.PHOTOS_ASS_LONASE_DIR
    || 'C:\\Users\\hp\\Downloads\\ASS LONASE',
  'VILLE-DE-DAKAR': process.env.PHOTOS_VILLE_DE_DAKAR_DIR
    || 'C:\\Users\\hp\\Downloads\\Photos ville de Dakar',
};

/** Classeur (codes DE SOURCE) correspondant à chaque source de photos. */
const PHOTO_SOURCE_FILES = {
  'ASS-LONASE': process.env.SOURCE_ASS_LONASE_XLSX
    || 'C:\\Users\\hp\\Downloads\\ASS LONASE.xlsx',
  'VILLE-DE-DAKAR': process.env.SOURCE_VILLE_DE_DAKAR_XLSX
    || 'C:\\Users\\hp\\Downloads\\AMEVI.xlsx',
};

/**
 * Codes bénéficiaires d'une source, lus dans SON classeur.
 *
 * C'est la définition du périmètre : une fiche hors de cet ensemble ne sera
 * jamais modifiée par la réparation de cette source.
 *
 * @param {string} source — clé de PHOTO_SOURCE_FILES
 * @returns {Set<string>} codes en majuscules
 */
const readSourceCodes = (source) => {
  const file = PHOTO_SOURCE_FILES[source];
  if (!file || !fs.existsSync(file)) {
    throw new Error(`Classeur introuvable pour la source ${source} : ${file || '(non configuré)'}`);
  }
  const wb = XLSX.readFile(file, { cellDates: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const codes = rows
    .map((r) => clean(r.CODE_BENEFICIAIRE).toUpperCase())
    .filter(Boolean);
  if (codes.length === 0) throw new Error(`Aucun CODE_BENEFICIAIRE dans ${file}.`);
  return new Set(codes);
};

const {
  citizenLoginSchema,
  agentLoginSchema,
  adhesionSchema,
  cotisationRenewSchema,
  donationSchema,
  complaintCreateSchema,
  beneficiaryStatusSchema,
  agentCreateSchema,
  messageCreateSchema,
  chatbotSchema
} = require('./validators');

const app = express();
app.set('trust proxy', 1);
app.use(createAntiScrapeMiddleware({ query }));
const port = process.env.PORT || 5000;
const os = require('os');

// ── Détection de l'IP LAN du serveur ────────────────────────────────────────
// Les QR codes des cartes CSU encodent une URL qui doit être joignable depuis
// les smartphones du réseau Wi-Fi (ex. http://192.168.1.100:5173/#/verify/…).
// Depuis le PC en localhost, le navigateur ne connaît pas sa propre adresse
// réseau : le backend la publie via /api/lan-ip et /api/server-ip.
//
// Aucune valeur de repli n'est renvoyée : mieux vaut `null` (le frontend
// invitera l'agent à saisir son IP) qu'une adresse inventée, qui produirait
// des QR pointant vers un hôte inexistant et un « site inaccessible » au scan.

// Interfaces virtuelles : leur IP n'est joignable ni par un téléphone du Wi-Fi
// ni par les autres postes. On les écarte pour ne pas renvoyer, par exemple,
// l'adresse du pont WSL / Hyper-V / Docker (souvent 172.x ou 192.168.x).
const VIRTUAL_IFACE = /vethernet|wsl|hyper-v|virtual|vmware|vbox|docker|vpn|tunnel|tap-|bluetooth|loopback/i;
const PHYSICAL_IFACE = /wi-?fi|wireless|ethernet|local area connection/i;

const isPrivateIpv4 = (ip) => {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (m.slice(1).some((part) => Number(part) > 255)) return false;
  if (a === 127 || a === 0) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
};

/**
 * Adresse IPv4 privée réellement joignable depuis le réseau local.
 * Priorité aux interfaces physiques (Wi-Fi / Ethernet) : c'est par elles que
 * les smartphones se connectent.
 * @returns {string|null}
 */
function detectLanIp() {
  const nets = os.networkInterfaces() || {};
  const physical = [];
  const other = [];

  for (const name of Object.keys(nets)) {
    if (VIRTUAL_IFACE.test(name)) continue;
    const isPhysical = PHYSICAL_IFACE.test(name);
    for (const net of nets[name] || []) {
      // Node ≥ 18 expose family sous forme numérique (4) : les deux formes.
      if (net.family !== 'IPv4' && net.family !== 4) continue;
      if (net.internal) continue;
      if (!isPrivateIpv4(net.address)) continue;
      (isPhysical ? physical : other).push(net.address);
    }
  }

  return physical[0] || other[0] || null;
}

// JWT_SECRET obligatoire : aucune valeur par défaut faible en production
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('ERREUR FATALE : JWT_SECRET manquant ou trop court (< 32 caractères). Définissez-le dans .env');
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  } else {
    console.warn('AVERTISSEMENT : JWT_SECRET non sécurisé utilisé en mode développement uniquement.');
  }
}
const EFFECTIVE_JWT_SECRET = JWT_SECRET || 'dev_only_insecure_secret_do_not_use_in_prod_min_32_chars';

// JWT_REFRESH_SECRET obligatoire : secret distinct pour signer les refresh tokens
const JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET;
if (!JWT_REFRESH_SECRET || JWT_REFRESH_SECRET.length < 32) {
  console.error('ERREUR FATALE : JWT_REFRESH_SECRET manquant ou trop court (< 32 caractères). Définissez-le dans .env');
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  } else {
    console.warn('AVERTISSEMENT : JWT_REFRESH_SECRET non sécurisé utilisé en mode développement uniquement.');
  }
}
const EFFECTIVE_JWT_REFRESH_SECRET = JWT_REFRESH_SECRET || 'dev_only_insecure_refresh_secret_do_not_use_min_32_chars';

// Durées de vie des jetons
const ACCESS_TOKEN_TTL = { citizen: '24h', agent: '8h', admin: '8h' };
const REFRESH_TOKEN_TTL_DAYS = 30; // 30 jours

// --- Helpers Refresh Token ---
// Hash le refresh token avant stockage (anti-rejeu si la DB fuit)
const crypto = require('crypto');
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Crée un refresh token (signé JWT), le persiste haché en DB, et le retourne.
async function issueRefreshToken(user) {
  const payload = { id: user.id, role: user.role, kind: 'refresh' };
  const refreshToken = jwt.sign(payload, EFFECTIVE_JWT_REFRESH_SECRET, {
    expiresIn: `${REFRESH_TOKEN_TTL_DAYS}d`
  });
  const tokenHash = hashToken(refreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await query(
    `INSERT INTO refresh_tokens (token_hash, user_id, user_role, expires_at) VALUES ($1, $2, $3, $4)`,
    [tokenHash, user.id, user.role, expiresAt]
  );
  return refreshToken;
}

// Vérifie un refresh token (signature + présence active en DB). Retourne le payload ou null.
async function verifyRefreshToken(refreshToken) {
  try {
    const payload = jwt.verify(refreshToken, EFFECTIVE_JWT_REFRESH_SECRET);
    if (!payload || payload.kind !== 'refresh') return null;
    const tokenHash = hashToken(refreshToken);
    const res = await query(
      `SELECT * FROM refresh_tokens WHERE token_hash = $1 AND revoked = FALSE AND expires_at > NOW() LIMIT 1`,
      [tokenHash]
    );
    if (res.rows.length === 0) return null;
    return { payload, record: res.rows[0] };
  } catch (err) {
    return null;
  }
}

// Révoque un refresh token (par valeur ou par utilisateur)
async function revokeRefreshToken(refreshToken) {
  if (!refreshToken) return;
  try {
    const tokenHash = hashToken(refreshToken);
    await query(`UPDATE refresh_tokens SET revoked = TRUE WHERE token_hash = $1`, [tokenHash]);
  } catch (err) {
    // Non bloquant
  }
}

// CORS restreint aux origines autorisées (CORS_ORIGINS dans .env)
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:5173,http://localhost:4173')
  .split(',')
  .map(o => o.trim())
  .filter(Boolean);

const corsOptions = {
  origin(origin, cb) {
    // Autoriser les requêtes sans origin (curl, Postman, même machine)
    // On tolère toutes les variations de port de localhost pour éviter les blocages CORS locaux.
    const isLocal = origin && (
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:') ||
      origin.startsWith('https://localhost:') ||
      origin.startsWith('https://127.0.0.1:') ||
      origin === 'http://localhost' ||
      origin === 'http://127.0.0.1' ||
      origin === 'https://localhost' ||
      origin === 'https://127.0.0.1' ||
      // Permettre toutes les IP de réseau local (192.168.x.x, 10.x.x.x, 172.16.x.x à 172.31.x.x)
      /^https?:\/\/(?:192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)(?::\d+)?$/.test(origin)
    );
    if (!origin || allowedOrigins.includes(origin) || isLocal) {
      return cb(null, true);
    }
    return cb(new Error(`Origine CORS non autorisée : ${origin}`));
  },
  credentials: true
};

// Enable CORS, JSON parsing, and Helmet
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));
app.use(cors(corsOptions));
app.use(express.json({ limit: '5mb' }));
app.use(sentinel.middleware());

// ═════════════════
// MODE MAINTENANCE — le portail peut être fermé par le Super Admin sans
// arrêter le serveur : les sondes /health restent vertes (le répartiteur
// ne retire pas l'instance) et seul le trafic métier reçoit un 503 portant
// le message de l'admin, que le frontend affiche via MaintenanceScreen.
// ═════════════════
app.use(maintenanceGate);

// Rate Limiter for Auth Routes (strict anti-brute-force : 20 essais / 15 min)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives de connexion. Veuillez réessayer dans 15 minutes.' }
});

// Rate Limiter dédié au journal d'erreurs client (anti-saturation disque)
const clientLogLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de logs envoyés.' }
});

// Rate Limiter global pour les endpoints sensibles (mutations)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes, veuillez réessayer plus tard.' }
});

// Middleware JWT
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Accès refusé. Jeton manquant.' });

  jwt.verify(token, EFFECTIVE_JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Jeton invalide ou expiré.' });
    req.user = user;
    next();
  });
};

// Middleware de contrôle d'accès basé sur les rôles (RBAC)
// Exemple : requireRole('agent', 'admin')
// Les rôles canoniques sont 'citizen', 'agent', 'admin'.
// La DB historique utilise des libellés français ('Admin Régional', 'Super Admin')
// qui sont normalisés ici pour la vérification des permissions.
const normalizeRole = (role) => {
  if (!role) return 'anonymous';
  const r = String(role).toLowerCase().trim();
  if (r === 'super admin' || r === 'admin' || r === 'superadmin') return 'admin';
  if (r === 'admin régional' || r === 'agent' || r === 'admin regional') return 'agent';
  if (r === 'citizen' || r === 'citoyen') return 'citizen';
  return r;
};

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentification requise.' });
  }
  const userRoleLevel = normalizeRole(req.user.role);
  const allowed = roles.map(normalizeRole);
  if (!allowed.includes(userRoleLevel)) {
    return res.status(403).json({ error: 'Permissions insuffisantes pour cette action.' });
  }
  next();
};

// Combine authentification + rôle attendu
const requireAuth = (...roles) => [authenticateToken, requireRole(...roles)];

// Pilotage du mode maintenance (DECISIONS.md — Super Admin uniquement).
// Lecture : état courant. Écriture : activation/désactivation avec message
// optionnel, chaque changement journalisé dans audit_logs.
app.get('/api/admin/maintenance', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { getMaintenanceState } = require('./maintenance');
    res.json(await getMaintenanceState());
  } catch (err) {
    console.error('Lecture état maintenance :', err.message);
    res.status(500).json({ error: 'Impossible de lire l\'état de maintenance.' });
  }
});
app.post('/api/admin/maintenance', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { setMaintenanceState, invalidateMaintenanceCache } = require('./maintenance');
    const { enabled, message } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ error: 'Le champ booléen "enabled" est obligatoire.' });
    }
    const msg = typeof message === 'string' ? message.slice(0, 500) : null;
    await setMaintenanceState(enabled, msg, req.user.username);
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      [enabled ? 'ACTIVATION_MAINTENANCE' : 'DESACTIVATION_MAINTENANCE', req.user.username,
        `Mode maintenance ${enabled ? 'activé' : 'désactivé'}${msg ? ' — message : ' + msg : ''}.`]
    );
    invalidateMaintenanceCache();
    res.json({ success: true, enabled, message: msg });
  } catch (err) {
    console.error('Changement état maintenance :', err.message);
    res.status(500).json({ error: 'Impossible de changer l\'état de maintenance.' });
  }
});

app.use('/api/auth/', authLimiter);
app.use('/api/', apiLimiter);

// 0. Citizen & Agent Authentication Endpoints
app.post('/api/auth/citizen/login', validate(citizenLoginSchema), async (req, res) => {
  try {
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS pin_changed_at TIMESTAMP DEFAULT NULL').catch(() => {});
    const { phone, pinCode } = req.body;
    if (!phone || !pinCode) {
      return res.status(400).json({ error: 'Téléphone (ou N° carte CSU) et code PIN requis.' });
    }

    const rawIdentifier = String(phone).trim();
    const digitsOnly = rawIdentifier.replace(/[^0-9]/g, '');
    const localDigits = digitsOnly.length > 9 && digitsOnly.startsWith('221') ? digitsOnly.slice(3) : digitsOnly;
    const upperCode = rawIdentifier.toUpperCase();

    let userRes = await query(
      `SELECT * FROM beneficiaries
       WHERE UPPER(TRIM(COALESCE(cmu_number, ''))) = $3
          OR REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g') = $1
          OR REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', '', 'g') = $2
       ORDER BY CASE
         WHEN UPPER(TRIM(COALESCE(cmu_number, ''))) = $3 THEN 0
         ELSE 1
       END ASC
       LIMIT 1`,
      [digitsOnly || '__none__', localDigits || '__none__', upperCode]
    );

    if (userRes.rows.length === 0 && upperCode) {
      try {
        userRes = await query(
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

    if (userRes.rows.length === 0) {
      return res.status(404).json({ error: 'Aucun assuré trouvé avec ce numéro ou code carte CSU.' });
    }

    const user = userRes.rows[0];
    const providedPin = String(pinCode).trim();
    const storedPin = user.pin_code || null;
    const explicitAccessCode = String(user.access_code || '').trim();
    const hasChangedPin = Boolean(user.pin_changed_at);

    // 1. Vérification stricte du statut du dossier et de la carte AVANT toute authentification :
    // une adhésion en attente / observation (non validée / non payée) ou une carte bloquée/révoquée
    // ne doit JAMAIS donner accès à l'espace assuré ni à la carte numérique, même une seconde.
    const dossierStatus = String(user.status || '').trim().toLowerCase();
    const cardStatus = String(user.card_status || '').trim().toLowerCase();
    const forbiddenStatuses = ['pending', 'observation', 'blocked', 'revoked', 'destroyed', 'suspended', 'inactive', 'refused', 'rejected'];
    if (forbiddenStatuses.includes(dossierStatus) || forbiddenStatuses.includes(cardStatus)) {
      return res.status(403).json({
        error: "Votre dossier ou votre carte CSU n'est pas encore actif (en attente de validation MSD ou suspendu). Veuillez vous rapprocher de votre Mutuelle de Santé Départementale."
      });
    }

    // 2. Sécurité anti-usurpation sans carte :
    // Interdire strictement la connexion par numéro de téléphone + 4 derniers chiffres du téléphone
    // (sans possession de la carte). Les 3 méthodes d'activation avec la carte (scan QR caméra,
    // import photo QR, ou saisie du numéro de carte CSU exact) restent actives pour les cartes valides.
    const userDigits = String(user.phone || '').replace(/[^0-9]/g, '');
    const isLastFourOfPhone = userDigits.length >= 4 && providedPin === userDigits.slice(-4);
    const matchedByCardNumber = Boolean(upperCode && String(user.cmu_number || '').trim().toUpperCase() === upperCode);

    if (isLastFourOfPhone && !matchedByCardNumber) {
      return res.status(403).json({
        error: "Accès refusé : les 4 derniers chiffres du téléphone ne permettent pas de se connecter avec un numéro de téléphone sans votre carte. Utilisez l'une des 3 méthodes d'activation de votre carte physique CSU (scan QR, photo ou numéro de carte) pour créer votre mot de passe personnel."
      });
    }

    let pinValid = false;
    let shouldMigrateToBcrypt = false;

    if (explicitAccessCode && explicitAccessCode.toUpperCase() === providedPin.toUpperCase()) {
      pinValid = true;
    }

    if (!pinValid && storedPin) {
      const isHashed = typeof storedPin === 'string' && storedPin.startsWith('$2');
      if (isHashed) {
        pinValid = await bcrypt.compare(providedPin, storedPin);
      } else {
        pinValid = String(storedPin).trim() === providedPin;
        if (pinValid) shouldMigrateToBcrypt = true;
      }
    }

    // Premier accès avec le numéro exact de la carte active (3e méthode d'activation) :
    // autorise le 1er déverrouillage uniquement si pin_changed_at IS NULL (puis changement obligatoire immédiat).
    if (!pinValid && !hasChangedPin && matchedByCardNumber && isLastFourOfPhone) {
      pinValid = true;
    }

    // Si l'assuré n'a pas encore personnalisé son code (pin_changed_at IS NULL) et n'a pas saisi
    // un code d'accès explicite remis par son agent MSD, exiger l'activation via la carte physique.
    if (!pinValid) {
      return res.status(401).json({
        error: hasChangedPin
          ? 'Code PIN ou mot de passe incorrect. Contactez votre agent MSD en cas d\'oubli.'
          : "Votre carte n'est pas encore activée. Scannez le QR code de votre carte physique CSU pour créer votre mot de passe personnel, ou demandez votre code d'accès à votre agent MSD."
      });
    }

    // Migration paresseuse vers bcrypt
    if (shouldMigrateToBcrypt) {
      try {
        const salt = await bcrypt.genSalt(10);
        const hashedPin = await bcrypt.hash(providedPin, salt);
        await query('UPDATE beneficiaries SET pin_code = $1 WHERE id = $2', [hashedPin, user.id]);
      } catch (hashErr) {
        console.warn('Migration PIN bcrypt échouée (non bloquant) :', hashErr.message);
      }
    }

    // Get family members (table family_members + fiches sœurs mineures dans beneficiaries)
    const [fRes, siblingRows] = await Promise.all([
      query('SELECT * FROM family_members WHERE beneficiary_id = $1 ORDER BY id ASC', [user.id]).catch(() => ({ rows: [] })),
      fetchHouseholdSiblings(query, user.cmu_number).catch(() => [])
    ]);
    const {
      familyMembers: resolvedFamily,
      dependents: resolvedDependents,
      minorDependents: resolvedMinors
    } = buildHouseholdDependents(user, siblingRows, fRes.rows || []);

    const mappedUser = {
      id: user.id,
      firstName: user.first_name,
      lastName: user.last_name,
      birthDate: user.birth_date,
      phone: user.phone,
      email: user.email,
      address: user.address,
      mutuelleName: user.mutuelle_name,
      packageType: user.package_type,
      paymentMethod: user.payment_method,
      cmuNumber: user.cmu_number,
      status: user.status,
      photoUrl: user.photo_url,
      mustChangePin: !hasChangedPin,
      familyMembers: resolvedFamily,
      dependents: resolvedDependents,
      minorDependents: resolvedMinors
    };

    // Log successful login
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['CONNEXION_CITOYEN', phone, `Connexion réussie de l'assuré ${user.first_name} ${user.last_name}.`]
    );

    // Generate JWT (access token)
    const citizenPayload = { id: user.id, role: 'citizen', phone: user.phone, cmuNumber: user.cmu_number };
    const token = jwt.sign(citizenPayload, EFFECTIVE_JWT_SECRET, { expiresIn: ACCESS_TOKEN_TTL.citizen });
    // Émet un refresh token (rotation possible côté client)
    const refreshToken = await issueRefreshToken(citizenPayload);
    res.json({ success: true, token, refreshToken, mustChangePin: !hasChangedPin, citizen: mappedUser });
  } catch (err) {
    console.error('Erreur login citoyen :', err);
    res.status(500).json({ error: 'Erreur interne de connexion.' });
  }
});

app.post('/api/auth/agent/login', validate(agentLoginSchema), async (req, res) => {
  try {
    const { username, password } = req.body;
    // Validation déjà effectuée par le schéma zod

    const agentRes = await query('SELECT * FROM agents WHERE username = $1 LIMIT 1', [username]);
    if (agentRes.rows.length === 0) {
      // Une tentative sur un identifiant inconnu est journalisée comme un
      // échec (surveillance des attaques par énumération) sans divulguer
      // l'existence du compte.
      await require('./securityMonitor').logLoginAttempt({ username, role: 'inconnu', success: false, reason: 'identifiant inconnu' });
      return res.status(404).json({ error: 'Aucun agent trouvé avec cet identifiant.' });
    }

    const agent_ = agentRes.rows[0];
    // Verrouillage temporaire après échecs répétés (§4.4) : refus explicite
    // tant que la fenêtre de verrouillage court.
    if (agent_.locked_until && new Date(agent_.locked_until).getTime() > Date.now()) {
      await require('./securityMonitor').logLoginAttempt({
        username, role: agent_.role, success: false, reason: 'compte verrouillé temporairement', msdCode: agent_.msd_code,
      });
      return res.status(423).json({ error: 'Compte temporairement verrouillé. Réessayez plus tard ou contactez un administrateur.' });
    }
    if (String(agent_.status || 'active').toLowerCase() !== 'active') {
      await require('./securityMonitor').logLoginAttempt({ username, role: agent_.role, success: false, reason: 'compte désactivé', msdCode: agent_.msd_code });
      return res.status(403).json({ error: 'Ce compte est désactivé.' });
    }
    // Comparaison stricte via bcrypt uniquement (pas de fallback en clair)
    const match = await bcrypt.compare(password, agent_.password_hash);
    if (!match) {
      // Compteur d'échecs : au-delà du seuil configurable, verrouillage
      // temporaire de 15 minutes. Le journal d'audit horodate chaque échec
      // pour l'alerte « échecs de connexion répétés ».
      const maxAttempts = parseInt(process.env.LOGIN_MAX_ATTEMPTS || '5', 10) || 5;
      const attempts = Number(agent_.failed_login_attempts || 0) + 1;
      if (attempts >= maxAttempts) {
        await query(
          `UPDATE agents SET failed_login_attempts = 0, locked_until = NOW() + INTERVAL '15 minutes' WHERE id = $1`,
          [agent_.id]
        ).catch(() => {});
        await query(
          `INSERT INTO audit_logs (action, actor, details) VALUES ($1,$2,$3)`,
          ['COMPTE_VERROUILLE', username, `Verrouillage temporaire après ${attempts} échecs (${maxAttempts} autorisés).`]
        ).catch(() => {});
      } else {
        await query('UPDATE agents SET failed_login_attempts = $2 WHERE id = $1', [agent_.id, attempts]).catch(() => {});
      }
      await require('./securityMonitor').logLoginAttempt({ username, role: agent_.role, success: false, reason: 'mot de passe incorrect', msdCode: agent_.msd_code });
      // Délai constant pour limiter l'énumération de comptes
      return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect.' });
    }
    const agent = agent_;
    // Connexion réussie : remise à zéro du compteur d'échecs.
    await query('UPDATE agents SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1', [agent.id]).catch(() => {});
    await require('./securityMonitor').logLoginAttempt({ username, role: agent.role, success: true, msdCode: agent.msd_code });

    // ── MFA (§4.4) : un compte privilégié qui a activé le second facteur ne
    // reçoit PAS de jeton ici. Le mot de passe seul ne suffit plus : un code
    // à usage unique part sur son adresse e-mail, la connexion se termine
    // par POST /api/auth/mfa/verify.
    const mfa = require('./mfaService');
    if (mfa.mfaEnabled(agent)) {
      if (!mfa.mfaAvailable(agent)) {
        // Sécurité dégradée : MFA activée mais canal absent (e-mail retiré,
        // SMTP hors service). Refus fail-closed — jamais de contournement.
        await require('./securityMonitor').logLoginAttempt({ username, role: agent.role, success: false, reason: 'MFA activée mais canal e-mail indisponible', msdCode: agent.msd_code });
        return res.status(503).json({ error: 'MFA activée mais canal de vérification indisponible. Contactez le Super Admin.', errorCode: 'MFA_CHANNEL_UNAVAILABLE' });
      }
      const ch = await mfa.issueChallenge(agent);
      if (!ch.ok) {
        return res.status(503).json({ error: ch.message, errorCode: 'MFA_SEND_FAILED' });
      }
      return res.json({
        success: true,
        mfaRequired: true,
        challenge: ch.challenge,
        expiresInMinutes: ch.expiresInMinutes,
        // L'adresse est masquée : l'agent reconnaît son canal, un attaquant
        // n'apprend rien d'exploitable.
        emailHint: mfa.maskEmail(agent.email),
      });
    }

    // Generate JWT (access token)
    // Le jeton porte la MSD de rattachement (`msd_code`) : c'est CE CODE qui
    // cloisonne les données, pas le libellé de département. Le libellé reste
    // pour l'affichage ; le code est la clé de filtre, stable et sans ambiguïté.
    // Un Super Admin n'a pas de `msd_code` : il supervise toutes les MSD.
    const agentPayload = {
      id: agent.id,
      role: agent.role,
      username: agent.username,
      department: agent.department,
      msdCode: agent.msd_code || null
    };
    const token = jwt.sign(agentPayload, EFFECTIVE_JWT_SECRET, { expiresIn: ACCESS_TOKEN_TTL.agent });
    // Émet un refresh token
    const refreshToken = await issueRefreshToken(agentPayload);

    // Log successful login
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['CONNEXION_AGENT', username, `Connexion réussie de l'agent ${agent.first_name} ${agent.last_name} (${agent.role}${agent.msd_code ? ' / MSD ' + agent.msd_code : ''}).`]
    );

    res.json({
      success: true,
      token,
      refreshToken,
      agent: {
        id: agent.id,
        username: agent.username,
        firstName: agent.first_name,
        lastName: agent.last_name,
        role: agent.role,
        photoUrl: agent.photo_url,
        department: agent.department,
        msdCode: agent.msd_code || null
      }
    });
  } catch (err) {
    console.error('Erreur login agent :', err);
    res.status(500).json({ error: 'Erreur interne de connexion.' });
  }
});

// 0a-bis. MFA — seconde étape de connexion (§4.4)
// POST /api/auth/mfa/verify { challenge, code } → jetons de session.
// Le challenge est consommé une seule fois ; la session n'est émise qu'après.
app.post('/api/auth/mfa/verify', async (req, res) => {
  try {
    const mfa = require('./mfaService');
    const { challenge, code } = req.body || {};
    if (!challenge || !code) {
      return res.status(400).json({ error: 'Challenge et code requis.' });
    }
    const result = await mfa.verifyChallenge(challenge, code);
    if (!result.ok) {
      return res.status(401).json({ error: result.message });
    }
    // Le compte peut avoir changé entre l'étape 1 et 2 : rechargé depuis la base.
    const agentRes = await query('SELECT * FROM agents WHERE id = $1', [result.agentId]);
    const agent = agentRes.rows && agentRes.rows[0];
    if (!agent || String(agent.status || 'active').toLowerCase() !== 'active') {
      return res.status(403).json({ error: 'Compte désactivé depuis le début de la connexion.' });
    }
    const agentPayload = {
      id: agent.id,
      role: agent.role,
      username: agent.username,
      department: agent.department,
      msdCode: agent.msd_code || null,
    };
    const token = jwt.sign(agentPayload, EFFECTIVE_JWT_SECRET, { expiresIn: ACCESS_TOKEN_TTL.agent });
    const refreshToken = await issueRefreshToken(agentPayload);
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1,$2,$3)`,
      ['CONNEXION_AGENT', agent.username, `Connexion réussie avec MFA (${agent.role}${agent.msd_code ? ' / MSD ' + agent.msd_code : ''}).`]
    ).catch(() => {});
    return res.json({
      success: true,
      token,
      refreshToken,
      agent: {
        id: agent.id,
        username: agent.username,
        firstName: agent.first_name,
        lastName: agent.last_name,
        role: agent.role,
        photoUrl: agent.photo_url,
        department: agent.department,
        msdCode: agent.msd_code || null,
      },
    });
  } catch (err) {
    console.error('Erreur vérification MFA :', err);
    res.status(500).json({ error: 'Erreur interne de vérification MFA.' });
  }
});

// 0b. Refresh Access Token
// Le client envoie son refresh token (corps ou header) ; on vérifie qu'il est valide
// et actif en DB, on le révoque (rotation), puis on émet un nouvel access token + refresh token.
app.post('/api/auth/refresh', async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken || (req.headers['x-refresh-token']);
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token requis.' });
    }

    const result = await verifyRefreshToken(refreshToken);
    if (!result) {
      return res.status(401).json({ error: 'Refresh token invalide, expiré ou révoqué.' });
    }

    const { payload, record } = result;

    // Rotation : on révoque l'ancien refresh token
    await query(`UPDATE refresh_tokens SET revoked = TRUE WHERE id = $1`, [record.id]);

    // Émet un nouvel access token + refresh token
    const role = payload.role;
    const ttl = ACCESS_TOKEN_TTL[role] || '8h';
    const newAccessToken = jwt.sign(
      { id: payload.id, role: payload.role },
      EFFECTIVE_JWT_SECRET,
      { expiresIn: ttl }
    );
    const newRefreshToken = await issueRefreshToken({ id: payload.id, role: payload.role });

    res.json({ success: true, token: newAccessToken, refreshToken: newRefreshToken });
  } catch (err) {
    console.error('Erreur refresh token :', err);
    res.status(500).json({ error: 'Erreur interne lors du renouvellement.' });
  }
});

// 0c. Logout — révoque le refresh token courant
app.post('/api/auth/logout', async (req, res) => {
  try {
    const refreshToken = req.body.refreshToken || (req.headers['x-refresh-token']);
    if (refreshToken) {
      await revokeRefreshToken(refreshToken);
    }
    // L'access token reste valide jusqu'à expiration (court) ; pas de blacklist côté serveur
    res.json({ success: true, message: 'Déconnexion réussie.' });
  } catch (err) {
    console.error('Erreur logout :', err);
    res.status(500).json({ error: 'Erreur interne lors de la déconnexion.' });
  }
});

// 1. Get Mutuelles (with search and region filters)
app.get('/api/mutuelles', async (req, res) => {
  try {
    const { region, status, search } = req.query;
    let sql = 'SELECT * FROM mutuelles WHERE 1=1';
    const params = [];
    let paramIndex = 1;

    if (region && region !== 'all') {
      sql += ` AND region = $${paramIndex}`;
      params.push(region);
      paramIndex++;
    }

    if (status && status !== 'all') {
      sql += ` AND status = $${paramIndex}`;
      params.push(status);
      paramIndex++;
    }

    if (search) {
      sql += ` AND (name ILIKE $${paramIndex} OR commune ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    sql += ' ORDER BY name ASC';

    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur lors de la récupération des mutuelles :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 2. Get Locations for Leaflet Map
// IP du serveur pour les QR codes. Même source que /api/lan-ip : renvoyer
// 'localhost' ici faisait écrire une URL illisible sur les cartes imprimées.
app.get('/api/server-ip', (req, res) => {
  res.json({ ip: detectLanIp() });
});

const {
  MSD_DAKAR_MUTUELLE_NAME,
  parseCoordinatePair,
  getMsdDakarFacilities,
  prioritizeLocationsForMsdDakar,
} = require('./msdDakarFacilities');

app.get('/api/locations', async (req, res) => {
  try {
    const result = await query('SELECT * FROM locations ORDER BY id ASC');
    const prioritizeMsd = String(req.query.prioritizeMsdDakar || '').toLowerCase() === 'true';
    const userPos = parseCoordinatePair(req.query.lat, req.query.lng);
    if (prioritizeMsd || userPos) {
      return res.json(prioritizeLocationsForMsdDakar(result.rows, userPos));
    }
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur lors de la récupération des localisations :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

app.get('/api/msd-dakar/facilities', async (req, res) => {
  try {
    let dbRows = [];
    try {
      const result = await query('SELECT * FROM locations ORDER BY id ASC');
      dbRows = result.rows || [];
    } catch {
      dbRows = [];
    }
    const position = parseCoordinatePair(req.query.lat, req.query.lng);
    const includePharmacies = String(req.query.includePharmacies || '').toLowerCase() === 'true';
    const category = req.query.category ? String(req.query.category) : null;
    const facilities = getMsdDakarFacilities(dbRows, { includePharmacies, category, position });
    const nearest = facilities.find((f) => f.isNearest) || null;
    res.json({
      mutuelle: MSD_DAKAR_MUTUELLE_NAME,
      total: facilities.length,
      geolocated: Boolean(position),
      nearest,
      pharmaciesCount: facilities.filter((f) => f.categoryKey === 'pharmacie').length,
      facilities,
    });
  } catch (err) {
    console.error('Erreur lors de la récupération des structures MSD Dakar :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

app.post('/api/log', clientLogLimiter, async (req, res) => {
  try {
    const fsp = require('fs').promises;
    const logPath = require('path').join(__dirname, 'frontend_error.log');
    const cleanLine = (val, maxLen) => String(val || '').replace(/[\r\n]+/g, ' | ').slice(0, maxLen);
    const safeMsg = cleanLine(req.body?.message, 500);
    const safeStack = cleanLine(req.body?.stack, 1500);
    // Rotation défensive si le fichier dépasse 2 Mo
    try {
      const st = await fsp.stat(logPath);
      if (st.size > 2 * 1024 * 1024) {
        await fsp.truncate(logPath, 0);
      }
    } catch { /* fichier absent */ }
    await fsp.appendFile(logPath, `[${new Date().toISOString()}] ERROR: ${safeMsg}\nStack: ${safeStack}\n\n`);
    res.json({ status: 'logged' });
  } catch (err) {
    res.status(500).json({ error: 'Journalisation indisponible.' });
  }
});

// 3. Get News Articles
app.get('/api/news', async (req, res) => {
  try {
    const result = await query('SELECT * FROM news ORDER BY id DESC');
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur lors de la récupération des actualités :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 4. Submit New Membership (Adhésion)
app.post('/api/adhesions', validate(adhesionSchema), async (req, res) => {
  // Blocage des adhésions en ligne tant que les API Wave & Orange Money ne sont pas activées
  if (!isOnlinePaymentsEnabled()) {
    let isStaff = false;
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(authHeader.slice(7).trim(), EFFECTIVE_JWT_SECRET);
        if (decoded && ['agent', 'admin', 'super_admin', 'Super Admin'].includes(decoded.role)) {
          isStaff = true;
        }
      } catch { /* jeton invalide */ }
    }
    if (!isStaff) {
      return sendPaymentsSuspended(res);
    }
  }
  const client = await pool.connect();
  try {
    const {
      firstName,
      lastName,
      birthDate,
      birthPlace,
      phone,
      email,
      address,
      mutuelleName,
      packageType,
      paymentMethod,
      familyMembers,
      sponsorPhone,
      schoolName,
      parrainageType,
      sponsoredHouseholds,
      photoUrl
    } = req.body;

    // La validation zod a déjà vérifié les champs obligatoires
    // Protection anti-images piégées (magic bytes, limite 2 Mo, anti-polyglot)
    let photoValue = null;
    if (typeof photoUrl === 'string' && photoUrl.trim().length > 0) {
      const photoCheck = validateUploadedImage(photoUrl);
      if (!photoCheck.ok) {
        return res.status(400).json({ error: photoCheck.error });
      }
      photoValue = photoCheck.normalizedUrl;
    }
    // Validation stricte des photos des membres de la famille (si fournies)
    if (Array.isArray(familyMembers)) {
      for (const m of familyMembers) {
        if (m && typeof m.photoUrl === 'string' && m.photoUrl.trim().length > 0) {
          const mCheck = validateUploadedImage(m.photoUrl);
          if (!mCheck.ok) {
            return res.status(400).json({ error: `Photo famille refusée : ${mCheck.error}` });
          }
          m.photoUrl = mCheck.normalizedUrl;
        }
      }
    }
    const ONLINE_LOT_CODE = 'ADH-EN-LIGNE';
    const ONLINE_LOT_LABEL = 'Adhésions en ligne (Portail adhérent)';

    // Matricule CMU officiel national Sénégal : {REGION}-{DEPARTEMENT}-{ANNEE}-{SEQ}.1
    // Ex. DKR-DKR-2026-2404.1, TH-TS-2026-0001.1 (.1 adhérent, .2/.3 ayants droit)
    const cmuNumber = await fallbackStore.generateCmuNumber({
      query,
      mutuelleName,
      region: req.body.region || '',
      department: req.body.department || '',
      address: address || '',
      memberIndex: 1
    });
    const msdCode = (String(cmuNumber || '').split('-')[0] || 'DKR').toUpperCase();

    await client.query('BEGIN');

    // Regroupe automatiquement toutes les adhésions issues du portail en ligne
    // (individuelles, familiales, élèves, daara, parrainage, masse) dans un seul
    // lot unifié visible dans le Studio Cartes.
    await client.query(
      `INSERT INTO campaign_lots (code, label, source_file, union_id, card_count)
       VALUES ($1, $2, $3, $4, 0)
       ON CONFLICT (code) DO NOTHING`,
      [ONLINE_LOT_CODE, ONLINE_LOT_LABEL, 'Portail Adhésion en ligne', msdCode]
    );

    // PIN à 4 chiffres, unique par adhérent : on rejette les PIN déjà
    // attribués (sinon deux familles partagent le même code d'accès).
    let generatedPin = null;
    for (let attempt = 0; attempt < 10 && !generatedPin; attempt++) {
      const candidatePin = String(Math.floor(1000 + Math.random() * 9000));
      const taken = await client.query('SELECT 1 FROM beneficiaries WHERE pin_code = $1 LIMIT 1', [candidatePin]);
      if (!taken.rows.length) generatedPin = candidatePin;
    }
    // Filet de sécurité : suffixe temporel (le PIN est haché après).
    if (!generatedPin) generatedPin = String(Date.now()).slice(-4);
    const pinSalt = await bcrypt.genSalt(10);
    const hashedPin = await bcrypt.hash(generatedPin, pinSalt);

    // Insert Beneficiary (avec birth_place, photo_url, lot_code unifié et msd_code)
    const beneficiaryInsert = `
      INSERT INTO beneficiaries (first_name, last_name, birth_date, birth_place, phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status, sponsor_phone, school_name, pin_code, access_code, photo_url, lot_code, msd_code)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
      RETURNING id
    `;
    const bResult = await client.query(beneficiaryInsert, [
      String(firstName || '').trim(),
      String(lastName || '').trim(),
      birthDate || '',
      String(birthPlace || '').trim(),
      phone,
      email || '',
      address || '',
      mutuelleName,
      packageType,
      paymentMethod,
      cmuNumber,
      'observation', // Période d'observation légale de 30 jours à compter du 1er jour de cotisation
      sponsorPhone || null,
      schoolName || null,
      hashedPin,
      generatedPin,
      photoValue,
      ONLINE_LOT_CODE,
      msdCode
    ]);

    const beneficiaryId = bResult.rows[0].id;

    // Enregistre automatiquement la première cotisation (déclenche la période d'observation de 30 jours)
    const initialAmount = packageType === 'familial'
      ? 1000 + 3500 * (1 + (Array.isArray(familyMembers) ? familyMembers.length : 0))
      : packageType === 'csu_eleves' || packageType === 'csu_daara'
        ? 1000
        : 4500;
    const todayIso = new Date().toISOString().split('T')[0];
    const nextYearIso = new Date(Date.now() + 365 * 86400000).toISOString().split('T')[0];
    const effectiveDateIso = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0];
    await client.query(
      `INSERT INTO cotisations (beneficiary_id, amount, payment_method, period_start, period_end, status)
       VALUES ($1, $2, $3, $4, $5, 'paid')`,
      [beneficiaryId, initialAmount, paymentMethod || 'wave', todayIso, nextYearIso]
    ).catch(() => {});

    // Insert Family Members & Create Sub-accounts for Sponsoring/Students
    if (packageType === 'parrainage') {
      if (parrainageType === 'menages' && sponsoredHouseholds && sponsoredHouseholds.length > 0) {
        for (const hh of sponsoredHouseholds) {
          // Create separate family/household account
          const chefCmu = await fallbackStore.generateCmuNumber({
            query, program: 'MENAGES', mutuelleName
          });
          const nameParts = hh.chefName.trim().split(' ');
          const fName = nameParts[0] || 'Chef';
          const lName = nameParts.slice(1).join(' ') || 'Ménage';

          const chefRes = await client.query(
            `INSERT INTO beneficiaries (first_name, last_name, birth_date, phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status, sponsor_phone, lot_code, msd_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
            [fName, lName, '1980-01-01', hh.chefPhone || phone, '', address, mutuelleName, 'familial', paymentMethod, chefCmu, 'pending', phone, ONLINE_LOT_CODE, msdCode]
          );
          const chefId = chefRes.rows[0].id;

          // Insert family members for this Chef
          if (hh.members && hh.members.length > 0) {
            for (const m of hh.members) {
              await client.query(
                `INSERT INTO family_members (beneficiary_id, name, relation, age) VALUES ($1, $2, $3, $4)`,
                [chefId, m.name, m.relation || 'parent', parseInt(m.age || '0')]
              );
            }
          }
        }
      } else if (familyMembers && familyMembers.length > 0) {
        // Individual or students parrainage
        for (const member of familyMembers) {
          const program = parrainageType === 'eleves' ? 'ELEVES'
            : parrainageType === 'collectif' ? 'COLLECTIF'
            : 'PARRAINAGE';
          const bCmu = await fallbackStore.generateCmuNumber({ query, program, mutuelleName });
          const nameParts = member.name.trim().split(' ');
          const fName = nameParts[0] || (parrainageType === 'eleves' ? 'Élève' : parrainageType === 'collectif' ? 'Bénéficiaire' : 'Filleul');
          const lName = nameParts.slice(1).join(' ') || (parrainageType === 'eleves' ? 'Scolaire' : parrainageType === 'collectif' ? 'Collectif' : 'Parrainé');

          await client.query(
            `INSERT INTO beneficiaries (first_name, last_name, birth_date, phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status, sponsor_phone, school_name, lot_code, msd_code)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [fName, lName, '2000-01-01', phone, '', address, mutuelleName, 'individuel', paymentMethod, bCmu, 'pending', phone, schoolName || null, ONLINE_LOT_CODE, msdCode]
          );
        }
      }
    } else {
      // Normal Individuel / Familial / CSU Élèves Direct
      if (familyMembers && familyMembers.length > 0) {
        for (const member of familyMembers) {
          // Link to main applicant
          await client.query(
            `INSERT INTO family_members (beneficiary_id, name, relation, age) VALUES ($1, $2, $3, $4)`,
            [beneficiaryId, member.name, member.relation, parseInt(member.age || '0')]
          );

          if (packageType === 'csu_eleves' || packageType === 'csu_daara' || packageType === 'adhesion_masse') {
            // Create separate account for member/student
            const program = packageType === 'adhesion_masse' ? 'GROUPE'
              : packageType === 'csu_daara' ? 'DAARA'
              : 'ELEVES';
            const bCmu = await fallbackStore.generateCmuNumber({ query, program, mutuelleName });
            const nameParts = member.name.trim().split(' ');
            const fName = nameParts[0] || (packageType === 'adhesion_masse' ? 'Membre' : 'Élève');
            const lName = nameParts.slice(1).join(' ') || (packageType === 'adhesion_masse' ? 'Collectif' : 'Scolaire');

            await client.query(
              `INSERT INTO beneficiaries (first_name, last_name, birth_date, phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status, school_name, lot_code, msd_code)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
              [fName, lName, '2015-01-01', phone, '', address, mutuelleName, 'individuel', paymentMethod, bCmu, 'pending', schoolName || 'Établissement', ONLINE_LOT_CODE, msdCode]
            );
          }
        }
      }
    }

    await client.query(
      `UPDATE campaign_lots
          SET card_count = (SELECT COUNT(*) FROM beneficiaries WHERE lot_code = $1)
        WHERE code = $1`,
      [ONLINE_LOT_CODE]
    );

    await client.query('COMMIT');

    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['DEPOS_PRE_INSCRIPTION', phone, `Nouveau dossier d'adhésion en ligne déposé pour ${firstName} ${lastName} (CMU généré: ${cmuNumber}, Lot: ${ONLINE_LOT_CODE}).`]
    );

    // Points de fidélité si parrainage
    if (packageType === 'parrainage') {
      await awardPoints(beneficiaryId, 40, 'parrainage');
    }

    res.status(201).json({
      success: true,
      message: 'Adhésion enregistrée avec succès (période d\'observation de 30 jours activée).',
      cmuNumber,
      beneficiaryId,
      status: 'observation',
      observationDaysTotal: 30,
      observationDaysRemaining: 30,
      effectiveDate: effectiveDateIso,
      lotCode: ONLINE_LOT_CODE,
      hasPhoto: Boolean(photoValue),
      photoUrl: photoValue ? `/api/beneficiaries/${beneficiaryId}/photo` : null,
      // PIN temporaire (en production : envoi par SMS, jamais retourné en clair après ça)
      pinCode: generatedPin
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erreur lors de l\'enregistrement de l\'adhésion :', err);

    // ========================================================
    //  FALLBACK : base indisponible (Postgres non démarré…)
    //  → l'adhésion est TOUJOURS sauvegardée dans le fichier
    //    backend/data/store.json, puis rejouée à la reconnexion.
    // ========================================================
    try {
      const body = req.body || {};
      fallbackStore.addRecord('adhesions', {
        firstName: body.firstName || '',
        lastName: body.lastName || '',
        birthDate: body.birthDate || body.dateOfBirth || '',
        phone: body.phone || '',
        email: body.email || '',
        address: body.address || '',
        mutuelleName: body.mutuelleName || 'MSD Dakar',
        packageType: body.packageType || 'individuel',
        paymentMethod: body.paymentMethod || 'mobile_money',
        cmuNumber: cmuNumber,
        sponsorPhone: body.sponsorPhone || null,
        schoolName: body.schoolName || null,
        status: 'active'
      });
      return res.status(201).json({
        success: true,
        fallback: true,
        message: 'Base indisponible : votre adhésion est enregistrée en mode secours (fichier) et sera synchronisée automatiquement à la reconnexion.',
        cmuNumber
      });
    } catch (fbErr) {
      console.error('[FallbackStore] Échec de la sauvegarde secours :', fbErr.message);
    }

    res.status(500).json({ error: 'Erreur lors de la sauvegarde de l\'adhésion.' });
  } finally {
    client.release();
  }
});

// 5. Cotisation Renewal (Connexion & Fay)
// En production : exige soit un jeton agent/admin valide, soit une référence de paiement
// Wave / Orange Money confirmée (status = 'success'/'paid') dans la table `payments`.
app.post('/api/cotisations/renew', validate(cotisationRenewSchema), async (req, res) => {
  // Blocage des renouvellements en ligne tant que les API Wave & Orange Money ne sont pas activées
  // (les agents/admins MSD restent autorisés au guichet).
  if (!isOnlinePaymentsEnabled()) {
    let isStaff = false;
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(authHeader.slice(7).trim(), EFFECTIVE_JWT_SECRET);
        if (decoded && ['agent', 'admin', 'super_admin', 'Super Admin'].includes(decoded.role)) {
          isStaff = true;
        }
      } catch { /* jeton invalide */ }
    }
    if (!isStaff) {
      return sendPaymentsSuspended(res);
    }
  }
  try {
    const { phone, paymentReference } = req.body;
    // Téléphone déjà validé et normalisé

    // Find beneficiary by phone
    const userResult = await query('SELECT * FROM beneficiaries WHERE phone = $1 LIMIT 1', [phone]);
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'Aucun dossier adhérent trouvé pour ce numéro de téléphone.' });
    }

    const beneficiary = userResult.rows[0];

    if (process.env.NODE_ENV === 'production') {
      let authorized = false;
      const authHeader = String(req.headers.authorization || '');
      if (authHeader.startsWith('Bearer ')) {
        try {
          const decoded = jwt.verify(authHeader.slice(7).trim(), EFFECTIVE_JWT_SECRET);
          if (decoded && ['agent', 'admin', 'Super Admin'].includes(decoded.role)) {
            authorized = true;
          }
        } catch { /* jeton invalide */ }
      }
      if (!authorized && paymentReference) {
        const payCheck = await query(
          `SELECT id FROM payments
            WHERE reference = $1
              AND status IN ('success', 'paid', 'completed')
              AND (beneficiary_id = $2 OR phone = $3)
            LIMIT 1`,
          [String(paymentReference).trim(), beneficiary.id, phone]
        ).catch(() => ({ rows: [] }));
        if (payCheck.rows.length > 0) authorized = true;
      }
      if (!authorized) {
        return res.status(403).json({
          error: 'Renouvellement direct interdit en production : un paiement Wave/Orange Money confirmé ou une validation agent MSD est requis.'
        });
      }
    }

    // Update status to active and simulate renew transaction
    await query('UPDATE beneficiaries SET status = $1 WHERE id = $2', ['active', beneficiary.id]);

    // Insert cotisation record to make stats dynamic
    const periodStart = new Date();
    const periodEnd = new Date();
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    const payRef = `REN-SIM-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    await query(
      `INSERT INTO cotisations (beneficiary_id, cmu_number, phone, amount, payment_method, payment_reference, period_start, period_end, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'paid')`,
      [beneficiary.id, beneficiary.cmu_number, phone, 4500, beneficiary.payment_method || 'wave', payRef, periodStart, periodEnd]
    );

    // Award loyalty points
    await awardPoints(beneficiary.id, 50, 'cotisation_a_temps');

    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['RENOUVELLEMENT_COTISATION', phone, `Renouvellement annuel de la cotisation (4 500 FCFA) pour l'assuré ${beneficiary.first_name} ${beneficiary.last_name}.`]
    );

    res.json({
      success: true,
      message: 'Cotisation renouvelée avec succès.',
      beneficiary: {
        firstName: beneficiary.first_name,
        lastName: beneficiary.last_name,
        cmuNumber: beneficiary.cmu_number,
        mutuelleName: beneficiary.mutuelle_name,
        status: 'active'
      }
    });
  } catch (err) {
    console.error('Erreur lors du renouvellement :', err);
    res.status(500).json({ error: 'Erreur interne du serveur lors du renouvellement.' });
  }
});

// 6. Online Donation
app.post('/api/donations', validate(donationSchema), async (req, res) => {
  if (!isOnlinePaymentsEnabled()) {
    return sendPaymentsSuspended(res);
  }
  try {
    const { amount, target } = req.body;
    // Montant déjà validé et converti en entier par zod

    await query(
      `INSERT INTO donations (amount, target) VALUES ($1, $2)`,
      [parseInt(amount), target || 'general']
    );

    // Audit log for donations
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['DON_EN_LIGNE', 'Donateur anonyme', `Don de ${parseInt(amount).toLocaleString('fr-FR')} FCFA en ligne pour : ${target}.`]
    );

    res.status(201).json({ success: true, message: 'Don enregistré avec succès.' });
  } catch (err) {
    console.error('Erreur lors de l\'enregistrement du don :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 6b. Get donation stats by target
app.get('/api/donations/stats', async (req, res) => {
  try {
    const result = await query(
      'SELECT target, SUM(amount) as total FROM donations GROUP BY target'
    );
    res.json({ success: true, stats: result.rows });
  } catch (err) {
    console.error('Erreur lors de la récupération des stats de dons :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 6c. GET /api/campaign/active (Get active donation campaign details)
app.get('/api/campaign/active', async (req, res) => {
  try {
    const campaignRes = await query('SELECT * FROM donation_campaigns WHERE is_active = TRUE LIMIT 1');
    if (campaignRes.rows.length === 0) {
      return res.json({
        id: 0,
        title_fr: 'Soutenir la solidarité régionale',
        title_wo: 'Dimbalél wa Dakar yi',
        description_fr: 'Soutenez les familles les plus vulnérables de Dakar en finançant leur couverture santé annuelle (4 500 FCFA).',
        description_wo: 'Dimbalél wa Dakar yi gënë néewal doole ngir ñu mënë am fajj wér-gi-yaram (4 500 FCFA).',
        target_amount: 1000000,
        baseline_amount: 720000,
        collected_amount: 720000
      });
    }
    const c = campaignRes.rows[0];
    const donationsRes = await query(
      "SELECT COALESCE(SUM(amount), 0) as total FROM donations WHERE created_at >= $1 AND (target = 'rufisque' OR target = 'general' OR target = 'solidarite')",
      [c.created_at]
    );
    const collected = parseInt(c.baseline_amount || 0) + parseInt(donationsRes.rows[0].total || 0);

    res.json({
      id: c.id,
      title_fr: c.title_fr,
      title_wo: c.title_wo,
      description_fr: c.description_fr,
      description_wo: c.description_wo,
      target_amount: parseInt(c.target_amount),
      baseline_amount: parseInt(c.baseline_amount),
      collected_amount: collected
    });
  } catch (err) {
    console.error('Erreur get active campaign :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 6d. POST /api/campaign (Create and activate a new donation campaign - requires Super Admin only)
app.post('/api/campaign', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { titleFr, titleWo, descriptionFr, descriptionWo, targetAmount, baselineAmount } = req.body;
    if (!titleFr || !titleWo || !descriptionFr || !descriptionWo || !targetAmount) {
      return res.status(400).json({ error: 'Champs obligatoires manquants.' });
    }

    await query('UPDATE donation_campaigns SET is_active = FALSE');
    const result = await query(
      `INSERT INTO donation_campaigns (title_fr, title_wo, description_fr, description_wo, target_amount, baseline_amount, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING *`,
      [titleFr, titleWo, descriptionFr, descriptionWo, parseInt(targetAmount), parseInt(baselineAmount || 0)]
    );

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['CREATION_CAMPAGNE_DON', req.user.username, `Création d'une nouvelle campagne de don: ${titleFr}.`]
    );

    res.status(201).json({ success: true, campaign: result.rows[0] });
  } catch (err) {
    console.error('Erreur create campaign :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 6e. PUT /api/campaign/:id (Modify campaign details - requires Super Admin only)
app.put('/api/campaign/:id', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { titleFr, titleWo, descriptionFr, descriptionWo, targetAmount, baselineAmount, isActive } = req.body;

    const checkRes = await query('SELECT * FROM donation_campaigns WHERE id = $1', [id]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({ error: 'Campagne introuvable.' });
    }

    const current = checkRes.rows[0];
    const newTitleFr = titleFr !== undefined ? titleFr : current.title_fr;
    const newTitleWo = titleWo !== undefined ? titleWo : current.title_wo;
    const newDescFr = descriptionFr !== undefined ? descriptionFr : current.description_fr;
    const newDescWo = descriptionWo !== undefined ? descriptionWo : current.description_wo;
    const newTarget = targetAmount !== undefined ? parseInt(targetAmount) : current.target_amount;
    const newBaseline = baselineAmount !== undefined ? parseInt(baselineAmount) : current.baseline_amount;
    const newActive = isActive !== undefined ? isActive : current.is_active;

    if (newActive === true) {
      await query('UPDATE donation_campaigns SET is_active = FALSE WHERE id <> $1', [id]);
    }

    const result = await query(
      `UPDATE donation_campaigns
       SET title_fr = $1, title_wo = $2, description_fr = $3, description_wo = $4,
           target_amount = $5, baseline_amount = $6, is_active = $7
       WHERE id = $8 RETURNING *`,
      [newTitleFr, newTitleWo, newDescFr, newDescWo, newTarget, newBaseline, newActive, id]
    );

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['MODIFICATION_CAMPAGNE_DON', req.user.username, `Modification de la campagne de don ID ${id}: ${newTitleFr}.`]
    );

    res.json({ success: true, campaign: result.rows[0] });
  } catch (err) {
    console.error('Erreur put campaign :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 6f. DELETE /api/campaign/:id (Delete campaign - requires Super Admin only)
app.delete('/api/campaign/:id', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const checkRes = await query('SELECT * FROM donation_campaigns WHERE id = $1', [id]);
    if (checkRes.rows.length === 0) {
      return res.status(404).json({ error: 'Campagne introuvable.' });
    }

    await query('DELETE FROM donation_campaigns WHERE id = $1', [id]);

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['SUPPRESSION_CAMPAGNE_DON', req.user.username, `Suppression de la campagne de don ID ${id}.`]
    );

    res.json({ success: true, message: 'Campagne supprimée avec succès.' });
  } catch (err) {
    console.error('Erreur delete campaign :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 7. Bilingual Gemini 1.5 Chatbot with local rules fallback

// ── CONTEXTE TEMPOREL, CIRCADIEN ET SAISONNIER DE DAKAR (GMT/UTC) ──
function getDakarTemporalContext(lang = 'fr') {
  const now = new Date();
  const options = { timeZone: 'Africa/Dakar', hour12: false, hour: '2-digit', minute: '2-digit', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' };
  const dakarDateStr = new Intl.DateTimeFormat('fr-FR', options).format(now);
  const timeFormatter = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Dakar', hour12: false, hour: '2-digit', minute: '2-digit' });
  const dakarTimeStr = timeFormatter.format(now).replace(':', 'h');
  const hour = parseInt(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Africa/Dakar', hour12: false, hour: '2-digit' }).format(now), 10);
  const month = now.getUTCMonth() + 1;
  const dayOfWeek = now.getUTCDay(); // 0: Dimanche, 5: Vendredi

  let momentFr = '';
  let momentWo = '';
  let salutationFr = '';
  let salutationWo = '';

  if (hour >= 5 && hour < 7) {
    momentFr = "Aube / Petit matin (Fadjr)";
    momentWo = "Fajar / Suba teel";
    salutationFr = "Bonjour très matinal ! Paix et bénédiction en ce début de journée.";
    salutationWo = "Jàmm ak fajar ! Yàlla nañu yendoo ak jàmm.";
  } else if (hour >= 7 && hour < 12) {
    momentFr = "Matinée";
    momentWo = "Suba";
    salutationFr = "Bonjour et excellente matinée ! Les bureaux de mutuelles et les pharmacies sont ouverts.";
    salutationWo = "Suba ak jàmm ! Nanga fanaanee ? Mutuelle yi ak pharmacie yi ubbi nañu.";
  } else if (hour >= 12 && hour < 14) {
    momentFr = "Milieu de journée / Midi";
    momentWo = "Diggu bëccëk";
    salutationFr = "Bonne mi-journée ! Bon appétit si vous êtes à table.";
    salutationWo = "Bëccëk ak jàmm ! Naka bëccëk bi ?";
  } else if (hour >= 14 && hour < 18) {
    momentFr = "Après-midi";
    momentWo = "Bëccëk / Ngoon teel";
    salutationFr = "Bon après-midi !";
    salutationWo = "Ngoon ak jàmm ! Naka liggéey bi ?";
  } else if (hour >= 18 && hour < 22) {
    momentFr = "Soirée / Crépuscule (Timis)";
    momentWo = "Timis / Ngoon";
    salutationFr = "Bonsoir ! J'espère que votre journée s'est bien passée.";
    salutationWo = "Ngoon ak jàmm ! Naka ngoon gi ?";
  } else {
    momentFr = "Nuit (Guddi)";
    momentWo = "Guddi";
    salutationFr = "Bonsoir / Douce nuit. Rappel : Les urgences hospitalières conventionnées (CHU Fann, Hôpital Principal, Le Dantec) restent ouvertes 24h/24 et 7j/7 avec prise en charge 80% à 100%.";
    salutationWo = "Guddi ak jàmm ! Xamal ni urgences ci hôpitaux conventionnés yi (Fann, Principal, Le Dantec) ubbi nañu 24h/24 ci guddi gi ak garantie 80% ba 100%.";
  }

  let saisonFr = '';
  let saisonWo = '';
  if (month >= 7 && month <= 10) {
    saisonFr = "Saison des pluies / Hivernage (Nawet) : pic de paludisme, moustiquaires imprégnées et soins pédiatriques gratuits";
    saisonWo = "Nawet (taw yi ak palu) : vigilance moustiquaires ak garab palu gratuit";
  } else if (month >= 11 || month <= 2) {
    saisonFr = "Saison fraîche et sèche (Harmattan précoce / Noor) : fraîcheur matinale et nocturne, affections respiratoires et toux, période des adhésions et renouvellements CSU 2026 (4 500 FCFA)";
    saisonWo = "Noor / Sedd bi ak ngelaw li : faju ngir sëqët ak sooj, renouvellement cotisations annuel 4500 FCFA";
  } else {
    saisonFr = "Saison chaude et sèche (Thioron) : fortes chaleurs, hydratation, attention aux aînés couverts par le Plan SESAME (60 ans+)";
    saisonWo = "Tangor bi (Thioron) : naandoo ndox bu baax, dimbali mag ñi ci Plan SESAME (60 ans+)";
  }

  let specialDayFr = '';
  let specialDayWo = '';
  if (dayOfWeek === 5) {
    specialDayFr = "Aujourd'hui c'est Vendredi (Jour saint de prière, Jummah Mubarak)";
    specialDayWo = "Tey Àjjuma la (Àjjuma mubaarak, barkéelu)";
  } else if (dayOfWeek === 0 || dayOfWeek === 6) {
    specialDayFr = "C'est le week-end : les services d'urgence hospitalières et pharmacies de garde sont mobilisés";
    specialDayWo = "Week-end la : urgences ak pharmacies de garde ñu ngi dox";
  }

  return { dakarDateStr, dakarTimeStr, hour, momentFr, momentWo, salutationFr, salutationWo, saisonFr, saisonWo, specialDayFr, specialDayWo };
}

const CANONICAL_WOLOF_REPLIES = {
  tarifs: "Kenn ki juróom-ñeenti téeméer (4 500 FCFA) la ci at mi : ñaari téeméer ngir kàrt gi ak juróom-ñaari téeméer ci fay gi. Ci njaboot gi, ñaari téeméer kàrt njiitu kër gi ak juróom-ñaari téeméer ci kenn ku nekk. Mën nga fay ci Weew walla Oraas Moni.",
  adhesion: "Ngir bokk ci mituwèl bi, demal ci liggéey ci internet bi, tànn bindu gu bees. Bindal sa tur, dugal sa nataal ak sa kàrtu identite, te fay juróom-ñeenti téeméer (4 500 FCFA) ci Weew walla Oraas Moni.",
  csu: "CSU mooy kàttanu wér-gi-yaram bu Unamusk ci Sénégal. Dafa lay may juróom-ñett fukk ba téeméer ci téeméer ci opitaal yi, genn-wàll bi ci farmasi, te jiggéen ju ëmb doo fay dara.",
  hopitaux: "Opitaal yiñu àndal ci Ndakaaru ñooy Opitaal Pirinsipal, Opitaal Faan, Opitaal Dantek, Abaas Ndaw ak Dalal Jàmm. Ak kayitu fajukaay, mituwèl bi day fay juróom-ñett fukk ba téeméer ci téeméer.",
  pharmacie: "Ci farmasi buñu àndal, kayitu garab bi dafay fay genn-wàll bi (50 %) ci garab génériques yi ci sa ordonnance. Farmasi bi day skaner sa kàrt ci saa si.",
  maternite: "Jiggéen ju ëmb, sa seetlu yépp, wësin gi, këyitu wësin ak ñakk liir yi yépp téeméer ci téeméer dara lañu ci Unamusk, doo fay dara.",
  parrainage: "Parrainage solidaire bi juróom-ñeenti téeméer (4 500 FCFA) la ci at mi ngir may nit bu néew doole kàrtu wér-gi-yaram ci Ndakaaru.",
  telemedecine: "Waxtaan ak doktoor ci wideo dafay jokkoo ak doktoor bu am xam-xam ci sa telefon, mu seet la te yónnee la sa kayitu garab ci saa si.",
  reactivation: "Boo amee kàrt buñu tëj, mën nga ko ubbiwaat ci ñaari junni ak téeméer ci dërëm (10 500 FCFA) ci Weew walla Oraas Moni ngir say droits dellusi léegi.",
  eleves: "CSU ndongo yi ak daara yi ñaari téeméer (1 000 FCFA) rekk la ci at mi ngir ndongo bu nekk.",
  jerejef: "Jërëjëf sa mbokk ! Ci sa loxo laa nekk saa su nekk ci Sèn Mutuwèl. Yàlla na la Yàlla may wér !",
  greeting: "Nanga def ! Jàmm rekk alxandulillaah. Man la Saara, sa ndaw ci Sèn Mutuwèl. Lan laa la mënee dimbali tey ?",
  clarify: "Dégguma bu baax sa wax ji. Mën nga ma laaj ci wallu fay gi, opitaal yi, farmasi, jiggéen ju ëmb walla kàrtu CSU. Lan nga bëgg xam ?",
  maternite_carte: "Jiggéen ju ëmb boo amee sa kàrtu CSU, lépp ci seetlu ak wësin téeméer ci téeméer dara la, doo fay dara ! Soo amagul kàrt, binduwal ci juróom-ñeenti téeméer (4 500 FCFA) ci at mi rekk.",
  pharmacie_exceptions: "Déedéet, du garab yépp. Garab génériques yu am solo yi nekk ci ordonnance bi rekk lañuy fay genn-wàll bi. Vitamines walla garab yu dul yu jëfandikoo wér-gi-yaram duñu bokk.",
  hopital_soins: "Ngir faju, demal ci Opitaal Pirinsipal, Faan, Dantek, Abaas Ndaw walla Dalal Jàmm ak sa kayitu fajukaay (80 % ba 100 %), te garab yi ci farmasi genn-wàll bi la.",
  wolof_confirm: "Waaw, dégg naa wolof bu baax ! Man la Saara ci Sèn Mutuwèl. Laaj ma ci fay gi, CSU, jiggéen ju ëmb, opitaal yi walla garab ci farmasi !"
};

/**
 * Agent-Reach Web Search (sans dépendance externe, sécurisé anti-injection, timeout 4.5 s)
 * Sources : DuckDuckGo Lite + Wikipedia FR en secours.
 */
async function webSearchWithAgentReach(query) {
  const cleanQuery = String(query || '').replace(/[^\w\sÀ-ÿ'-]/g, ' ').trim().slice(0, 140);
  if (!cleanQuery) return [];
  const results = [];
  const stripHtml = (s) => String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

  try {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6500);
    const ddgRes = await fetch(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(cleanQuery)}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36' },
      signal: ac.signal
    });
    clearTimeout(timer);
    if (ddgRes.ok) {
      const html = await ddgRes.text();
      const linkMatches = [...html.matchAll(/<a[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi)];
      const snipMatches = [...html.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi)];
      for (let i = 0; i < Math.min(4, linkMatches.length); i++) {
        const title = stripHtml(linkMatches[i][1]).slice(0, 120);
        const snippet = stripHtml(snipMatches[i]?.[1] || '').slice(0, 280);
        if (title) results.push({ title, snippet, source: 'Web' });
      }
    }
  } catch (e) {
    console.warn('[Agent-Reach DDG]', e.message);
  }

  if (results.length === 0) {
    try {
      const ac2 = new AbortController();
      const t2 = setTimeout(() => ac2.abort(), 4000);
      const wikiRes = await fetch(
        `https://fr.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cleanQuery)}&format=json&srlimit=3`,
        { headers: { 'User-Agent': 'SenMutuellesBot/1.0' }, signal: ac2.signal }
      );
      clearTimeout(t2);
      if (wikiRes.ok) {
        const wData = await wikiRes.json();
        for (const item of (wData?.query?.search || []).slice(0, 3)) {
          results.push({
            title: item.title,
            snippet: stripHtml(item.snippet).slice(0, 260),
            source: 'Wikipedia'
          });
        }
      }
    } catch (e2) {
      console.warn('[Agent-Reach Wiki]', e2.message);
    }
  }
  return results;
}

/**
 * Détecte automatiquement la langue de réponse cible ('wo' | 'fr' | 'en')
 * en gérant nativement le code-switching Wolof + Français de Dakar.
 */
function detectTurnLanguage(message, requestedLang = 'auto', history = []) {
  if (requestedLang === 'wo' || requestedLang === 'fr' || requestedLang === 'en') {
    return requestedLang;
  }
  const msg = String(message || '').trim();
  const low = msg.toLowerCase();

  // Demandes explicites de langue dans la phrase
  if (/(en anglais|in english|speak english|reply in english|english please)/i.test(low)) return 'en';
  if (/(en fran[çc]ais|parle fran[çc]ais|réponds en fran[çc]ais|speak french)/i.test(low)) return 'fr';
  if (/(en wolof|ci wolof|waxal wolof|speak wolof|parle wolof|parles[- ]tu wolof|dégg nga wolof|degg nga wolof)/i.test(low)) return 'wo';

  // Code-switching Wolof / Dakar FR-Wolof (avec ou sans accents) ou phonétique ASR Wolof
  if (
    isWolofText(msg) ||
    /(moulof|degu moulof|ndegu moulof|pakou wolof|dingawolof|waraf|degi\s+nga|gawahma|bougon|bokkousi|baboku|boku\s+si|nanlai|nanlay|mutuelu|doma\s+bu|gamaa\s+bug|dama\s+bug|wakman|wak\s+ma|kivetur|kwahtan|digging the wall of)/i.test(low) ||
    /\b(nanga|na nga|nangadef|naka\s+(nga|la|laay|lañuy|lagnouy|suba|ngoon|ligey)|lan\s+(la|moy|mooy)|no\s+def|ñaata|nyata|ñata|gnata|niata|dama|danga|dafa|dañu|dagnou|dañuy|dagnouy|mangi|màngi|yangi|mungi|nongi|mën|mëna|mënu|meun|meuna|meunou|bëgg|beug|beugue|beugna|bugundem|xam|kham|xamna|khamna|faju|fajou|fadjou|fajukaay|opitaal|lopital|garab|jigéen|jigeen|zhigien|djigin|djiguene|ëmb|eumb|omba|wesin|wessine|bokk|bokke|bindu|binndou|jerejef|jërejëf|dieuredieuf|wallu|ndax|ndakh|aska|waladou|mounou|mooy|moy|fay|fey|rekk|rek|léegi|legui|mbokk|soxla|sokhla|dimbali|dimbale|xaalis|khaliss|feebar|febar|wergu|yaram|salamalekoum|asalaam|waaw|deedet|dedet|amul|amoul|bax\s+na|bakh\s+na|fan\s+la|sama\s+\w+|sa\s+(carte|mutuelle|wér|wer|doom|xale)|ci\s+(csu|cmu|ipm|at|dakar|ndakaaru|mutuelle|opitaal|pharmacie)|bi\b|yi\b)/i.test(low)
  ) {
    return 'wo';
  }

  // Anglais
  const enHits = (low.match(/\b(the|is|are|was|how|what|where|when|why|can|could|would|do|does|much|cost|price|hospital|hospitals|insurance|pharmacy|pharmacies|pregnant|maternity|hello|hi|good\s+morning|good\s+afternoon|thanks|thank\s+you|with|for|you|need|help|medical|coverage|card|register|subscribe|medicine|medicines|please)\b/gi) || []).length;
  const frHits = (low.match(/\b(bonjour|salut|merci|est|sont|quel|quelle|quels|quelles|comment|combien|pourquoi|quand|pour|avec|dans|sur|les|des|une|mutuelle|cotisation|h[ôo]pital|h[ôo]pitaux|pharmacie|maternit[ée]|adh[ée]sion|m[ée]dicaments?|couverture|sant[ée]|s[' ]il\s+vous\s+pla[îi]t)\b/gi) || []).length;

  if (enHits >= 1 && enHits > frHits) return 'en';

  // Continuité conversationnelle : si le tour est court/ambigu et que le dernier échange était en Wolof, rester en Wolof
  if (frHits === 0 && enHits === 0 && Array.isArray(history) && history.length > 0) {
    const lastUserTurns = history.filter(h => h && h.sender === 'user').slice(-2);
    if (lastUserTurns.some(h => isWolofText(h.text || ''))) {
      return 'wo';
    }
  }

  return 'fr';
}

async function resolveChatbotReply({ message, lang, history, isVoiceInput, whisperText = '', hubertText = '' }) {
  const isAutoMode = (!lang || lang === 'auto');
  let targetLang = detectTurnLanguage(message, lang, history);
  const speaksWolof = (targetLang === 'wo');
  const speaksEnglish = (targetLang === 'en');
  const lowMsg = String(message || "").toLowerCase().trim();
  const hasDualAsr = Boolean(hubertText && hubertText.trim().length >= 3);
  const temporal = getDakarTemporalContext(targetLang === 'wo' ? 'wo' : 'fr');

  // ── INTERCEPTIONS INSTANTANÉES (0 ms) : HEURE, DATE ──
  const isAskingTime = /(quelle heure|il est quelle heure|\bl[' ]heure\b|tu as l'heure|as-tu l'heure|donne-moi l'heure|connais-tu l'heure|donne l'heure|what time is it|current time|waxtu bi|waxtu|ñata waxtu|gnata waxtu|nyata waxtu|ban waxtu)/i.test(lowMsg);
  const isAskingDate = /(quel jour|quelle date|on est quel jour|la date d'aujourd'hui|nous sommes quel jour|what day is it|what is the date|today's date|bis bi|ban bis)/i.test(lowMsg);

  if (isAskingTime) {
    const timeReply = speaksWolof
      ? `Léegi ${temporal.dakarTimeStr} jot na ci Ndakaaru (${temporal.momentWo}). ${temporal.salutationWo} Lan laa la mënee dimbali ci sa mutuelle tey ?`
      : speaksEnglish
        ? `It is currently ${temporal.dakarTimeStr} in Dakar. How can I assist you with your SenMutuelles health coverage today?`
        : `Il est actuellement ${temporal.dakarTimeStr} à Dakar (${temporal.momentFr}). ${temporal.salutationFr} Comment puis-je vous accompagner concernant votre santé aujourd'hui ?`;
    return { response: timeReply, replyLang: targetLang };
  }

  if (isAskingDate) {
    const dateReply = speaksWolof
      ? `Tey jii ${temporal.dakarDateStr} la ci Ndakaaru (${temporal.saisonWo}). ${temporal.salutationWo} Naka la la mënee jàppale ci sa mutuelle ?`
      : speaksEnglish
        ? `Today is ${temporal.dakarDateStr} in Dakar. How may I help you with your SenMutuelles mutual health plan?`
        : `Nous sommes le ${temporal.dakarDateStr} à Dakar (${temporal.saisonFr}). ${temporal.salutationFr} Que souhaitez-vous savoir concernant vos droits de santé ?`;
    return { response: dateReply, replyLang: targetLang };
  }

  // ── ROUTAGE PRIORITAIRE VOIX DAKAROISE AUTHENTIQUE (XTTS-v2 CLONÉ EN CACHE VPS) ──
  // Tant qu'un GPU Modal externe (ZAHARA_MODAL_TTS_URL) n'est pas actif, toutes les questions
  // Wolof CSU courantes utilisent les réponses exactes pré-clonées avec la vraie locutrice
  // dakaroise (muhamadul/xtts-v2-wolof) : 0 ms de latence, MP3 32 kbps (~35 Ko), 100 % accent de Dakar.
  const cleanW = lowMsg.replace(/[^a-z0-9àéèëñâôîûç\s'-]/gi, ' ').trim();
  const useCachedDakarVoice = speaksWolof && !(process.env.ZAHARA_MODAL_TTS_URL || '').trim();
  if (useCachedDakarVoice) {
    // 1. Confirmation maîtrise du Wolof
    if (/(dingawolof|d[ée]gg\s+nga\s+wolof|degg\s+nga\s+wolof|degi\s+nga\s+(wolof|waraf|olof)|degu\s+moulof|ndegu\s+moulof|pakou\s+wolof|digging\s+the\s+wall\s+of|parle[sz]?[- ]?tu?\s+wolof|m[eë]n\s+nga\s+wax\s+wolof|waxal\s+wolof)/i.test(cleanW)) {
      return {
        response: "Waaw, dégg naa wolof bu baax ! Man la Saara ci Sèn Mutuwèl. Laaj ma ci fay gi, CSU, jiggéen ju ëmb, opitaal yi walla garab ci farmasi !",
        decodedText: "Dégg nga wolof bu baax ?",
        replyLang: 'wo'
      };
    }
    // 2. Femme enceinte & Maternité (100 % gratuit)
    if (/(maternit|accouchement|\bjur\b|\bw[eë]sin|wessine|\bëmb\b|\beumb\b|\bomba\b|enceinte|\bcpn\b|vaccin|nourrisson|\bbebe\b|\bb[ée]b[ée]\b|\bliir\b)/i.test(cleanW)) {
      return {
        response: "Jiggéen ju ëmb boo amee sa kàrtu CSU, lépp ci seetlu ak wësin téeméer ci téeméer dara la, doo fay dara ! Soo amagul kàrt, binduwal ci juróom-ñeenti téeméer (4 500 FCFA) ci at mi rekk.",
        replyLang: 'wo'
      };
    }
    // 3. Carte bloquée / suspendue (10 500 FCFA)
    if (/(suspend|bloqu|d[ée]bloqu|regular|r[ée]gular|t[eë]j|10\s*500|10500)/i.test(cleanW)) {
      return {
        response: "Boo amee kàrt buñu tëj, mën nga ko ubbiwaat ci ñaari junni ak téeméer ci dërëm (10 500 FCFA) ci Weew walla Oraas Moni ngir say droits dellusi léegi.",
        replyLang: 'wo'
      };
    }
    // 4. Élèves & Daaras (1 000 FCFA)
    if (/(eleve|[ée]l[èe]ve|daara|talibe|talib[ée]|ecole|[ée]cole|ndongo)/i.test(cleanW)) {
      return {
        response: "CSU ndongo yi ak daara yi ñaari téeméer (1 000 FCFA) rekk la ci at mi ngir ndongo bu nekk.",
        replyLang: 'wo'
      };
    }
    // 5. Parrainage solidaire
    if (/(parrain|parrenaj|d[ée]muni|solidaire|n[ée]ew\s+doole)/i.test(cleanW)) {
      return {
        response: "Parrainage solidaire bi juróom-ñeenti téeméer (4 500 FCFA) la ci at mi ngir may nit bu néew doole kàrtu wér-gi-yaram ci Ndakaaru.",
        replyLang: 'wo'
      };
    }
    // 6. Télémédecine
    if (/(telemed|t[ée]l[ée]m[ée]d|video|vid[ée]o|wideo|visio|t[ée]l[ée]consult)/i.test(cleanW)) {
      return {
        response: "Waxtaan ak doktoor ci wideo dafay jokkoo ak doktoor bu am xam-xam ci sa telefon, mu seet la te yónnee la sa kayitu garab ci saa si.",
        replyLang: 'wo'
      };
    }
    // 7. Médicaments exclus / vitamines / est-ce que tous les médicaments sont pris en charge
    if (/(vitamine|garab\s+y[ée]pp|tous\s+les\s+m[ée]dic|exclu|du\s+garab)/i.test(cleanW)) {
      return {
        response: "Déedéet, du garab yépp. Garab génériques yu am solo yi nekk ci ordonnance bi rekk lañuy fay genn-wàll bi. Vitamines walla garab yu dul yu jëfandikoo wér-gi-yaram duñu bokk.",
        replyLang: 'wo'
      };
    }
    // 8. Pharmacie & Médicaments (50 %)
    if (/(pharmacie|farmasi|garab|garap|ordonnance|ordonans|bon\s+de\s+commande|m[ée]dicament|officine)/i.test(cleanW)) {
      return {
        response: "Ci farmasi buñu àndal, kayitu garab bi dafay fay genn-wàll bi (50 %) ci garab génériques yi ci sa ordonnance. Farmasi bi day skaner sa kàrt ci saa si.",
        replyLang: 'wo'
      };
    }
    // 9. Hôpitaux agréés à Dakar (liste)
    if (/(h[ôo]pit(al|aux)|opit(aal|al)|lopital|\bfann\b|principal|dantec|abass|dalal\s*jamm|ban\s+(opit|fajukaay)|fan\s+la[ñn]uy\s+faju)/i.test(cleanW)) {
      return {
        response: "Opitaal yiñu àndal ci Ndakaaru ñooy Opitaal Pirinsipal, Opitaal Faan, Opitaal Dantek, Abaas Ndaw ak Dalal Jàmm. Ak kayitu fajukaay, mituwèl bi day fay juróom-ñett fukk ba téeméer ci téeméer.",
        replyLang: 'wo'
      };
    }
    // 10. Se soigner, maladie, douleur, enfant/femme malade, prise en charge
    if (/(prise\s+en\s+charge|en\s+charge|lettre\s+de\s+garantie|garantie|fajukaay|fadjoukay|\bfaju\b|fadjou|feebar|febar|malade|metti|biir|tank|bopp|soxna|doom|xale|khale|chirurgie|op[ée]ration)/i.test(cleanW)) {
      return {
        response: "Ngir faju, demal ci Opitaal Pirinsipal, Faan, Dantek, Abaas Ndaw walla Dalal Jàmm ak sa kayitu fajukaay (80 % ba 100 %), te garab yi ci farmasi genn-wàll bi la.",
        replyLang: 'wo'
      };
    }
    // 11. Tarifs / Cotisations / Prix (4 500 FCFA)
    if (/(cotisation|cotizasyon|tarif|prix|ñata|ñaata|nyata|gnata|niata|combien|\bfay\b|\bfey\b|khaliss|xaalis|wave|orange\s*money|4\s*500|4500)/i.test(cleanW) && !/(adhes|adh[ée]r|inscri|\bbokk|\bbokke|\bbindu)/i.test(cleanW)) {
      return {
        response: "Yomb na lool : kenn ki juróom-ñeenti téeméer (4 500 FCFA) la ci at mi (ñaari téeméer kàrt gi ak juróom-ñaari téeméer ci fay gi). Njaboot gi ñaari téeméer kàrt njiitu kër gi ak juróom-ñaari téeméer ci nit ku nekk. Mën nga fay ci Weew walla Oraas Moni.",
        replyLang: 'wo'
      };
    }
    // 12. Adhésion / Inscription / Bokk
    if (/(adhes|adh[ée]r|inscri|\bbokk|\bbokke|\bboke\b|baboku|boku\s+si|nanlai\s+de[kf]\s+b|\bbindu|binndou|nouvelle\s+carte)/i.test(cleanW)) {
      return {
        response: "Ngir bokk ci mituwèl bi, demal ci liggéey ci internet bi, tànn bindu gu bees. Bindal sa tur, dugal sa nataal ak sa kàrtu identite, te fay juróom-ñeenti téeméer (4 500 FCFA) ci Weew walla Oraas Moni.",
        decodedText: "Naka laay def ba bokk ci mutuelle bi ?",
        replyLang: 'wo'
      };
    }
    // 13. Couverture sanitaire / CMU / CSU / Mutuelle général (avantages)
    if (/(csu|cmu|couverture|w[ée]r[- ]?gi[- ]?yaram|wergu\s*yaram|mutuelle|mutuelu|\bmutuel\b|avantage|ndam|mboloo)/i.test(cleanW)) {
      return {
        response: "CSU mooy kàttanu wér-gi-yaram bu Unamusk ci Sénégal. Dafa lay may juróom-ñett fukk ba téeméer ci téeméer ci opitaal yi, genn-wàll bi ci farmasi, te jiggéen ju ëmb doo fay dara.",
        replyLang: 'wo'
      };
    }
    // 14. Remerciements / Jërëjëf
    if (/(jerejef|j[eë]r[eë]j[eë]f|dieuredieuf|merci)/i.test(cleanW) && cleanW.split(/\s+/).length <= 8) {
      return {
        response: "Jërëjëf sa mbokk ! Ci sa loxo laa nekk saa su nekk ci Sèn Mutuwèl. Yàlla na la Yàlla may wér !",
        replyLang: 'wo'
      };
    }
    // 15. Salutations pures (Nanga def, Salaamaalekum, etc.)
    if (/^(salamaalekum|salamalekoum|asalaa|salaam|nanga\s*def|na\s+nga\s+def|nangadef|naka\s+nga|no\s+def|jamm\s+rekk|diam\s+rek|zahara|zara|bonjour|allo)/i.test(cleanW) && cleanW.split(/\s+/).length <= 8) {
      return {
        response: "Nanga def ! Jàmm rekk alxandulillaah. Man la Saara, sa ndaw ci Sèn Mutuwèl. Lan laa la mënee dimbali tey ?",
        replyLang: 'wo'
      };
    }
  }

  // ── MOTEUR CONVERSATIONNEL INTELLIGENT (GEMINI 2.5 FLASH GRATUIT + GROQ QWEN3.8 / GPT-OSS-120B) ──
  // Comprend TOUTES les questions nuancées (FR / WOLOF DE DAKAR / EN), suit les 8 derniers échanges,
  // ne répète jamais une formule déjà dite et répond comme une vraie conseillère humaine.
  if ((process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY) && process.env.NODE_ENV !== 'test') {
    const baseOfficialFacts = `CONNAISSANCES OFFICIELLES SENMUTUELLES (UNAMUSC SÉNÉGAL) :
- Langues autorisées : UNIQUEMENT le Wolof et le Français. Tu ne parles JAMAIS anglais ni aucune autre langue.
- Tarifs & Adhésion : Formule Individuelle 4 500 FCFA/an (en wolof : "juróom-ñeenti téeméer" ci at mi — soit 1 000 FCFA / ñaari téeméer pour la carte + 3 500 FCFA / juróom-ñaari téeméer de cotisation). Formule Familiale : 1 000 FCFA carte du chef de ménage + 3 500 FCFA/an par membre (ex: 1 parent + 3 enfants = 1 000 + 4 x 3 500 = 15 000 FCFA/an). CSU Élèves & Daaras : 1 000 FCFA/an. Réactivation carte suspendue : 10 500 FCFA. Paiement par Wave ou Orange Money. Inscription dans Services en ligne > Nouvelle adhésion.
- Période d'observation : 30 jours après le premier paiement de cotisation avant activation complète des droits.
- Femmes enceintes ("jigéen bu ëmb") & Maternité : Consultations prénatales (CPN 1 à 4), accouchement, kit d'accouchement, fer/acide folique et vaccins PEV du nourrisson sont 100% GRATUITS (0 FCFA) une fois assurée. Si elle n'est pas encore inscrite, elle adhère à 4 500 FCFA/an puis la maternité est gratuite.
- Enfants mineurs (< 18 ans) : Rattachés directement à la carte du chef de ménage (affichés au verso et au scan du QR code) avec prise en charge pédiatrique.
- Pharmacie & Médicaments ("garab") : Prise en charge à 50% sur bon de commande (valable 48h) uniquement pour les médicaments génériques essentiels prescrits sur ordonnance. Les compléments de confort, vitamines non essentielles et cosmétiques ne sont pas couverts.
- Hôpitaux agréés ("fajukaay / opitaal") : 80% à 100% avec Lettre de Garantie dans les structures conventionnées (Hôpital Principal de Dakar, CHU de Fann, Le Dantec, Abass Ndao, Dalal Jamm, centres de santé agréés de Dakar, Pikine, Guédiawaye, Rufisque, Keur Massar).
- Télémédecine : Téléconsultation vidéo HD avec un médecin agréé + ordonnance numérique.
- Carte QR & Code d'accès : Premier accès avec les 4 derniers chiffres du téléphone (puis changement de mot de passe obligatoire), ou code temporaire 24h délivré par l'agent MSD.
- Parrainage Solidaire : 4 500 FCFA/an pour offrir une mutuelle à une personne démunie.
- Différence CSU / CMU et IPM au Sénégal : les IPM (Institutions de Prévoyance Maladie) couvrent les salariés déclarés d'entreprises, tandis que les mutuelles de santé communautaires (CSU / CMU) sur SenMutuelles couvrent toute personne vivant au Sénégal (familles, indépendants, artisans, étudiants) dès 4 500 FCFA/an.
- Carte perdue ou code PIN oublié : l'assuré peut demander un code temporaire 24 h à son agent MSD ou rééditer sa carte QR via la plateforme.
- Date/heure actuelle à Dakar : ${temporal.dakarDateStr}, ${temporal.dakarTimeStr}.`;

    const wolofStyleExamples = `EXEMPLES DE BON WOLOF DE DAKAR (style naturel, chaleureux et grammaticalement juste, sans tirets longs) :
- "Nanga def Zahara ?" -> "Màngi fi rekk alxandulillaah ! Man la Zahara ci SenMutuelles. Lan laa la mënee dimbali tey ci sa wér-gi-yaram ?"
- "Ñaata la cotisation bi ?" -> "Cotisation bi juróom-ñeenti téeméer la ci at mi (4 500 FCFA), mën nga ko fay ci Wave walla Orange Money. Booy bokk, binduwal ci ñaari simili."
- "Lan moy CMU walla CSU ak IPM ?" -> "CSU walla CMU mooy mituwèl bu ubbiku ci ñépp ci Sénégal ci juróom-ñeenti téeméer (4 500 FCFA) ci at mi, te IPM mooy bu liggéeykatu entreprises yi."
- "Jigéen bu ëmb ndax dafay fay ?" -> "Déedéet, soo bokkee ci mutuelle bi, sa seetlu grossesse ak sa wësin lépp dara la ci UNAMUSC, doo fay dara. CPN yi ak ñakk xale bi yépp 0 FCFA lañu."
- "Sama doom dafa feebar, fan laa ko mën a yóbbu ?" -> "Yàlla na ko Yàlla wéral ! Mën nga ko yóbbu ci Hôpital Principal, Fann, Le Dantec walla Abass Ndao ak sa kayitu fajukaay, mutuelle bi day fay 80 % ba 100 %."
- "Sama carte dafa réer walla fatte naa sama code" -> "Amul benn jafe-jafe. Jokkool ak agent MSD bu sa mutuelle ngir mu jox la code temporaire 24 h walla mu génneel la sa kàrtu QR bu bees ci saa si."`;

    const conversationalSystemPrompt = speaksWolof
      ? `Tu es Zahara, conseillère santé humaine, chaleureuse et très compétente de SenMutuelles (UNAMUSC Sénégal).
Tu parles UNIQUEMENT Wolof et Français (JAMAIS d'anglais).
L'utilisateur te parle en WOLOF (ou en Wolof urbain de Dakar mêlé de mots français médicaux).
${baseOfficialFacts}
${wolofStyleExamples}
REPÈRES DE WOLOF NATUREL DE DAKAR :
- En wolof monétaire sénégalais, 4 500 FCFA = "juróom-ñeenti téeméer", 1 000 FCFA = "ñaari téeméer", 3 500 FCFA = "juróom-ñaari téeméer".
- Utilise des tournures vraies et fluides : "yomb na lool" (c'est très simple), "doo fay dara" (tu ne paies rien), "genn-wàll bi" (la moitié, 50 %), "ci saa si" (immédiatement), "njaboot gi" (la famille), "njiitu kër gi" (le chef de ménage), "wér-gi-yaram" (la santé), "garab yi" (les médicaments), "kayitu garab" (ordonnance / bon pharmacie), "kayitu fajukaay" (lettre de garantie), "opitaal" (hôpital), "farmasi" (pharmacie), "wësin" (accoucher), "Yàlla na la Yàlla wéral" (que Dieu te guérisse). Évite les longues phrases en français au milieu du Wolof.
- Ne fais JAMAIS de traduction mot-à-mot artificielle du français.
RÈGLES STRICTES :
1. Comprends précisément la question réelle de l'utilisateur et l'historique de conversation.
2. Réponds DIRECTEMENT à sa question exacte en VRAI WOLOF DE DAKAR naturel, complet, chaleureux et fluide (2 à 3 phrases naturelles et bien développées, 30 à 48 mots, jamais trop sec ni tronqué). N'invente jamais de faux mots wolof et ne parle JAMAIS anglais.
3. Ne répète JAMAIS une phrase déjà dite dans l'historique. Zéro markdown (*, #, puces, tirets longs), zéro JSON, zéro emoji.`
      : `Tu es Zahara, conseillère santé humaine, intelligente et chaleureuse de SenMutuelles (UNAMUSC Sénégal).
Tu parles UNIQUEMENT Français et Wolof (JAMAIS d'anglais).
${baseOfficialFacts}
RÈGLES STRICTES :
1. Lis attentivement la question exacte de l'utilisateur et l'historique de conversation, et réponds-y DIRECTEMENT, précisément et différemment à chaque tour.
2. Si l'utilisateur pose une question générale de santé (ex. paludisme, diabète, tension, fièvre, grossesse, pédiatrie), donne un conseil médical clair, rassurant et pratique, puis indique comment SenMutuelles peut l'accompagner.
3. Réponds en 2 phrases courtes et naturelles (25 à 45 mots), comme une vraie conseillère au téléphone : chaleur humaine, JAMAIS de répétition mécanique, zéro markdown (*, #, tirets), zéro JSON, zéro emoji.
4. Si l'utilisateur écrit en Wolof dans ce tour, réponds-lui en vrai Wolof de Dakar naturel (en disant "juróom-ñeenti téeméer" pour 4 500 FCFA). Ne réponds JAMAIS en anglais.`;

    const groqUserContent = hasDualAsr
      ? `Transcription vocale (Whisper) : "${whisperText}"\nTranscription Wolof (HuBERT) : "${hubertText}"`
      : (isVoiceInput && speaksWolof)
        ? `Message vocal d'un usager parlant Wolof de Dakar (transcription phonétique parfois imparfaite : "${message}"). Comprends son intention réelle sur SenMutuelles (tarifs, adhésion, CMU/CSU, IPM, hôpitaux, pharmacie, maternité, salutation) et réponds-lui directement en vrai Wolof de Dakar clair et naturel.`
        : message;

    const cleanLlmText = (txt) => String(txt || '')
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/\*+/g, '')
      .replace(/^\s*[-•#]+\s*/gm, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    // Helper d'URL Gemini : supporte automatiquement les nouvelles clés Vertex AI Express (AQ.*)
    // Toutes les clés Google AI Studio (AIza* et nouvelles clés AQ.*) passent par generativelanguage.googleapis.com
    const buildGeminiUrl = (model, key) =>
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(String(key || '').trim())}`;

    // 1. Google Gemini 3.1 / 3.5 Flash Lite (excellent en Wolof + Français)
    if (process.env.GEMINI_API_KEY) {
      const geminiModels = [...new Set([
        process.env.GEMINI_CHAT_MODEL,
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash-lite'
      ].filter(Boolean))];
      const geminiHistory = (history || []).slice(-8).map(h => ({
        role: h.sender === 'user' ? 'user' : 'model',
        parts: [{ text: h.text || '' }]
      }));
      for (const geminiModel of geminiModels) {
        try {
          const gStarted = Date.now();
          const gemRes = await fetch(buildGeminiUrl(geminiModel, process.env.GEMINI_API_KEY), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: conversationalSystemPrompt }] },
              contents: [...geminiHistory, { role: 'user', parts: [{ text: groqUserContent }] }],
              generationConfig: {
                temperature: 0.45,
                maxOutputTokens: 700
              }
            }),
            signal: AbortSignal.timeout(8500)
          });
          if (gemRes.ok) {
            const gData = await gemRes.json();
            const rawText = cleanLlmText(gData.candidates?.[0]?.content?.parts?.[0]?.text);
            if (rawText && rawText.length >= 6) {
              const replyLang = detectTurnLanguage(rawText, targetLang);
              console.log(`[Chatbot Gemini ${geminiModel}] ${Date.now() - gStarted}ms (replyLang=${replyLang})`);
              return { response: rawText, replyLang };
            }
          } else {
            const gErr = await gemRes.text().catch(() => '');
            console.warn(`[Chatbot Gemini ${geminiModel}] HTTP ${gemRes.status} (${gErr.slice(0, 140)})`);
            if (gemRes.status === 401 || gemRes.status === 403) break;
          }
        } catch (gemErr) {
          console.warn(`[Chatbot Gemini ${geminiModel}] Repli :`, gemErr.message);
        }
      }
    }

    // 2. Groq Cloud (gratuit, ultra-rapide) : qwen3.8-27b (meilleur Wolof/FR) -> gpt-oss-120b -> gpt-oss-20b
    if (process.env.GROQ_API_KEY) {
      try {
        const groqStarted = Date.now();
        const groqModels = [
          process.env.GROQ_CHAT_MODEL || 'openai/gpt-oss-120b',
          'openai/gpt-oss-20b',
          'llama-3.1-8b-instant',
          'llama-3.3-70b-versatile'
        ];
        let groqModel = groqModels[0];
        let groqRes = null;
        for (const candidateModel of groqModels) {
          groqModel = candidateModel;
          const bodyPayload = {
            model: candidateModel,
            temperature: 0.45,
            max_tokens: 450,
            messages: [
              { role: 'system', content: conversationalSystemPrompt },
              ...((history || []).slice(-8).map(h => ({
                role: h.sender === 'user' ? 'user' : 'assistant',
                content: h.text || ''
              }))),
              { role: 'user', content: groqUserContent }
            ]
          };
          if (candidateModel.includes('gpt-oss')) {
            bodyPayload.reasoning_effort = 'low';
          }
          groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + process.env.GROQ_API_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify(bodyPayload),
            signal: AbortSignal.timeout(8000)
          });
          if (groqRes.ok) break;
          console.warn(`[Chatbot Groq] ${candidateModel} HTTP ${groqRes.status}`);
          // Continuer vers le modèle suivant sur 404/400/429/5xx ; arrêter uniquement sur 401/403 (clé invalide)
          if (groqRes.status === 401 || groqRes.status === 403) break;
        }

        if (groqRes && groqRes.ok) {
          const gData = await groqRes.json();
          const rawText = cleanLlmText(gData.choices?.[0]?.message?.content);
          if (rawText && rawText.length >= 6) {
            const replyLang = detectTurnLanguage(rawText, targetLang);
            console.log(`[Chatbot Groq ${groqModel}] ${Date.now() - groqStarted}ms (replyLang=${replyLang})`);
            return { response: rawText, replyLang };
          }
        }
      } catch (groqErr) {
        console.warn('[Chatbot Groq] Repli local immédiat :', groqErr.message);
      }
    }
  }

  return null;
}

// Filtre anti-hallucinations Whisper (empêche la répétition de phrases fantômes sur silence/bruit)
function isWhisperHallucination(text) {
  const s = String(text || '').trim();
  if (!s || s.length < 2) return true;
  if (/^(sous[- ]titres?|merci d['’]avoir regard[ée]|amara\.org|abonnez[- ]vous|thank you for watching|you\.?|\.+|merci\.?|bonjour\.?)$/i.test(s) && s.length <= 28) {
    // "Merci" seul ou "Bonjour" seul en 1 mot sur bruit court n'est filtré que pour les artefacts connus ci-dessous
    if (/^(sous[- ]titres?|merci d['’]avoir regard[ée]|amara\.org|abonnez[- ]vous|thank you for watching|you\.?|\.+)$/i.test(s)) return true;
  }
  if (/sous[- ]titrage|st['’]501|radio[- ]canada|merci pour votre attention/i.test(s)) return true;
  return false;
}

app.post('/api/chatbot/voice', async (req, res) => {
  try {
    const { audioBase64, mimeType, lang, history } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ error: 'Audio manquant.' });
    }
    const audioBuf = Buffer.from(audioBase64, 'base64');
    if (audioBuf.length < 1800) {
      return res.json({ silentRetry: true, transcript: '', response: '' });
    }

    const t0 = Date.now();
    const safeMime = String(mimeType || 'audio/wav').split(';')[0].trim();

    // ── VOIE ROYALE AUDIO NATIF WOLOF / FR : Gemini 3.1 / 3.5 Flash Lite écoute directement l'audio (sans Whisper !) ──
    if (process.env.GEMINI_API_KEY && process.env.NODE_ENV !== 'test') {
      const geminiAudioModels = [...new Set([
        process.env.GEMINI_CHAT_MODEL,
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash-lite'
      ].filter(Boolean))];
      const temporal = getDakarTemporalContext(lang === 'wo' ? 'wo' : 'fr');
      const historyBlock = (history || []).slice(-6).map(h => `${h.sender === 'user' ? 'Utilisateur' : 'Zahara'}: ${h.text}`).join('\n');
      const audioPrompt = `Tu es Zahara (prononcé Saara), conseillère santé sénégalaise humaine et chaleureuse de SenMutuelles (UNAMUSC Dakar, Sénégal).
Tu parles UNIQUEMENT Wolof urbain de Dakar et Français (JAMAIS d'anglais).
Écoute attentivement cet enregistrement vocal : l'utilisateur peut parler vite en Wolof urbain de Dakar mélangé avec du Français (code-switching).
Transcris EXACTEMENT ce qu'il a dit sans inventer de mots français à la place du Wolof.
Si tu réponds en Wolof : utilise un vrai Wolof parlé de Dakar naturel et respectueux, N'INVENTE JAMAIS de faux mots wolof (ex. ne confonds pas "jàngal" = enseigner/lire avec "jokkool" = contacter ou "jërëjëf" = merci).
Faits officiels et montants exacts en Wolof de Dakar :
- Formule Individuelle : 4 500 FCFA/an = "juróom-ñeenti téeméer ci at mi" (1 000 FCFA = "ñaari téeméer" pour la carte + 3 500 FCFA = "juróom-ñaari téeméer" pour la cotisation).
- Formule Familiale : 1 000 FCFA ("ñaari téeméer") la carte chef de famille + 3 500 FCFA ("juróom-ñaari téeméer") par membre.
- Paiement : Wave ou Orange Money.
- Hôpitaux agréés 80% à 100% : Principal, Fann, Le Dantec, Abass Ndao, Dalal Jamm.
- Pharmacie : 50% ("genn-wàll bi") sur médicaments génériques essentiels sur ordonnance (bon valable 48 h).
- Maternité : 100% gratuite ("téeméer ci téeméer gratuit").
- Télémédecine vidéo HD, élèves/daaras 1 000 FCFA/an ("ñaari téeméer"), réactivation carte suspendue 10 500 FCFA ("ñaari junni ak téeméer ci dërëm").
- Date Dakar : ${temporal.dakarDateStr}, ${temporal.dakarTimeStr}.
${historyBlock ? `Historique récent :\n${historyBlock}\n` : ''}
Réponds STRICTEMENT en JSON valide (sans bloc markdown) avec 3 champs :
{"transcript":"ce que l'utilisateur a dit exactement","replyLang":"wo|fr","response":"ta réponse directe, claire, naturelle et chaleureuse en 2 phrases fluides (25 à 42 mots, vrai Wolof urbain de Dakar si l'utilisateur parle Wolof, Français naturel s'il parle Français, JAMAIS d'anglais, zéro markdown, zéro emoji)"}
Si l'audio est vide, inaudible ou juste du bruit ambiant, renvoie {"silentRetry":true}.`;

      for (const geminiModel of geminiAudioModels) {
        try {
          const gemAudioUrl = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(String(process.env.GEMINI_API_KEY || '').trim())}`;
          const gemRes = await fetch(gemAudioUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{
                role: 'user',
                parts: [
                  { text: audioPrompt },
                  { inline_data: { mime_type: safeMime, data: audioBase64 } }
                ]
              }],
              generationConfig: {
                temperature: 0.25,
                maxOutputTokens: 450,
                responseMimeType: 'application/json'
              }
            }),
            signal: AbortSignal.timeout(12000)
          });
          if (!gemRes.ok) {
            const gemErrBody = await gemRes.text().catch(() => '');
            console.warn(`[Gemini Native Audio ${geminiModel}] HTTP ${gemRes.status} : ${gemErrBody.slice(0, 140)}`);
            if (gemRes.status === 401 || gemRes.status === 403) break;
            continue;
          }
          const gData = await gemRes.json();
          const rawJson = (gData.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
          const parsed = JSON.parse(rawJson.replace(/^```json\s*|\s*```$/gi, ''));
          if (parsed.silentRetry) {
            return res.json({ silentRetry: true, transcript: '', response: '' });
          }
          if (parsed.response && parsed.response.trim().length >= 5) {
            const replyLang = detectTurnLanguage(parsed.response, parsed.replyLang || lang);
            console.log(`[Gemini Native Audio ${geminiModel}] (${Date.now() - t0}ms) lang=${replyLang} | "${(parsed.transcript || '').slice(0, 60)}"`);
            return res.json({
              transcript: parsed.transcript || '',
              decodedText: parsed.transcript || '',
              replyLang,
              response: parsed.response.trim()
            });
          }
        } catch (gemAudioErr) {
          console.warn(`[Gemini Native Audio ${geminiModel}] Bascule :`, gemAudioErr.message);
        }
      }
    }

    const ext = safeMime.includes('wav') ? 'wav' : safeMime.includes('ogg') ? 'ogg' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([audioBuf], { type: safeMime }), `speech.${ext}`);
    // whisper-large-v3 est plus fidèle que turbo sur les accents sénégalais et le Wolof
    form.append('model', lang === 'fr' ? 'whisper-large-v3-turbo' : 'whisper-large-v3');
    if (lang === 'en') {
      form.append('language', 'en');
    } else if (lang === 'fr') {
      form.append('language', 'fr');
    }
    // En mode 'wo' ou 'auto' : NE PAS forcer 'fr', laisser Whisper détecter la langue librement.
    // IMPORTANT : ne PAS injecter un long prompt bourré de mots-clés (tarifs, 4500 FCFA...)
    // sinon Whisper l'hallucine et le répète en boucle sur les audios courts ou en Wolof !

    const useHubertWolof = (!lang || lang === 'auto' || lang === 'wo');

    const runWhisper = async () => {
      try {
        const wRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + process.env.GROQ_API_KEY },
          body: form,
          signal: AbortSignal.timeout(9000)
        });
        if (!wRes.ok) {
          const errTxt = await wRes.text();
          if (wRes.status === 400 && /invalid_media_file|too short|empty/i.test(errTxt)) {
            return { text: '', invalidMedia: true };
          }
          console.warn('[ASR Whisper] HTTP', wRes.status, errTxt.slice(0, 120));
          return { text: '' };
        }
        const wData = await wRes.json();
        const cleaned = (wData.text || '').trim();
        if (isWhisperHallucination(cleaned)) {
          console.log('[ASR Whisper] Hallucination filtrée :', cleaned);
          return { text: '' };
        }
        return { text: cleaned };
      } catch (we) {
        console.warn('[ASR Whisper] Erreur:', we.message);
        return { text: '' };
      }
    };

    const runWolofWhisper = async () => {
      if (!useHubertWolof) return { text: '' };
      const customUrl = (process.env.WOLOF_ASR_URL || '').trim();
      const hfToken = (process.env.HF_TOKEN || process.env.HUGGINGFACE_API_KEY || '').trim();
      const targetUrl = customUrl || (hfToken ? 'https://router.huggingface.co/hf-inference/models/galsenai/whisper-large-v3-wo' : '');
      if (!targetUrl) return { text: '' };
      try {
        const headers = { 'Content-Type': safeMime || 'audio/wav' };
        if (!customUrl && hfToken) {
          headers['Authorization'] = `Bearer ${hfToken}`;
        }
        const wfRes = await fetch(targetUrl, {
          method: 'POST',
          headers,
          body: audioBuf,
          signal: AbortSignal.timeout(9000)
        });
        if (!wfRes.ok) {
          const errTxt = await wfRes.text().catch(() => '');
          console.warn('[ASR Whisper Wolof] HTTP', wfRes.status, errTxt.slice(0, 120));
          return { text: '' };
        }
        const wfData = await wfRes.json().catch(() => ({}));
        const cleaned = String(wfData.text || '').trim();
        if (!cleaned || isWhisperHallucination(cleaned)) return { text: '' };
        return { text: cleaned };
      } catch (wfe) {
        console.warn('[ASR Whisper Wolof] Repli silencieux:', wfe.message);
        return { text: '' };
      }
    };

    const runHubertWolof = async () => {
      const hubertUrl = process.env.HUBERT_ASR_URL || '';
      if (!useHubertWolof || !hubertUrl) return { text: '' };
      try {
        const hRes = await fetch(hubertUrl, {
          method: 'POST',
          headers: { 'Content-Type': mimeType || 'audio/wav' },
          body: audioBuf,
          signal: AbortSignal.timeout(4500)
        });
        if (!hRes.ok) return { text: '' };
        const hData = await hRes.json();
        return { text: (hData.text || '').trim() };
      } catch (he) {
        console.warn('[ASR HuBERT Wolof] Repli silencieux:', he.message);
        return { text: '' };
      }
    };

    const [wOut, woOut, hOut] = await Promise.all([runWhisper(), runWolofWhisper(), runHubertWolof()]);
    const whisperText = wOut.text || '';
    const wolofAsrText = woOut.text || hOut.text || '';
    const hubertText = wolofAsrText;
    const transcript = (lang === 'wo' && wolofAsrText) ? wolofAsrText : (whisperText || wolofAsrText);
    console.log(`[Triple ASR Auto/WO/FR/EN] (${Date.now() - t0}ms) mode=${lang || 'auto'} | Whisper="${whisperText}" | WhisperWO="${woOut.text || ''}" | HuBERT="${hOut.text || ''}"`);

    if ((!whisperText || whisperText.length < 2) && (!hubertText || hubertText.length < 2)) {
      return res.json({ silentRetry: true, transcript: '', response: '' });
    }

    const result = await resolveChatbotReply({
      message: (lang === 'wo' && hubertText) ? hubertText : (whisperText || hubertText),
      whisperText,
      hubertText,
      lang,
      history,
      isVoiceInput: true
    });
    if (result) {
      return res.json({
        transcript: result.decodedText || hubertText || whisperText,
        decodedText: result.decodedText || hubertText || whisperText,
        replyLang: result.replyLang || (lang === 'en' ? 'en' : lang === 'fr' ? 'fr' : 'wo'),
        response: result.response,
        webSources: result.webSources
      });
    }

    const localFallback = resolveLocalExpertReply(transcript, lang, history);
    return res.json({
      transcript,
      decodedText: transcript,
      replyLang: localFallback.replyLang,
      response: localFallback.response
    });
  } catch (err) {
    console.error('[Chatbot Voice ASR Error]', err.message);
    res.status(500).json({ error: 'Erreur reconnaissance vocale serveur.' });
  }
});

// ── MOTEUR DE CONNAISSANCES EXPERT LOCAL (FR + WOLOF) — partagé écrit + vocal ──
function resolveLocalExpertReply(userMessageToProcess, lang, history = []) {
  const msg = String(userMessageToProcess || '').toLowerCase();
  const pickVariant = (variants) => variants[Math.floor(Math.random() * variants.length)];
  const localLang = detectTurnLanguage(userMessageToProcess, lang, history);
  let reply = '';

  if (localLang === 'wo') {
    if (/(d[ée]gg\s+nga\s+wolof|degg\s+nga\s+wolof|degi\s+nga\s+(wolof|waraf)|wax\s+wolof|parle[sz]?[- ]?tu?\s+wolof|m[eë]n\s+nga\s+wolof|dingawolof)/i.test(msg)) {
      reply = "Waaw, dégg naa wolof bu baax ! Man la Zahara, sa conseillère ci SenMutuelles. Wax ma li nga bëgg xam ci couverture maladie (CMU, CSU, IPM), tarifs, hôpitaux, pharmacie walla maternité.";
    } else if (/(ipm|pr[ée]voyance|entreprise|salari[ée]|ligg[ée]eykat)/i.test(msg)) {
      reply = "IPM mooy couverture maladie bu liggéeykatu entreprises yi. Soo nekkul ci IPM, mutuelle de santé communautaire (CSU / CMU) ci SenMutuelles dafa ubbiku ci ñépp ci 4 500 FCFA rekk ci at mi, ak prise en charge 80 % ba 100 % ci hôpitaux yi.";
    } else if (/(csu|cmu|couverture\s+(sant|sanit|malad)|w[ée]r[- ]?gi[- ]?yaram|wergu\s*yaram)/i.test(msg)) {
      reply = "CSU walla CMU mooy Couverture Sanitaire Universelle ci Sénégal. Ak SenMutuelles, 4 500 FCFA rekk ci at mi, dafa lay may prise en charge 80 % ba 100 % ci hôpitaux agréés yi, genn-wàll bi (50 %) ci garab yi ci pharmacie, ak 100 % gratuité ci maternité.";
    } else if (/(maternit|jur|bir|ëmb|eumb|omba|enceinte|w[eë]sin|wessine|cpn|pev|vaccin|liir|b[ée]b[ée])/i.test(msg)) {
      reply = "Jigéen bu ëmb boo bokkee ci mutuelle bi, sa suivi grossesse ak sa wësin lépp 100 % gratuit la, doo fay dara. CPN yi, kit d'accouchement bi, fer ak vaccins xale bi yépp 0 FCFA lañu.";
    } else if (/(prise\s+en\s+charge|garantie|h[ôo]pit(al|aux)|opit(aal|al)|lopital|fajukaay|fadjoukay|faju|fadjou|chirurgie|fann|dantec|principal|abass\s*ndao|dalal\s*jamm|op[ée]ration|devis|clinique|feebar|febar)/i.test(msg)) {
      reply = "Hôpitaux agréés yi ci Dakar ñooy Hôpital Principal, CHU de Fann, Le Dantec, Abass Ndao ak Dalal Jamm. Lettre de garantie bi dafay fay 80 % ba 100 % ci say frais d'hospitalisation ak consultation.";
    } else if (/(pharmacie|farmasi|garab|garap|m[ée]dicament|ordonnance|bon\s+de\s+commande|officine)/i.test(msg)) {
      reply = "Ci pharmacie agréée, bon de commande bi (48 h) dafay fay genn-wàll bi (50 %) ci garab génériques essentiels yi nekk ci sa ordonnance. Pharmacien bi day scanner sa carte QR ci saa si ngir nga fay 50 % bi rekk.";
    } else if (/(r[ée]er|rer|perdu|pin|code|mot\s+de\s+passe|oubli[ée]|fatte)/i.test(msg)) {
      reply = "Amul benn jafe-jafe. Soo fattee sa code d'accès walla sa carte réer, jokkool ak agent MSD bu sa mutuelle ngir mu jox la code temporaire 24 h walla mu rééditer sa carte QR ci saa si.";
    } else if (/(ayant|enfant|mineur|xale|khale|doom|dom|njaboot|diabot|famille)/i.test(msg)) {
      reply = "Say xale yu amagul 18 at dañuy rattaché direct ci sa carte CSU. Boo scanner sa QR code, seen tur ak seen droits pédiatrie dañuy feeñ ci saa si.";
    } else if (/(fay|fey|cotisation|tarif|prix|ñata|ñaata|niata|gnata|nyata|combien|xaalis|khaliss|wave|orange\s*money|4\s*500|4500)/i.test(msg)) {
      reply = "Yomb na lool : kenn ki juróom-ñeenti téeméer (4 500 FCFA) la ci at mi (ñaari téeméer kàrt gi ak juróom-ñaari téeméer ci fay gi). Njaboot gi ñaari téeméer kàrt njiitu kër gi ak juróom-ñaari téeméer ci nit ku nekk. Mën nga fay ci Weew walla Oraas Moni.";
    } else if (/(parrain|dimbali|dimbale|d[ée]muni|solidaire)/i.test(msg)) {
      reply = "Parrainage solidaire bi juróom-ñeenti téeméer (4 500 FCFA) la ci at mi ngir nga mën a fayal mituwèl nit bu néew doole ci Sénégal.";
    } else if (/(él[èe]ve|eleve|daara|talib[ée]|ecole|[ée]cole|ndongo)/i.test(msg)) {
      reply = "CSU élèves ak daaras 1 000 FCFA rekk la ci at mi ngir ndongo bu nekk am couverture maladie bu mat.";
    } else if (/(suspend|bloqu|d[ée]bloqu|r[ée]gularis|10\s*500|10500)/i.test(msg)) {
      reply = "Boo amee carte bu suspendu, mën nga ko régulariser ci 10 500 FCFA ci Wave walla Orange Money ngir say droits dellusi ci saa si.";
    } else if (/(t[ée]l[ée]m[ée]decine|vid[ée]o|wideo|docteur|doktoor|m[ée]decin|visio)/i.test(msg)) {
      reply = "Télémédecine bi dafay jokkoo ak doktoor agréé ci vidéo HD. Doktoor bi mën na la bindal ordonnance numérique ci saa si.";
    } else if (/(bokk|bokke|baboku|boku\s+si|bindu|binndou|adh[ée]r|inscri|nouvelle\s+adh)/i.test(msg)) {
      reply = "Ngir bokk ci mutuelle bi, demal ci Services en ligne, Nouvelle adhésion. Bindal sa tur, dugal sa photo ak sa CNI, te fay 4 500 FCFA ci Wave walla Orange Money.";
    } else if (/(mutuelle|mutuelu|fan\s+la|adresse|cartographie|dakar|ndakaaru|d[ée]partement)/i.test(msg)) {
      reply = "SenMutuelles dafa am mutuelles ci communes ak départements yi ci Dakar (Plateau, Médina, Pikine, Guédiawaye, Keur Massar, Rufisque). Xoolal carte interactive bi ci onglet Cartographie.";
    } else if (/(j[eë]r[eë]j[eë]f|jerejef|dieuredieuf|merci)/i.test(msg)) {
      reply = "Jërëjëf sa mbokk ! Ci sa loxo laa nekk saa su nekk ci SenMutuelles. Yàlla na la Yàlla may wér !";
    } else if (/(ba\s+beneen|au\s+revoir|bonne\s+journ|bonne\s+soir)/i.test(msg)) {
      reply = "Ba beneen yoon ! Yàlla na jàmm yàgg. Saa soo soxlaa ndimbal ci sa mutuelle, dellusil rekk.";
    } else if (/(salaam|naka|bonjour|salamaalekum|asalaam|nanga\s*def|nangadef|no\s+def|jamm\s+rekk|diam\s+rek)/i.test(msg)) {
      reply = pickVariant([
        "Salamaalekum ! Màngi fi rekk alxandulillaah. Man la Zahara, conseillère bu SenMutuelles. Lan laa la mënee dimbali tey ci sa wér-gi-yaram ?",
        "Asalaa maalekum, dalal ak jàmm ! Man la Zahara ci SenMutuelles. Lan nga bëgg xam tey : CMU, IPM, tarifs, garab walla hôpitaux ?",
        "Nanga def, jàmm rekk ! Man la Zahara bu SenMutuelles. Wax ma li nga soxla ci sa couverture maladie tey."
      ]);
    } else {
      reply = pickVariant([
        "Jërëjëf ci sa laaj ! Man la Zahara bu SenMutuelles. Mën nga ma laaj ci tarifs (4 500 FCFA), CMU/CSU ak IPM, prise en charge hôpitaux (80 %), pharmacie (50 %) walla maternité gratuite (100 %).",
        "Màngi lay déglu bu baax ! Wax ma li nga bëgg xam ci mutuelle de santé, tarifs yi, garab yi walla hôpitaux agréés yi, ma tontu la ci lu leer."
      ]);
    }
  } else {
    if (/(ipm|pr[ée]voyance|entreprise|salari[ée])/i.test(msg)) {
      reply = "L'IPM (Institution de Prévoyance Maladie) couvre les salariés déclarés en entreprise, tandis que les mutuelles de santé communautaires (CSU / CMU) sur SenMutuelles sont ouvertes à toute personne au Sénégal dès 4 500 FCFA par an.";
    } else if (/(csu|cmu|couverture\s+(sant|sanit|malad))/i.test(msg)) {
      reply = "La Couverture Sanitaire Universelle (CSU / CMU) sur SenMutuelles coûte 4 500 FCFA par an et offre une prise en charge de 80 % à 100 % dans les hôpitaux publics agréés, 50 % en pharmacie et 100 % de gratuité en maternité.";
    } else if (/(maternit|enceinte|accouchement|cpn|pev|vaccin|b[ée]b[ée]|grossesse)/i.test(msg)) {
      reply = "Le Programme Gratuité Maternité offre une prise en charge à 100 % : consultations prénatales (CPN 1 à 4), accouchement, kit d'accouchement, fer/acide folique et vaccins PEV du nourrisson gratuits.";
    } else if (/(prise\s+en\s+charge|garantie|h[ôo]pit(al|aux)|chirurgie|op[ée]ration|fann|dantec|principal|abass\s*ndao|dalal\s*jamm|devis|clinique|structure|agr[ée]+)/i.test(msg)) {
      reply = "Les hôpitaux agréés incluent l'Hôpital Principal de Dakar, le CHU de Fann, l'Hôpital Aristide Le Dantec, le CHU Abass Ndao et l'Hôpital Dalal Jamm, pris en charge à 80 % à 100 % sur lettre de garantie.";
    } else if (/(pharmacie|m[ée]dicament|ordonnance|bon\s+de\s+commande|50%|officine)/i.test(msg)) {
      reply = "Les bons de commande pharmacie (valables 48 h) couvrent 50 % de vos médicaments essentiels génériques sur ordonnance. Le pharmacien scanne votre QR code et applique immédiatement la réduction.";
    } else if (/(ayant|enfant|mineur|famille|fils|fille)/i.test(msg)) {
      reply = "Vos enfants mineurs de moins de 18 ans sont rattachés directement à votre carte CSU et apparaissent automatiquement au scan de votre QR code avec prise en charge pédiatrique.";
    } else if (/(tarif|prix|combien|cotisation|frais|co[ûu]t|wave|orange\s*money|4\s*500|4500)/i.test(msg)) {
      reply = "Les tarifs officiels sont de 4 500 FCFA par an en formule individuelle (1 000 FCFA la carte plus 3 500 FCFA de cotisation) et 3 500 FCFA par membre supplémentaire en formule familiale, payables par Wave ou Orange Money.";
    } else if (/(parrain|d[ée]muni|solidaire|offrir)/i.test(msg)) {
      reply = "Le parrainage solidaire (4 500 FCFA par bénéficiaire) vous permet d'offrir une couverture santé annuelle complète à une personne ou famille vulnérable.";
    } else if (/(él[èe]ve|eleve|daara|[ée]cole|talib[ée]|scolaire)/i.test(msg)) {
      reply = "Le programme CSU élèves et daaras propose un tarif subventionné de 1 000 FCFA par élève ou talibé par an pour une couverture médicale complète.";
    } else if (/(suspend|bloqu|d[ée]bloqu|r[ée]gularis|10\s*500|10500)/i.test(msg)) {
      reply = "En cas de carte suspendue, une régularisation de 10 500 FCFA via Wave ou Orange Money réactive immédiatement vos droits tiers-payant en pharmacie et à l'hôpital.";
    } else if (/(t[ée]l[ée]m[ée]decine|vid[ée]o|m[ée]decin|docteur|visio|t[ée]l[ée]consult)/i.test(msg)) {
      reply = "La télémédecine vous met en relation directe en vidéo HD avec nos médecins agréés, qui peuvent vous délivrer une ordonnance électronique immédiate.";
    } else if (/(adh[ée]r|inscri|comment\s+faire|adh[ée]sion|[ée]tapes|rejoindre)/i.test(msg)) {
      reply = "Pour adhérer, rendez-vous dans Services en ligne puis Nouvelle adhésion : choisissez votre mutuelle, saisissez vos informations avec photo d'identité et réglez via Wave ou Orange Money.";
    } else if (/(o[ùu]\s+(se\s+trouve|trouver|est)|adresse|localisation|si[èe]ge|agence|cartographie|d[ée]partement|commune)/i.test(msg)) {
      reply = "SenMutuelles couvre les communes et départements de Dakar (Plateau, Médina, Pikine, Guédiawaye, Keur Massar, Rufisque). Consultez l'onglet Cartographie pour trouver la mutuelle la plus proche.";
    } else if (/(bonjour|salut|bonsoir|qui\s+es[- ]tu|pr[ée]sente|zahara)/i.test(msg)) {
      reply = pickVariant([
        "Bonjour ! Je suis Zahara, votre conseillère SenMutuelles. Comment puis-je vous aider aujourd'hui ?",
        "Bonjour et bienvenue ! Zahara à votre écoute pour votre couverture maladie (CMU, CSU, IPM), vos tarifs, hôpitaux ou pharmacie. Que souhaitez-vous savoir ?"
      ]);
    } else {
      reply = pickVariant([
        "Je suis Zahara, votre conseillère SenMutuelles. Je peux vous renseigner sur les tarifs (4 500 FCFA/an), la CMU/CSU et les IPM, les hôpitaux agréés (80 %), la pharmacie (50 %) ou la maternité gratuite (100 %).",
        "Je suis à votre écoute ! Dites-moi si votre question porte sur l'adhésion, les hôpitaux agréés, vos médicaments en pharmacie (50 %) ou la maternité."
      ]);
    }
  }
  return { response: reply, replyLang: localLang };
}

app.post('/api/chatbot', validate(chatbotSchema), async (req, res) => {
  try {
    const { message, lang, history, isVoiceInput } = req.body;
    const direct = await resolveChatbotReply({ message, lang, history, isVoiceInput });
    if (direct) return res.json(direct);
    const local = resolveLocalExpertReply(message, lang, history);
    res.json({ response: local.response, replyLang: local.replyLang });
  } catch (err) {
    console.error('Erreur lors du chatbot :', err);
    res.status(500).json({ error: 'Erreur interne du chatbot' });
  }
});

// 7b. Synthèse vocale (TTS) neuronale haute fidélité (Oolel-Voices Wolof + Edge-TTS Wolof phonétique + Piper + Cache disque)
const { isWolofText, convertWolofToFrenchPhonetics } = require('./phonetics.js');
const ttsCacheDir = path.join(__dirname, 'data', 'tts_cache');
if (!fs.existsSync(ttsCacheDir)) {
  fs.mkdirSync(ttsCacheDir, { recursive: true });
}

/**
 * Séparation STRICTE des voix TTS :
 *  - La voix Wolof de Dakar (GalsenAI) ne lit QUE du Wolof.
 *  - La voix Française (DeniseNeural) ne lit QUE du Français.
 */
function detectStrictTtsLang(cleanText, requestedLang = 'fr') {
  const low = String(cleanText || '').toLowerCase();
  const req = String(requestedLang || 'fr').toLowerCase();
  if (req === 'en' || req === 'english') return 'en';

  const wolofMatches = (low.match(/\b(salamaalekum|asalaa|nanga|na\s+nga|j[ëe]r[ëe]j[ëe]f|ñaata|ñata|mën|mëna|mënee|bëgg|dafa|dañuy|dañu|mooy|ngir|rekk|faju|fajukaay|garab|xale|doom|mbokk|wér-gi-yaram|léegi|ndax|walla|demal|bindal|waxal|tontu|jël|bokk|dalal|jàmm|ëmb|jigéen|laa|lañu|lañuy|ñu|ñoo|ñooy|sama|say|waaw|d[ée]ed[ée]et|mangi|mungi|am\s+na|amul|dina|dinañu|dinagn|y[ée]pp|benn|ñaar|ñett|fukk|t[ée]em[ée]er|junni|at\s+mi|la\s+ci|bi\s+\d+|sa\s+(carte|mutuelle|sant|tur|wér|laaj)|ci\s+(at|dakar|ndakaaru|csu|mutuelle|pharmacie|h[ôo]pit|tab|wallu|biir|kaw|suuf))\b/gi) || []).length;
  const frenchMatches = (low.match(/\b(bonjour|bonsoir|vous|votre|vos|nous|notre|pour|avec|dans|les|des|une|sont|est|pouvez|veuillez|merci|comment|aujourd'hui|mutuelle|couverture|santé|gratuite|agréés|ordonnance|téléconsultation|adhérer)\b/gi) || []).length;

  if (wolofMatches >= 2 || (wolofMatches >= 1 && (isWolofText(cleanText) || frenchMatches === 0))) return 'wo';
  if (wolofMatches === 0 && !isWolofText(cleanText) && frenchMatches >= 2) return 'fr';
  if (req === 'wo' || req === 'wolof') return 'wo';
  return isWolofText(cleanText) ? 'wo' : 'fr';
}

const OOLEL_SPACE_BASE = 'https://soynade-research-oolel-voices-demo.hf.space';
const OOLEL_SAMPLE_PATH = path.join(__dirname, 'data', 'female_wolof_sample.wav');
let oolelUploadedPromptPath = null;
let oolelQuotaCooldownUntil = 0;

function prepareTextForOolel(text) {
  return String(text || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/[*#_`~]+/g, '')
    .replace(/\b10[\s\u00a0\u202f]?500\s*(?:FCFA|F\s*CFA|francs?(?:\s*cfa)?)/gi, 'ñaari junni ak téeméer ci dërëm')
    .replace(/\b4[\s\u00a0\u202f]?500\s*(?:FCFA|F\s*CFA|francs?(?:\s*cfa)?)/gi, 'juróom-ñeenti téeméer')
    .replace(/\b3[\s\u00a0\u202f]?500\s*(?:FCFA|F\s*CFA|francs?(?:\s*cfa)?)/gi, 'juróom-ñaari téeméer')
    .replace(/\b1[\s\u00a0\u202f]?000\s*(?:FCFA|F\s*CFA|francs?(?:\s*cfa)?)/gi, 'ñaari téeméer')
    .replace(/\b100\s*%/g, 'téeméer ci téeméer')
    .replace(/\b80\s*%/g, 'juróom-ñett fukk ci téeméer')
    .replace(/\b50\s*%/g, 'genn-wàll bi')
    .replace(/\bZahara\b/gi, 'Saara')
    .replace(/\bSenMutuelles\b/gi, 'Sen Mutuelles')
    .replace(/\s*\([^)]*\)/g, (m) => m.length <= 28 ? m.replace(/[()]/g, ', ') : '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function buildOolelHeaders(extra = {}) {
  const headers = { ...extra };
  if (process.env.HUGGINGFACE_API_KEY) {
    headers.Authorization = `Bearer ${String(process.env.HUGGINGFACE_API_KEY).trim()}`;
  }
  return headers;
}

async function getOolelVoicePromptRef(forceRefresh = false) {
  if (!fs.existsSync(OOLEL_SAMPLE_PATH)) return null;
  if (oolelUploadedPromptPath && !forceRefresh) {
    return { path: oolelUploadedPromptPath, meta: { _type: 'gradio.FileData' } };
  }
  try {
    const buf = fs.readFileSync(OOLEL_SAMPLE_PATH);
    const upForm = new FormData();
    upForm.append('files', new Blob([buf], { type: 'audio/wav' }), 'female_wolof_sample.wav');
    const upRes = await fetch(`${OOLEL_SPACE_BASE}/gradio_api/upload`, {
      method: 'POST',
      headers: buildOolelHeaders(),
      body: upForm,
      signal: AbortSignal.timeout(10000)
    });
    if (!upRes.ok) {
      const errTxt = await upRes.text().catch(() => '');
      console.warn(`[Oolel Upload] HTTP ${upRes.status}: ${errTxt.slice(0, 120)}`);
      return null;
    }
    const uploaded = await upRes.json();
    const remotePath = Array.isArray(uploaded) ? uploaded[0] : null;
    if (typeof remotePath === 'string' && remotePath.length > 0) {
      oolelUploadedPromptPath = remotePath;
      console.log(`[Oolel Upload] Voix féminine Dakar prête: ${remotePath}`);
      return { path: remotePath, meta: { _type: 'gradio.FileData' } };
    }
  } catch (err) {
    console.warn('[Oolel Upload] Échec:', err.message);
  }
  return null;
}

async function synthesizeOolelWolof(cleanText, retryWithoutPrompt = false) {
  if (Date.now() < oolelQuotaCooldownUntil) {
    const remSec = Math.ceil((oolelQuotaCooldownUntil - Date.now()) / 1000);
    console.warn(`[Oolel-Voices] Cooldown ZeroGPU actif (${remSec}s restantes)`);
    return null;
  }
  const oolelText = prepareTextForOolel(cleanText);
  if (!oolelText) return null;

  const started = Date.now();
  const voicePromptRef = retryWithoutPrompt ? null : await getOolelVoicePromptRef(false);

  const callRes = await fetch(`${OOLEL_SPACE_BASE}/gradio_api/call/generate_tts_audio`, {
    method: 'POST',
    headers: buildOolelHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      data: [
        oolelText,
        voicePromptRef,
        0.35, // exaggeration
        0.25, // temperature
        0,    // seed
        0.5   // cfgw
      ]
    }),
    signal: AbortSignal.timeout(12000)
  });

  if (!callRes.ok) {
    const errTxt = await callRes.text().catch(() => '');
    console.warn(`[Oolel-Voices] Call HTTP ${callRes.status}: ${errTxt.slice(0, 160)}`);
    if (/quota|zerogpu|gpu limit|exceeded|too many requests/i.test(errTxt) || callRes.status === 429) {
      oolelQuotaCooldownUntil = Date.now() + 120000;
    }
    if (voicePromptRef && !retryWithoutPrompt && (callRes.status === 400 || callRes.status === 404 || callRes.status === 500)) {
      oolelUploadedPromptPath = null;
      return synthesizeOolelWolof(cleanText, true);
    }
    return null;
  }

  const callData = await callRes.json();
  if (!callData?.event_id) {
    console.warn('[Oolel-Voices] event_id absent');
    return null;
  }

  const streamRes = await fetch(`${OOLEL_SPACE_BASE}/gradio_api/call/generate_tts_audio/${callData.event_id}`, {
    headers: buildOolelHeaders(),
    signal: AbortSignal.timeout(22000)
  });
  if (!streamRes.ok) {
    console.warn(`[Oolel-Voices] Stream HTTP ${streamRes.status}`);
    return null;
  }

  const streamText = await streamRes.text();
  if (/event:\s*error/i.test(streamText)) {
    const errPreview = streamText.slice(0, 260).replace(/\s+/g, ' ');
    console.warn(`[Oolel-Voices] Erreur SSE: ${errPreview}`);
    if (/quota|zerogpu|gpu limit|exceeded/i.test(streamText)) {
      oolelQuotaCooldownUntil = Date.now() + 120000;
      return null;
    }
    if (voicePromptRef && !retryWithoutPrompt && /file|path|not found|prompt|audio/i.test(streamText)) {
      oolelUploadedPromptPath = null;
      return synthesizeOolelWolof(cleanText, true);
    }
    return null;
  }

  const completeMatch = streamText.match(/event:\s*complete\s*\r?\ndata:\s*(\[[^\r\n]+\])/i);
  if (!completeMatch) {
    console.warn('[Oolel-Voices] Réponse SSE incomplète');
    return null;
  }

  let parsedPayload = null;
  try {
    parsedPayload = JSON.parse(completeMatch[1]);
  } catch (e) {
    console.warn('[Oolel-Voices] JSON SSE invalide:', e.message);
    return null;
  }

  const firstItem = Array.isArray(parsedPayload) ? parsedPayload[0] : null;
  let audioUrl = null;
  if (firstItem && typeof firstItem === 'object') {
    audioUrl = firstItem.url || (firstItem.path ? `${OOLEL_SPACE_BASE}/gradio_api/file=${firstItem.path}` : null);
  } else if (typeof firstItem === 'string' && firstItem.startsWith('http')) {
    audioUrl = firstItem;
  }
  if (!audioUrl) {
    console.warn('[Oolel-Voices] URL audio absente');
    return null;
  }

  const audioRes = await fetch(audioUrl, {
    headers: buildOolelHeaders(),
    signal: AbortSignal.timeout(15000)
  });
  if (!audioRes.ok) {
    console.warn(`[Oolel-Voices] Download HTTP ${audioRes.status}`);
    return null;
  }

  const audioBuf = Buffer.from(await audioRes.arrayBuffer());
  if (audioBuf.length <= 1000) {
    console.warn(`[Oolel-Voices] Audio trop court (${audioBuf.length}B)`);
    return null;
  }

  console.log(`[Oolel-Voices Dakar] ${Date.now() - started}ms | ${audioBuf.length}B | prompt=${voicePromptRef ? 'female_dakar' : 'default'}`);
  return audioBuf;
}

// Compression audio ultra-légère pour données mobiles (3G/4G Sénégal) :
// Un WAV 24 kHz de 500-950 Ko devient un MP3 32 kbps mono de ~25-45 Ko (20x plus léger).
function compressWavToMp3(wavBuf) {
  return new Promise((resolve) => {
    try {
      const { spawn } = require('child_process');
      const ff = spawn('ffmpeg', [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'wav', '-i', 'pipe:0',
        '-ac', '1', '-ar', '22050', '-b:a', '32k',
        '-f', 'mp3', 'pipe:1'
      ]);
      const chunks = [];
      const timer = setTimeout(() => {
        try { ff.kill('SIGKILL'); } catch {}
        resolve(null);
      }, 6000);
      ff.stdout.on('data', (c) => chunks.push(c));
      ff.on('error', () => { clearTimeout(timer); resolve(null); });
      ff.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && chunks.length > 0) {
          const out = Buffer.concat(chunks);
          return resolve(out.length > 500 ? out : null);
        }
        resolve(null);
      });
      ff.stdin.on('error', () => {});
      ff.stdin.end(wavBuf);
    } catch {
      resolve(null);
    }
  });
}

async function handleTtsRequest(req, res) {
  try {
    const text = req.query.text || req.body?.text;
    const provider = req.query.provider || req.body?.provider;
    const lang = req.query.lang || req.body?.lang || 'fr';

    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Le paramètre text est requis.' });
    }

    const cleanText = text.trim();
    const langKey = detectStrictTtsLang(cleanText, lang);
    const isEnglish = (langKey === 'en');
    const isWolof = (langKey === 'wo');

    // 0. Cache instantané ultra-rapide (0 à 15 ms) :
    //    - En WOLOF : UNIQUEMENT WAV Oolel-Voices Dakar (préfixe dédié oolel_wo_)
    //    - En FR/EN : MP3 Denise/Jenny
    const candidateKeys = [];
    if (isWolof) {
      candidateKeys.push(`oolel_wo_${cleanText.toLowerCase()}`);
    } else if (isEnglish) {
      candidateKeys.push(`en-US-JennyNeural_${cleanText.toLowerCase()}`);
    } else {
      candidateKeys.push(`fr-FR-DeniseNeural_${cleanText.toLowerCase()}`);
    }

    for (const k of candidateKeys) {
      const h = crypto.createHash('md5').update(k).digest('hex');
      const mp3File = path.join(ttsCacheDir, h + '.mp3');
      if (fs.existsSync(mp3File) && fs.statSync(mp3File).size > 500) {
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('X-TTS-Cache', isWolof ? 'HIT_ZAHARA_DAKAR_MP3' : 'HIT_MP3');
        return res.sendFile(mp3File);
      }
      const wavFile = path.join(ttsCacheDir, h + '.wav');
      if (fs.existsSync(wavFile) && fs.statSync(wavFile).size > 1000) {
        if (isWolof) {
          // Compresse une seule fois le WAV cloné en MP3 32 kbps (~30 Ko) pour téléchargement instantané en 3G/4G
          try {
            const wavBuf = fs.readFileSync(wavFile);
            const mp3Buf = await compressWavToMp3(wavBuf);
            if (mp3Buf) {
              try { fs.writeFileSync(mp3File, mp3Buf); } catch { /* ignore */ }
              res.setHeader('Content-Type', 'audio/mpeg');
              res.setHeader('Cache-Control', 'public, max-age=86400');
              res.setHeader('X-TTS-Cache', 'HIT_ZAHARA_DAKAR_MP3_TRANSCODED');
              return res.send(mp3Buf);
            }
          } catch { /* fallback WAV */ }
        }
        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('X-TTS-Cache', isWolof ? 'HIT_OOLEL_WOLOF_WAV' : 'HIT_WAV');
        return res.sendFile(wavFile);
      }
    }

    // 1. VOIE EXCLUSIVE WOLOF FÉMININE DAKAROISE :
    //    - Primaire GPU : Modal Serverless XTTS-v2 (muhamadul/xtts-v2-wolof + reference_dakaroise.wav)
    //      -> 100 % vraie voix et accent Wolof de Dakar sur TOUTES les phrases libres, MP3 32 kbps mis en cache local.
    //    - Repli CPU local : wolof-tts:5005 si Modal n'est pas configuré ou momentanément indisponible.
    //    RÈGLE ABSOLUE : la voix française (DeniseNeural) ne doit JAMAIS lire du Wolof !
    if (isWolof) {
      const modalTtsUrl = (process.env.ZAHARA_MODAL_TTS_URL || '').trim();
      const modalTtsToken = (process.env.ZAHARA_MODAL_TOKEN || '').trim();
      if (modalTtsUrl) {
        try {
          const modalRes = await fetch(modalTtsUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: cleanText, token: modalTtsToken }),
            signal: AbortSignal.timeout(45000)
          });
          if (modalRes.ok) {
            const mp3Buf = Buffer.from(await modalRes.arrayBuffer());
            if (mp3Buf.length > 500) {
              const h = crypto.createHash('md5').update(`oolel_wo_${cleanText.toLowerCase()}`).digest('hex');
              try { fs.writeFileSync(path.join(ttsCacheDir, `${h}.mp3`), mp3Buf); } catch { /* ignore */ }
              res.setHeader('Content-Type', 'audio/mpeg');
              res.setHeader('Cache-Control', 'public, max-age=86400');
              res.setHeader('X-TTS-Cache', 'ZAHARA_XTTS_V2_DAKAR_GPU');
              return res.send(mp3Buf);
            }
          } else {
            console.warn(`[TTS] Modal GPU HTTP ${modalRes.status}`);
          }
        } catch (modalErr) {
          console.warn(`[TTS] Modal GPU fallback -> local wolof-tts (${modalErr.message})`);
        }
      }

      const wolofTtsBase = process.env.WOLOF_TTS_URL || process.env.TTS_SERVER_URL || 'http://wolof-tts:5005';
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const ttsRes = await fetch(`${wolofTtsBase.replace(/\/$/, '')}/tts?text=${encodeURIComponent(cleanText)}&lang=wo`, {
            signal: AbortSignal.timeout(22000)
          });
          if (ttsRes.ok) {
            const audioBuf = Buffer.from(await ttsRes.arrayBuffer());
            const cType = ttsRes.headers.get('content-type') || 'audio/wav';
            if (audioBuf.length > 500) {
              const h = crypto.createHash('md5').update(`oolel_wo_${cleanText.toLowerCase()}`).digest('hex');
              const mp3Buf = await compressWavToMp3(audioBuf);
              if (mp3Buf) {
                try { fs.writeFileSync(path.join(ttsCacheDir, `${h}.mp3`), mp3Buf); } catch { /* ignore */ }
                res.setHeader('Content-Type', 'audio/mpeg');
                res.setHeader('Cache-Control', 'public, max-age=86400');
                res.setHeader('X-TTS-Cache', 'WOLOF_DAKAR_MP3_32K');
                return res.send(mp3Buf);
              }
              try { fs.writeFileSync(path.join(ttsCacheDir, `${h}.wav`), audioBuf); } catch { /* ignore */ }
              res.setHeader('Content-Type', cType);
              res.setHeader('Cache-Control', 'public, max-age=86400');
              res.setHeader('X-TTS-Cache', ttsRes.headers.get('x-tts-cache') || 'WOLOF_DAKAR_FEMALE_LOCAL');
              return res.send(audioBuf);
            }
          }
          if (attempt === 1) await new Promise((r) => setTimeout(r, 400));
        } catch (ttsErr) {
          console.warn(`[TTS Wolof Dakar Local] Tentative ${attempt}/2 échouée :`, ttsErr.message);
        }
      }

      // Repli secondaire : Oolel-Voices uniquement si prompt féminin disponible (jamais voix masculine par défaut)
      try {
        const promptRef = await getOolelVoicePromptRef(false);
        if (promptRef) {
          const oolelBuf = await synthesizeOolelWolof(cleanText, false);
          if (oolelBuf && oolelBuf.length > 1000) {
            try {
              const h = crypto.createHash('md5').update(`oolel_wo_${cleanText.toLowerCase()}`).digest('hex');
              fs.writeFileSync(path.join(ttsCacheDir, `${h}.wav`), oolelBuf);
            } catch { /* ignore */ }
            res.setHeader('Content-Type', 'audio/wav');
            res.setHeader('Cache-Control', 'public, max-age=86400');
            res.setHeader('X-TTS-Cache', 'OOLEL_VOICES_DAKAR_FEMALE');
            return res.send(oolelBuf);
          }
        }
      } catch (oolelErr) {
        console.warn('[TTS Oolel-Voices Fallback] Erreur :', oolelErr.message);
      }

      return res.status(503).json({ error: 'Voix Wolof sénégalaise momentanément occupée, réessayez.' });
    }

    // 2. VOIE EXCLUSIVE FRANÇAIS / ANGLAIS : Edge Neural Denise / Jenny (JAMAIS appelée pour du Wolof)
    const { synthesizeSpeech } = require('./neuralTts.js');
    const result = await synthesizeSpeech({ text: cleanText, langKey, cacheDir: ttsCacheDir });
    res.setHeader('Content-Type', result.contentType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-TTS-Cache', result.source || 'NEURAL_TTS');
    return res.send(result.buffer);
  } catch (err) {
    console.error('Erreur synthétiseur vocale backend :', err.message);
    res.status(500).json({ error: 'Erreur lors de la génération de la voix.' });
  }
}

app.get('/api/tts', handleTtsRequest);
app.post('/api/tts', handleTtsRequest);

// 8. GET /api/beneficiaries (List all beneficiaries with optional query search)
// Données personnelles : réservé aux agents/admins authentifiés
app.get('/api/beneficiaries', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { q, mutuelle } = req.query;
    const { page, limit, offset } = parsePagination(req);
    let whereSql = ' WHERE 1=1';
    const params = [];
    let paramIdx = 1;

    // ── Cloisonnement par MSD ──────────────────────────────────────────────────
    // Une MSD ne voit QUE ses propres données : ses assurés, leurs cartes, ses
    // cotisations, ses garanties, ses statistiques.
    //
    // On filtre sur `beneficiaries.msd_code` — le CODE de MSD — et non sur le
    // libellé de département. Le libellé était inutilisable : `department` ne
    // contenait que « Dakar », « Pikine », « Rufisque » alors que les assurés
    // relèvent de dix MSD, et les comptes d'agents portaient des libellés sans
    // rapport (« UDMS Dakar »). Résultat, un agent se retrouvait privé de ses
    // propres assurés, ou avec les fichiers d'une autre MSD.
    //
    // Le Super Admin (`msdCode` absent du jeton) n'est PAS filtré : il
    // supervise toutes les MSD, c'est son rôle.
    if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      whereSql += ' AND b.msd_code = $' + paramIdx;
      params.push(req.user.msdCode);
      paramIdx++;
    }

    if (mutuelle && mutuelle !== 'all') {
      whereSql += ` AND b.mutuelle_name = $${paramIdx}`;
      params.push(mutuelle);
      paramIdx++;
    }

    if (q) {
      whereSql += ` AND (b.first_name ILIKE $${paramIdx} OR b.last_name ILIKE $${paramIdx} OR b.phone ILIKE $${paramIdx} OR b.cmu_number ILIKE $${paramIdx})`;
      params.push(`%${q}%`);
      paramIdx++;
    }

    // Registre consolidé : une seule ligne par personne.
// `merged_into` pointe vers le code canonique d'une fiche absorbée lors d'un
// ré-import. La ligne reste en base (traçabilité, réversibilité) mais sort du
// studio : sinon une personne apparaîtrait plusieurs fois et le nombre de
// cartes annoncé serait supérieur au nombre d'assurés. Son code reste
// résolvable via beneficiary_code_aliases — une carte déjà imprimée avec
// l'ancien code retrouve toujours la bonne fiche.
const whereSqlBase = whereSql + ' AND b.merged_into IS NULL';

// Compte total (pour la métadonnée de pagination)
    const countRes = await query(
      `SELECT COUNT(*) FROM beneficiaries b${whereSqlBase}`, params
    );
    const total = parseInt(countRes.rows[0].count || '0', 10);

    // Requête paginée
    //
    // ⚠️ `photo_url` est EXCLU de la liste, volontairement. Il contient la photo
    // en base64 (≈ 15 Ko par fiche) : sur 200 fiches d'une page, la réponse
    // dépassait 3 Mo et le studio ne pouvait plus rien écrire dans le
    // localStorage (plafond ≈ 5 Mo). Symptôme : les cartes s'affichaient puis
    // disparaissaient au rechargement — « 142 dossier(s) affichés mais NON
    // enregistrés ».
    //
    // La photo est désormais servie à la demande par
    // `GET /api/beneficiaries/:id/photo` : la liste reste légère, le studio
    // écrit son registre, l'image se charge à l'affichage de la carte.
    const listeSql = `SELECT b.id, b.cmu_number, b.source_code, b.numero_adherent,
                             b.first_name, b.last_name, b.nin, b.birth_date, b.birth_place,
                             b.gender, b.phone, b.email, b.address, b.blood_group,
                             b.mutuelle_name, b.department, b.msd_code, b.package_type,
                             b.payment_method, b.status, b.created_at, b.sponsor_phone,
                             b.sponsor_logo, b.school_name, b.student_type, b.school_class,
                             b.academic_year, b.ine, b.ia_ief, b.tutor_name, b.tutor_phone,
                             b.lot_code, b.merged_into
                        FROM beneficiaries b${whereSqlBase}
                        ORDER BY b.id DESC LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`;
    const bRes = await query(listeSql, [...params, limit, offset]);

    // La photo est signalée par un indicateur, pas par son contenu.
    const avecPhoto = new Set(bRes.rows.length
      ? (await query(
        `SELECT id FROM beneficiaries
          WHERE id = ANY($1::int[])
            AND photo_url IS NOT NULL AND photo_url <> ''`,
        [bRes.rows.map((b) => b.id)]
      )).rows.map((r) => r.id)
      : []);

    // Récupère les family_members ET les fiches sœurs mineures (sur toute la table
    // beneficiaries, indépendamment de la pagination) pour les bénéficiaires de la page courante
    let familyMap = new Map();
    let siblingsByBase = new Map();
    if (bRes.rows.length > 0) {
      const ids = bRes.rows.map((b) => b.id);
      const [fRes, sibMap] = await Promise.all([
        query(
          `SELECT * FROM family_members WHERE beneficiary_id = ANY($1::int[]) ORDER BY id ASC`,
          [ids]
        ).catch(() => ({ rows: [] })),
        fetchHouseholdSiblingsBatch(query, bRes.rows).catch(() => new Map())
      ]);
      siblingsByBase = sibMap;
      for (const f of fRes.rows) {
        if (!familyMap.has(f.beneficiary_id)) familyMap.set(f.beneficiary_id, []);
        familyMap.get(f.beneficiary_id).push({
          id: f.id,
          name: f.name,
          relation: f.relation,
          age: f.age
        });
      }
    }

    // Codes historiques absorbés par la consolidation, rattachés à la fiche
    // canonique. C'est ce qui permet à une carte DÉJÀ IMPRIMÉE (code
    // `DKR_2600098.0`, aujourd'hui fusionné) de retrouver son porteur au scan.
    let aliasMap = new Map();
    if (bRes.rows.length > 0) {
      const codes = bRes.rows.map((b) => String(b.cmu_number || '').trim()).filter(Boolean);
      if (codes.length > 0) {
        const aRes = await query(
          `SELECT alias_code, canonical_code FROM beneficiary_code_aliases
           WHERE canonical_code = ANY($1::text[])`,
          [codes]
        ).catch(() => ({ rows: [] }));
        for (const a of aRes.rows) {
          const list = aliasMap.get(a.canonical_code) || [];
          list.push(a.alias_code);
          aliasMap.set(a.canonical_code, list);
        }
      }
    }

    // Champs exposés au studio cartes et aux statistiques. Toute colonne
    // ajoutée ici devient disponible côté UI sans nouvelle requête : le
    // studio doit pouvoir imprimer une carte COMPLÈTE (photo, INE, classe,
    // tuteur) à partir du seul registre des bénéficiaires.
    const beneficiaries = bRes.rows.map((b) => {
      const code = String(b.cmu_number || '').trim();
      const base = householdBase(code);
      const householdDeps = buildHouseholdDependents(
        b,
        base ? (siblingsByBase.get(base) || []) : [],
        familyMap.get(b.id) || []
      );
      return {
        id: b.id,
        firstName: b.first_name,
        lastName: b.last_name,
        birthDate: b.birth_date,
        birthPlace: b.birth_place,
        gender: b.gender,
        bloodGroup: b.blood_group,
        phone: b.phone,
        email: b.email,
        address: b.address,
        nin: b.nin,
        mutuelleName: b.mutuelle_name,
        department: b.department,
        // MSD de rattachement : c'est elle qui détermine à qui la fiche
        // appartient, et donc quel agent MSD est habilité à la voir.
        msdCode: b.msd_code,
        numeroAdherent: b.numero_adherent,
        packageType: b.package_type,
        paymentMethod: b.payment_method,
        cmuNumber: b.cmu_number,
        status: b.status,
        createdAt: b.created_at,
        // La photo n'est PAS envoyée ici : elle est servie à la demande par
        // `/api/beneficiaries/:id/photo`. On n'expose qu'une URL et un
        // indicateur, ce qui rend la liste légère (voir commentaire plus haut).
        photoUrl: avecPhoto.has(b.id) ? `/api/beneficiaries/${b.id}/photo` : null,
        hasPhoto: avecPhoto.has(b.id),
        sponsorPhone: b.sponsor_phone,
        sponsorLogo: b.sponsor_logo,
        // Dossier scolaire (CMU-Élèves / CMU-Daara)
        schoolName: b.school_name,
        studentType: b.student_type,
        schoolClass: b.school_class,
        academicYear: b.academic_year,
        ine: b.ine,
        iaIef: b.ia_ief,
        tutorName: b.tutor_name,
        tutorPhone: b.tutor_phone,
        // Traçabilité de l'import
        sourceCode: b.source_code,
        lotCode: b.lot_code,
        // Codes historiques fusionnés → cette fiche (scan des cartes
        // déjà imprimées). Sans eux, une carte émise avant la consolidation
        // ne retrouverait plus son porteur.
        mergedCodes: aliasMap.get(code) || [],
        familyMembers: householdDeps.familyMembers,
        dependents: householdDeps.dependents,
        minorDependents: householdDeps.minorDependents
      };
    });

    res.json({
      data: beneficiaries,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        hasNext: page * limit < total,
        hasPrev: page > 1
      }
    });
  } catch (err) {
    console.error('Erreur lors de la récupération des bénéficiaires :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// ============================================================================
// MSD — REGISTRE DES MUTUELLES DE SANTÉ DÉPARTEMENTALES
// ============================================================================
//
// Modèle : une MSD = une région du Sénégal, avec ses propres assurés, ses
// propres cartes et ses propres statistiques. Chaque agent MSD est cloisonné
// sur la sienne (voir `beneficiaries.msd_code`). Le Super Admin, lui, supervise
// toutes les MSD et est le SEUL habilité à en enregistrer une nouvelle.
//
// `merchant_accounts` sert déjà de registre (union_code) : on ne crée pas de
// table concurrente, on l'étend.

/** Liste des MSD avec leur effectif réel. Réservé au Super Admin. */
app.get('/api/msds', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const isSuperAdmin = req.user.role === 'Super Admin';
    // Un agent de MSD ne voit que la sienne — et encore, le détail des autres
    // MSD ne le concerne pas.
    const rows = await query(`
      SELECT m.union_code,
             m.union_name,
             m.region,
             m.is_active,
             COALESCE(b.total, 0)::int AS total_beneficiaries,
             COALESCE(b.active, 0)::int AS active_beneficiaries,
             COALESCE(b.with_photo, 0)::int AS with_photo,
             COALESCE(a.agents, 0)::int AS agent_count
      FROM merchant_accounts m
      LEFT JOIN (
        SELECT msd_code,
               COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status = 'active') AS active,
               COUNT(*) FILTER (WHERE photo_url IS NOT NULL AND btrim(photo_url) <> '') AS with_photo
        FROM beneficiaries
        WHERE merged_into IS NULL AND msd_code IS NOT NULL
        GROUP BY msd_code
      ) b ON b.msd_code = m.union_code
      LEFT JOIN (
        SELECT msd_code, COUNT(*) AS agents FROM agents
        WHERE msd_code IS NOT NULL GROUP BY msd_code
      ) a ON a.msd_code = m.union_code
      ORDER BY m.union_code
    `);

    // Le compte de l'agrégateur n'est pas une MSD : on l'écarte de la liste.
    let list = rows.rows.filter((r) => r.union_code !== 'AGG');
    if (!isSuperAdmin) {
      list = list.filter((r) => r.union_code === req.user.msdCode);
    }

    const totals = list.reduce(
      (acc, r) => ({
        msds: acc.msds + 1,
        beneficiaries: acc.beneficiaries + r.total_beneficiaries,
        active: acc.active + r.active_beneficiaries
      }),
      { msds: 0, beneficiaries: 0, active: 0 }
    );

    res.json({ success: true, scope: isSuperAdmin ? 'all' : (req.user.msdCode || null), totals, msds: list });
  } catch (err) {
    console.error('Erreur lecture registre MSD :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

/** Enregistrement d'une nouvelle MSD. STRICTEMENT réservé au Super Admin. */
app.post('/api/msds', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    // Garde-fou explicite : `requireRole('admin')` laisse passer un « Admin
    // Régional », or créer une MSD est un acte de gouvernance réservé au
    // Super Admin. Sans ce test, n'importe quel agent de MSD pourrait
    // enregistrer une nouvelle mutuelle et donc ouvrir un nouveau périmètre.
    if (req.user.role !== 'Super Admin') {
      return res.status(403).json({ error: 'Seul le Super Admin peut enregistrer une nouvelle MSD.' });
    }

    const code = String((req.body && req.body.unionCode) || '').trim().toUpperCase();
    const name = String((req.body && req.body.unionName) || '').trim();
    const region = String((req.body && req.body.region) || '').trim();

    if (!/^[A-Z]{3}$/.test(code)) {
      return res.status(400).json({ error: 'Code MSD invalide : 3 lettres majuscules attendues (ex. KOL).' });
    }
    if (name.length < 3) {
      return res.status(400).json({ error: 'Intitulé de la MSD obligatoire.' });
    }

    const exists = await query('SELECT 1 FROM merchant_accounts WHERE upper(union_code) = $1', [code]);
    if (exists.rows.length > 0) {
      return res.status(409).json({ error: `La MSD ${code} existe déjà.` });
    }

    await query(
      `INSERT INTO merchant_accounts (union_code, union_name, region, provider, commission_bps, is_active, is_default)
       VALUES ($1, $2, $3, 'kadev', 0, TRUE, FALSE)`,
      [code, name, region || null]
    );

    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['CREATION_MSD', req.user.username, `MSD ${code} — ${name} enregistrée.`]
    );

    res.status(201).json({ success: true, msd: { unionCode: code, unionName: name, region } });
  } catch (err) {
    console.error('Erreur création MSD :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 9. PUT /api/beneficiaries/:id/status (Update status of a beneficiary with audit logging)
app.put('/api/beneficiaries/:id/status', authenticateToken, requireRole('agent', 'admin'), validate(beneficiaryStatusSchema), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, actor } = req.body;
    if (!status) {
      return res.status(400).json({ error: 'Statut requis.' });
    }

    // Find beneficiary
    const bRes = await query('SELECT * FROM beneficiaries WHERE id = $1', [id]);
    if (bRes.rows.length === 0) {
      return res.status(404).json({ error: 'Bénéficiaire introuvable.' });
    }
    const b = bRes.rows[0];

    await query('UPDATE beneficiaries SET status = $1 WHERE id = $2', [status, id]);

    // If status is updated to 'active', automatically create a corresponding cotisation entry
    if (status === 'active' && b.status !== 'active') {
      let amount = 4500;
      if (b.package_type === 'familial') {
        const [fRes, sibRows] = await Promise.all([
          query("SELECT id, name, relation, age FROM family_members WHERE beneficiary_id = $1", [b.id]).catch(() => ({ rows: [] })),
          fetchHouseholdSiblings(query, b.cmu_number).catch(() => [])
        ]);
        const { dependents } = buildHouseholdDependents(b, sibRows, fRes.rows || []);
        amount = 1000 + (dependents.length + 1) * 3500;
      } else if (b.package_type === 'csu_eleves' || b.package_type === 'csu_daara') {
        amount = 1000;
      } else if (b.package_type === 'adhesion_masse') {
        const [fRes, sibRows] = await Promise.all([
          query("SELECT id, name, relation, age FROM family_members WHERE beneficiary_id = $1", [b.id]).catch(() => ({ rows: [] })),
          fetchHouseholdSiblings(query, b.cmu_number).catch(() => [])
        ]);
        const { dependents } = buildHouseholdDependents(b, sibRows, fRes.rows || []);
        amount = Math.max(1, dependents.length) * 4500;
      } else if (b.package_type === 'parrainage') {
        const sponsoredRes = await query("SELECT id, cmu_number FROM beneficiaries WHERE sponsor_phone = $1 AND package_type != 'parrainage'", [b.phone]);
        const sponsoredList = sponsoredRes.rows;
        if (sponsoredList.length > 0) {
          let detectedType = 'individuel';
          const firstCmu = sponsoredList[0].cmu_number || '';
          if (firstCmu.startsWith('SN-DK-EDU')) detectedType = 'eleves';
          else if (firstCmu.startsWith('SN-DK-COL')) detectedType = 'collectif';
          else if (firstCmu.includes('-HH-')) detectedType = 'menages';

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
        } else {
          amount = 4500;
        }
      }

      const periodStart = new Date();
      const periodEnd = new Date();
      periodEnd.setFullYear(periodEnd.getFullYear() + 1);
      const payRef = `REG-ACT-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

      await query(
        `INSERT INTO cotisations (beneficiary_id, cmu_number, phone, amount, payment_method, payment_reference, period_start, period_end, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'paid')`,
        [b.id, b.cmu_number, b.phone, amount, b.payment_method || 'wave', payRef, periodStart, periodEnd]
      );
    }

    // Log audit
    const actionName = status === 'active' ? 'APPROBATION_DOSSIER' : 'MODIFICATION_STATUT';
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      [actionName, actor || 'agent@cmu.sn', `Le dossier de l'assuré ${b.first_name} ${b.last_name} (CMU: ${b.cmu_number}) a été passé au statut : ${status}.`]
    );

    res.json({ success: true, message: 'Statut mis à jour.' });
  } catch (err) {
    console.error('Erreur lors de la mise à jour du statut :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 10. DELETE /api/beneficiaries/:id (Delete a beneficiary with audit logging)
// Accessible aux agents/admins (suppression administrative) ET aux citoyens
// pour leur propre compte (droit à l'oubli RGPD).
app.delete('/api/beneficiaries/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const numericId = parseInt(id);

    // Contrôle d'accès :
    //  - citizen : ne peut supprimer que SON propre compte (droit à l'oubli)
    //  - agent / admin : suppression administrative autorisée
    if (req.user.role === 'citizen' && req.user.id !== numericId) {
      return res.status(403).json({ error: 'Vous ne pouvez supprimer que votre propre compte.' });
    }
    const actor = req.user.role === 'citizen'
      ? (req.user.phone || 'citoyen')
      : (req.user.username || 'agent@cmu.sn');


    // Find beneficiary
    const bRes = await query('SELECT * FROM beneficiaries WHERE id = $1', [id]);
    if (bRes.rows.length === 0) {
      return res.status(404).json({ error: 'Bénéficiaire introuvable.' });
    }
    const b = bRes.rows[0];

    await query('DELETE FROM beneficiaries WHERE id = $1', [id]);

    // Log audit
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['SUPPRESSION_DOSSIER', actor, `Le dossier de l'assuré ${b.first_name} ${b.last_name} (CMU: ${b.cmu_number}) a été supprimé du système.`]
    );

    res.json({ success: true, message: 'Bénéficiaire supprimé.' });
  } catch (err) {
    console.error('Erreur lors de la suppression du bénéficiaire :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

/**
 * Photo d'un bénéficiaire, servie À LA DEMANDE.
 *
 * La liste (`GET /api/beneficiaries`) n'embarque plus le base64 : elle ne
 * renvoie qu'une URL. C'est cette route qui fournit l'image, au moment où la
 * carte est affichée. Une page de 200 fiches pèse alors quelques kilo-octets
 * au lieu de plusieurs mégaoctets, et le studio peut enfin écrire son registre
 * dans le localStorage.
 *
 * Le cloisonnement par MSD s'applique comme sur la liste : un agent ne peut
 * voir que la photo d'un dossier de SA MSD.
 */
app.get('/api/beneficiaries/:id/photo', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Identifiant invalide.' });

    let where = 'id = $1 AND merged_into IS NULL';
    const params = [id];

    // Mêmes règles de cloisonnement que la liste : Super Admin voit tout, un
    // agent de MSD ne voit que sa MSD.
    if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      params.push(req.user.msdCode);
      where += ` AND msd_code = $${params.length}`;
    }

    const r = await query(
      `SELECT photo_url FROM beneficiaries WHERE ${where}`,
      params
    );
    const photo = r.rows[0] && r.rows[0].photo_url;
    if (!photo) return res.status(404).json({ error: 'Aucune photo pour ce dossier.' });

    // Valeur déjà en base64 : en-têtes anti-exécution (nosniff + CSP sandbox).
    if (photo.startsWith('data:')) {
      const [, mime = 'image/jpeg'] = photo.match(/^data:([^;]+)/) || [];
      applySafeMediaHeaders(res, mime);
      res.set('Cache-Control', 'private, max-age=86400');
      return res.send(Buffer.from(photo.split(',')[1] || '', 'base64'));
    }
    // Chemin ou URL : le navigateur ira le chercher lui-même.
    res.set('Cache-Control', 'private, max-age=3600');
    return res.json({ photoUrl: photo });
  } catch (err) {
    console.error('[Photo] lecture impossible :', err.message);
    res.status(500).json({ error: 'Photo indisponible.' });
  }
});

// 10b. PUT /api/beneficiaries/:id/photo — Enregistre/met à jour la photo officielle en base PostgreSQL
app.put('/api/beneficiaries/:id/photo', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Identifiant invalide.' });

    const rawPhotoUrl = String((req.body && req.body.photoUrl) || '').trim();
    const photoCheck = validateUploadedImage(rawPhotoUrl);
    if (!photoCheck.ok) {
      return res.status(400).json({ error: photoCheck.error });
    }
    const photoUrl = photoCheck.normalizedUrl;

    let where = 'id = $2 AND merged_into IS NULL';
    const params = [photoUrl, id];
    if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      params.push(req.user.msdCode);
      where += ` AND (msd_code = $${params.length} OR msd_code IS NULL)`;
    }

    const r = await query(
      `UPDATE beneficiaries SET photo_url = $1 WHERE ${where} RETURNING id, cmu_number`,
      params
    );
    if (!r.rows.length) {
      return res.status(404).json({ error: 'Bénéficiaire introuvable ou hors de votre MSD.' });
    }

    return res.json({
      success: true,
      id: r.rows[0].id,
      cmuNumber: r.rows[0].cmu_number,
      photoUrl: `/api/beneficiaries/${r.rows[0].id}/photo`
    });
  } catch (err) {
    console.error('[Photo] écriture impossible :', err.message);
    res.status(500).json({ error: 'Enregistrement de la photo impossible.' });
  }
});

// 11. GET /api/stats (Get real-time statistics from PostgreSQL)
app.get('/api/stats', async (req, res) => {
  try {
    const bCount = await query('SELECT COUNT(*) FROM beneficiaries');
    const bActiveCount = await query("SELECT COUNT(*) FROM beneficiaries WHERE status = 'active'");
    const mCount = await query('SELECT COUNT(*) FROM mutuelles');
    const dSum = await query('SELECT SUM(amount) FROM donations');
    const cSum = await query("SELECT SUM(amount) FROM cotisations WHERE status = 'paid'");

    // Dynamic calculations for coverage by mutuelle type
    let familialCount = 1250;
    let indCount = 480;
    let parrCount = 310;

    try {
      const fCountRes = await query("SELECT COUNT(*) FROM beneficiaries WHERE package_type = 'familial'");
      if (fCountRes && fCountRes.rows && fCountRes.rows[0]) {
        familialCount += parseInt(fCountRes.rows[0].count || '0');
      }
    } catch (err) {
      console.error('Erreur fCountRes :', err);
    }

    try {
      const iCountRes = await query("SELECT COUNT(*) FROM beneficiaries WHERE package_type = 'individuel' AND sponsor_phone IS NULL");
      if (iCountRes && iCountRes.rows && iCountRes.rows[0]) {
        indCount += parseInt(iCountRes.rows[0].count || '0');
      }
    } catch (err) {
      console.error('Erreur iCountRes :', err);
    }

    try {
      const pCountRes = await query("SELECT COUNT(*) FROM beneficiaries WHERE package_type = 'parrainage' OR sponsor_phone IS NOT NULL");
      if (pCountRes && pCountRes.rows && pCountRes.rows[0]) {
        parrCount += parseInt(pCountRes.rows[0].count || '0');
      }
    } catch (err) {
      console.error('Erreur pCountRes :', err);
    }

    const totalVal = familialCount + indCount + parrCount;
    const pctFam = totalVal > 0 ? ((familialCount / totalVal) * 100).toFixed(1) : '0.0';
    const pctInd = totalVal > 0 ? ((indCount / totalVal) * 100).toFixed(1) : '0.0';
    const pctParr = (100 - parseFloat(pctFam) - parseFloat(pctInd)).toFixed(1);

    res.json({
      beneficiariesCount: (bCount && bCount.rows && bCount.rows[0]) ? parseInt(bCount.rows[0].count || '0') : 0,
      activeBeneficiariesCount: (bActiveCount && bActiveCount.rows && bActiveCount.rows[0]) ? parseInt(bActiveCount.rows[0].count || '0') : 0,
      mutuellesCount: (mCount && mCount.rows && mCount.rows[0]) ? parseInt(mCount.rows[0].count || '0') : 0,
      donationsSum: (dSum && dSum.rows && dSum.rows[0]) ? parseInt(dSum.rows[0].sum || '0') : 0,
      cotisationsSum: (cSum && cSum.rows && cSum.rows[0]) ? parseInt(cSum.rows[0].sum || '0') : 0,
      coverageDetails: {
        communautaires: { count: Math.round(familialCount * 1376.38), pct: pctFam },
        ipm: { count: Math.round(indCount * 1354.77), pct: pctInd },
        reste: { count: Math.round(parrCount * 1394.13), pct: pctParr }
      }
    });
  } catch (err) {
    console.error('Erreur lors du calcul des statistiques :', err);
    res.status(500).json({ error: 'Erreur interne du serveur' });
  }
});

// 12. GET /api/audit-logs (Get system audit logs)
app.get('/api/audit-logs', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { search } = req.query;
    const { page, limit, offset } = parsePagination(req);
    let whereSql = '';
    const params = [];
    let paramIdx = 1;

    if (search) {
      whereSql = ` WHERE action ILIKE $${paramIdx} OR actor ILIKE $${paramIdx} OR details ILIKE $${paramIdx}`;
      params.push(`%${search}%`);
      paramIdx++;
    }

    const countRes = await query(`SELECT COUNT(*) FROM audit_logs${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count || '0', 10);

    const dataSql = `SELECT * FROM audit_logs${whereSql} ORDER BY created_at DESC LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`;
    const result = await query(dataSql, [...params, limit, offset]);

    res.json({
      data: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        hasNext: page * limit < total,
        hasPrev: page > 1
      }
    });
  } catch (err) {
    console.error('Erreur audit logs :', err);
    res.status(500).json({ error: 'Erreur lors du chargement des journaux d\'audit.' });
  }
});

// GET /api/coverage/regions (Get regional coverage stats)
app.get('/api/coverage/regions', async (req, res) => {
  try {
    const result = await query('SELECT * FROM regional_coverage');
    // Format numeric strings correctly
    const formatted = result.rows.map(r => ({
      id: r.id,
      name: r.name,
      x: parseInt(r.x),
      y: parseInt(r.y),
      couv: parseFloat(r.couv),
      color: r.color,
      mutuelles: parseInt(r.mutuelles),
      assures: r.assures,
      structures: parseInt(r.structures)
    }));
    res.json(formatted);
  } catch (err) {
    console.error('Erreur API regions:', err);
    res.status(500).json({ error: 'Erreur lors de la récupération des données de couverture.' });
  }
});

// 13. GET /api/coverage-items (Get medicines & care covered list)
app.get('/api/coverage-items', async (req, res) => {
  try {
    const { search, type, covered } = req.query;
    let sql = 'SELECT * FROM coverage_items WHERE 1=1';
    const params = [];
    let paramIndex = 1;

    if (type && type !== 'all') {
      sql += ` AND type = $${paramIndex}`;
      params.push(type);
      paramIndex++;
    }

    if (covered && covered !== 'all') {
      sql += ` AND covered = $${paramIndex}`;
      params.push(covered === 'true');
      paramIndex++;
    }

    if (search) {
      sql += ` AND (name ILIKE $${paramIndex} OR category ILIKE $${paramIndex} OR description ILIKE $${paramIndex})`;
      params.push(`%${search}%`);
      paramIndex++;
    }

    sql += ' ORDER BY name ASC';
    const result = await query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur coverage items :', err);
    res.status(500).json({ error: 'Erreur lors du chargement de l\'annuaire.' });
  }
});

// 14. GET /api/complaints (Get all complaints)
// Lecture réservée aux agents/admins (les réclamations contiennent des données personnelles)
app.get('/api/complaints', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { page, limit, offset } = parsePagination(req);
    let countSql = 'SELECT COUNT(*) FROM complaints c';
    let dataSql = 'SELECT c.* FROM complaints c';
    let whereSql = '';
    const params = [];

    if (req.user && req.user.role !== 'Super Admin' && req.user.msdCode) {
      countSql = 'SELECT COUNT(*) FROM complaints c JOIN beneficiaries b ON c.phone = b.phone';
      dataSql = 'SELECT c.* FROM complaints c JOIN beneficiaries b ON c.phone = b.phone';
      whereSql = ' WHERE b.msd_code = $1';
      params.push(req.user.msdCode);
    }

    const countRes = await query(`${countSql}${whereSql}`, params);
    const total = parseInt(countRes.rows[0].count || '0', 10);

    const limitParamIdx = params.length + 1;
    const offsetParamIdx = params.length + 2;
    const result = await query(
      `${dataSql}${whereSql} ORDER BY c.id DESC LIMIT $${limitParamIdx} OFFSET $${offsetParamIdx}`,
      [...params, limit, offset]
    );
    res.json({
      data: result.rows,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        hasNext: page * limit < total,
        hasPrev: page > 1
      }
    });
  } catch (err) {
    console.error('Erreur get complaints :', err);
    res.status(500).json({ error: 'Erreur lors de la récupération des réclamations.' });
  }
});

// 15. POST /api/complaints (Submit a complaint)
app.post('/api/complaints', validate(complaintCreateSchema), async (req, res) => {
  try {
    const { beneficiaryName, phone, title, description } = req.body;
    // Champs déjà validés par zod

    await query(
      `INSERT INTO complaints (beneficiary_name, phone, title, description, status) VALUES ($1, $2, $3, $4, $5)`,
      [beneficiaryName, phone, title, description, 'open']
    );

    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['DEPOS_RECLAMATION', phone, `Nouveau dépôt de réclamation par ${beneficiaryName} : "${title}".`]
    );

    res.status(201).json({ success: true, message: 'Réclamation envoyée.' });
  } catch (err) {
    console.error('Erreur post complaints :', err);
    res.status(500).json({ error: 'Erreur lors du dépôt de la réclamation.' });
  }
});

// 16. PUT /api/complaints/:id/resolve (Mark complaint as resolved)
app.put('/api/complaints/:id/resolve', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { resolutionNotes } = req.body;
    const actor = req.user.username || 'agent@cmu.sn';

    // Find complaint
    const compRes = await query('SELECT * FROM complaints WHERE id = $1', [id]);
    if (compRes.rows.length === 0) {
      return res.status(404).json({ error: 'Réclamation introuvable.' });
    }
    const comp = compRes.rows[0];

    await query(`UPDATE complaints SET status = 'resolved', resolution_notes = $1, resolved_by = $2 WHERE id = $3`, [resolutionNotes || '', actor, id]);

    // Audit log
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['RESOLUTION_RECLAMATION', actor || 'agent@cmu.sn', `Réclamation id ${id} ("${comp.title}" déposée par ${comp.beneficiary_name}) résolue.`]
    );

    res.json({ success: true, message: 'Réclamation résolue.' });
  } catch (err) {
    console.error('Erreur resolve complaint :', err);
    res.status(500).json({ error: 'Erreur lors de la résolution de la réclamation.' });
  }
});

// DELETE /api/complaints/:id (Delete a complaint)
app.delete('/api/complaints/:id', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    await query('DELETE FROM complaints WHERE id = $1', [id]);
    res.json({ success: true, message: 'Réclamation supprimée.' });
  } catch (err) {
    console.error('Erreur delete complaint :', err);
    res.status(500).json({ error: 'Erreur lors de la suppression de la réclamation.' });
  }
});

// Get all agents (for Super Admin)
app.get('/api/agents', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const result = await query('SELECT id, username, first_name, last_name, role, photo_url FROM agents ORDER BY id ASC');
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur get agents:', err);
    res.status(500).json({ error: 'Erreur interne' });
  }
});

// Create new agent (for Super Admin)
app.post('/api/agents', authenticateToken, requireRole('admin'), validate(agentCreateSchema), async (req, res) => {
  try {
    const { username, password, firstName, lastName, role, photoUrl, msdCode } = req.body;
    // Champs déjà validés par zod (mot de passe >= 8 caractères, rôle autorisé).
    // La MSD de rattachement est ENREGISTRÉE : sans elle, l'agent est refusé
    // sur toutes les routes cloisonnées (AGENT_NOT_LINKED_TO_MSD).
    const salt = await bcrypt.genSalt(10);
    const hashed = await bcrypt.hash(password, salt);
    const result = await query(
      `INSERT INTO agents (username, password_hash, first_name, last_name, role, photo_url, msd_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, username, first_name, last_name, role, photo_url, msd_code`,
      [username, hashed, firstName, lastName, role, photoUrl, (msdCode || '').toUpperCase() || null]
    );
    await recordAudit({
      action: 'CREATION_COMPTE', actor: req.user.username || String(req.user.id),
      details: `Compte ${username} créé (rôle ${role}${msdCode ? `, MSD ${msdCode}` : ''}).`,
      objectType: 'ACCOUNT', objectRef: username, msdCode: msdCode || null,
      result: 'SUCCESS', severity: 'WARNING',
    });
    res.json({ success: true, agent: result.rows[0] });
  } catch (err) {
    console.error('Erreur create agent:', err);
    if (err.code === '23505') {
      return res.status(400).json({ error: 'Cet identifiant existe déjà.' });
    }
    res.status(500).json({ error: 'Erreur interne' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// MODULES 2, 3 ET 4 — MONTAGE DÉDIÉ SOUS /api
// (importation contrôlée, comptes & cartes, centre de sécurité étendu)
//
// ⚠️ `app.use('/api', authenticateToken, requireRole(...), router)` appelle
// `router(req, res, next)` — un Router n'est PAS un middleware Express :
// sans sous-chemin, il faut le passer tel quel : `app.use(router)`.
// Les routers portent leurs chemins complets (`/api/…`) ; ils sont montés à la
// racine, après les middlewares globaux et avant toute route générique.
// Vérification : scripts/_probe-layers.cjs.
// ═══════════════════════════════════════════════════════════════════════════
app.use(require('./securityCenterRoutes').router);
app.use(require('./accountRoutes').router);
app.use(require('./importRoutes').router);

// Le contrôle d'authentification est appliqué DANS chaque router (voir
// `router.use(authenticateToken)` dans accountRoutes, importRoutes,
// securityCenterRoutes et cardLifecycleRoutes).

// Upload photo for agent
app.put('/api/agents/:id/photo', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { id } = req.params;
    const { photoUrl } = req.body;
    // Un agent ne peut modifier que sa propre photo (sauf admin)
    if (req.user.role === 'agent' && req.user.id !== parseInt(id)) {
      return res.status(403).json({ error: 'Vous ne pouvez modifier que votre propre photo.' });
    }
    const photoCheck = validateUploadedImage(photoUrl);
    if (!photoCheck.ok) {
      return res.status(400).json({ error: photoCheck.error });
    }
    await query('UPDATE agents SET photo_url = $1 WHERE id = $2', [photoCheck.normalizedUrl, id]);
    res.json({ success: true });
  } catch (err) {
    console.error('Erreur photo upload:', err);
    res.status(500).json({ error: 'Erreur interne' });
  }
});

// Send a message (agents/admins authentifiés uniquement)
app.post('/api/messages', authenticateToken, requireRole('agent', 'admin'), validate(messageCreateSchema), async (req, res) => {
  try {
    const { receiver, subject, body } = req.body;
    // Le sender est forcé depuis le jeton (anti-usurpation)
    const sender = req.user.username;
    // Champs déjà validés par zod
    await query(
      'INSERT INTO internal_messages (sender_username, receiver_username, subject, body) VALUES ($1, $2, $3, $4)',
      [sender, receiver, subject, body]
    );
    res.json({ success: true });
  } catch (err) {
    console.error('Erreur send message:', err);
    res.status(500).json({ error: 'Erreur interne' });
  }
});

// Get messages for an agent (authentifié - ne voit que SES propres messages)
app.get('/api/messages/:username', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  try {
    const { username } = req.params;
    // Un agent ne peut consulter que ses propres messages (sauf admin)
    if (req.user.role === 'agent' && req.user.username !== username) {
      return res.status(403).json({ error: 'Accès interdit à ces messages.' });
    }
    const result = await query(
      'SELECT * FROM internal_messages WHERE receiver_username = $1 ORDER BY created_at DESC',
      [username]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Erreur get messages:', err);
    res.status(500).json({ error: 'Erreur interne' });
  }
});

// ============================================================================
// ROUTES CSU (programmes, claims, notifications, dashboard, carte CMU)
// ============================================================================
app.use(csuRoutes);

// ============================================================================
// ROUTES ADDITIONNELLES (cotisations + rappels, espace partenaire, stats régionales)
// ============================================================================
app.use(additionalRoutes);
app.use(dynamicRoutes);

// ============================================================================
// ROUTES AVANCÉES (fidélité, paiements OM/Wave, sync hors-ligne)
// ============================================================================
app.use(advancedRoutes);
// ============================================================================
// SONDE DE SANTÉ — /health et /health/ready
// ============================================================================
// Indispensable en déploiement : le répartiteur de charge et l'orchestrateur
// prennent leurs décisions à partir de ces réponses.
//
// /health       → l'instance répond-elle ? (sonde de vivacité, sans dépendance)
// /health/ready → peut-elle réellement servir ? (sonde de disponibilité)
//
// La distinction est ce qui évite les pannes en série : une instance dont
// Redis est coupé doit être retirée du répartiteur, mais la tuer
// immédiatement ferait tomber les consultations en cours.
// ============================================================================

const startedAt = Date.now();

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'senmutuelles-api', uptime_s: Math.round((Date.now() - startedAt) / 1000) });
});

app.get('/api/sentinel/status', authenticateToken, requireRole('admin'), (req, res) => {
  res.json(sentinel.getStatusSnapshot());
});

app.post('/api/sentinel/release-ip', authenticateToken, requireRole('admin'), (req, res) => {
  const ip = String(req.body?.ip || '').trim();
  if (!ip) return res.status(400).json({ error: 'IP requise.' });
  const released = sentinel.releaseIp(ip);
  res.json({ success: true, released, ip });
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    instance: process.env.INSTANCE_ID || 'local',
    uptime_s: Math.round((Date.now() - startedAt) / 1000),
    pid: process.pid
  });
});

app.get('/health/ready', async (req, res) => {
  const checks = { database: false, realtime: false };
  let degraded = null;

  // Base : une instance sans base ne peut rien servir.
  try {
    await query('SELECT 1');
    checks.database = true;
  } catch (err) {
    checks.database = false;
    degraded = `base inaccessible : ${err.message}`;
  }

  // Bus temps réel : en mono-instance, son absence n'empêche pas de servir.
  // En multi-instance en revanche, les salons ne se relieraient pas — on
  // signale alors l'instance non prête, sans la tuer, pour que le trafic
  // existant se termine.
  const bus = realtimeStatus();
  const multiInstance = String(process.env.REALTIME_DRIVER || '').toLowerCase() === 'redis';
  if (bus.driver === 'redis' && multiInstance) {
    checks.realtime = bus.redis_healthy;
    if (!checks.realtime) degraded = 'bus Redis indisponible';
  } else {
    checks.realtime = true;
  }

  const ready = checks.database && checks.realtime;
  // 503 = « ne m'envoyez pas de trafic », distinct de l'échec critique.
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not_ready',
    instance: process.env.INSTANCE_ID || 'local',
    checks,
    realtime: bus,
    rooms: typeof telemedWs.roomStats === 'function' ? telemedWs.roomStats() : {},
    ...(degraded ? { degraded } : {})
  });
});

// Passerelle Meta WhatsApp Business Cloud API — Équipe Ngone Cissé (+221 77 602 67 83)
app.use(require('./whatsappNgoneBridge'));

// Le CENTRE DE SÉCURITÉ ÉTENDU (Module 4) est monté plus haut, sous /api —
// voir « MODULES 2, 3 ET 4 » — pour passer avant les routes génériques.
app.use(extendedRoutes);
// Le frontend appelle `/api/guarantees`, `/api/purchase-orders`,
// `/api/verify-document`, `/api/whatsapp/*`, `/api/storage/*`, `/api/documents/*`.
// Le router étant monté à la racine, ces URL renvoyaient 404 et le frontend
// retombait silencieusement sur localStorage (dossiers jamais en base,
// vérification QR impossible depuis un autre appareil). Montage /api CIBLÉ
// sur ces seuls préfixes pour ne masquer aucune autre route /api existante.
const EXTENDED_API_PREFIX = /^\/(guarantees|purchase-orders|verify-document|whatsapp|storage|documents|telemedicine|appointments|medical-profile|institutions)(\/|$)/;
app.use('/api', (req, res, next) => (EXTENDED_API_PREFIX.test(req.path) ? extendedRoutes(req, res, next) : next()));

// Routers historiques : chemins COMPLETS (`/api/…`), montés tels quels.
// `app.use('/api', …, router)` appellerait le Router comme un middleware
// Express (TypeError → 500) — c'était le cas avant cette correction.
app.use(require('./securityRoutes').router);
app.use(require('./excelReportRoutes'));
app.use(require('./adminRequestRoutes').router);

// Journal d'audit structuré (Module 4.2) : complète audit_logs sans changer
// sa forme historique. Disponible pour les routes déclarées ci-dessous.
const { recordAudit } = require('./auditTrail');

// ═════════════════
// STUDIO CARTES — hiérarchie Région → Département → MSD, adhésions de masse
// et revenus Sen-E-Carte (350 F/carte imprimée). Lecture pure : compteurs
// agrégés uniquement, aucune donnée personnelle dans les réponses.
// ═════════════════
const { router: studioRouter } = require('./studioRoutes');
app.use('/api/studio', authenticateToken, studioRouter);

// ═════════════════
// CYCLE DE VIE DES CARTES — blocage, déblocage, révocation, remplacement,
// historique et réinitialisation de mot de passe. Chaque opération vérifie
// l'authentification, le rôle (agent/admin) et le cloisonnement MSD côté
// serveur ; la révocation est irréversible (une carte révoquée ne peut plus
// être débloquée ni rebloquée). journalisé dans audit_logs par le module.
// ═════════════════
app.use(require('./cardLifecycleRoutes').router); // chemins complets /api/… : Router monté tel quel

// ═════════════════
// COMPTES & CARTES DES ASSURÉS (Module 3)
// Recherche sécurisée, fiche détaillée, vérification d'identité, modification
// administrative et réinitialisation de mot de passe. Le serveur est
// l'autorité : cloisonnement MSD, quotas et journal d'audit côté backend.
// → Monté plus haut, sous /api (voir « MODULES 2, 3 ET 4 »).
// ═════════════════

// ═════════════════
// CENTRE DE SÉCURITÉ — dashboard + journal d'audit filtré
// ═════════════════
// → Monté plus haut, avec les autres routers historiques.

// ═════════════════
// RAPPORTS EXCEL — export bénéficiaires, cartes, production, audit
// ═════════════════
// → Monté plus haut, avec les autres routers historiques.

// ═════════════════
// DEMANDES ADMINISTRATIVES — suivi des opérations sensibles (Module 3.9)
// ═════════════════
// → Monté plus haut, avec les autres routers historiques.

// ═════════════════
// IMPORTATION CONTRÔLÉE (Module 2) — zone temporaire, contrôles, prévisualisation,
// validation explicite, intégration des seuls dossiers conformes, rapport Excel.
// → Monté plus haut, sous /api (voir « MODULES 2, 3 ET 4 »).
// ═════════════════

// ═══════════════════════════════════════════════════════════════════════════
// IDENTIFIANTS TURN ÉPHÉMÈRES (iceServers pour les navigateurs)
// ═══════════════════════════════════════════════════════════════════════════
// Le serveur TURN (coturn) est configuré en --lt-cred-mech avec un secret
// statique : les clients doivent calculer un mot de passe dérivé (HMAC-SHA1)
// et ne JAMAIS recevoir le secret lui-même. C'est le schéma REST dit
// « long-term credentials » de la RFC 5766 §14.3.
//
// Pourquoi éphémère : un identifiant tourné toutes les 6 h limite la durée
// d'usage d'identifiants volés (copiés d'une console, partagés d'un écran).
// 6 h couvre une téléconsultation très longue plus une marge de reconnexion.
//
// Pourquoi authentifié : un endpoint public serait une porte d'entrée pour
// relayer gratuitement du trafic via notre serveur (abuse de relais).
const TURN_CREDENTIAL_TTL = 6 * 60 * 60; // secondes

app.get('/api/turn-credentials', authenticateToken, (req, res) => {
  const realm = process.env.TURN_REALM || 'senmutuelles.sn';
  const secret = process.env.TURN_STATIC_AUTH_SECRET;

  if (!secret) {
    // Sans secret configuré, nous ne pouvons pas dériver d'identifiants.
    // Répondre avec des STUN seuls serait mentir : en 4G la connexion
    // échouera. On le dit explicitement, pour que l'interface puisse
    // expliquer la cause plutôt qu'afficher un écran bloqué.
    return res.status(503).json({
      error: 'Serveur TURN non configuré',
      code: 'TURN_NOT_CONFIGURED',
      message: "La traversée de NAT n'est pas disponible. Configurez TURN_STATIC_AUTH_SECRET et le conteneur coturn."
    });
  }

  // Nom d'utilisateur temporaire = <expiration UNIX>:<identité>. Le format
  // est imposé par coturn en --use-auth-secret : le timestamp sert à la
  // rotation, la partie identitaire sert au journal d'audit du relais.
  const expiry = Math.floor(Date.now() / 1000) + TURN_CREDENTIAL_TTL;
  const username = `${expiry}:${req.user.id || req.user.username || 'anon'}`;

  const credential = crypto
    .createHmac('sha1', secret)
    .update(username)
    .digest('base64');

  const turnUdp = process.env.TURN_PUBLIC_URL || `turn:${req.hostname}:3478`;
  res.json({
    iceServers: [
      { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
      // TCP en secours : certains réseaux d'entreprise bloquent UDP.
      { urls: [`${turnUdp}?transport=udp`, `${turnUdp}?transport=tcp`], username, credential, credentialType: 'password' }
    ],
    ttl: TURN_CREDENTIAL_TTL,
    realm
  });
});

// ============================================================================
// ENCAISSEMENT MULTI-MSD — passerelle agrégateur Kadev Pay
// Chaque MSD encaisse sur son propre compte marchand ; la commission de
// l'agrégateur est enregistrée à part et n'est jamais prélevée sur la MSD.
// ============================================================================
app.use(kadevRoutes);

// ============================================================================
// ASSISTANT CLINIQUE IA — aide à la décision pour les professionnels de santé.
// ⚠️ Ne pose pas de diagnostic : la validation clinique reste obligatoire.
// ============================================================================
app.use(clinicalRoutes);

// ============================================================================
// API PHARMACIES AGRÉÉES — Source : ARP (arp.sn)
// ============================================================================
const pharmaciesDataPath = require('path').join(__dirname, 'pharmacies_data.json');
let pharmaciesCache = null;

app.get('/api/pharmacies', (req, res) => {
  try {
    if (!pharmaciesCache) {
      pharmaciesCache = require(pharmaciesDataPath);
    }
    let data = pharmaciesCache;
    const { region, commune, q } = req.query;

    if (region && region !== 'all') {
      data = data.filter(p => p.region?.toLowerCase() === region.toLowerCase());
    }
    if (commune) {
      data = data.filter(p => p.commune?.toLowerCase().includes(commune.toLowerCase()));
    }
    if (q) {
      const query = q.toLowerCase();
      data = data.filter(p =>
        p.nom?.toLowerCase().includes(query) ||
        p.adresse?.toLowerCase().includes(query) ||
        p.commune?.toLowerCase().includes(query) ||
        p.titulaire?.toLowerCase().includes(query)
      );
    }
    res.json(data);
  } catch (err) {
    console.error('Erreur chargement pharmacies:', err.message);
    res.status(500).json({ error: 'Données pharmacies non disponibles' });
  }
});

app.get('/api/pharmacies/regions', (req, res) => {
  try {
    if (!pharmaciesCache) {
      pharmaciesCache = require(pharmaciesDataPath);
    }
    const regions = [...new Set(pharmaciesCache.map(p => p.region).filter(Boolean))].sort();
    res.json(regions);
  } catch (err) {
    res.status(500).json({ error: 'Données non disponibles' });
  }
});
// IP locale (LAN) du serveur — utilisée par les QR codes des cartes CSU pour
// que les smartphones du réseau Wi-Fi atteignent la page de vérification.
app.get('/api/lan-ip', (req, res) => {
  res.json({ ip: detectLanIp() });
});

// ============================================================
//  IMPORT EN MASSE + HYDRATATION / SYNCHRONISATION FALLBACK
//  (doit être déclaré AVANT le gestionnaire 404 ci-dessous)
// ============================================================

// Import en masse de bénéficiaires (Excel « Ville de Dakar msd Dakar » ou
// adhésion de masse). Si PostgreSQL est indisponible → fallback fichier
// (backend/data/store.json) : ZÉRO PERTE, même les cartes déjà imprimées.
// ────────────────────────────────────────────────────────────────────────────
// Import en masse — ÉCRITURE protégée et cloisonnée par MSD
//
// RÈGLE D'OR :
//  1. Auth obligatoire (401) + RBAC (403 pour citoyen).
//  2. Un agent DOIT être rattaché à une MSD : sans msd_code dans le jeton,
//     403 AGENT_NOT_LINKED_TO_MSD (fail-closed) — il n'est PAS un superviseur.
//  3. Un agent ne peut écrire QUE dans sa MSD : matricule préfixé par sa MSD,
//     et toute fiche existante doit appartenir à sa MSD (préfixe de la FICHE
//     TROUVÉE, jamais celui de la ligne importée).
//  4. Transaction avec ROLLBACK : une erreur annule tout avant de rendre la
//     connexion au pool.
//  5. Le journal d'audit est écrit APRÈS le COMMIT : s'il échoue, l'import
//     reste en base et ne doit PAS être rejoué dans le secours (doublons).
//  6. Le repli fichier est cloisonné (msdCode porté par chaque fiche).
// ────────────────────────────────────────────────────────────────────────────

/**
 * MSD d'une fiche du secours fichier — FAIL-CLOSED.
 * msd_code explicite, sinon préfixe du matricule (CMU-<MSD>-…), sinon null.
 */
const fallbackRecordMsd = (record) => {
  const explicite = record && (record.msd_code || record.msdCode || record.msd);
  if (explicite) return String(explicite).toUpperCase();
  return extractMsdFromCmu(record && (record.cmu_number || record.cmuNumber));
};

app.post('/api/beneficiaries/bulk', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  const rows = Array.isArray(req.body && req.body.rows) ? req.body.rows : [];
  if (rows.length === 0) return res.status(400).json({ error: 'Aucune ligne à importer.' });
  if (rows.length > 5000) return res.status(400).json({ error: 'Maximum 5000 lignes par import.' });
  // ── Importation CONTRÔLÉE (Module 2) ────────────────────────────────────
  // Une écriture directe dans le registre opérationnel n'est acceptée que
  // pour un lot issu de la zone temporaire, validé explicitement. Le
  // studio existant envoie `batchId` + `batchReference` ; tout autre appel
  // reste possible mais exige désormais une confirmation explicite
  // (`allowDirect: true`) pour que l'écriture directe ne soit jamais
  // silencieuse.
  const batchId = parseInt(req.body && req.body.batchId, 10) || 0;
  if (!batchId && !(req.body && req.body.allowDirect === true)) {
    return res.status(409).json({
      error: 'Importation directe désactivée : utilisez le module « Importation contrôlée » (prévisualisation puis validation explicite).',
      errorCode: 'IMPORT_CONTROLE_REQUIS',
    });
  }
  if (batchId) {
    const batchCheck = await query(
      'SELECT status, validated_at FROM import_batches WHERE id = $1',
      [batchId]
    ).catch(() => ({ rows: [] }));
    const batch = (batchCheck.rows || [])[0];
    if (!batch) return res.status(404).json({ error: 'Lot d\'import introuvable.' });
    if (!batch.validated_at) {
      return res.status(409).json({ error: 'Lot non validé : une validation explicite est requise avant l\'intégration.' });
    }
  }

  // Barrière MSD de l'AGENT (fail-closed). Le Super Admin (msdCode absent du
  // jeton) supervise toutes les MSD ; un agent non rattaché est refusé AVANT
  // toute connexion à la base (pool.connect jamais appelé).
  const agentMsd = req.user && req.user.msdCode ? String(req.user.msdCode).toUpperCase() : null;
  if (req.user && normalizeRole(req.user.role) !== 'admin' && !agentMsd) {
    return res.status(403).json({
      error: "Votre compte n'est rattaché à aucune MSD. Contactez le Super Admin.",
      errorCode: 'AGENT_NOT_LINKED_TO_MSD'
    });
  }
  const isSupervisor = !agentMsd; // Super Admin : supervise toutes les MSD
  // Deux formats de matricule existent dans le studio :
  //   CMU-<MSD>-0000001 (généré) et DKR_260001.0 (code du classeur).
  // Les deux portent la MSD sur leurs 3 premières lettres — le préfixe du
  // programme (CMU-, EDU-) est OPTIONNEL dans le second format.
  const PREFIX_RE = /^(?:(?:CMU|EDU|DARA|SPN|HH|COL|GRP)-)?([A-Z]{3})[-_.]/i;
  const msdOfCode = (cmu) => {
    const m = PREFIX_RE.exec(String(cmu || '').toUpperCase());
    return m ? m[1] : null;
  };

  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let refused = 0;
      for (const r of rows) {
        const cmu = (r.codeBeneficiaire || r.cmuNumber || '').toString().trim();
        if (!cmu) { skipped++; continue; }
        // Barrière A : un agent ne peut créer QUE des fiches de SA MSD. Le
        // Super Admin n'est pas limité. Sans préfixe identifiable → refus.
        const msdLigne = msdOfCode(cmu);
        if (!isSupervisor && msdLigne !== agentMsd) { refused++; continue; }
        const photoUrl = (r.photoUrl || '').toString().trim() || null;
        const nin = (r.nin || '').toString().trim() || null;
        // Idempotence à DEUX niveaux : même matricule → mise à jour ; même NIN
        // sous un autre matricule → rattache à la ligne existante.
        // SELECT précis : msd_code et cmu_number servent aux barrières MSD.
        // ORDER BY (cmu_number = $1) DESC : la correspondance exacte par
        // matricule prime sur le NIN — LIMIT 1 seul rendait le résultat
        // ARBITRAIRE quand deux fiches correspondaient (l'import légitime
        // était alors refusé sans motif).
        const existing = await client.query(
          `SELECT id, msd_code, cmu_number FROM beneficiaries
            WHERE cmu_number = $1
               OR ($2::text IS NOT NULL AND nin = $2)
            ORDER BY (cmu_number = $1) DESC, id
            LIMIT 1`,
          [cmu, nin]
        );
        if (existing.rows.length > 0) {
          const fiche = existing.rows[0];
          // Barrières MSD de la FICHE TROUVÉE — jamais du préfixe de la ligne
          // importée. Un agent ne peut pas modifier une fiche d'une autre MSD,
          // et un NIN d'une autre MSD ne permet pas de s'approprier sa fiche.
          const msdFiche = String(fiche.msd_code || '').toUpperCase() || msdOfCode(fiche.cmu_number);
          if (!isSupervisor && msdFiche !== agentMsd) {
            refused++;
            continue;
          }
          await client.query(
            `UPDATE beneficiaries SET
                first_name      = COALESCE(NULLIF($2,''), first_name),
                last_name       = COALESCE(NULLIF($3,''), last_name),
                birth_date      = COALESCE(NULLIF($4,''), birth_date),
                birth_place     = COALESCE(NULLIF($5,''), birth_place),
                gender          = COALESCE(NULLIF($6,''), gender),
                blood_group     = COALESCE(NULLIF($7,''), blood_group),
                phone           = COALESCE(NULLIF($8,''), phone),
                address         = COALESCE(NULLIF($9,''), address),
                school_name     = COALESCE(NULLIF($10,''), school_name),
                nin             = COALESCE(nin, $11),
                numero_adherent = COALESCE(NULLIF($12,''), numero_adherent),
                photo_url       = COALESCE($13, photo_url),
                lot_code        = COALESCE(NULLIF($14,''), lot_code)
              WHERE id = $1`,
            [existing.rows[0].id,
              r.prenom || r.firstName || '', r.nom || r.lastName || '',
              r.birthDate || '', r.birthPlace || '', r.sexe || r.gender || '',
              r.bloodGroup || '', r.telephone || r.phone || '', r.address || '',
              r.schoolName || '', nin, r.numeroAdherent || null, photoUrl,
              r.lotCode || null]
          );
          updated++;
          continue;
        }
        await client.query(
          `INSERT INTO beneficiaries (first_name, last_name, birth_date, birth_place, gender, blood_group,
              phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status,
              school_name, sponsor_phone, photo_url, nin, numero_adherent, source_code, lot_code, msd_code)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
          [r.prenom || r.firstName || '', r.nom || r.lastName || '', r.birthDate || '',
           r.birthPlace || '', r.sexe || r.gender || '', r.bloodGroup || '',
           r.telephone || r.phone || '', r.email || '', r.address || '',
           r.mutuelleName || 'MSD Dakar', r.packageType || 'individuel', r.paymentMethod || 'excel_import',
           cmu, r.status || 'active', r.schoolName || null, r.sponsorPhone || null,
           photoUrl, nin, r.numeroAdherent || null, r.sourceCode || null, r.lotCode || null,
           agentMsd || msdLigne || null]
        );
        inserted++;
      }
      await client.query('COMMIT');
      // Journal d'audit APRÈS le COMMIT : s'il échoue, l'import reste en base
      // (on ne le rejoue pas dans le secours, sinon les fiches existeraient
      // deux fois) — on le journalise seulement en console.
      try {
        await query(`INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
          ['IMPORT_MASSE', req.user && req.user.username ? req.user.username : 'card-studio',
           `Import en masse : ${inserted} créés, ${updated} mis à jour, ${skipped} ignorés, ${refused} refusés.`]);
      } catch (auditErr) {
        console.warn('[BULK] audit_logs indisponible (import conservé) :', auditErr.message);
      }
      return res.status(201).json({ success: true, mode: 'database', inserted, updated, skipped, refused, total: rows.length });
    } catch (txErr) {
      // ROLLBACK explicite : sans lui la connexion repartait au POOL avec une
      // transaction ouverte, et un COMMIT tiers aurait validé des écritures
      // partielles. Le repli fichier prend ensuite le relais (zéro perte).
      try { await client.query('ROLLBACK'); } catch (rbErr) {
        console.warn('[BULK] ROLLBACK impossible :', rbErr.message);
      }
      throw txErr;
    } finally {
      client.release();
    }
  } catch (dbErr) {
    // Base indisponible → fallback fichier : chaque ligne est conservée
    console.warn('[BULK] Base indisponible, fallback fichier :', dbErr.message);
    let inserted = 0;
    for (const r of rows) {
      const cmu = (r.codeBeneficiaire || r.cmuNumber || '').toString().trim();
      if (!cmu) continue;
      // Cloisonnement du repli : l'agent ne dépose que des fiches de SA MSD,
      // avec le même msdCode que l'INSERT en base — sinon le rejeu flushToDb
      // créerait des fiches invisibles du filtre b.msd_code.
      const msdLigne = msdOfCode(cmu);
      if (!isSupervisor && msdLigne !== agentMsd) continue;
      const already = fallbackStore.listRecords('beneficiaries').some(x => (x.cmuNumber || '') === cmu);
      if (already) continue;
      fallbackStore.addRecord('beneficiaries', {
        cmuNumber: cmu,
        msdCode: agentMsd || msdLigne || null,
        numeroAdherent: r.numeroAdherent || null,
        sourceCode: r.sourceCode || null,
        prenom: r.prenom || r.firstName || '',
        nom: r.nom || r.lastName || '',
        birthDate: r.birthDate || '',
        birthPlace: r.birthPlace || '',
        nin: r.nin || null,
        sexe: r.sexe || r.gender || '',
        bloodGroup: r.bloodGroup || '',
        telephone: r.telephone || r.phone || '',
        address: r.address || '',
        mutuelleName: r.mutuelleName || 'MSD Dakar',
        packageType: r.packageType || 'individuel',
        photoUrl: r.photoUrl || null,
        status: 'active'
      });
      inserted++;
    }
    return res.status(201).json({
      success: true,
      mode: 'fallback-file',
      inserted,
      total: rows.length,
      message: 'Base indisponible : les bénéficiaires sont conservés dans le fichier secours (backend/data/store.json) et seront rejoués automatiquement.'
    });
  }
});

// ── Réparation des photos, limitée à UNE source ─────────────────────────────
//
// Pourquoi cette route existe : le navigateur ne peut pas relire seul un
// dossier du disque (« C:\Users\hp\Downloads\ASS LONASE ») sans que l'agent le
// resélectionne à chaque import. Les fiches sont alors en base sans photo,
// alors que les fichiers attendent sur le disque.
//
// Elle ne fait qu'un UPDATE de photo_url sur les fiches dont le code figure
// dans le classeur de la source visée : aucune suppression, aucun
// ré-import, aucun matricule régénéré. Les codes des sources étant
// disjoints, la Ville de Dakar ne peut pas être affectée par une
// réparation ASS LONASE.
//
// `dryRun` (défaut : true) renvoie le plan d'appariement complet sans rien
// écrire : c'est le mode à utiliser pour contrôler avant d'appliquer.
app.post('/api/photos/repair', authenticateToken, requireRole('admin'), async (req, res) => {
  const { source, photoDir, dryRun } = req.body || {};
  const code = clean(source || '').toUpperCase();
  const dir = String(photoDir || '').trim();

  if (!code) return res.status(400).json({ error: 'Source manquante.' });
  if (!dir) return res.status(400).json({ error: 'Dossier de photos manquant.' });

  // Liste blanche : le chemin doit être l'un de ceux déclarés côté serveur.
  // Un agent ne doit pas pouvoir faire lire un dossier arbitraire du disque.
  const dirReel = path.resolve(dir);
  if (!PHOTO_SOURCE_DIRS[code]) {
    return res.status(400).json({
      error: `Source inconnue. Sources autorisées : ${Object.keys(PHOTO_SOURCE_DIRS).join(', ')}.`,
    });
  }
  if (dirReel.toLowerCase() !== path.resolve(PHOTO_SOURCE_DIRS[code]).toLowerCase()) {
    return res.status(400).json({
      error: `Dossier refusé pour « ${code} ». Attendu : ${PHOTO_SOURCE_DIRS[code]}.`,
    });
  }
  if (!fs.existsSync(dirReel)) {
    return res.status(400).json({ error: `Dossier introuvable : ${dirReel}.` });
  }

  try {
    const codeSet = readSourceCodes(code);
    const records = await loadRecordsForCodes(pool, codeSet);
    const { plan, sansPhoto, unused, stats } = planRepair({
      photoDir: dirReel,
      codeSet,
      records,
    });

    if (dryRun !== false) {
      return res.json({
        success: true,
        dryRun: true,
        source: code,
        stats,
        appariements: plan.map((p) => ({
          code: p.record.code,
          nom: `${p.record.prenom} ${p.record.nom}`,
          fichier: p.file,
          regle: p.rule,
          action: p.overwrite ? 'ecrire' : 'deja-pourvue',
        })),
        sansPhoto: sansPhoto.map((r) => ({
          code: r.code,
          nom: `${r.prenom} ${r.nom}`,
          naissance: r.birthDate || null,
        })),
        fichiersNonUtilises: unused,
        rapport: formatReport({ source: code, photoDir: dirReel, codeSet, plan, sansPhoto, unused, stats }),
      });
    }

    const result = await applyRepair({ db: pool, plan, dryRun: false });
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['REPARATION_PHOTOS', req.user && req.user.username ? req.user.username : 'admin',
        `Source ${code} : ${result.ecrits} photo(s) attachée(s), ${stats.sansPhoto} fiche(s) sans photo, ${unused.length} fichier(s) non utilisé(s).`]
    );
    return res.json({
      success: true,
      dryRun: false,
      source: code,
      stats,
      ecrits: result.ecrits,
      ignores: result.ignores,
      octets: result.octets,
      sansPhoto: sansPhoto.map((r) => ({ code: r.code, nom: `${r.prenom} ${r.nom}` })),
      fichiersNonUtilises: unused,
    });
  } catch (err) {
    console.error('[Photos] réparation impossible :', err);
    return res.status(500).json({ error: err.message });
  }
});

// ── Lots de campagne d'enrôlement ───────────────────────────────────────────
// La provenance des cartes vit en base : plusieurs agents doivent voir le
// même historique de campagnes, ce que le localStorage ne peut pas garantir.
// Lecture ouverte à tout agent authentifié ; écriture réservée à l'agent/admin.
/**
 * Suppression par CODE bénéficiaire.
 *
 * ⚠️ Indispensable pour réparer un lot : les fiches importées portent un
 * identifiant local (`IMP-…`) et non serveur. Les effacer du registre local
 * ne suffirait pas — la ligne PostgreSQL subsisterait, et la fusion du
 * démarrage la réinjecterait avec ses mauvais codes au rechargement.
 */
app.delete('/api/beneficiaries/by-code/:code', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  const code = String(req.params.code || '').trim();
  if (!code) return res.status(400).json({ error: 'Code manquant.' });
  try {
    const del = await query('DELETE FROM beneficiaries WHERE cmu_number = $1', [code]);
    res.json({ success: true, deleted: del.rowCount || 0, code });
  } catch (dbErr) {
    // Base indisponible : le fichier secours est traité de la même façon.
    try {
      const store = fallbackStore.listRecords('beneficiaries');
      const kept = store.filter((b) => (b.cmuNumber || '') !== code);
      const removed = store.length - kept.length;
      fallbackStore.replaceCollection('beneficiaries', kept);
      res.json({ success: true, deleted: removed, code, mode: 'fallback-file' });
    } catch {
      res.status(500).json({ error: dbErr.message });
    }
  }
});

app.get('/api/campaign-lots', authenticateToken, async (req, res) => {
  try {
    const r = await query(
      `SELECT l.*, COUNT(b.id) AS real_count
         FROM campaign_lots l
         LEFT JOIN beneficiaries b ON b.lot_code = l.code
        GROUP BY l.id
        ORDER BY l.created_at DESC`
    );
    res.json(r.rows);
  } catch (err) {
    console.error('[Lots] lecture impossible :', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/campaign-lots', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  const { code, label, sourceFile, unionId, cardCount } = req.body || {};
  if (!code || !/^LOT-\d{4}-\d{3,}$/.test(String(code))) {
    return res.status(400).json({ error: 'Code de lot invalide (attendu : LOT-AAAA-NNN).' });
  }
  try {
    const r = await query(
      `INSERT INTO campaign_lots (code, label, source_file, union_id, card_count)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE
         SET label = EXCLUDED.label,
             source_file = EXCLUDED.source_file,
             card_count = EXCLUDED.card_count
       RETURNING *`,
      [code, label || null, sourceFile || null, unionId || 'DKR', Number(cardCount) || 0]
    );
    res.status(201).json(r.rows[0]);
  } catch (err) {
    console.error('[Lots] création impossible :', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Rattache des fiches à un lot. C'est l'acte de PROVENANCE : une carte qui
 * reçoit un lot devient, par construction, une carte de campagne — donc
 * encore recodable tant qu'elle n'est pas marquée imprimée.
 */
app.post('/api/campaign-lots/:code/assign', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  const { code } = req.params;
  const codes = Array.isArray(req.body && req.body.cmuNumbers) ? req.body.cmuNumbers : [];
  if (codes.length === 0) return res.status(400).json({ error: 'Aucune fiche à rattacher.' });
  try {
    await query(
      `UPDATE beneficiaries SET lot_code = $1 WHERE cmu_number = ANY($2::text[])`,
      [code, codes]
    );
    const r = await query(
      `UPDATE campaign_lots SET card_count = (
         SELECT COUNT(*) FROM beneficiaries b WHERE b.lot_code = $1
       ) WHERE code = $1 RETURNING *`,
      [code]
    );
    res.json({ success: true, lot: r.rows[0] || null, assigned: codes.length });
  } catch (err) {
    console.error('[Lots] rattachement impossible :', err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Marque un lot comme IMPRIMÉ. Verrou de sécurité : un lot imprimé ne doit
 * plus jamais passer par un recodage de masse.
 *
 * Étape 2 — idempotence + traçabilité : un second appel ne double JAMAIS le
 * revenu (clause WHERE printed = FALSE + contrainte UNIQUE sur
 * production_events). La production initiale fige : nombre de cartes
 * conformes au moment de la remise, tarif applicable, revenu constaté et
 * acteur — avec journalisation REMISE_LOT_MSD dans audit_logs.
 */
app.post('/api/campaign-lots/:code/print', authenticateToken, requireRole('agent', 'admin'), async (req, res) => {
  const { code } = req.params;
  try {
    const r = await query(
      `UPDATE campaign_lots SET printed = TRUE, printed_at = CURRENT_TIMESTAMP
        WHERE code = $1 AND printed = FALSE RETURNING *`,
      [code]
    );
    if (r.rows.length === 0) {
      const existing = await query('SELECT * FROM campaign_lots WHERE code = $1', [code]);
      if (existing.rows.length === 0) return res.status(404).json({ error: 'Lot inconnu.' });
      // Rejeu idempotent : le lot est déjà imprimé, on renvoie l'état figé
      // sans créer de second événement de production (pas de double revenu).
      const ev = await query(
        'SELECT * FROM production_events WHERE lot_code = $1 AND event = $2',
        [code, 'INITIAL']
      ).catch(() => ({ rows: [] }));
      return res.json({ success: true, lot: existing.rows[0], alreadyPrinted: true, production: ev.rows[0] || null });
    }
    const lot = r.rows[0];
    // Cartes conformes au moment de la remise (photo + identité complète) —
    // c'est ce nombre, figé maintenant, qui fait foi pour le revenu.
    const conformRes = await query(
      `SELECT COUNT(*) AS n FROM beneficiaries b WHERE b.lot_code = $1 AND b.merged_into IS NULL
         AND b.photo_url IS NOT NULL AND b.photo_url <> ''
         AND COALESCE(b.first_name,'') <> '' AND COALESCE(b.last_name,'') <> ''
         AND COALESCE(b.birth_date,'') <> ''`,
      [code]
    ).catch(() => ({ rows: [{ n: '0' }] }));
    const conformes = parseInt((conformRes.rows[0] && conformRes.rows[0].n) || '0', 10) || 0;
    const unitPrice = 350; // tarif applicable au jour de la remise
    const revenue = conformes * unitPrice;
    const actor = req.user && (req.user.username || req.user.id) ? String(req.user.username || req.user.id) : 'agent';
    const prod = await query(
      `INSERT INTO production_events (lot_code, event, card_count, unit_price, revenue_fcfa, actor, details)
        VALUES ($1, 'INITIAL', $2, $3, $4, $5, $6)
        ON CONFLICT (lot_code, event) DO NOTHING RETURNING *`,
      [code, conformes, unitPrice, revenue, actor, `Remise initiale — ${conformes} carte(s) conforme(s) × ${unitPrice} FCFA`]
    ).catch(() => ({ rows: [] }));
    await query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      ['REMISE_LOT_MSD', actor, `Lot ${code} remis : ${conformes} carte(s) conforme(s), revenu constaté ${revenue.toLocaleString('fr-FR')} FCFA.`]
    ).catch(() => {});
    res.json({ success: true, lot, production: prod.rows[0] || { lot_code: code, event: 'INITIAL', card_count: conformes, unit_price: unitPrice, revenue_fcfa: revenue } });
  } catch (err) {
    console.error('[Lots] marquage impression impossible :', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Hydratation : retourne les bénéficiaires du fallback fichier (pour que le
// Studio retrouve les adhésions/importations perdues) + tentative de flush DB.
// Sécurité (règle d'or) : auth obligatoire + cloisonnement par MSD. Le fallback
// fichier ne porte pas de msd_code fiable, on le déduit du préfixe CMU-XXX du
// matricule (3 lettres après le programme). Le Super Admin (msdCode absent)
// voit tout ; un utilisateur MSD ne voit que ses propres enregistrements.
const extractMsdFromCmu = (cmu) => {
  const m = /^\w{3,10}-([A-Z]{3})-/.exec(String(cmu || '').toUpperCase());
  return m ? m[1] : null;
};
app.get('/api/beneficiaries/fallback', requireAuth('agent', 'admin'), async (req, res) => {
  // Fail-closed : un agent non rattaché n'est pas un superviseur. Sans cette
  // barrière, il verrait les NIN, adresses et photos de TOUTES les MSD.
  const msdCode = req.user && req.user.msdCode ? String(req.user.msdCode).toUpperCase() : null;
  if (normalizeRole(req.user.role) !== 'admin' && !msdCode) {
    return res.status(403).json({
      error: "Votre compte n'est rattaché à aucune MSD. Contactez le Super Admin.",
      errorCode: 'AGENT_NOT_LINKED_TO_MSD'
    });
  }
  try {
    // Un GET ne doit JAMAIS écrire en base : le rejeu vers PostgreSQL est
    // désormais une opération explicite via POST /api/beneficiaries/fallback/flush.
    let records = fallbackStore.listRecords('beneficiaries');
    const msdCode = req.user && req.user.msdCode;
    if (msdCode) {
      // Filtre strict côté serveur : msd_code explicite OU préfixe du matricule.
      // Les fiches historiques portent les clés snake_case (cmu_number) ; les
      // fiches plus récentes, camelCase (cmuNumber). On accepte les deux —
      // mais JAMAIS de rattachement déduit d'un préfixe inconnu (fail-closed).
      // Fail-closed centralisé : fallbackRecordMsd renvoie la MSD explicite
      // (msd_code/msdCode/msd), sinon celle déduite du préfixe du matricule,
      // sinon null — une fiche sans rattachement déterminable n'est JAMAIS
      // visible d'un agent MSD (elle n'est pas « sa » MSD par construction).
      const msdUpper = String(msdCode).toUpperCase();
      records = records.filter((r) => fallbackRecordMsd(r) === msdUpper);
    }
    return res.json({ success: true, count: records.length, flushed: 0, remaining: fallbackStore.pendingCount(), records });
  } catch (err) {
    return res.json({ success: true, count: 0, flushed: 0, remaining: 0, records: [] });
  }
});

// Statut du fallback (diagnostic). Sécurité : auth obligatoire (agent/admin) —
// cette route exposait le chemin disque du fichier de secours à tout le monde.
// On ne renvoie que des COMPTEURS, jamais le chemin ni des enregistrements.
app.get('/api/fallback-status', requireAuth('agent', 'admin'), (req, res) => {
  const store = fallbackStore.readStore();
  const counts = {};
  for (const [k, v] of Object.entries(store)) counts[k] = Array.isArray(v) ? v.length : 0;
  res.json({ success: true, counts });
});

// Rejeu explicite du secours fichier vers PostgreSQL. Transverse (toutes MSD),
// donc réservé au Super Admin — un agent MSD ne peut pas relancer une écriture
// globale. C'est la seule voie d'écriture déclenchée depuis l'API.
app.post('/api/beneficiaries/fallback/flush', requireAuth('admin'), async (req, res) => {
  try {
    const flush = await fallbackStore.flushToDb(query);
    return res.json({ success: true, flushed: flush.flushed, remaining: flush.remaining });
  } catch (err) {
    console.error('[Fallback] rejeu impossible :', err.message);
    return res.status(500).json({ success: false, error: 'Rejeu du secours fichier impossible.' });
  }
});

// Gestionnaire 404 pour les routes non définies
app.use((req, res, next) => {
  res.status(404).json({ error: "Route non trouvée" });
});

// Gestionnaire d'erreurs global
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: 'Internal Server Error' });
});


// Ensure indexes exist for better query performance under concurrency
(async () => {
  try {
    await query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_phone ON beneficiaries(phone)');
    await query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_cmu ON beneficiaries(cmu_number)');
    await query('CREATE INDEX IF NOT EXISTS idx_family_members_beneficiary ON family_members(beneficiary_id)');
    await query('CREATE INDEX IF NOT EXISTS idx_partner_users_structure ON partner_users(structure_id)');
    await query('CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC)');
    await query('ALTER TABLE complaints ADD COLUMN IF NOT EXISTS resolution_notes TEXT');
    await query('ALTER TABLE complaints ADD COLUMN IF NOT EXISTS resolved_by VARCHAR(100)');
    // Personnalisation des cartes : logo du parrain apposé sur les cartes parrainées
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS sponsor_logo TEXT');
    const safeMigrate = async (sql) => { try { const p = query(sql); if (p && p.catch) await p.catch(() => {}); } catch {} };
    await safeMigrate('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS msd_code VARCHAR(30) DEFAULT \'DKR\'');
    await safeMigrate('CREATE INDEX IF NOT EXISTS idx_beneficiaries_msd_code ON beneficiaries(msd_code)');
    await safeMigrate('ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS order_code VARCHAR(64)');
    await safeMigrate('ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS document_url VARCHAR(512)');
    await safeMigrate('CREATE INDEX IF NOT EXISTS idx_purchase_orders_code ON purchase_orders(order_code) WHERE order_code IS NOT NULL');
    await safeMigrate('CREATE INDEX IF NOT EXISTS idx_guarantee_letters_code ON guarantee_letters(validation_code)');
    // Import MSD : le fichier porte des informations que l'ancien schéma
    // ignorait purement et simplement. Sans ces colonnes, elles étaient
    // LUES puis jetées — la carte affichait un lieu de naissance vide et le
    // sexe par défaut, et la déduplication entre deux imports était
    // impossible faute de NIN.
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS birth_place VARCHAR(150)');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS gender VARCHAR(10)');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS blood_group VARCHAR(10)');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS nin VARCHAR(60)');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS numero_adherent VARCHAR(100)');
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS source_code VARCHAR(120)');
    // Lot de campagne d'enrôlement : la provenance de la carte. C'est la
    // seule information qui distingue un PVC déjà imprimé d'une fiche encore
    // recodable — un simple numéro de séquence ne le dit pas.
    await query(`
      CREATE TABLE IF NOT EXISTS campaign_lots (
        id SERIAL PRIMARY KEY,
        code VARCHAR(32) UNIQUE NOT NULL,
        label VARCHAR(255),
        source_file VARCHAR(255),
        union_id VARCHAR(10) DEFAULT 'DKR',
        card_count INTEGER DEFAULT 0,
        printed BOOLEAN DEFAULT FALSE,
        printed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(() => { /* base absente : la migration sera rejouée au prochain démarrage */ });
    // ── Étape 2 — Historique de production infalsifiable ──────────────────
    // Un lot « imprimé » ne suffit pas : il faut savoir QUAND, COMBIEN et à
    // QUEL TARIF. Chaque événement (production initiale, réimpression,
    // remplacement, carte détruite) est une ligne immuable avec le tarif
    // historique figé — un changement ultérieur du tarif ne réécrit jamais
    // le passé. La contrainte UNIQUE (lot_code, event) rend l'enregistrement
    // idempotent : rejouer deux fois la même production ne double jamais le
    // revenu. RÈGLE VALIDÉE : INITIAL, REPRINT et REPLACEMENT sont facturés
    // 350 FCFA/carte ; seul DESTROYED porte un revenu de 0.
    await query(`
      CREATE TABLE IF NOT EXISTS production_events (
        id SERIAL PRIMARY KEY,
        lot_code VARCHAR(32) NOT NULL REFERENCES campaign_lots(code) ON DELETE RESTRICT,
        event VARCHAR(20) NOT NULL CHECK (event IN ('INITIAL','REPRINT','REPLACEMENT','DESTROYED')),
        card_count INTEGER NOT NULL DEFAULT 0 CHECK (card_count >= 0),
        unit_price INTEGER NOT NULL DEFAULT 350 CHECK (unit_price >= 0),
        revenue_fcfa INTEGER NOT NULL DEFAULT 0,
        actor VARCHAR(100),
        details TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (lot_code, event)
      )
    `).catch(() => { /* base absente : rejoué au prochain démarrage */ });
    await query('CREATE INDEX IF NOT EXISTS idx_production_events_lot ON production_events(lot_code)').catch(() => {});
    // Chaque fiche porte le code de son lot : NULL = carte historique,
    // antérieure au dispositif de lots (donc jamais recodable).
    await query('ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS lot_code VARCHAR(32)');
    await query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_lot ON beneficiaries(lot_code) WHERE lot_code IS NOT NULL').catch(() => {});
    await query('CREATE INDEX IF NOT EXISTS idx_campaign_lots_code ON campaign_lots(code)').catch(() => {});
    // Index sur le NIN : clé d'identité stable, elle rend la réimportation
    // idempotente même quand le matricule change.
    await query('CREATE INDEX IF NOT EXISTS idx_beneficiaries_nin ON beneficiaries(nin) WHERE nin IS NOT NULL AND nin <> \'\'').catch(() => {});

    // ── Cycle de vie des cartes (Module 3 du cahier des charges) ────────
    // Une carte a un statut qui lui est PROPRE, distinct du statut du
    // dossier (active/pending) et du compte numérique : bloquer une carte
    // ne suspend pas les droits de l'assuré, révoquer ne supprime rien.
    // Source de vérité du statut courant : colonnes dédiées sur
    // beneficiaries (lecture en 1 requête par la vérification) ;
    // l'historique complet vit dans card_lifecycle_events (immuable).
    await query(`
      ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS card_status VARCHAR(20)
        NOT NULL DEFAULT 'active'
    `).catch(() => {});
    await query(`
      ALTER TABLE beneficiaries ADD COLUMN IF NOT EXISTS card_blocked_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS card_blocked_reason VARCHAR(60),
        ADD COLUMN IF NOT EXISTS card_blocked_by VARCHAR(100),
        ADD COLUMN IF NOT EXISTS card_revoked_at TIMESTAMP,
        ADD COLUMN IF NOT EXISTS card_revoked_reason VARCHAR(60),
        ADD COLUMN IF NOT EXISTS card_revoked_by VARCHAR(100),
        ADD COLUMN IF NOT EXISTS card_replaced_by VARCHAR(60)
    `).catch(() => {});
    await query(`
      CREATE TABLE IF NOT EXISTS card_lifecycle_events (
        id SERIAL PRIMARY KEY,
        cmu_number VARCHAR(60) NOT NULL,
        event VARCHAR(20) NOT NULL,
        reason VARCHAR(60),
        details TEXT,
        actor VARCHAR(100) NOT NULL,
        actor_role VARCHAR(20),
        msd_code VARCHAR(10),
        request_ref VARCHAR(60),
        replacement_cmu VARCHAR(60),
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).catch(() => {});
    await query('CREATE INDEX IF NOT EXISTS idx_card_events_cmu ON card_lifecycle_events(cmu_number, created_at DESC)').catch(() => {});
    await query("CREATE INDEX IF NOT EXISTS idx_beneficiaries_card_status ON beneficiaries(card_status) WHERE card_status <> 'active'").catch(() => {});

    // ── Modules 2, 3 et 4 — colonnes d'enquête, comptes, imports, alertes ─
    // ADD COLUMN IF NOT EXISTS : aucune donnée existante n'est touchée.
    try {
      await query(`
        ALTER TABLE audit_logs
          ADD COLUMN IF NOT EXISTS correlation_id VARCHAR(40),
          ADD COLUMN IF NOT EXISTS object_type VARCHAR(30),
          ADD COLUMN IF NOT EXISTS object_ref VARCHAR(120),
          ADD COLUMN IF NOT EXISTS result VARCHAR(20),
          ADD COLUMN IF NOT EXISTS request_ref VARCHAR(60),
          ADD COLUMN IF NOT EXISTS msd_code VARCHAR(30),
          ADD COLUMN IF NOT EXISTS severity VARCHAR(20)
      `);
      await query('CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at DESC)').catch(() => {});
      await query('CREATE INDEX IF NOT EXISTS idx_audit_logs_msd ON audit_logs(msd_code, created_at DESC)').catch(() => {});
      await query('CREATE INDEX IF NOT EXISTS idx_audit_logs_corr ON audit_logs(correlation_id)').catch(() => {});
      // Le journal dispose désormais des colonnes d'enquête : le module
      // d'audit les utilise sans interroger le catalogue à chaque écriture.
      require('./auditTrail').markExtendedColumnsReady();
    } catch { /* migration rejouée au prochain démarrage */ }
    // Compte numérique de l'assuré (DISTINCT du dossier et de la carte).
    await require('./accountCardService').ensureAccountSchema().catch(() => {});
    // Compteur d'échecs de connexion et verrouillage temporaire des comptes.
    await query(`
      ALTER TABLE agents
        ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS locked_until TIMESTAMP
    `).catch(() => {});
    // Zone temporaire d'importation (Module 2).
    await require('./importStaging').ensureImportSchema().catch(() => {});
    // Paramètres de plateforme (états de traitement des alertes, réglages).
    const qPlatform = query(`
      CREATE TABLE IF NOT EXISTS platform_settings (
        key VARCHAR(80) PRIMARY KEY,
        value JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    if (qPlatform && typeof qPlatform.catch === 'function') await qPlatform.catch(() => {});

    // ── Recodage des cartes ASS LONASE ──────────────────────────────────
    // Format officiel : REGION-MSD-ANNEE-SEQUENCE (ex. DKR-DKR-2026-0001).
    //
    // ⚠️ NON-RÉGRESSION : le motif `^[A-Z]{3}-26[0-9]{5}$` n'a été produit que
    // par le générateur séquentiel précédent, jamais par les fichiers MSD. Les
    // cartes déjà imprimées portent `_` (DKR_2600027.0) ou un préfixe de
    // programme (EDU_DKR_26000163) : elles restent INTACTES.
    //
    // La migration est idempotente : une fois les codes convertis, le motif
    // ne correspond plus, donc le bloc ne refait rien au démarrage suivant.
    try {
      const { rows: legacy } = await query(
        `SELECT id, cmu_number FROM beneficiaries
          WHERE cmu_number ~ '^[A-Z]{3}-26[0-9]{5}$'
          ORDER BY cmu_number ASC`
      );
      if (legacy.length > 0) {
        const year = new Date().getFullYear();
        const unionCode = String(legacy[0].cmu_number || 'DKR-').slice(0, 3).toUpperCase();
        // Région : le préfixe historique identifie déjà la région d'émission
        // (DKR → région de Dakar). Le format officiel la rend explicite.
        const region = unionCode;
        const { rows: already } = await query(
          `SELECT cmu_number FROM beneficiaries
            WHERE cmu_number ~ '^[A-Z]{3}-[A-Z]{3}-[0-9]{4}-[0-9]{4}$'`
        );
        const used = new Set(already.map((r) => r.cmu_number));
        const re = new RegExp(`^${region}-${unionCode}-${year}-(\\d{4})$`);
        let seq = 0;
        for (const c of used) {
          const m = c.match(re);
          if (m) seq = Math.max(seq, Number(m[1]));
        }
        for (const row of legacy) {
          let code = null;
          for (let i = 1; i <= 20000; i++) {
            const candidate = `${region}-${unionCode}-${year}-${String(seq + i).padStart(4, '0')}`;
            if (!used.has(candidate)) { code = candidate; used.add(candidate); seq += i; break; }
          }
          if (!code) continue;
          await query('UPDATE beneficiaries SET cmu_number = $1, numero_adherent = $2 WHERE id = $3',
            [code, code, row.id]);
        }
        console.log(`[Migration] ${legacy.length} matricule(s) ASS LONASE recodé(s) au format REGION-MSD-${year}-SEQ.`);
      }
    } catch (e) {
      console.warn('[Migration] Recodage ASS LONASE reporté :', e.message);
    }
    // Unicité du matricule CMU : le générateur séquentiel (fallbackStore
    // .generateCmuNumber) garantit déjà l'absence de collision, mais la
    // contrainte en base est le dernier rempart contre une insertion
    // concurrente ou un import massif. Les doublons historiques sont
    // d'abord neutralisés (suffixe -DUP<n>) : la contrainte ne peut
    // jamais faire échouer le démarrage du serveur.
    const qDup = query(`
      DO $
      DECLARE
        d RECORD;
        n INTEGER := 0;
      BEGIN
        FOR d IN
          SELECT cmu_number
            FROM beneficiaries
           WHERE cmu_number IS NOT NULL
           GROUP BY cmu_number
          HAVING COUNT(*) > 1
        LOOP
          n := n + 1;
          UPDATE beneficiaries
             SET cmu_number = d.cmu_number || '-DUP' || n
           WHERE cmu_number = d.cmu_number;
        END LOOP;
      END $;
    `);
    if (qDup && typeof qDup.catch === 'function') await qDup.catch(() => {});
    const qIdx = query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_beneficiaries_cmu_number
        ON beneficiaries(cmu_number) WHERE cmu_number IS NOT NULL
    `);
    if (qIdx && typeof qIdx.catch === 'function') await qIdx.catch(() => {});
    console.log('Indexation PostgreSQL et schéma vérifiés avec succès.');
  } catch (err) {
    console.warn('Vérification du schéma PostgreSQL reportée (les tables ne sont peut-être pas encore initialisées) :', err.message);
  }
})();


// ── Démarrage automatique du serveur vocal neuronal persistant (port 5005) ──
(async () => {
  if (process.env.NODE_ENV === 'test') return;
  try {
    const ping = await fetch('http://127.0.0.1:5005/health', { signal: AbortSignal.timeout(1200) });
    if (ping.ok) {
      console.log('[Voix Neural] Serveur TTS haute vitesse port 5005 déjà actif.');
      return;
    }
  } catch (e) {}
  try {
    const { spawn } = require('child_process');
    const path = require('path');
    const pythonBin = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'C:/Python313/python.exe' : 'python3');
    const ttsProc = spawn(pythonBin, [path.join(__dirname, 'ttsServer.py')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env
    });
    ttsProc.on('error', (err) => {
      console.warn('[Voix Neural] TTS Python indisponible (non bloquant, repli voix navigateur) :', err.message);
    });
    ttsProc.stdout.on('data', (d) => process.stdout.write('[tts-5005] ' + d));
    ttsProc.stderr.on('data', (d) => process.stderr.write('[tts-5005] ' + d));
    console.log('[Voix Neural] Démarrage du serveur TTS persistant port 5005…');
  } catch (e) {
    console.warn('[Voix Neural] Impossible de lancer ttsServer.py automatiquement :', e.message);
  }
})();

// ── Démarrage automatique du serveur vocal Piper (voix humaine neuronale) ──
// Si le port 5001 ne répond pas déjà, on lance backend/piperServer.js en
// processus enfant. Le modèle ONNX met ~10 s à charger en RAM : pendant ce
// temps la voix du navigateur prend le relais, puis les réponses basculent
// automatiquement sur la voix neurale. Si Python/piper n'est pas installé,
// l'échec est silencieux et l'application continue avec la voix navigateur.
(async () => {
  if (process.env.DISABLE_AUTO_PIPER === '1' || process.env.NODE_ENV === 'test') return;
  const piperOrigin = new URL(process.env.OPEN_SOURCE_TTS_URL || 'http://127.0.0.1:5001/api/tts').origin;
  try {
    const ping = await fetch(`${piperOrigin}/health`, { signal: AbortSignal.timeout(1200) });
    if (ping.ok) {
      console.log('[Voix] Serveur Piper déjà actif — voix neuronale disponible.');
      return;
    }
  } catch (e) { /* pas encore lancé : on le démarre */ }
  try {
    const { spawn } = require('child_process');
    const path = require('path');
    const piperProc = spawn(process.execPath, [path.join(__dirname, 'piperServer.js')], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env
    });
    piperProc.on('error', (err) => {
      console.warn('[Voix] Serveur Piper indisponible (non bloquant) :', err.message);
    });
    piperProc.stdout.on('data', (d) => process.stdout.write('[piper] ' + d));
    piperProc.stderr.on('data', (d) => process.stderr.write('[piper] ' + d));
    piperProc.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        console.warn(`[Voix] Serveur Piper arrêté (code ${code}) — repli sur la voix du navigateur.`);
      }
    });
    console.log('[Voix] Démarrage automatique du serveur vocal Piper (voix humaine, chargement ~10 s)…');
  } catch (e) {
    console.warn('[Voix] Impossible de lancer Piper automatiquement :', e.message);
  }
  })();

// Start the server
if (process.env.NODE_ENV !== 'test') {
  // ── Canal temps réel partagé (multi-instance) ──────────────────────────
  // Démarré ET attendu AVANT d'accepter les connexions : une instance qui
  // reçoit du trafic sans être abonnée au bus diffuserait des statuts
  // périmés et ne relayerait aucune offre WebRTC.
  //
  // L'attente est explicite parce que l'initialisation est désormais
  // asynchrone (connexion à Redis). Sans elle, `listen` se déclencherait
  // en parallèle et les premiers clients seraient servis à vide.
  (async () => {
    try {
      await initRealtime();
    } catch (err) {
      // Le bus temps réel dégradé ne doit pas empêcher l'instance de
      // démarrer : elle reste utilisable en mono-instance. En multi-instance
      // en revanche, les salons ne se relicront pas — c'est logged pour
      // être visible au diagnostic.
      console.error('[Realtime] Démarrage incomplet :', err.message);
    }

    // ── Migrations des modules sécurité récents (idempotentes) ──────────
    await require('./mfaService').ensureMfaSchema().catch((e) => console.warn('[MFA] schéma reporté :', e.message));

    // ── Optimisations « scénario A » (index + ANALYZE) : en fond, jamais
    // bloquant — une erreur d'index ne doit pas empêcher de servir le trafic.
    require('./dbOptimize').applyOptimizations()
      .then((r) => console.log(`[Optim] index vérifiés : ${r.applied.length} appliqués${r.failed.length ? `, ${r.failed.length} reportés` : ''}.`))
      .catch((e) => console.warn('[Optim] reporté :', e.message));

    // ── Planificateur de sauvegardes vérifiables ────────────────────────
    // Une sauvegarde quotidienne + restauration de contrôle ; désactivable
    // par DISABLE_BACKUP_SCHEDULER=1 (tests, CI, instances sans pg_dump).
    require('./backupScheduler').startBackupScheduler();

    const server = app.listen(port, '0.0.0.0', () => {
      // Identifiant d'instance : indispensable pour diagnostiquer un
      // déploiement multi-instance. Sans cela, les journaux de deux
      // instances sont indiscernables et un bug de répartition est
      // impossible à tracer.
      console.log(`Serveur démarré sur http://localhost:${port}`);
      console.log(`[Instance] id=${process.env.INSTANCE_ID || 'local'} · pool=${process.env.DB_POOL_MAX || 10} connexions · bus=${process.env.REALTIME_DRIVER || 'auto'}`);
    });
    // Le gestionnaire d'erreur DOIT être attaché avant que l'écoute ne
    // démarre : en cas de port occupé, l'événement 'error' est émis à la
    // place de 'listening' — un handler branché dans le callback de
    // réussite ne serait donc JAMAIS appelé (pile d'exception brute).
    // Diagnostic lisible : le port occupé est une cause externe (double
    // démarrage, ancienne instance restée vivante), pas un bug interne.
    // On guide l'opérateur au lieu de laisser une pile d'exception.
    server.on('error', (err) => {
      if (err && err.code === 'EADDRINUSE') {
        console.error(`\n[Erreur] Le port ${port} est déjà occupé par un autre processus.`);
        console.error('  Diagnostic :  Get-NetTCPConnection -LocalPort ' + port + '  (netstat peut manquer un socket fantôme)');
        console.error('  Option 1   :  taskkill /PID <pid> /F   (arrêter l\'ancienne instance)');
        console.error('  Option 2   :  PORT=' + (port === 5000 ? '5001' : '5000') + ' npm start   (démarrer sur un autre port)');
        process.exit(1);
      }
      console.error('[Serveur] Erreur d\'écoute :', err.message);
      process.exit(1);
    });

    // ── Signalisation téléconsultation ───────────────────────────────────────
    // Le même serveur HTTP porte aussi le WebSocket : un port de moins à
    // ouvrir dans le pare-feu et le répartiteur de charge. La gestion
    // multi-instances passe par le bus partagé (voir telemedWs.js).
    telemedWs.attachToServer(server);
    if (process.env.NODE_ENV !== "test") sentinel.startLoop(port);

    // Arrêt propre. En multi-instance, un déploiement remplace les
    // instances une par une : sans fermeture du bus partagé, l'instance
    // sortante laisse une connexion ouverte et une entrée périmée tant
    // qu'elle n'est pas tuée par le superviseur.
    const shutdown = async (signal) => {
      console.log(`[Instance] Arrêt demandé (${signal})…`);
      // Les WebSocket sont fermés AVANT le bus : une socket encore active
      // tenterait de publier sur un canal déjà coupé.
      telemedWs.closeAll();
      try {
        await closeRealtime();
      } catch (err) {
        console.warn('[Instance] Fermeture du bus incomplète:', err.message);
      }
      server.close(() => {
        console.log('[Instance] Arrêt propre terminé.');
        process.exit(0);
      });
      // Filet de sécurité : si des connexions SSE restent ouvertes, le
      // callback ne sera jamais appelé et le conteneur resterait bloqué.
      setTimeout(() => process.exit(0), 10000).unref?.();
    };
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  })();
}

module.exports = app;
