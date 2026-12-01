/**
 * Nettoyage transactionnel & idempotent validé par Ahmed Tall :
 *  1. Fusionne DKR_2600051.1 (KHADY MBAYE, sans photo) -> DKR_2600059.1 (KHADY POUYE, 10/07/1957, avec photo 116 Ko)
 *     avec conservation d'un alias QR permanent DKR_2600051.1 -> DKR_2600059.1.
 *  2. Normalise tous les doubles espaces dans first_name / last_name (notamment NDEYE  MAREME SOW DIOP).
 *
 * Exécution sur le VPS :
 *   docker compose exec -T backend-1 node scripts/cleanup_msd_data.js
 */
const { pool } = require('../db');

const KEEP_CODE = 'DKR_2600059.1';
const DROP_CODE = 'DKR_2600051.1';
const CHILD_TABLES = [
  'family_members',
  'cotisations',
  'guarantee_letters',
  'purchase_orders',
  'claims',
  'medical_records'
];

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`
      CREATE TABLE IF NOT EXISTS beneficiary_code_aliases (
        alias_code VARCHAR(64) PRIMARY KEY,
        canonical_code VARCHAR(64) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // 1. Fusion DKR_2600051.1 -> DKR_2600059.1 (KHADY POUYE, photo conservée)
    const keepRes = await client.query('SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1', [KEEP_CODE]);
    const dropRes = await client.query('SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1', [DROP_CODE]);

    if (keepRes.rows.length > 0 && dropRes.rows.length > 0) {
      const keep = keepRes.rows[0];
      const drop = dropRes.rows[0];
      const keepPhoto = keep.photo_url ? String(keep.photo_url) : '';
      const dropPhoto = drop.photo_url ? String(drop.photo_url) : '';
      const bestPhoto = keepPhoto.length >= dropPhoto.length ? (keepPhoto || null) : dropPhoto;
      const bestPhone = keep.phone || drop.phone || '';
      const bestNin = keep.nin || drop.nin || null;

      await client.query(
        `UPDATE beneficiaries
         SET photo_url = $1,
             nin = COALESCE(NULLIF(nin, ''), $2),
             phone = COALESCE(NULLIF(phone, ''), $3, '')
         WHERE id = $4`,
        [bestPhoto, bestNin, bestPhone, keep.id]
      );

      for (const tbl of CHILD_TABLES) {
        await client.query('SAVEPOINT sp_child');
        try {
          await client.query(`UPDATE ${tbl} SET beneficiary_id = $1 WHERE beneficiary_id = $2`, [keep.id, drop.id]);
          await client.query('RELEASE SAVEPOINT sp_child');
        } catch {
          await client.query('ROLLBACK TO SAVEPOINT sp_child');
        }
      }

      await client.query(
        `INSERT INTO beneficiary_code_aliases (alias_code, canonical_code)
         VALUES ($1, $2)
         ON CONFLICT (alias_code) DO UPDATE SET canonical_code = EXCLUDED.canonical_code`,
        [DROP_CODE, KEEP_CODE]
      );

      await client.query('DELETE FROM beneficiaries WHERE id = $1', [drop.id]);

      await client.query('SAVEPOINT sp_audit');
      try {
        await client.query(
          `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
          [
            'FUSION_DOUBLON_MSD',
            'Super Admin (Ahmed Tall)',
            `Fusion ${DROP_CODE} (KHADY MBAYE) -> ${KEEP_CODE} (KHADY POUYE, photo conservée). Alias QR permanent actif.`
          ]
        );
        await client.query('RELEASE SAVEPOINT sp_audit');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_audit');
      }
      console.log(`✅ Fusionné : ${DROP_CODE} (id=${drop.id}) -> ${KEEP_CODE} (id=${keep.id}) [KHADY POUYE].`);
    } else {
      console.log(`✅ Fusion ${DROP_CODE} -> ${KEEP_CODE} déjà effectuée ou fiche absente.`);
    }

    // 2. Nettoyage de tous les doubles espaces dans first_name / last_name
    const trimRes = await client.query(`
      UPDATE beneficiaries
      SET first_name = REGEXP_REPLACE(TRIM(COALESCE(first_name, '')), '\\s{2,}', ' ', 'g'),
          last_name  = REGEXP_REPLACE(TRIM(COALESCE(last_name, '')),  '\\s{2,}', ' ', 'g')
      WHERE first_name ~ '\\s{2,}' OR last_name ~ '\\s{2,}'
         OR first_name <> TRIM(first_name) OR last_name <> TRIM(last_name)
      RETURNING cmu_number, first_name, last_name
    `);
    console.log(`✅ Espaces normalisés sur ${trimRes.rowCount} fiche(s).`);

    await client.query('COMMIT');
    const totalRes = await client.query('SELECT COUNT(*)::int AS total FROM beneficiaries');
    console.log(`🎉 Terminé. Total bénéficiaires actifs en base : ${totalRes.rows[0].total}.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Erreur cleanup_msd_data :', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
