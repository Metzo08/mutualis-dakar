/**
 * Configuration des opérations en ligne (Adhésion, Renouvellement, Don).
 * Désactivé par défaut tant que les clés API officielles Wave et Orange Money
 * ne sont pas activées (passer VITE_ONLINE_PAYMENTS_ENABLED=true lors de l'activation).
 */

export const ONLINE_PAYMENTS_ENABLED =
  String(import.meta?.env?.VITE_ONLINE_PAYMENTS_ENABLED || '').trim().toLowerCase() === 'true';

export const ONLINE_PAYMENTS_SUSPENDED_TEXT = {
  fr: {
    badge: 'Paiements en ligne temporairement suspendus',
    title: 'Adhésions, renouvellements et dons en ligne bientôt disponibles',
    message:
      "Les adhésions, renouvellements de cotisation et dons en ligne sont temporairement désactivés en attente de l'activation officielle des API Wave et Orange Money.",
    action:
      "Pour adhérer, renouveler votre cotisation ou effectuer un parrainage dès maintenant, veuillez vous rapprocher de votre Mutuelle de Santé Départementale (MSD Dakar) ou contacter le support au 77 602 67 83."
  },
  wo: {
    badge: 'Fayu ci internet teye nanu ko tuuti',
    title: 'Bokk, fay sa cotisation ak mayé ci internet dina ubbi ci kanam',
    message:
      'Bokk bu bees, fay sa cotisation ak mayé ci internet teye nanu ko ba API Wave ak Orange Money yi ñëw.',
    action:
      'Ngir bokk walla fay sa cotisation tey, demal ci sa Mutuelle de Santé Départementale (MSD Dakar) walla woote ci 77 602 67 83.'
  }
};
