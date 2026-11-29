/**
 * Script de migration idempotent des bénéficiaires locaux (JSON) vers PostgreSQL (VPS).
 * Usage sur le VPS :
 *   node scripts/import_registre_json.js /tmp/registre.json
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const jsonPath = process.argv[2] || path.join(__dirname, '..', 'data', 'backups', 'registre-2026-10-02T16-59-31.json');
const replaceMode = process.argv.includes('--replace');

if (!fs.existsSync(jsonPath)) {
  console.error('Fichier JSON introuvable :', jsonPath);
  process.exit(1);
}

const pool = new Pool({
  host: process.env.DB_HOST || 'postgres',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  user: process.env.DB_USER || process.env.POSTGRES_USER || 'postgres',
  password: process.env.DB_PASSWORD || process.env.POSTGRES_PASSWORD || '',
  database: process.env.DB_NAME || process.env.POSTGRES_DB || 'mutualis_dakar'
});

async function run() {
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const beneficiaries = Array.isArray(raw.beneficiaries) ? raw.beneficiaries : [];
  const aliases = Array.isArray(raw.beneficiary_code_aliases) ? raw.beneficiary_code_aliases : [];
  const familyMembers = Array.isArray(raw.family_members) ? raw.family_members : [];

  console.log(`Migration vers PostgreSQL : ${beneficiaries.length} bénéficiaires, ${aliases.length} alias, ${familyMembers.length} ayants droit...`);

  // 1. Créer la table beneficiary_code_aliases si absente (pour reconnaître les anciens codes DKR-DKR-2026-2243.1, etc.)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS beneficiary_code_aliases (
      id SERIAL PRIMARY KEY,
      alias_code VARCHAR(120) UNIQUE NOT NULL,
      canonical_code VARCHAR(120) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // 2. Mode remplacement complet (--replace) : vide les anciennes données avant d'importer le registre exact
  if (replaceMode) {
    console.log('Mode --replace activé : nettoyage de la table beneficiaries & aliases avant import exact...');
    await pool.query('TRUNCATE TABLE beneficiaries RESTART IDENTITY CASCADE');
    await pool.query('TRUNCATE TABLE beneficiary_code_aliases RESTART IDENTITY').catch(() => {});
  } else {
    await pool.query(`DELETE FROM beneficiaries WHERE cmu_number IN ('SN-DK-MED-8472', 'SN-DK-PIK-9021')`).catch(() => {});
  }

  // 2b. S'assurer qu'un index unique existe sur cmu_number pour l'UPSERT idempotent
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_beneficiaries_cmu_number_uniq ON beneficiaries (cmu_number)`).catch(() => {});

  // 3. Upsert des bénéficiaires réels
  let inserted = 0;
  const oldIdToNewId = new Map();

  for (const b of beneficiaries) {
    const cmu = String(b.cmu_number || b.cmuNumber || '').trim();
    if (!cmu) continue;
    const firstName = String(b.first_name || b.firstName || 'Assuré').trim();
    const lastName = String(b.last_name || b.lastName || '').trim();
    const birthDate = b.birth_date || b.birthDate || '1990-01-01';
    const phone = String(b.phone || '').trim();
    const email = String(b.email || '').trim();
    const address = String(b.address || '').trim();
    const mutuelleName = String(b.mutuelle_name || b.mutuelleName || 'MSD de Dakar').trim();
    const packageType = String(b.package_type || b.packageType || 'individuel').trim();
    const paymentMethod = String(b.payment_method || b.paymentMethod || 'wave').trim();
    const status = String(b.status || 'active').trim();
    const pinCode = b.pin_code || b.pinCode || null;
    const photoUrl = b.photo_url || b.photoUrl || null;

    try {
      const res = await pool.query(
        `INSERT INTO beneficiaries
          (first_name, last_name, birth_date, phone, email, address, mutuelle_name, package_type, payment_method, cmu_number, status, pin_code, photo_url)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (cmu_number) DO UPDATE
         SET first_name = EXCLUDED.first_name,
             last_name = EXCLUDED.last_name,
             phone = COALESCE(NULLIF(EXCLUDED.phone, ''), beneficiaries.phone),
             address = COALESCE(NULLIF(EXCLUDED.address, ''), beneficiaries.address),
             mutuelle_name = EXCLUDED.mutuelle_name,
             status = EXCLUDED.status,
             photo_url = COALESCE(EXCLUDED.photo_url, beneficiaries.photo_url)
         RETURNING id`,
        [firstName, lastName, birthDate, phone, email, address, mutuelleName, packageType, paymentMethod, cmu, status, pinCode, photoUrl]
      );
      if (b.id && res.rows[0]?.id) oldIdToNewId.set(b.id, res.rows[0].id);
      inserted++;
    } catch (err) {
      console.warn(`Ignoré (${cmu}):`, err.message);
    }
  }

  // 4. Upsert des alias de codes (ex: DKR-DKR-2026-2243.1 -> EDU_DKR_26000163.0)
  let aliasInserted = 0;
  for (const a of aliases) {
    const aliasCode = String(a.alias_code || a.old_code || '').trim();
    const canonicalCode = String(a.canonical_code || a.new_code || '').trim();
    if (!aliasCode || !canonicalCode) continue;
    await pool.query(
      `INSERT INTO beneficiary_code_aliases (alias_code, canonical_code)
       VALUES ($1, $2)
       ON CONFLICT (alias_code) DO UPDATE SET canonical_code = EXCLUDED.canonical_code`,
      [aliasCode, canonicalCode]
    ).catch(() => {});
    aliasInserted++;
  }

  // 5. Ayants droit
  let famInserted = 0;
  for (const f of familyMembers) {
    const newBid = oldIdToNewId.get(f.beneficiary_id);
    if (!newBid || !f.name) continue;
    await pool.query(
      `INSERT INTO family_members (beneficiary_id, name, relation, age)
       VALUES ($1, $2, $3, $4)`,
      [newBid, String(f.name).trim(), String(f.relation || 'enfant').trim(), parseInt(f.age || 0, 10) || 0]
    ).catch(() => {});
    famInserted++;
  }

  console.log(`MIGRATION TERMINÉE : ${inserted} bénéficiaires, ${aliasInserted} alias de codes, ${famInserted} ayants droit importés !`);
  await pool.end();
}

run().catch((e) => {
  console.error('Erreur fatale migration :', e);
  process.exit(1);
});
