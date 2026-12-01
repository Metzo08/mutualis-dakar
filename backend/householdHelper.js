/**
 * ═══════════════════════════════════════════════════════════════════════
 *  RÉSOLUTION UNIFIÉE DES AYANTS DROIT MINEURS (< 18 ANS) — BACKEND
 * ═══════════════════════════════════════════════════════════════════════
 *
 *  Les bénéficiaires importés depuis Excel sont stockés à plat dans la table
 *  `beneficiaries` (un ménage partage la même base de code : ex.
 *  `DKR-DKR-2026-2151.1` chef, `.2` conjointe majeure, `.3` fils mineur…),
 *  tandis que les adhésions en ligne stockent parfois leurs membres dans
 *  `family_members`.
 *
 *  Ce module unifie les deux sources côté backend afin que :
 *   - GET /api/cmu-card/:cmuNumber (scan QR public & espace mobile),
 *   - POST /api/auth/citizen/login (connexion espace assuré),
 *   - GET /api/beneficiaries (Studio cartes, listes, statistiques)
 *  renvoient TOUJOURS la liste complète et dédupliquée des enfants mineurs
 *  rattachés au chef de ménage (ex. DKR-DKR-2026-2151.1 → ARONA DIEDHIOU .3).
 */

const MINOR_AGE = 18;

/** Retire le suffixe de rang final (.0, .1, .2, .M1…). */
function householdBase(cmuNumber) {
  const c = String(cmuNumber || '').trim().toUpperCase();
  if (!c) return '';
  return c.replace(/\.(0|M\d+|\d+)$/i, '');
}

/** Rang numérique du suffixe (.0 → 0, .1 → 1, .2 → 2…). Absent → +∞. */
function suffixRank(cmuNumber) {
  const m = String(cmuNumber || '').trim().match(/\.(\d+)$/);
  return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
}

/** Suffixe littéral (ex. `.3`) ou `''`. */
function suffixOf(cmuNumber) {
  const m = String(cmuNumber || '').trim().match(/\.\d+$/);
  return m ? m[0] : '';
}

/**
 * Calcule l'âge exact en années (ou null si date vide/illisible).
 * Gère YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY et année seule.
 */
function calculateAgeYears(birthDateRaw, refDate = new Date()) {
  if (!birthDateRaw) return null;
  const s = String(birthDateRaw).trim();
  if (!s) return null;

  let y;
  let m;
  let d;
  let match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) {
    y = parseInt(match[1], 10);
    m = parseInt(match[2], 10);
    d = parseInt(match[3], 10);
  } else {
    match = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (match) {
      d = parseInt(match[1], 10);
      m = parseInt(match[2], 10);
      y = parseInt(match[3], 10);
    } else {
      const ym = s.match(/\b(19\d\d|20\d\d)\b/);
      if (!ym) return null;
      return Math.max(0, refDate.getFullYear() - parseInt(ym[1], 10));
    }
  }

  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
  let age = refDate.getFullYear() - y;
  const curMonth = refDate.getMonth() + 1;
  const curDay = refDate.getDate();
  if (curMonth < m || (curMonth === m && curDay < d)) {
    age -= 1;
  }
  return Math.max(0, age);
}

/**
 * Détermine quel membre du groupe est le chef de ménage qui porte les mineurs :
 * - Par défaut : le plus petit suffixe numérique parmi les adultes (>= 18 ans).
 * - Si aucun adulte dans le groupe (ou dates manquantes) : le plus petit suffixe.
 */
function resolveHouseholdHeadCode(group) {
  if (!Array.isArray(group) || group.length === 0) return '';
  const sorted = [...group].sort((a, b) => suffixRank(a.cmu_number || a.cmuNumber) - suffixRank(b.cmu_number || b.cmuNumber));
  const firstAdult = sorted.find((row) => {
    const age = calculateAgeYears(row.birth_date || row.birthDate);
    return age === null || age >= MINOR_AGE;
  });
  const head = firstAdult || sorted[0];
  return String(head.cmu_number || head.cmuNumber || '').trim().toUpperCase();
}

