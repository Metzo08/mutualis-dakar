// Schémas de validation des entrées pour les routes API MUTUALIS DAKAR.
// Utilise zod pour valider et normaliser les payloads entrants.
const { z } = require('zod');

// Normalise un numéro de téléphone sénégalais : supprime espaces et préfixe international.
const normalizePhone = (phone) => {
  if (!phone) return phone;
  let p = String(phone).replace(/[\s\-\+\(\)]/g, '');
  if (p.startsWith('221')) {
    p = p.slice(3);
  } else if (p.startsWith('00221')) {
    p = p.slice(5);
  }
  if (p.startsWith('0') && p.length === 10) {
    p = p.slice(1);
  }
  return p;
};

// Téléphone sénégalais : 8 à 14 chiffres acceptés pour plus de flexibilité.
const phoneSchema = z
  .string()
  .min(1, 'Téléphone requis.')
  .transform(normalizePhone)
  .refine((p) => /^\d{8,14}$/.test(p), {
    message: 'Numéro de téléphone sénégalais invalide (8 à 14 chiffres attendus).'
  });

const emailSchema = z.string().email('Adresse e-mail invalide.').max(255).or(z.literal(''));

const pinCodeSchema = z
  .string()
  .length(4, 'Le code PIN doit contenir exactement 4 chiffres.')
  .regex(/^\d{4}$/, 'Le code PIN ne doit contenir que des chiffres.');

// --- Schémas par endpoint ---

const citizenLoginSchema = z.object({
  phone: z.string().trim().min(4, 'Téléphone ou numéro de carte CSU requis.').max(60),
  pinCode: z.string().trim().min(4, 'Code PIN ou mot de passe requis (4 caractères min.).').max(64)
});

const agentLoginSchema = z.object({
  username: z.string().min(1, 'Identifiant requis.').max(100),
  password: z.string().min(1, 'Mot de passe requis.').max(255)
});

const adhesionSchema = z.object({
  firstName: z.string().trim().min(1, 'Prénom requis.').max(100),
  lastName: z.string().trim().min(1, 'Nom requis.').max(100),
  birthDate: z.string().max(50).optional().nullable(),
  birthPlace: z.string().trim().max(150).optional().nullable().default(''),
  phone: phoneSchema,
  email: emailSchema.optional().default(''),
  address: z.string().max(255).optional().default(''),
  mutuelleName: z.string().min(1, 'Mutuelle requise.').max(255),
  packageType: z.enum(['individuel', 'familial', 'parrainage', 'csu_eleves', 'csu_daara', 'adhesion_masse'], {
    message: 'Formule invalide.'
  }),
  paymentMethod: z.enum(['om', 'wave', 'cash', 'card'], { message: 'Moyen de paiement invalide.' }),
  familyMembers: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        relation: z.string().max(50).optional().default('parent'),
        age: z.union([z.string(), z.number()]).optional()
      })
    )
    .optional()
    .default([]),
  sponsorPhone: z.string().max(50).optional().nullable(),
  schoolName: z.string().max(255).optional().nullable(),
  // Photo d'identité (data-URL lue à l'étape 5 du formulaire). Optionnelle :
  // absente → NULL en base → la carte affiche « PHOTO EN ATTENTE ».
  photoUrl: z.string().max(5000000).optional().nullable(),
  parrainageType: z.enum(['eleves', 'menages', 'individuel', 'collectif']).optional().nullable(),
  sponsoredHouseholds: z
    .array(
      z.object({
        chefName: z.string().min(1).max(255),
        chefPhone: z.string().max(50).optional().nullable(),
        members: z
          .array(
            z.object({
              name: z.string().min(1).max(255),
              relation: z.string().max(50).optional().default('parent'),
              age: z.union([z.string(), z.number()]).optional()
            })
          )
          .optional()
          .default([])
      })
    )
    .optional()
    .nullable()
});

const cotisationRenewSchema = z.object({
  phone: phoneSchema
});

const donationSchema = z.object({
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n > 0, { message: 'Le montant doit être un entier positif.' }),
  target: z.string().max(255).optional().default('general')
});

const complaintCreateSchema = z.object({
  beneficiaryName: z.string().min(1, 'Nom du bénéficiaire requis.').max(255),
  phone: phoneSchema,
  title: z.string().min(1, 'Titre requis.').max(255),
  description: z.string().min(1, 'Description requise.').max(5000)
});

