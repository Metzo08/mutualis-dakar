/**
 * Fusion transactionnelle et idempotente du doublon confirmé par NIN (2758201202437) :
 *   - Fiche conservée (canonique) : DKR-DKR-2026-2287.1 (BINETA OUMOU DIALLO)
 *   - Fiche absorbée (alias)      : DKR-DKR-2026-2339.1 (BINTA OUMOU DIALLO)
 *
 * Exécution sur le VPS :
 *   docker compose exec -T backend-1 node scripts/merge_diallo_duplicate.js
 */
const { pool } = require('../db');

const KEEP_CODE = 'DKR-DKR-2026-2287.1';
const DROP_CODE = 'DKR-DKR-2026-2339.1';

async function run() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const keepRes = await client.query(
      'SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1',
      [KEEP_CODE]
    );
    const dropRes = await client.query(
      'SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1',
      [DROP_CODE]
    );

    if (keepRes.rows.length === 0) {
      console.log(`⚠️ Fiche canonique ${KEEP_CODE} introuvable — aucune modification.`);
      await client.query('ROLLBACK');
      return;
    }
    if (dropRes.rows.length === 0) {
      console.log(`✅ Doublon ${DROP_CODE} déjà fusionné ou absent — rien à faire.`);
      await client.query('ROLLBACK');
      return;
    }

    const keep = keepRes.rows[0];
    const drop = dropRes.rows[0];

    // 1. Conserver la meilleure donnée (photo / adresse / nin si manquant sur keep)
    const mergedPhoto = keep.photo_url || drop.photo_url || null;
    const mergedNin = keep.nin || drop.nin || null;
    await client.query(
      `UPDATE beneficiaries
       SET photo_url = COALESCE(NULLIF(photo_url, ''), $1),
           nin = COALESCE(NULLIF(nin, ''), $2)
       WHERE id = $3`,
      [mergedPhoto, mergedNin, keep.id]
    );

    // 2. Transférer les enregistrements rattachés vers la fiche canonique
    const childTables = [
      'family_members',
      'cotisations',
      'guarantee_letters',
      'purchase_orders',
      'claims',
      'medical_records'
    ];
    for (const tbl of childTables) {
      await client.query('SAVEPOINT sp_child');
      try {
        await client.query(`UPDATE ${tbl} SET beneficiary_id = $1 WHERE beneficiary_id = $2`, [keep.id, drop.id]);
        await client.query('RELEASE SAVEPOINT sp_child');
      } catch {
        await client.query('ROLLBACK TO SAVEPOINT sp_child');
      }
    }

    // 3. Créer la table d'alias si besoin et enregistrer l'alias pour que le scan QR de 2339.1 fonctionne toujours
    await client.query(`
      CREATE TABLE IF NOT EXISTS beneficiary_code_aliases (
        alias_code VARCHAR(64) PRIMARY KEY,
        canonical_code VARCHAR(64) NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(
      `INSERT INTO beneficiary_code_aliases (alias_code, canonical_code)
       VALUES ($1, $2)
       ON CONFLICT (alias_code) DO UPDATE SET canonical_code = EXCLUDED.canonical_code`,
      [DROP_CODE, KEEP_CODE]
    );

    // 4. Supprimer le doublon
    await client.query('DELETE FROM beneficiaries WHERE id = $1', [drop.id]);

    // 5. Journaliser dans audit_logs
    await client.query('SAVEPOINT sp_audit');
    try {
      await client.query(
        `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
        [
          'FUSION_DOUBLON_NIN',
          'Super Admin (Ahmed Tall)',
          `Fusion du doublon ${DROP_CODE} (id=${drop.id}, BINTA OUMOU DIALLO) dans ${KEEP_CODE} (id=${keep.id}, BINETA OUMOU DIALLO) — NIN identique 2758201202437. Alias QR conservé.`
        ]
      );
      await client.query('RELEASE SAVEPOINT sp_audit');
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT sp_audit');
    }

    await client.query('COMMIT');
    console.log(`✅ Fusion terminée : ${DROP_CODE} (id=${drop.id}) absorbé dans ${KEEP_CODE} (id=${keep.id}). Alias QR actif.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Erreur fusion :', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