/** Normalise une fiche sœur mineure (issue de la table `beneficiaries`). */
function normalizeSiblingMinor(row) {
  const firstName = String(row.first_name || row.firstName || '').trim();
  const lastName = String(row.last_name || row.lastName || '').trim();
  const fullName = `${firstName} ${lastName}`.trim() || String(row.name || '').trim();
  const cmuCode = String(row.cmu_number || row.cmuNumber || '').trim();
  const rawGender = String(row.gender || '').trim().toUpperCase();
  const isFemale = rawGender.startsWith('F') ||
    /^(fatou|awa|aminata|astou|ndeye|mariama|coumba|khady|mbayang|yaye|mareme|binta|bineta|adji|wolimata|aissatou|bintou|yacine|maimouna|nancy|isseu|ami|oulimata|oumy|dieynaba|marietou)/i.test(firstName);
  const gender = isFemale ? 'F' : 'M';
  const birthDate = row.birth_date || row.birthDate || '';
  const age = calculateAgeYears(birthDate);
  const hasPhoto = Boolean(row.has_photo || row.photo_url || row.photoUrl);

  return {
    id: row.id,
    name: fullName,
    firstName,
    lastName,
    cmuNumber: cmuCode,
    cmuCode,
    codeSuffix: suffixOf(cmuCode),
    birthDate,
    birthPlace: String(row.birth_place || row.birthPlace || '').trim(),
    gender,
    age: age !== null ? age : 0,
    phone: row.phone || '',
    photoUrl: hasPhoto && row.id ? `/api/beneficiaries/${row.id}/photo` : (row.photo_url || row.photoUrl || null),
    hasOfficialPhoto: hasPhoto,
    bloodGroup: row.blood_group || row.bloodGroup || '',
    relation: gender === 'F' ? 'Fille (Enfant mineur)' : 'Fils (Enfant mineur)',
    isMajor: false
  };
}

/**
 * Fusionne les `family_members` SQL et les fiches sœurs mineures d'un ménage
 * pour un bénéficiaire cible `target`.
 *
 * @param {object} target      — ligne `beneficiaries` du porteur.
 * @param {Array}  siblings    — toutes les lignes `beneficiaries` partageant la même base.
 * @param {Array}  familyRows  — lignes de `family_members` liées à `target.id`.
 * @returns {{ familyMembers: Array, dependents: Array, minorDependents: Array }}
 */
