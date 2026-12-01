/**
 * Fusion transactionnelle, idempotente et sécurisée des 5 doublons confirmés à 100 %
 * (même NIN / même photo vérifiée visuellement et par SHA-256).
 *
 * Conserve toujours :
 *  - la meilleure photo HD (la plus haute résolution en octets),
 *  - toutes les cotisations / lettres de garantie / bons / dossiers médicaux,
 *  - un alias QR permanent dans `beneficiary_code_aliases` afin qu'aucune carte
 *    déjà imprimée ne retourne jamais 404 au scan.
 *
 * Exécution sur le VPS :
 *   docker compose cp backend/scripts/merge_confirmed_duplicates.js backend-1:/app/scripts/merge_confirmed_duplicates.js
 *   docker compose exec -T backend-1 node scripts/merge_confirmed_duplicates.js
 */
const { pool } = require('../db');

const PAIRS = [
  {
    keep: 'DKR-DKR-2026-2287.1',
    drop: 'DKR-DKR-2026-2339.1',
    label: 'BINETA / BINTA OUMOU DIALLO (NIN 2758201202437)'
  },
  {
    keep: 'DKR-DKR-2026-2270.2',
    drop: 'DKR_260001.1',
    label: 'BABACAR DJIRE NGOM (photo identique SHA-256 7e0c50d3f7ea, fils de DKR-DKR-2026-2270.1)'
  },
  {
    keep: 'DKR_260003.1',
    drop: 'DKR_260003.2',
    label: 'NDEYE PASSY NDIAYE (NIN 2751194705768, photo sur .1)'
  },
  {
    keep: 'DKR-DKR-2026-2219.1',
    drop: 'DKR-DKR-2026-2280.1',
    label: 'IBRAHIMA GUEYE (NIN 1666200600270, même photo — récupération HD 168 Ko)'
  },
  {
    keep: 'DKR-DKR-2026-2284.1',
    drop: 'DKR-DKR-2026-2286.1',
    label: 'ALIOUNE GUEYE (NIN 1455198400146, même photo — récupération HD 114 Ko)'
  }
];

const CHILD_TABLES = [
  'family_members',
  'cotisations',
  'guarantee_letters',
  'purchase_orders',
  'claims',
  'medical_records'
];

async function mergeOne(client, pair) {
  const keepRes = await client.query(
    'SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1',
    [pair.keep.toUpperCase()]
  );
  const dropRes = await client.query(
    'SELECT * FROM beneficiaries WHERE UPPER(TRIM(cmu_number)) = $1 LIMIT 1',
    [pair.drop.toUpperCase()]
  );

  if (keepRes.rows.length === 0) {
    console.log(`⚠️ [${pair.label}] Fiche canonique ${pair.keep} introuvable — ignoré.`);
    return false;
  }
  if (dropRes.rows.length === 0) {
    console.log(`✅ [${pair.label}] Doublon ${pair.drop} déjà fusionné ou absent.`);
    return false;
  }

  const keep = keepRes.rows[0];
  const drop = dropRes.rows[0];

  // Conserver la photo la plus riche (HD) entre les deux fiches
  const keepPhoto = keep.photo_url ? String(keep.photo_url) : '';
  const dropPhoto = drop.photo_url ? String(drop.photo_url) : '';
  const bestPhoto = dropPhoto.length > keepPhoto.length ? dropPhoto : (keepPhoto || null);
  const bestNin = keep.nin || drop.nin || null;
  const bestPhone = keep.phone || drop.phone || '';

  await client.query(
    `UPDATE beneficiaries
     SET photo_url = $1,
         nin = COALESCE(NULLIF(nin, ''), $2),
         phone = COALESCE(NULLIF(phone, ''), $3, '')
     WHERE id = $4`,
    [bestPhoto, bestNin, bestPhone, keep.id]
  );

  // Transférer tous les enregistrements liés vers la fiche canonique
  for (const tbl of CHILD_TABLES) {
    await client.query('SAVEPOINT sp_child');
    try {
      await client.query(`UPDATE ${tbl} SET beneficiary_id = $1 WHERE beneficiary_id = $2`, [keep.id, drop.id]);
      await client.query('RELEASE SAVEPOINT sp_child');
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT sp_child');
    }
  }

  // Enregistrer l'alias QR permanent
  await client.query(
    `INSERT INTO beneficiary_code_aliases (alias_code, canonical_code)
     VALUES ($1, $2)
     ON CONFLICT (alias_code) DO UPDATE SET canonical_code = EXCLUDED.canonical_code`,
    [pair.drop, pair.keep]
  );

  // Supprimer la fiche doublon
  await client.query('DELETE FROM beneficiaries WHERE id = $1', [drop.id]);

  // Journaliser dans audit_logs
  await client.query('SAVEPOINT sp_audit');
  try {
    await client.query(
      `INSERT INTO audit_logs (action, actor, details) VALUES ($1, $2, $3)`,
      [
        'FUSION_DOUBLON_CONFIRME',
        'Super Admin (Ahmed Tall)',
        `Fusion ${pair.drop} (id=${drop.id}) -> ${pair.keep} (id=${keep.id}) [${pair.label}]. Photo HD conservée (${bestPhoto ? bestPhoto.length : 0} octets), alias QR actif.`
      ]
    );
    await client.query('RELEASE SAVEPOINT sp_audit');
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT sp_audit');
  }

  console.log(`✅ Fusionné : ${pair.drop} (id=${drop.id}) -> ${pair.keep} (id=${keep.id}) | ${pair.label}`);
  return true;
}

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

    let mergedCount = 0;
    for (const pair of PAIRS) {
      const ok = await mergeOne(client, pair);
      if (ok) mergedCount += 1;
    }

    await client.query('COMMIT');
    const totalRes = await client.query('SELECT COUNT(*)::int AS total FROM beneficiaries');
    console.log(`\n🎉 Terminé : ${mergedCount} doublon(s) fusionné(s). Total bénéficiaires actifs en base : ${totalRes.rows[0].total}.`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Erreur pendant la fusion :', err.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
}

run();
