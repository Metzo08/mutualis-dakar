import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import ProIcon from '../components/ProIcon';

const R2_SENMUTUELLES_BASE = 'https://pub-cbea0c5f532b4898a5a7a2466f837497.r2.dev';

function resolveSenMutuellesMedia(src) {
  if (!src || typeof src !== 'string') return `${R2_SENMUTUELLES_BASE}/csu_gallery_hero_real.png`;
  if (/^https?:\/\//i.test(src) || src.startsWith('data:')) return src;
  if (
    src.startsWith('/galerie-diop-social/') ||
    src.startsWith('/galerie-ville-dakar/') ||
    src.startsWith('/structures-msd/') ||
    src === '/csu_gallery_hero_real.png' ||
    src === '/csu_claims_hero.png'
  ) {
    return `${R2_SENMUTUELLES_BASE}${src}`;
  }
  return src;
}

function getVideoMeta(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const ytMatch = trimmed.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  if (ytMatch) {
    const id = ytMatch[1];
    return {
      platform: 'youtube',
      label: 'Vidéo YouTube',
      url: trimmed,
      embedUrl: `https://www.youtube.com/embed/${id}?rel=0`,
      thumbnail: `https://img.youtube.com/vi/${id}/hqdefault.jpg`
    };
  }
  if (/linkedin\.com\/(posts|feed\/update|video)/i.test(trimmed)) {
    return {
      platform: 'linkedin',
      label: 'Vidéo LinkedIn',
      url: trimmed,
      embedUrl: null,
      thumbnail: null
    };
  }
  return null;
}

export default function GalerieCSU({ lang, portalMode, agentUser }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState('all');
  const [selectedItem, setSelectedItem] = useState(null);
  const [showEditor, setShowEditor] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [formData, setFormData] = useState({
    title_fr: '',
    title_wo: '',
    category: 'programmes',
    description_fr: '',
    description_wo: '',
    location_fr: 'Dakar',
    date_fr: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
    impact_fr: '',
    tags: 'CSU, Sénégal',
    image: '/csu_claims_hero.png',
    videoUrl: ''
  });

  const canManageGallery = portalMode === 'agent' && Boolean(agentUser);

  const dict = {
    fr: {
      title: 'Galerie d\'activités de la CSU',
      subtitle: 'Retrouvez en images les actions menées sur le terrain, les centres de santé conventionnés et l\'impact de la Couverture Maladie Universelle à Dakar et au Sénégal.',
      filterAll: 'Tout',
      filterVideos: 'Vidéos (YouTube & LinkedIn)',
      filterProg: 'Programmes spéciaux',
      filterClinic: 'Structures & soins',
      filterComm: 'Communautaire & enrôlement',
      btnClose: 'Fermer',
      location: 'Lieu',
      date: 'Date',
      impact: 'Impact',
      viewLarge: 'Agrandir l\'image'
    },
    wo: {
      title: 'Natalu liggéeyu CSU',
      subtitle: 'Xoolal liggéey bi nu def ci gox-gox yi, fajukaay yi nu bokkal ak njeuritou couverture maladie universelle ci Dakar ak ci Sénégal.',
      filterAll: 'Lépp',
      filterVideos: 'Wideyoo (YouTube & LinkedIn)',
      filterProg: 'Përogaraam spécial',
      filterClinic: 'Fajukaay & fajj',
      filterComm: 'Mbindu ak mbooloo',
      btnClose: 'Tëj',
      location: 'Gox',
      date: 'Date',
      impact: 'Njeurit',
      viewLarge: 'Xoolal bu rëy'
    }
  };

  const t = dict[lang] || dict.fr;

  const diopSocialCeremonyItems = [
    {
      id: 'diop-social-01',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-01.jpg',
      category: 'programmes',
      title_fr: 'Signature de convention MSDD & mouvement Grand Yoff 2027 : remise des cartes digitales (1er lot : 215 bénéficiaires)',
      title_wo: 'Siiñ convention MSDD ak Grand Yoff 2027 : joxé kàrt digital (215 + 300 bénéficiaires)',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Moustapha Mbengue, Président de la MSDD, remet officiellement les cartes aux bénéficiaires aux côtés de Diop Social et des invités américains.',
      description_wo: 'Ndaje siiñ convention ci diggante MSDD ak Grand Yoff 2027 ak joxé kàrt digital assurance maladie : 1er lot 215 nit, 2e lot 300 nit.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['MSDD', 'Grand Yoff 2027', 'Diop Social', '215 + 300 cartes']
    },
    {
      id: 'diop-social-02',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-02.jpg',
      category: 'programmes',
      title_fr: 'Convention MSDD & Grand Yoff 2027 : parrainage solidaire Diop Social',
      title_wo: 'Convention MSDD ak Grand Yoff 2027 : ndimbalu Diop Social',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Temps fort de la cérémonie aux côtés du Président de la MSDD Moustapha Mbengue et de la délégation américaine invitée.',
      description_wo: 'Xew-xew bu mag ci convention MSDD ak Grand Yoff 2027 : 1er lot 215 nit, 2e lot 300 nit.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['MSDD', 'Grand Yoff 2027', 'Diop Social']
    },
    {
      id: 'diop-social-03',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-03.jpg',
      category: 'programmes',
      title_fr: 'Remise officielle des cartes digitales avec la MSDD, Grand Yoff 2027 et les invités américains',
      title_wo: 'Joxé kàrt digital yi ak MSDD, Grand Yoff 2027 ak gan yi joge Amérique',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Cérémonie tenue en présence de Moustapha Mbengue (Président de la MSDD), du parrain Diop Social et de ses invités américains, dont un candidat à la présidentielle américaine.',
      description_wo: 'Joxé kàrt digital assurance maladie ci diggante MSDD ak Grand Yoff 2027 ak Moustapha Mbengue ak gan yi joge Amérique.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['MSDD', 'Grand Yoff 2027', 'Invités américains', 'Diop Social']
    },
    {
      id: 'diop-social-04',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-04.jpg',
      category: 'communautaire',
      title_fr: 'Mobilisation communautaire Grand Yoff 2027 & MSDD',
      title_wo: 'Mbooloo mu mag ci Grand Yoff 2027 ak MSDD',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Les bénéficiaires de Grand Yoff reçoivent leurs cartes digitales actives permettant l’accès au tiers-payant.',
      description_wo: 'Waa Grand Yoff di jot seen kàrt digital assurance maladie : 1er lot 215 nit, 2e lot 300 nit.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['Grand Yoff 2027', 'MSDD', 'Cartes digitales']
    },
    {
      id: 'diop-social-05',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-05.jpg',
      category: 'programmes',
      title_fr: 'Moustapha Mbengue (MSDD) remet une carte digitale assurance maladie',
      title_wo: 'Moustapha Mbengue (MSDD) di joxé kàrt digital assurance maladie',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Le Président de la MSDD, aux côtés de l’équipe Grand Yoff 2027 et Diop Social, remet une carte digitale ouvrant droit au tiers-payant dans les structures conventionnées.',
      description_wo: 'Njiitu MSDD, Moustapha Mbengue, ak Grand Yoff 2027 di joxé kàrt digital assurance maladie.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: 'Accès immédiat aux 8 structures conventionnées MSDD',
      impact_wo: 'Fajj ci 8 fajukaay yi conventionné ak MSDD',
      tags: ['Moustapha Mbengue', 'MSDD', 'Grand Yoff 2027']
    },
    {
      id: 'diop-social-06',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-06.jpg',
      category: 'communautaire',
      title_fr: 'Cérémonie MSDD & Grand Yoff 2027 : solidarité en action',
      title_wo: 'Ndaje MSDD ak Grand Yoff 2027 ci Grand Yoff',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Remise de cartes digitales en présence du Président de la MSDD, du mouvement Grand Yoff 2027 et des invités d’honneur venus des États-Unis.',
      description_wo: 'Joxé kàrt digital yi ak MSDD, Grand Yoff 2027 ak gan yi joge États-Unis.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '515 bénéficiaires programmés (215 + 300)',
      impact_wo: '515 nit yu ñu jagleel (215 + 300)',
      tags: ['MSDD', 'Grand Yoff 2027', 'Diop Social']
    },
    {
      id: 'diop-social-07',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-07.jpg',
      category: 'communautaire',
      title_fr: 'Remise du premier lot de 215 cartes digitales aux familles de Grand Yoff',
      title_wo: 'Joxé 1er lot 215 kàrt digital ci njaboot yi ci Grand Yoff',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Distribution directe des cartes digitales aux familles bénéficiaires, suivie d’un deuxième lot de 300 bénéficiaires.',
      description_wo: 'Séddale 1er lot 215 kàrt digital ci Grand Yoff, balaa 2e lot bi am 300 nit.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['Grand Yoff 2027', 'MSDD', '215 bénéficiaires']
    },
    {
      id: 'diop-social-08',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-08.jpg',
      category: 'programmes',
      title_fr: 'L’invité américain remet une carte digitale aux côtés de Diop Social et de la MSDD',
      title_wo: 'Gan bi joge Amérique di joxé kàrt digital ak Diop Social ak MSDD',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Moment fort de coopération internationale avec l’invité d’honneur américain (candidat à la présidentielle américaine), Diop Social et la MSDD.',
      description_wo: 'Gan bu màgg bi joge Amérique di joxé kàrt digital ci convention MSDD ak Grand Yoff 2027.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['Invités américains', 'MSDD', 'Grand Yoff 2027']
    },
    {
      id: 'diop-social-09',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-09.jpg',
      category: 'programmes',
      title_fr: 'Délégation américaine, mouvement Grand Yoff 2027 et MSDD unis pour la santé',
      title_wo: 'Délégation américaine, Grand Yoff 2027 ak MSDD bokk liggéey',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. La délégation américaine invitée par Diop Social participe à la remise du premier lot de 215 cartes digitales assurance maladie.',
      description_wo: 'Gan yi joge Amérique di jàppale Grand Yoff 2027 ak MSDD ci joxé kàrt digital yi.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: 'Partenariat MSDD & Grand Yoff 2027 (515 bénéficiaires)',
      impact_wo: 'Liggéeyandoo MSDD ak Grand Yoff 2027 (515 nit)',
      tags: ['MSDD', 'Grand Yoff 2027', 'Invités américains']
    },
    {
      id: 'diop-social-10',
      isFeaturedEvent: true,
      image: '/galerie-diop-social/ceremonie-diop-social-10.jpg',
      category: 'programmes',
      title_fr: 'Clôture de la cérémonie MSDD & Grand Yoff 2027 (1er lot : 215 · 2e lot : 300)',
      title_wo: 'Tëj ndaje convention MSDD ak Grand Yoff 2027 (215 + 300)',
      description_fr: 'Cérémonie de signature de convention entre la MSDD et le mouvement Grand Yoff 2027 et remise de cartes digitales assurance maladie : premier lot de 215 bénéficiaires, deuxième lot de 300 bénéficiaires. Clôture devant la tribune officielle en présence de Moustapha Mbengue (Président de la MSDD), du mouvement Grand Yoff 2027, du parrain Diop Social et des invités américains.',
      description_wo: 'Tëj ndaje convention MSDD ak Grand Yoff 2027 ak Moustapha Mbengue, Diop Social ak gan yi joge Amérique.',
      location_fr: 'Grand Yoff, Dakar',
      location_wo: 'Grand Yoff, Dakar',
      date_fr: '12 Décembre 2026',
      date_wo: '12 Desàmbar 2026',
      impact_fr: '1er lot : 215 bénéficiaires · 2e lot : 300 bénéficiaires',
      impact_wo: '1er lot : 215 nit · 2e lot : 300 nit',
      tags: ['MSDD', 'Grand Yoff 2027', 'Diop Social', '215 + 300 cartes']
    }
  ];

  const villeDakarCeremonyItems = [
    {
      id: 'ville-dakar-01',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-01.jpg',
      category: 'programmes',
      title_fr: 'Remise des cartes d’assurés aux agents de la Ville de Dakar par le Président de la MSD de Dakar',
      title_wo: 'Joxé kàrt assuré ci liggéeykati Mairie bu Dakar ak Njiitu MSD bu Dakar',
      description_fr: 'Cérémonie officielle du 24 septembre 2026 : remise des cartes d’assurés par Moustapha Mbengue, Président de la MSD de Dakar, aux agents de la Ville de Dakar pour renforcer leur couverture maladie.',
      description_wo: 'Ndaje 24 septàmbar 2026 : Njiitu MSD bu Dakar di joxé kàrt assuré ci liggéeykati Mairie bu Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Agents de la Ville de Dakar couverts (MSD de Dakar)',
      impact_wo: 'Liggéeykati Ville de Dakar yu jot seen kàrt CSU',
      tags: ['MSD de Dakar', 'Ville de Dakar', '24 Septembre 2026', 'Cartes assurés']
    },
    {
      id: 'ville-dakar-02',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-02.jpg',
      category: 'programmes',
      title_fr: 'Cérémonie MSD de Dakar & Ville de Dakar : remise en main propre des cartes',
      title_wo: 'Ndaje MSD bu Dakar ak Ville de Dakar : joxé kàrt yi',
      description_fr: 'Le Président de la MSD de Dakar procède à la remise officielle des cartes d’assurés aux agents municipaux de la Ville de Dakar le 24 septembre 2026.',
      description_wo: 'Njiitu MSD bu Dakar di joxé kàrt assuré ci loxoy liggéeykati Ville de Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Accès immédiat aux structures conventionnées MSDD',
      impact_wo: 'Fajj ci fajukaay yi conventionné ak MSDD',
      tags: ['MSD de Dakar', 'Ville de Dakar', '24 Septembre 2026']
    },
    {
      id: 'ville-dakar-03',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-03.jpg',
      category: 'programmes',
      title_fr: 'Partenariat institutionnel MSD de Dakar et Ville de Dakar',
      title_wo: 'Liggéeyandoo ci diggante MSD bu Dakar ak Ville de Dakar',
      description_fr: 'Temps fort de la cérémonie du 24 septembre 2026 marquant l’engagement conjoint de la MSD de Dakar et de la Ville de Dakar pour la protection sociale des agents municipaux.',
      description_wo: 'Xew-xew bu mag ci 24 septàmbar 2026 ngir karàngé wér-gi-yaramu liggéeykati Ville de Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Protection sociale des agents municipaux',
      impact_wo: 'Karàngé wér-gi-yaramu liggéeykat yi',
      tags: ['MSD de Dakar', 'Ville de Dakar', 'CSU']
    },
    {
      id: 'ville-dakar-04',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-04.jpg',
      category: 'communautaire',
      title_fr: 'Mobilisation des agents de la Ville de Dakar pour la réception de leurs cartes',
      title_wo: 'Mbooloo liggéeykati Ville de Dakar ngir jot seen kàrt',
      description_fr: 'Les agents de la Ville de Dakar réunis le 24 septembre 2026 lors de la cérémonie de remise des cartes d’assurés présidée par le Président de la MSD de Dakar.',
      description_wo: 'Liggéeykati Ville de Dakar yu dajé ci 24 septàmbar 2026 ngir jot seen kàrt assuré.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Couverture maladie active pour les agents et familles',
      impact_wo: 'Karàngé wér-gi-yaram ngir liggéeykat yi ak seen njaboot',
      tags: ['Ville de Dakar', 'MSD de Dakar', '24 Septembre 2026']
    },
    {
      id: 'ville-dakar-05',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-05.jpg',
      category: 'programmes',
      title_fr: 'Allocution et remise solennelle des cartes d’assurés (24 septembre 2026)',
      title_wo: 'Kàddu ak joxé kàrt assuré yi (24 septàmbar 2026)',
      description_fr: 'Intervention du Président de la MSD de Dakar devant les autorités et agents de la Ville de Dakar à l’occasion de la remise des cartes d’assurés.',
      description_wo: 'Kàdduy Njiitu MSD bu Dakar ci kanamu kilifa yi ak liggéeykati Ville de Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Extension de la couverture santé à Dakar',
      impact_wo: 'Yokk karàngé wér-gi-yaram ci Dakar',
      tags: ['MSD de Dakar', 'Ville de Dakar', 'Moustapha Mbengue']
    },
    {
      id: 'ville-dakar-06',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-06.jpg',
      category: 'communautaire',
      title_fr: 'Remise des cartes aux bénéficiaires de la Ville de Dakar',
      title_wo: 'Joxé kàrt yi ci liggéeykati Ville de Dakar',
      description_fr: 'Séquence de remise directe des cartes d’assurés aux agents de la Ville de Dakar par le Président de la MSD de Dakar le 24 septembre 2026.',
      description_wo: 'Joxé kàrt assuré ci loxoy liggéeykati Ville de Dakar ci 24 septàmbar 2026.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Prise en charge tiers-payant 80% hôpitaux / 50% pharmacies',
      impact_wo: 'Fajj 80% ci lopitaal ak 50% ci farmasi',
      tags: ['Ville de Dakar', 'MSD de Dakar', 'Cartes assurés']
    },
    {
      id: 'ville-dakar-07',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-07.jpg',
      category: 'communautaire',
      title_fr: 'Échanges entre la MSD de Dakar et les agents municipaux',
      title_wo: 'Waxtaan ci diggante MSD bu Dakar ak liggéeykati Mairie bi',
      description_fr: 'Moment d’échange et de présentation des avantages de la carte d’assuré MSD de Dakar aux agents de la Ville de Dakar lors de la cérémonie du 24 septembre 2026.',
      description_wo: 'Waxtaan ak wone njeuritou kàrt assuré MSD bu Dakar ci liggéeykati Ville de Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Sensibilisation au parcours de soins conventionné',
      impact_wo: 'Xamle yoonu fajj ci fajukaay yi conventionné',
      tags: ['MSD de Dakar', 'Ville de Dakar', 'Sensibilisation']
    },
    {
      id: 'ville-dakar-08',
      isFeaturedEvent: true,
      image: '/galerie-ville-dakar/ceremonie-ville-dakar-08.jpg',
      category: 'programmes',
      title_fr: 'Clôture de la cérémonie de remise des cartes aux agents de la Ville de Dakar',
      title_wo: 'Tëj ndaje joxé kàrt assuré ci liggéeykati Ville de Dakar',
      description_fr: 'Photo souvenir et clôture officielle de la cérémonie du 24 septembre 2026 présidée par le Président de la MSD de Dakar aux côtés des agents de la Ville de Dakar.',
      description_wo: 'Natalu tëj ndaje 24 septàmbar 2026 ak Njiitu MSD bu Dakar ak liggéeykati Ville de Dakar.',
      location_fr: 'Hôtel de Ville de Dakar',
      location_wo: 'Hôtel de Ville bu Dakar',
      date_fr: '24 Septembre 2026',
      date_wo: '24 Septàmbar 2026',
      impact_fr: 'Solidarité et protection santé pour la Ville de Dakar',
      impact_wo: 'Ndimbal ak karàngé wér-gi-yaram ngir Ville de Dakar',
      tags: ['MSD de Dakar', 'Ville de Dakar', '24 Septembre 2026']
    }
  ];

  const defaultGalleryItems = [
    {
      id: 1,
      image: '/csu_claims_hero.png',
      category: 'programmes',
      title_fr: 'Distribution de cartes CMU à Dakar Plateau',
      title_wo: 'Joxé kàrt CMU ci Dakar Plateau',
      description_fr: 'Remise officielle des cartes biométriques CMU aux familles parrainées par la mairie.',
      description_wo: 'Joxé kàrt biométrique CMU ci ndimbalu mairie bi.',
      location_fr: 'Dakar Plateau',
      location_wo: 'Dakar Plateau',
      date_fr: '15 Mai 2026',
      date_wo: '15 Mai 2026',
      impact_fr: '150 familles enrôlées',
      impact_wo: '150 keur mbindu',
      tags: ['Dakar', 'Enrôlement']
    },
    {
      id: 2,
      image: '/wave_mobile_payment_senegal.jpg',
      category: 'cliniques',
      title_fr: 'Conventionnement de la clinique bel-air',
      title_wo: 'Convention bel-air',
      description_fr: 'Signature du partenariat tiers-payant permettant le remboursement immédiat à 80% des soins.',
      description_wo: 'Signature partenariat tiers-payant ngir fajj 80% gox bi.',
      location_fr: 'Hann bel-air',
      location_wo: 'Hann bel-air',
      date_fr: '20 Avril 2026',
      date_wo: '20 Avril 2026',
      impact_fr: 'Accès direct pour 5 000 assurés',
      impact_wo: 'Fajj 5 000 assuré yi',
      tags: ['Tiers-payant', 'Bel-Air']
    },
    {
      id: 3,
      image: '/csu_digital_health_real.jpg',
      category: 'communautaire',
      title_fr: 'Sensibilisation sur la santé numérique',
      title_wo: 'Leral santé numérique',
      description_fr: 'Atelier de formation à la Médina pour l\'utilisation de l\'application de paiement Wave/OM.',
      description_wo: 'Atelier formation Médina ngir ubbil askan wi fay bi ci mobile.',
      location_fr: 'Médina',
      location_wo: 'Médina',
      date_fr: '10 Juin 2026',
      date_wo: '10 Juin 2026',
      impact_fr: '300 participants formés',
      impact_wo: '300 bokk ci formation bi',
      tags: ['Digital', 'Formation']
    }
  ];

  const { data: galleryRaw = null, isPending } = useQuery({
    queryKey: ['galleryList'],
    queryFn: async () => {
      const res = await fetch(`${window.API_BASE_URL}/api/gallery`);
      if (!res.ok) throw new Error('API Error');
      return res.json();
    }
  });

  // Format paginé { data, pagination } depuis la migration serveur ;
  // on tolère aussi le tableau brut historique pour compatibilité.
  const apiOrDefault = isPending
    ? []
    : (Array.isArray(galleryRaw)
        ? (galleryRaw.length > 0 ? galleryRaw : defaultGalleryItems)
        : (galleryRaw?.data?.length > 0 ? galleryRaw.data : defaultGalleryItems));
  const featuredVideoItems = [
    {
      id: 'video-activer-carte-youtube',
      isFeaturedEvent: true,
      category: 'videos',
      videoUrl: 'https://www.youtube.com/shorts/8Q_54wrVxQQ',
      image: 'https://img.youtube.com/vi/8Q_54wrVxQQ/hqdefault.jpg',
      title_fr: 'Comment activer ma carte SenMutuelles ? (Tutoriel vidéo express)',
      title_wo: 'Naka laay activé sama kàrtu SenMutuelles ? (Wideyoo YouTube)',
      description_fr: 'Découvrez en moins de 30 secondes comment activer votre carte de santé numérique SenMutuelles, définir votre mot de passe personnel et accéder à votre espace assuré (prise en charge 80 % à 100 % dans les hôpitaux agréés et 50 % en pharmacie).',
      description_wo: 'Xoolal ci 30 secondes naka ngay activé sa kàrtu SenMutuelles ci sa telefon ngir jot ci 80 % ba 100 % ci opitaal yi ak 50 % ci farmasi.',
      location_fr: 'YouTube officiel SenMutuelles',
      location_wo: 'YouTube officiel SenMutuelles',
      date_fr: 'Tutoriel officiel',
      date_wo: 'Tutoriel officiel',
      impact_fr: 'Activation rapide en 30 secondes · Partageable sur WhatsApp',
      impact_wo: 'Activation bu gaaw ci 30 secondes · Partager ci WhatsApp',
      tags: ['YouTube', 'Tutoriel', 'Activation carte', 'CSU Sénégal']
    }
  ];

  const gallerySource = isPending ? [] : [...featuredVideoItems, ...diopSocialCeremonyItems, ...villeDakarCeremonyItems, ...apiOrDefault];
  const galleryItems = gallerySource.map(item => {
    const vMeta = getVideoMeta(item.videoUrl || item.video_url || (typeof item.image === 'string' && /youtube\.com|youtu\.be|linkedin\.com/i.test(item.image) ? item.image : ''));
    return {
      id: item.id,
      isFeaturedEvent: Boolean(item.isFeaturedEvent),
      raw: item,
      videoMeta: vMeta,
      image: vMeta?.thumbnail && (!item.image || item.image === vMeta.url) ? vMeta.thumbnail : resolveSenMutuellesMedia(item.image),
      localFallbackImage: item.image && item.image.startsWith('/') ? item.image : '/csu_gallery_hero_real.png',
      category: vMeta && item.category !== 'videos' ? item.category : item.category,
      title: lang === 'fr' ? item.title_fr : item.title_wo,
      description: lang === 'fr' ? item.description_fr : item.description_wo,
      location: lang === 'fr' ? item.location_fr : item.location_wo,
      date: lang === 'fr' ? item.date_fr : item.date_wo,
      impact: lang === 'fr' ? item.impact_fr : item.impact_wo,
      tags: Array.isArray(item.tags) ? item.tags : []
    };
  });

  const openCreateModal = () => {
    setEditingItem(null);
    setStatusMsg('');
    setFormData({
      title_fr: '',
      title_wo: '',
      category: 'programmes',
      description_fr: '',
      description_wo: '',
      location_fr: 'Dakar',
      date_fr: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
      impact_fr: '',
      tags: 'CSU, Sénégal',
      image: '/csu_claims_hero.png',
      videoUrl: ''
    });
    setShowEditor(true);
  };

  const openEditModal = (item, e) => {
    if (e) e.stopPropagation();
    const raw = item.raw || item;
    setEditingItem(raw);
    setStatusMsg('');
    setFormData({
      title_fr: raw.title_fr || item.title || '',
      title_wo: raw.title_wo || '',
      category: raw.category || 'programmes',
      description_fr: raw.description_fr || item.description || '',
      description_wo: raw.description_wo || '',
      location_fr: raw.location_fr || item.location || 'Dakar',
      date_fr: raw.date_fr || item.date || '',
      impact_fr: raw.impact_fr || item.impact || '',
      tags: Array.isArray(raw.tags) ? raw.tags.join(', ') : 'CSU, Sénégal',
      image: raw.image || '/csu_claims_hero.png',
      videoUrl: raw.videoUrl || raw.video_url || ''
    });
    setShowEditor(true);
  };

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setStatusMsg('Image trop volumineuse (max 2 Mo).');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setFormData((prev) => ({ ...prev, image: reader.result }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveGalleryItem = async (e) => {
    e.preventDefault();
    if (!formData.title_fr.trim() || !formData.description_fr.trim()) {
      setStatusMsg('Le titre et la description sont obligatoires.');
      return;
    }
    setSaving(true);
    setStatusMsg('');
    try {
      const isEdit = Boolean(editingItem && editingItem.id);
      const url = isEdit
        ? `${window.API_BASE_URL}/api/gallery/${editingItem.id}`
        : `${window.API_BASE_URL}/api/gallery`;
      const res = await fetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}`
        },
        body: JSON.stringify({
          ...formData,
          title_wo: formData.title_wo || formData.title_fr,
          description_wo: formData.description_wo || formData.description_fr,
          location_wo: formData.location_fr,
          date_wo: formData.date_fr,
          impact_wo: formData.impact_fr || 'Impact communautaire'
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erreur enregistrement');
      await queryClient.invalidateQueries(['galleryList']);
      setShowEditor(false);
      setEditingItem(null);
    } catch (err) {
      setStatusMsg(err.message || 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGalleryItem = async (item, e) => {
    if (e) e.stopPropagation();
    if (!window.confirm(`Supprimer l'activité "${item.title}" de la galerie ?`)) return;
    try {
      const res = await fetch(`${window.API_BASE_URL}/api/gallery/${item.id}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}`
        }
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Suppression impossible');
      }
      if (selectedItem?.id === item.id) setSelectedItem(null);
      await queryClient.invalidateQueries(['galleryList']);
    } catch (err) {
      alert(err.message || 'Erreur lors de la suppression.');
    }
  };

  const filteredItems = filter === 'all'
    ? galleryItems
    : filter === 'videos'
      ? galleryItems.filter(item => item.category === 'videos' || Boolean(item.videoMeta))
      : galleryItems.filter(item => item.category === filter);

  return (
    <div className="gallery-view fade-in-up" style={{ padding: '1rem 0' }}>
      {/* Banner */}
      <section className="banner-mini" style={{
        background: `linear-gradient(135deg, rgba(5, 150, 105, 0.38) 0%, rgba(16, 185, 129, 0.18) 100%), url("/csu_gallery_hero_real.png") center/cover no-repeat`,
        border: '1px solid rgba(255, 255, 255, 0.45)',
        borderRadius: '24px',
        padding: '3.75rem 2.5rem',
        marginBottom: '3.5rem',
        color: '#fff',
        boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
        textAlign: 'center'
      }}>
        <div className="container" style={{ position: 'relative', zIndex: 2 }}>
          <h1 style={{ color: '#fff', fontSize: '2rem', fontWeight: '800', marginBottom: '0.5rem', textShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
            {t.title}
          </h1>
          <p style={{ color: '#f8fafc', fontSize: '1rem', fontWeight: '500', maxWidth: '700px', margin: '0 auto', textShadow: '0 1px 2px rgba(0,0,0,0.3)' }}>
            {t.subtitle}
          </p>
          {canManageGallery && (
            <button
              type="button"
              onClick={openCreateModal}
              style={{
                marginTop: '1.35rem',
                background: '#059669',
                color: '#ffffff',
                border: '2px solid #ffffff',
                borderRadius: '14px',
                padding: '0.7rem 1.5rem',
                fontWeight: '800',
                fontSize: '0.92rem',
                cursor: 'pointer',
                boxShadow: '0 8px 24px rgba(0,0,0,0.28)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem'
              }}
            >
              <ProIcon name="plus" size={16} /> {lang === 'fr' ? 'Ajouter une activité à la galerie' : 'Yokk activité bu bees'}
            </button>
          )}
        </div>
      </section>

      {/* Interactive Category Filter */}
      <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', marginBottom: '2.5rem', flexWrap: 'wrap' }}>
        <button 
          className={`dept-tab-btn ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          {t.filterAll}
        </button>
        <button 
          className={`dept-tab-btn ${filter === 'videos' ? 'active' : ''}`}
          onClick={() => setFilter('videos')}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}
        >
          <ProIcon name="play" size={14} /> {t.filterVideos}
        </button>
        <button 
          className={`dept-tab-btn ${filter === 'programmes' ? 'active' : ''}`}
          onClick={() => setFilter('programmes')}
        >
          {t.filterProg}
        </button>
        <button 
          className={`dept-tab-btn ${filter === 'cliniques' ? 'active' : ''}`}
          onClick={() => setFilter('cliniques')}
        >
          {t.filterClinic}
        </button>
        <button 
          className={`dept-tab-btn ${filter === 'communautaire' ? 'active' : ''}`}
          onClick={() => setFilter('communautaire')}
        >
          {t.filterComm}
        </button>
      </div>

      {/* Grid of Gallery Cards */}
      {isPending ? (
        <div className="grid grid-3" style={{ gap: '2rem' }}>
          {[1, 2, 3].map(i => (
            <div key={i} className="card" style={{ height: '350px', padding: 0, overflow: 'hidden', border: '1px solid var(--border-color)', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column' }}>
              <div style={{ height: '200px', width: '100%', backgroundColor: 'rgba(255,255,255,0.03)' }} className="loading-shimmer"></div>
              <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem', flex: 1 }}>
                <div style={{ height: '20px', width: '80%', backgroundColor: 'rgba(255,255,255,0.03)', borderRadius: '4px' }} className="loading-shimmer"></div>
                <div style={{ height: '15px', width: '50%', backgroundColor: 'rgba(255,255,255,0.03)', borderRadius: '4px' }} className="loading-shimmer"></div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-3" style={{ gap: '2rem' }}>
          {filteredItems.map((item, idx) => (
            <div 
              key={item.id} 
              className="card fade-in-up" 
              style={{ 
                padding: 0, 
                overflow: 'hidden', 
                cursor: 'pointer', 
                display: 'flex', 
                flexDirection: 'column',
                transition: 'transform 0.3s ease, box-shadow 0.3s ease',
                border: '1px solid var(--border-color)',
                background: 'var(--bg-card)'
              }}
              onClick={() => setSelectedItem(item)}
            >
              {/* Card Image */}
              <div style={{ width: '100%', height: '200px', overflow: 'hidden', position: 'relative' }}>
                <img 
                  src={item.image} 
                  alt={item.title}
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.src = item.localFallbackImage || '/csu_gallery_hero_real.png';
                  }}
                  loading={idx < 4 ? 'eager' : 'lazy'}
                  fetchPriority={idx < 4 ? 'high' : 'auto'}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: item.isFeaturedEvent ? 'center 20%' : 'center' }}
                />
                {item.videoMeta && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'rgba(0, 0, 0, 0.25)'
                    }}
                  >
                    <span
                      style={{
                        width: '54px',
                        height: '54px',
                        borderRadius: '50%',
                        background: item.videoMeta.platform === 'youtube' ? '#dc2626' : '#0a66c2',
                        color: '#ffffff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 8px 24px rgba(0,0,0,0.4)'
                      }}
                    >
                      <ProIcon name="play" size={24} color="#ffffff" fill="#ffffff" />
                    </span>
                  </div>
                )}
              <span className="badge badge-info" style={{ position: 'absolute', top: '10px', right: '10px', backdropFilter: 'blur(4px)', background: item.videoMeta ? (item.videoMeta.platform === 'youtube' ? '#dc2626' : '#0a66c2') : 'rgba(59, 130, 246, 0.85)', color: '#fff' }}>
                {item.videoMeta ? item.videoMeta.label : (item.category === 'programmes' ? 'Programme' : item.category === 'cliniques' ? 'Structure' : 'Ménage')}
              </span>
            </div>

            {/* Card Content */}
            <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', flex: 1, textAlign: 'left' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: '800', marginBottom: '0.5rem', color: 'var(--primary)' }}>
                {item.title}
              </h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', flex: 1, marginBottom: '1rem', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {item.description}
              </p>
              
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: 'var(--text-muted)', borderTop: '1px solid var(--border-color)', paddingTop: '0.75rem', marginTop: 'auto', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span><ProIcon name="map-pin" /> {(item.location || '').split(',')[0]}</span>
                <span><ProIcon name="calendar" /> {item.date}</span>
              </div>
              {canManageGallery && !item.isFeaturedEvent && (
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.85rem', paddingTop: '0.75rem', borderTop: '1px dashed var(--border-color)' }}>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ flex: 1, fontSize: '0.78rem', padding: '0.4rem 0.6rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                    onClick={(e) => openEditModal(item, e)}
                  >
                    <ProIcon name="pen-tool" size={14} /> Modifier
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ flex: 1, fontSize: '0.78rem', padding: '0.4rem 0.6rem', background: 'rgba(239,68,68,0.1)', color: '#dc2626', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '8px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                    onClick={(e) => handleDeleteGalleryItem(item, e)}
                  >
                    <ProIcon name="trash" size={14} /> Supprimer
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
      )}

      {/* Modale Super Admin : Ajouter / Modifier une activité de la galerie */}
      {showEditor && canManageGallery && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.86)',
            backdropFilter: 'blur(10px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '1.25rem',
            overflowY: 'auto'
          }}
          onClick={() => setShowEditor(false)}
        >
          <div
            className="card text-left"
            style={{
              maxWidth: '680px',
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '2rem',
              borderRadius: '22px',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              position: 'relative',
              margin: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              style={{ position: 'absolute', top: '16px', right: '16px', width: '36px', height: '36px', borderRadius: '50%', border: '1px solid var(--border-color)', background: 'var(--bg-card-subtle)', color: 'var(--text-main)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              <ProIcon name="x" size={16} />
            </button>
            <h3 style={{ margin: '0 0 1.25rem 0', fontSize: '1.3rem', fontWeight: 800, color: 'var(--primary)' }}>
              {editingItem ? 'Modifier l\'activité' : 'Nouvelle activité de la galerie CSU'}
            </h3>

            <form onSubmit={handleSaveGalleryItem} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Titre (FR) *</label>
                  <input type="text" className="form-control" value={formData.title_fr} onChange={(e) => setFormData({ ...formData, title_fr: e.target.value })} required />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Catégorie</label>
                  <select className="form-control" value={formData.category} onChange={(e) => setFormData({ ...formData, category: e.target.value })}>
                    <option value="videos">Vidéos (YouTube & LinkedIn)</option>
                    <option value="programmes">Programmes spéciaux</option>
                    <option value="cliniques">Structures & soins</option>
                    <option value="communautaire">Communautaire & enrôlement</option>
                  </select>
                </div>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Description (FR) *</label>
                <textarea className="form-control" rows={3} value={formData.description_fr} onChange={(e) => setFormData({ ...formData, description_fr: e.target.value })} required />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem' }}>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Lieu</label>
                  <input type="text" className="form-control" value={formData.location_fr} onChange={(e) => setFormData({ ...formData, location_fr: e.target.value })} placeholder="Ex: Dakar Plateau" />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Date</label>
                  <input type="text" className="form-control" value={formData.date_fr} onChange={(e) => setFormData({ ...formData, date_fr: e.target.value })} placeholder="Ex: 29 Nov. 2026" />
                </div>
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label">Impact clé</label>
                  <input type="text" className="form-control" value={formData.impact_fr} onChange={(e) => setFormData({ ...formData, impact_fr: e.target.value })} placeholder="Ex: 250 familles enrôlées" />
                </div>
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Tags (séparés par des virgules)</label>
                <input type="text" className="form-control" value={formData.tags} onChange={(e) => setFormData({ ...formData, tags: e.target.value })} placeholder="CSU, Dakar, Solidarité" />
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Lien vidéo YouTube ou LinkedIn (optionnel)</label>
                <input
                  type="url"
                  className="form-control"
                  value={formData.videoUrl || ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    const meta = getVideoMeta(v);
                    setFormData((prev) => ({
                      ...prev,
                      videoUrl: v,
                      category: meta ? 'videos' : prev.category,
                      image: meta?.thumbnail && (!prev.image || prev.image === '/csu_claims_hero.png') ? meta.thumbnail : prev.image
                    }));
                  }}
                  placeholder="https://www.youtube.com/shorts/... ou https://www.linkedin.com/posts/..."
                />
              </div>

              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Photo (Téléverser une image ou saisir une URL Cloudflare R2)</label>
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <input type="file" accept="image/*" onChange={handleImageUpload} style={{ fontSize: '0.85rem' }} />
                  <input type="text" className="form-control" style={{ flex: 1, minWidth: '200px' }} value={formData.image} onChange={(e) => setFormData({ ...formData, image: e.target.value })} placeholder="/csu_claims_hero.png ou https://..." />
                </div>
                {formData.image && (
                  <img src={formData.image} alt="Aperçu" style={{ marginTop: '0.65rem', width: '100%', maxHeight: '160px', objectFit: 'cover', borderRadius: '10px', border: '1px solid var(--border-color)' }} />
                )}
              </div>

              {statusMsg && (
                <div style={{ color: '#dc2626', fontSize: '0.85rem', fontWeight: 700 }}>{statusMsg}</div>
              )}

              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '0.5rem' }}>
                <button type="button" className="btn btn-outline" onClick={() => setShowEditor(false)}>Annuler</button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Enregistrement...' : (editingItem ? 'Enregistrer les modifications' : 'Publier dans la galerie')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Interactive Zoom Modal Centré sur le Viewport (Portal document.body) */}
      {selectedItem && createPortal(
        <div 
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: '100vw',
            height: '100vh',
            background: 'rgba(15, 23, 42, 0.88)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '1.5rem',
            overflowY: 'auto'
          }} 
          onClick={() => setSelectedItem(null)}
        >
          <div 
            className="card scale-in shadow-lg" 
            style={{
              maxWidth: '960px',
              width: '100%',
              maxHeight: '90vh',
              padding: 0,
              overflow: 'hidden',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-color)',
              borderRadius: '24px',
              boxShadow: '0 25px 70px rgba(0, 0, 0, 0.6)',
              textAlign: 'left',
              position: 'relative',
              margin: 'auto'
            }} 
            onClick={(e) => e.stopPropagation()}
          >
            
            {/* Bouton de fermeture supérieur */}
            <button 
              type="button"
              onClick={() => setSelectedItem(null)}
              style={{
                position: 'absolute',
                top: '16px',
                right: '16px',
                zIndex: 20,
                background: 'rgba(0, 0, 0, 0.75)',
                color: '#ffffff',
                border: '1px solid rgba(255, 255, 255, 0.4)',
                borderRadius: '50%',
                width: '40px',
                height: '40px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                fontSize: '1.2rem',
                fontWeight: 'bold',
                boxShadow: '0 4px 12px rgba(0,0,0,0.4)',
                transition: 'transform 0.2s ease'
              }}
              title="Fermer la vue plein écran"
            >
              <ProIcon name="x" />
            </button>

            <div style={{
              display: 'grid',
              gridTemplateColumns: window.innerWidth < 768 ? '1fr' : '1fr 1fr',
              gap: 0,
              maxHeight: '90vh',
              overflowY: 'auto'
            }}>
              {/* Modal Left: Vidéo YouTube intégrée OU Photo HD intégrale centrée */}
              <div style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#090d16',
                position: 'relative',
                minHeight: '320px',
                maxHeight: '560px',
                padding: '1rem',
                overflow: 'hidden'
              }}>
                {selectedItem.videoMeta?.embedUrl ? (
                  <iframe
                    src={selectedItem.videoMeta.embedUrl}
                    title={selectedItem.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    style={{
                      width: '100%',
                      height: '440px',
                      border: 'none',
                      borderRadius: '12px',
                      boxShadow: '0 8px 30px rgba(0,0,0,0.5)'
                    }}
                  />
                ) : (
                  <img 
                    src={selectedItem.image} 
                    alt={selectedItem.title}
                    onError={(e) => { e.target.onerror = null; e.target.src = selectedItem.localFallbackImage || '/csu_gallery_hero_real.png'; }}
                    style={{
                      maxWidth: '100%',
                      maxHeight: '520px',
                      objectFit: 'contain',
                      borderRadius: '12px',
                      boxShadow: '0 8px 30px rgba(0,0,0,0.5)',
                      display: 'block'
                    }}
                  />
                )}
              </div>

              {/* Modal Right: Informations détaillées et texte lisible */}
              <div style={{
                padding: '2.25rem 2rem',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                background: 'var(--bg-card)',
                maxHeight: '560px',
                overflowY: 'auto'
              }}>
                <div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
                    {selectedItem.tags.map((tag, idx) => (
                      <span key={idx} className="badge bg-success-subtle text-success border border-success px-2.5 py-1" style={{ fontSize: '0.75rem', borderRadius: '8px', fontWeight: '700' }}>
                        #{tag}
                      </span>
                    ))}
                  </div>
                  
                  <h2 style={{ fontSize: '1.4rem', fontWeight: '850', color: 'var(--text-main)', marginBottom: '1rem', lineHeight: '1.35' }}>
                    {selectedItem.title}
                  </h2>

                  <p style={{ fontSize: '0.96rem', color: 'var(--text-main)', lineHeight: '1.65', marginBottom: '1.5rem', opacity: 0.95 }}>
                    {selectedItem.description}
                  </p>
                  
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', borderTop: '1px solid var(--border-color)', paddingTop: '1.1rem', fontSize: '0.88rem' }}>
                    <div className="d-flex align-items-center gap-2">
                      <strong style={{ color: 'var(--text-sub)' }}><ProIcon name="map-pin" /> {t.location} : </strong>
                      <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>{selectedItem.location}</span>
                    </div>
                    <div className="d-flex align-items-center gap-2">
                      <strong style={{ color: 'var(--text-sub)' }}><ProIcon name="calendar" /> {t.date} : </strong>
                      <span style={{ fontWeight: '700', color: 'var(--text-main)' }}>{selectedItem.date}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', background: 'var(--bg-card-subtle)', padding: '0.75rem 1rem', borderRadius: '14px', marginTop: '0.5rem', border: '1px solid var(--border-color)' }}>
                      <span style={{ fontSize: '1.4rem' }}><ProIcon name="trending-up" /></span>
                      <div>
                        <div style={{ fontSize: '0.7rem', textTransform: 'none', color: 'var(--text-sub)', fontWeight: '700', letterSpacing: '0.5px' }}>{t.impact}</div>
                        <div style={{ fontWeight: '850', color: '#10b981', fontSize: '1rem' }}>{selectedItem.impact}</div>
                      </div>
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', flexWrap: 'wrap', marginTop: '1.75rem' }}>
                  {selectedItem.videoMeta && (
                    <a
                      href={selectedItem.videoMeta.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        background: selectedItem.videoMeta.platform === 'youtube' ? '#dc2626' : '#0a66c2',
                        color: '#ffffff',
                        textDecoration: 'none',
                        borderRadius: '12px',
                        padding: '0.6rem 1.2rem',
                        fontWeight: '800',
                        fontSize: '0.86rem',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.4rem'
                      }}
                    >
                      <ProIcon name="play" size={14} color="#ffffff" fill="#ffffff" />
                      {selectedItem.videoMeta.platform === 'youtube' ? 'Ouvrir sur YouTube' : 'Ouvrir sur LinkedIn'}
                    </a>
                  )}
                  <button 
                    type="button"
                    style={{ background: '#059669', color: '#ffffff', border: 'none', borderRadius: '12px', padding: '0.6rem 1.4rem', fontWeight: '800', fontSize: '0.9rem', cursor: 'pointer', boxShadow: '0 4px 12px rgba(5,150,105,0.3)' }}
                    onClick={() => setSelectedItem(null)}
                  >
                    {t.btnClose}
                  </button>
                </div>
              </div>
            </div>

          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