const beneficiaryStatusSchema = z.object({
  status: z.enum(['pending', 'active', 'suspended', 'rejected'], {
    message: 'Statut invalide.'
  }),
  actor: z.string().max(255).optional()
});

const agentCreateSchema = z.object({
  username: z.string().min(1, 'Identifiant requis.').max(100).email('Identifiant agent doit être un e-mail.'),
  password: z.string().min(8, 'Le mot de passe doit faire au moins 8 caractères.').max(255),
  firstName: z.string().max(100).optional().nullable(),
  lastName: z.string().max(100).optional().nullable(),
  role: z.enum(['Admin Régional', 'Super Admin', 'agent', 'admin'], { message: 'Rôle invalide.' }),
  photoUrl: z.string().max(100000).optional().nullable(),
  // MSD de rattachement (code de 3 lettres). Obligatoire pour un agent non
  // Super Admin : c'est ce code qui détermine les données qu'il peut voir.
  msdCode: z.string().regex(/^[A-Z]{3}$/, 'Code MSD invalide (3 lettres majuscules).').optional().nullable()
});

/**
 * Réinitialisation du mot de passe d'un agent. Réservé au Super Admin :
 * un agent ne réinitialise que le sien, via son profil.
 */
const agentPasswordResetSchema = z.object({
  password: z.string().min(8, 'Le mot de passe doit faire au moins 8 caractères.').max(255)
});

/** Changement de profil d'un agent : rôle, MSD, identité. */
const agentUpdateSchema = z.object({
  firstName: z.string().max(100).optional().nullable(),
  lastName: z.string().max(100).optional().nullable(),
  role: z.enum(['Admin Régional', 'Super Admin', 'agent', 'admin']).optional(),
  msdCode: z.string().regex(/^[A-Z]{3}$/, 'Code MSD invalide (3 lettres majuscules).').optional().nullable()
});

const messageCreateSchema = z.object({
  receiver: z.string().min(1, 'Destinataire requis.').max(100),
  subject: z.string().min(1, 'Sujet requis.').max(255),
  body: z.string().min(1, 'Corps du message requis.').max(5000)
});

const chatbotSchema = z.object({
  message: z.string().min(1, 'Message requis.').max(2000),
  lang: z.enum(['auto', 'fr', 'wo', 'en']).optional().default('auto'),
  isVoiceInput: z.boolean().optional().default(false),
  history: z
    .array(
      z.object({
        sender: z.enum(['user', 'bot']),
        text: z.string().max(2000)
      })
    )
    .optional()
    .default([])
});

// --- Schémas CSU ---

const claimCreateSchema = z.object({
  beneficiaryId: z.union([z.string(), z.number()]).optional().nullable(),
  beneficiaryName: z.string().min(1, 'Nom du bénéficiaire requis.').max(255),
  phone: phoneSchema,
  structureName: z.string().min(1, 'Structure de soins requise.').max(255),
  careType: z.enum(['consultation', 'pharmacie', 'hospitalisation', 'acte'], {
    message: 'Type de soin invalide.'
  }),
  careDescription: z.string().max(2000).optional().default(''),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0, { message: 'Montant invalide.' }),
  coverageRate: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0 && n <= 100, { message: 'Taux invalide (0-100).' })
    .optional()
    .default(80),
  treatmentDate: z.string().max(50).optional().nullable()
});

const claimStatusSchema = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'paid'], { message: 'Statut invalide.' }),
  reimbursedAmount: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0, { message: 'Montant remboursé invalide.' })
    .optional(),
  rejectionReason: z.string().max(2000).optional().nullable()
});

const csuProgramCreateSchema = z.object({
  slug: z
    .string()
    .min(1, 'Slug requis.')
    .max(100)
    .regex(/^[a-z0-9-]+$/, 'Slug invalide (minuscules, chiffres, tirets).'),
  titleFr: z.string().min(1, 'Titre FR requis.').max(255),
  titleWo: z.string().max(255).optional().nullable(),
  descriptionFr: z.string().min(1, 'Description FR requise.'),
  descriptionWo: z.string().optional().nullable(),
  icon: z.string().max(50).optional().default('📋'),
  targetAudience: z.string().max(255).optional().nullable(),
  coverageRate: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0 && n <= 100)
    .optional()
    .default(100),
  displayOrder: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .optional()
    .default(0)
});