function buildHouseholdDependents(target, siblings = [], familyRows = []) {
  const targetCode = String(target.cmu_number || target.cmuNumber || '').trim().toUpperCase();
  const base = householdBase(targetCode);
  const seen = new Set();
  const allDeps = [];

  const pushUnique = (item) => {
    if (!item || !item.name) return;
    const key = String(item.cmuCode || item.cmuNumber || item.name).trim().toUpperCase();
    if (key && seen.has(key)) return;
    if (key) seen.add(key);
    allDeps.push(item);
  };

  // 1. Fiches sœurs mineures de la table `beneficiaries` (uniquement pour le chef de ménage)
  const group = Array.isArray(siblings) ? siblings.filter(Boolean) : [];
  if (base && group.length > 1) {
    const headCode = resolveHouseholdHeadCode(group);
    if (headCode && headCode === targetCode) {
      const sortedSiblings = [...group].sort(
        (a, b) => suffixRank(a.cmu_number || a.cmuNumber) - suffixRank(b.cmu_number || b.cmuNumber)
      );
      for (const sib of sortedSiblings) {
        const sibCode = String(sib.cmu_number || sib.cmuNumber || '').trim().toUpperCase();
        if (!sibCode || sibCode === targetCode) continue;
        const age = calculateAgeYears(sib.birth_date || sib.birthDate);
        if (age !== null && age < MINOR_AGE) {
          pushUnique(normalizeSiblingMinor(sib));
        }
      }
    }
  }

  // 2. Entrées explicites de la table `family_members` (adhésions en ligne / ajouts manuels)
  for (let idx = 0; idx < (familyRows || []).length; idx += 1) {
    const f = familyRows[idx];
    if (!f) continue;
    const ageNum = f.age !== undefined && f.age !== null && f.age !== ''
      ? Number(f.age)
      : calculateAgeYears(f.birth_date || f.birthDate);
    const isMajor = ageNum !== null && ageNum >= MINOR_AGE;
    const memberPos = idx + 2;
    const cmuCode = f.cmu_code || f.cmuCode || (base ? `${base}.${memberPos}` : '');
    pushUnique({
      id: f.id || `fam_${idx + 1}`,
      name: f.name,
      firstName: f.first_name || f.firstName || '',
      lastName: f.last_name || f.lastName || '',
      relation: f.relation || (isMajor ? 'Ayant droit' : 'Enfant mineur'),
      age: ageNum !== null ? ageNum : 0,
      birthDate: f.birth_date || f.birthDate || '',
      gender: f.gender || '',
      isMajor,
      codeSuffix: suffixOf(cmuCode) || `.${memberPos}`,
      cmuCode,
      cmuNumber: cmuCode
    });
  }

  const minorDependents = allDeps.filter((d) => !d.isMajor);
  return {
    familyMembers: allDeps,
    dependents: allDeps,
    minorDependents
  };
}

/**
 * Requête SQL légère pour récupérer toutes les fiches sœurs d'un bénéficiaire
 * (même base de code CMU). Exclut `photo_url` base64 pour rester ultra-rapide
 * et expose seulement un booléen `has_photo`.
 */
async function fetchHouseholdSiblings(queryFn, cmuNumber) {
  const base = householdBase(cmuNumber);
  if (!base) return [];
  const res = await queryFn(
    `SELECT id, cmu_number, first_name, last_name, birth_date, birth_place,
            gender, phone, blood_group,
            (photo_url IS NOT NULL AND photo_url <> '') AS has_photo
     FROM beneficiaries
     WHERE UPPER(TRIM(cmu_number)) = $1
        OR UPPER(TRIM(cmu_number)) LIKE $2
     ORDER BY id ASC`,
    [base, `${base}.%`]
  );
  return res.rows || [];
}

/**
 * Requête SQL batch pour une page de bénéficiaires (ex. GET /api/beneficiaries) :
 * récupère en UNE seule requête toutes les fiches sœurs correspondant aux bases
 * présentes dans `rows`, même si les mineurs se trouvent sur une autre page !
 */
async function fetchHouseholdSiblingsBatch(queryFn, rows) {
  const bases = Array.from(new Set(
    (rows || []).map((r) => householdBase(r.cmu_number || r.cmuNumber)).filter(Boolean)
  ));
  if (bases.length === 0) return new Map();

  const res = await queryFn(
    `SELECT id, cmu_number, first_name, last_name, birth_date, birth_place,
            gender, phone, blood_group,
            (photo_url IS NOT NULL AND photo_url <> '') AS has_photo
     FROM beneficiaries
     WHERE REGEXP_REPLACE(UPPER(TRIM(COALESCE(cmu_number, ''))), '\\.(0|M\\d+|\\d+)$', '', 'i') = ANY($1::text[])
     ORDER BY id ASC`,
    [bases]
  );

  const byBase = new Map();
  for (const row of (res.rows || [])) {
    const b = householdBase(row.cmu_number);
    if (!b) continue;
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(row);
  }
  return byBase;
}

module.exports = {
  MINOR_AGE,
  householdBase,
  suffixRank,
  calculateAgeYears,
  resolveHouseholdHeadCode,
  buildHouseholdDependents,
  fetchHouseholdSiblings,
  fetchHouseholdSiblingsBatch
};
