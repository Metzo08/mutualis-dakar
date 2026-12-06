#!/usr/bin/env node
/**
 * ============================================================================
 * MIGRATION DOUBLE-CODE VILLE DE DAKAR (DKR_26000* -> DKR-DKR-2026-XXXX.Y)
 * ============================================================================
 * Objectif :
 *   Attribuer aux anciennes cartes de la Ville de Dakar (format DKR_26000X.Y)
 *   les nouveaux codes générés par le système (DKR-DKR-2026-XXXX.Y) pour leur
 *   réimpression, tout en conservant les anciens codes dans la table
 *   `beneficiary_code_aliases` afin que LES DEUX CODES (ancien QR imprimé ET
 *   nouveau QR réimprimé) fonctionnent en parallèle jusqu'à récupération
 *   complète des anciennes cartes.
 *
 * Usage :
 *   node backend/scripts/migrer-codes-ville-dakar-avec-alias.cjs            (simulation --dry-run)
 *   node backend/scripts/migrer-codes-ville-dakar-avec-alias.cjs --apply    (application réelle)
 */

const fs = require('fs');
const path = require('path');
try {
  require(path.join(__dirname, '../node_modules/dotenv')).config({ path: path.join(__dirname, '../.env') });
} catch { /* container env already loaded */ }
const db = require(path.join(__dirname, '../db.js'));

const APPLY = process.argv.includes('--apply');

function splitCode(cmu) {
  const s = String(cmu || '').trim().toUpperCase();
  const idx = s.lastIndexOf('.');
  if (idx > 0) return { base: s.slice(0, idx), suffix: s.slice(idx) };
  return { base: s, suffix: '.0' };
}

(async () => {
  const client = db.pool ? await db.pool.connect() : null;
  const runQuery = (sql, params) => (client ? client.query(sql, params) : db.query(sql, params));
  try {
    // 1. Trouver le numéro de séquence max actuel au format DKR-DKR-2026-XXXX
    const maxRes = await runQuery(`
      SELECT COALESCE(MAX((REGEXP_MATCH(UPPER(cmu_number), '^DKR-DKR-2026-(\\d+)'))[1]::int), 2400) AS max_seq
      FROM beneficiaries
    `);
    let nextSeq = Number(maxRes.rows[0].max_seq || 2400) + 1;

    // 2. Sélectionner toutes les fiches au format hérité Ville de Dakar (DKR_26...)
    const legacyRes = await runQuery(`
      SELECT id, cmu_number, first_name, last_name
      FROM beneficiaries
      WHERE UPPER(TRIM(cmu_number)) LIKE 'DKR\\_26%' ESCAPE '\\'
      ORDER BY cmu_number ASC
    `);

    const legacyRows = legacyRes.rows;
    if (legacyRows.length === 0) {
      console.log('Aucune fiche héritée DKR_26* à migrer (déjà migrées).');
      process.exit(0);
    }

    // Regrouper par ménage (base) dans un ordre déterministe
    const householdSeqMap = new Map();
    const plan = [];
    for (const r of legacyRows) {
      const oldCode = String(r.cmu_number).trim().toUpperCase();
      const { base, suffix } = splitCode(oldCode);
      if (!householdSeqMap.has(base)) {
        householdSeqMap.set(base, nextSeq++);
      }
      const seq = householdSeqMap.get(base);
      const newCode = `DKR-DKR-2026-${String(seq).padStart(4, '0')}${suffix}`;
      plan.push({
        id: r.id,
        oldCode,
        newCode,
        name: `${r.first_name || ''} ${r.last_name || ''}`.trim(),
      });
    }

    console.log(`\n=== MIGRATION CODES VILLE DE DAKAR (${APPLY ? 'APPLICATION RÉELLE' : 'SIMULATION DRY-RUN'}) ===`);
    console.log(`Ménages à migrer : ${householdSeqMap.size} | Cartes individuelles : ${plan.length}`);
    console.log('Aperçu des 15 premières correspondances :');
    console.table(plan.slice(0, 15));

    if (APPLY) {
      await runQuery('BEGIN');
      await runQuery(`
        CREATE TABLE IF NOT EXISTS beneficiary_code_aliases (
          alias_code VARCHAR(64) PRIMARY KEY,
          canonical_code VARCHAR(64) NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )
      `);

      for (const item of plan) {
        // Mettre à jour le code canonique de l'assuré
        await runQuery(
          `UPDATE beneficiaries SET cmu_number = $1 WHERE id = $2`,
          [item.newCode, item.id]
        );
        // Enregistrer l'ancien code comme alias permanent (les deux codes fonctionnent !)
        await runQuery(
          `INSERT INTO beneficiary_code_aliases (alias_code, canonical_code)
           VALUES ($1, $2)
           ON CONFLICT (alias_code) DO UPDATE SET canonical_code = EXCLUDED.canonical_code`,
          [item.oldCode, item.newCode]
        );
        // Mettre à jour d'éventuels anciens alias chaînés pointant vers oldCode
        await runQuery(
          `UPDATE beneficiary_code_aliases SET canonical_code = $1 WHERE UPPER(TRIM(canonical_code)) = $2`,
          [item.newCode, item.oldCode]
        );
      }
      await runQuery('COMMIT');
      console.log(`\n[SUCCÈS] ${plan.length} cartes migrées vers DKR-DKR-2026-XXXX.Y avec double-compatibilité active (ancien + nouveau code) !`);
    } else {
      console.log('\n[DRY-RUN] Aucune modification écrite. Relancez avec --apply pour exécuter la migration.');
    }

    // Exporter le tableau de correspondance CSV pour l'impression
    const reportsDir = path.join(__dirname, '../reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const csvPath = path.join(reportsDir, 'CORRESPONDANCE_CODES_VILLE_DAKAR.csv');
    const csv = [
      'ID;Ancien_Code_Ville_Dakar;Nouveau_Code_Systeme;Nom_Complet',
      ...plan.map((p) => `${p.id};"${p.oldCode}";"${p.newCode}";"${p.name.replace(/"/g, '""')}"`),
    ].join('\n');
    fs.writeFileSync(csvPath, '\uFEFF' + csv, 'utf8');
    console.log('Tableau de correspondance écrit :', csvPath);
  } catch (err) {
    if (APPLY) {
      try { await runQuery('ROLLBACK'); } catch { /* ignore */ }
    }
    console.error('ERREUR MIGRATION:', err.message);
    process.exit(1);
  } finally {
    if (client) client.release();
    if (db.pool && db.pool.end) await db.pool.end();
    process.exit(0);
  }
})();
