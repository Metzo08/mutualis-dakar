/**
 * Verrou centralisé des paiements en ligne (Adhésion, Renouvellement, Don).
 *
 * Tant que les clés API officielles Wave et Orange Money ne sont pas activées
 * et que ONLINE_PAYMENTS_ENABLED !== 'true', toute opération d'adhésion, de
 * renouvellement ou de don en ligne est refusée côté serveur (HTTP 503).
 */

const ONLINE_PAYMENTS_SUSPENDED_MESSAGE =
  "Les adhésions, renouvellements de cotisation et dons en ligne sont temporairement suspendus en attente de l'activation officielle des API Wave et Orange Money. Veuillez vous rapprocher de votre Mutuelle de Santé Départementale (MSD).";

function hasOperatorApiKeys() {
  const hasWave = Boolean(String(process.env.WAVE_API_KEY || '').trim());
  const hasOrange = Boolean(
    String(process.env.ORANGE_API_KEY || '').trim() &&
    String(process.env.ORANGE_MERCHANT_KEY || '').trim()
  );
  return hasWave || hasOrange;
}

function isOnlinePaymentsEnabled() {
  return String(process.env.ONLINE_PAYMENTS_ENABLED || '').trim().toLowerCase() === 'true' && hasOperatorApiKeys();
}

function sendPaymentsSuspended(res) {
  return res.status(503).json({
    ok: false,
    success: false,
    code: 'ONLINE_PAYMENTS_SUSPENDED',
    error: ONLINE_PAYMENTS_SUSPENDED_MESSAGE,
    message: ONLINE_PAYMENTS_SUSPENDED_MESSAGE
  });
}

module.exports = {
  isOnlinePaymentsEnabled,
  hasOperatorApiKeys,
  sendPaymentsSuspended,
  ONLINE_PAYMENTS_SUSPENDED_MESSAGE
};