const notificationSendSchema = z.object({
  beneficiaryId: z.union([z.string(), z.number()]).optional().nullable(),
  channel: z.enum(['sms', 'whatsapp', 'email']).optional().default('sms'),
  recipient: phoneSchema,
  type: z.enum(['adhésion', 'cotisation', 'réclamation', 'prise_en_charge', 'rappel'], {
    message: 'Type de notification invalide.'
  }),
  title: z.string().max(255).optional().nullable(),
  body: z.string().min(1, 'Corps du message requis.').max(1000)
});

// --- Schémas cotisations ---

const cotisationCreateSchema = z.object({
  beneficiaryId: z.union([z.string(), z.number()]).optional().nullable(),
  cmuNumber: z.string().max(100).optional().nullable(),
  phone: phoneSchema,
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n > 0, { message: 'Montant invalide.' })
    .optional()
    .default(4500),
  paymentMethod: z.enum(['om', 'wave', 'cash', 'card']).optional().default('wave'),
  paymentReference: z.string().max(255).optional().nullable(),
  periodStart: z.string().min(1, 'Date de début requise.'),
  periodEnd: z.string().min(1, 'Date de fin requise.')
});

// --- Schémas personnalisation des cartes (logo du parrain) ---

// Taille maximale du logo encodé en base64 (~500 Ko de fichier binaire).
const SPONSOR_LOGO_MAX_BYTES = 500 * 1024;

// Le logo du parrain peut être :
//  - une data URL image issue d'un upload (data:image/png;base64,...)
//  - un chemin public déjà présent sur le serveur (ex. /logo_partner_patisen.png)
//  - une chaîne vide (réinitialisation du logo)
const sponsorLogoSchema = z.object({
  logoUrl: z
    .string()
    .max(750000, 'Logo trop volumineux (500 Ko maximum).')
    .refine(
      (v) => v === '' || v.startsWith('/') || /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=\s]+$/.test(v),
      { message: 'Format de logo invalide (image PNG/JPEG/WEBP/GIF/SVG ou chemin public attendu).' }
    )
    .refine(
      (v) => {
        if (!v.startsWith('data:')) return true;
        const base64 = v.split(',')[1] || '';
        return Math.floor((base64.replace(/\s/g, '').length * 3) / 4) <= SPONSOR_LOGO_MAX_BYTES;
      },
      { message: 'Logo trop volumineux (500 Ko maximum).' }
    )
});

const partnerLoginSchema = z.object({
  username: z.string().min(1, 'Identifiant requis.').max(150),
  password: z.string().min(1, 'Mot de passe requis.').max(255)
});

const partnerStructureCreateSchema = z.object({
  name: z.string().min(1, 'Nom requis.').max(255),
  type: z.enum(['hopital', 'centre', 'poste', 'pharmacie', 'clinique'], { message: 'Type invalide.' }),
  commune: z.string().max(255).optional().nullable(),
  phone: phoneSchema,
  email: emailSchema.optional().default(''),
  address: z.string().max(1000).optional().nullable(),
  agreementNumber: z.string().min(1, 'N° agrément requis.').max(100),
  coverageRate: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0 && n <= 100)
    .optional()
    .default(80)
});

const tierPayantDeclareSchema = z.object({
  cmuNumber: z.string().min(1, 'N° CMU requis.').max(100),
  beneficiaryName: z.string().min(1, 'Nom bénéficiaire requis.').max(255),
  careType: z.enum(['consultation', 'pharmacie', 'hospitalisation', 'acte'], { message: 'Type de soin invalide.' }),
  careDescription: z.string().max(2000).optional().default(''),
  amount: z
    .union([z.string(), z.number()])
    .transform((v) => parseInt(v, 10))
    .refine((n) => Number.isInteger(n) && n >= 0, { message: 'Montant invalide.' })
});

module.exports = {
  phoneSchema,
  normalizePhone,
  citizenLoginSchema,
  agentLoginSchema,
  adhesionSchema,
  cotisationRenewSchema,
  donationSchema,
  complaintCreateSchema,
  beneficiaryStatusSchema,
  agentCreateSchema,
  agentPasswordResetSchema,
  agentUpdateSchema,
  messageCreateSchema,
  chatbotSchema,
  claimCreateSchema,
  claimStatusSchema,
  csuProgramCreateSchema,
  notificationSendSchema,
  cotisationCreateSchema,
  sponsorLogoSchema,
  partnerLoginSchema,
  partnerStructureCreateSchema,
  tierPayantDeclareSchema
};
