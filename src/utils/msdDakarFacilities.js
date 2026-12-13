export const MSD_DAKAR_MUTUELLE_NAME = 'MSD mutuelle de santé départementale de Dakar';

export const MSD_DAKAR_CATEGORIES = [
  { key: 'all', label: 'Toutes les structures', labelWo: 'Fajukaay yëpp' },
  { key: 'Poste de santé', label: 'Postes de santé', labelWo: 'Postes de santé' },
  { key: 'Centre de santé', label: 'Centres de santé', labelWo: 'Centres de santé' },
  { key: 'Hôpital', label: 'Hôpitaux', labelWo: 'Hôpitaux' },
  { key: 'Pharmacie', label: 'Pharmacies conventionnées', labelWo: 'Pharmacies yi' },
];

export const DAKAR_FALLBACK_ZONES = [
  { id: 'grand-yoff', label: 'Grand Yoff', lat: 14.7365, lng: -17.4520 },
  { id: 'patte-doie', label: "Patte d'Oie / Liberté 6", lat: 14.7435, lng: -17.4450 },
  { id: 'parcelles', label: 'Parcelles Assainies', lat: 14.7605, lng: -17.4395 },
  { id: 'yoff', label: 'Yoff / Ngor / Almadies', lat: 14.7560, lng: -17.4755 },
  { id: 'ouakam', label: 'Ouakam / Mamelles', lat: 14.7215, lng: -17.4905 },
  { id: 'fann', label: 'Fann / Point E / Mermoz', lat: 14.6960, lng: -17.4655 },
  { id: 'gueule-tapee', label: 'Gueule Tapée / Fass / Colobane', lat: 14.6865, lng: -17.4545 },
  { id: 'medina', label: 'Médina / Dakar Plateau', lat: 14.6775, lng: -17.4445 },
  { id: 'grand-dakar', label: 'Grand Dakar / HLM / Sicap', lat: 14.7070, lng: -17.4510 },
];

/**
 * Registre officiel des structures conventionnées MSD de Dakar.
 * L'ordre correspond strictement aux 3 niveaux de soins :
 * 1. Postes de santé
 * 2. Centres de santé
 * 3. Hôpitaux
 */
export const MSD_DAKAR_FACILITIES_CATALOG = [
  {
    id: 'grand-yoff-2',
    name: 'Poste de santé Grand Yoff 2',
    category: 'Poste de santé',
    categoryKey: 'poste_sante',
    priorityRank: 1,
    commune: 'Grand Yoff',
    address: 'Grand Yoff, département de Dakar',
    hours: '8h-17h',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.736345,
    lng: -17.451107,
    image: '/structures-msd/grand-yoff-2.jpg',
    aliases: ['PS Grand Yoff 2', 'Poste de santé Grand Yoff 2', 'Poste de sante Grand Yoff 2'],
  },
  {
    id: 'nabil-choucair',
    name: 'Centre de santé Nabil Choucair',
    category: 'Centre de santé',
    categoryKey: 'centre_sante',
    priorityRank: 2,
    commune: "Patte d'Oie",
    address: "Patte d'Oie, département de Dakar",
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.743997,
    lng: -17.444059,
    image: '/structures-msd/nabil-choucair.jpg',
    aliases: ['CS Nabil Choucair', 'Centre de santé Nabil Choucair', 'Centre de santé de Nabil Choucair', 'Nabil Choucair'],
  },
  {
    id: 'philippe-senghor',
    name: 'Centre de santé Philippe Maguilène Senghor',
    category: 'Centre de santé',
    categoryKey: 'centre_sante',
    priorityRank: 3,
    commune: 'Yoff',
    address: "Yoff, Route de l'Aéroport, département de Dakar",
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.756175,
    lng: -17.474136,
    image: '/structures-msd/philippe-senghor.jpg',
    aliases: [
      'CS Philippe Magueline Senghor',
      'Centre de santé Philippe Maguilen Senghor',
      'Centre de santé Philippe Maguilene Senghor',
      'Centre de santé Philippe Maguilène Senghor',
      'Centre de santé philippe m. senghor',
      'Philip Maguilene Senghor',
    ],
  },
  {
    id: 'mame-abdou-aziz-dabakh',
    name: 'Centre de santé Mame Abdou Aziz Sy Dabakh',
    category: 'Centre de santé',
    categoryKey: 'centre_sante',
    priorityRank: 4,
    commune: 'Parcelles Assainies',
    address: 'Parcelles Assainies, département de Dakar',
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.757437,
    lng: -17.438517,
    image: '/structures-msd/mame-abdou-aziz-dabakh.jpg',
    aliases: [
      'CS Abdou Aziz SY Dabakh',
      'Centre de santé Abdou Aziz Sy Dabakh',
      'Centre de Santé Mame Abdou Aziz Sy Dabakh',
      'Mame Abdou Aziz Dabakh',
    ],
  },
  {
    id: 'ihs-polyclinique',
    name: 'IHS / Polyclinique',
    category: 'Centre de santé',
    categoryKey: 'centre_sante',
    priorityRank: 5,
    commune: 'Médina',
    address: 'Médina, département de Dakar',
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.678104,
    lng: -17.445689,
    image: '/structures-msd/ihs-polyclinique.jpg',
    aliases: [
      "Institut D'hygiene Social Polyclinique",
      'Institut d’Hygiène Sociale Polyclinique',
      "Institut d'Hygiène Sociale Polyclinique",
      'IHS ex polyclinique',
      'IHS/Polyclinique',
    ],
  },
  {
    id: 'fann',
    name: 'Hôpital de Fann',
    category: 'Hôpital',
    categoryKey: 'hopital',
    priorityRank: 6,
    commune: 'Fann-Point E-Amitié',
    address: 'Avenue Cheikh Anta Diop, Fann, Dakar',
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.69423,
    lng: -17.464995,
    image: '/structures-msd/fann.jpg',
    aliases: [
      'Centre Hospitalier Universitaire DE Fann',
      'Hôpital Universitaire de Fann (Dakar)',
      'Hôpital de Fann',
      'Hopital de Fann',
      'FANN',
    ],
  },
  {
    id: 'abass-ndao',
    name: 'Hôpital Abass Ndao',
    category: 'Hôpital',
    categoryKey: 'hopital',
    priorityRank: 7,
    commune: 'Gueule Tapée-Fass-Colobane',
    address: 'Avenue Cheikh Anta Diop, Gueule Tapée, Dakar',
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.684874,
    lng: -17.45505,
    image: '/structures-msd/abass-ndao.jpg',
    aliases: ['Centre Hospitalier Abass Ndao', 'Hôpital Abass Ndao', 'Abass NDAO'],
  },
  {
    id: 'geriatrie-ouakam',
    name: 'Centre de Gériatrie et de Gérontologie de Ouakam',
    category: 'Hôpital',
    categoryKey: 'hopital',
    priorityRank: 8,
    commune: 'Ouakam',
    address: 'Ouakam, département de Dakar',
    hours: '24h/24',
    coverage: 'Tiers-payant MSD Dakar : 80%',
    lat: 14.72094,
    lng: -17.491779,
    image: '/structures-msd/geriatrie-ouakam.jpg',
    aliases: [
      'Centre DE Geriatrie ET DE Gerontologie',
      'Centre de Gériatrie et de Gérontologie de Ouakam',
      'Centre Gériatrique de Ouakam',
      'Geatrique Ouakam',
      'Geriatrique Ouakam',
    ],
  },
];

/**
 * Emplacement réservé aux pharmacies conventionnées MSD de Dakar.
 * Dès réception de la liste officielle, ajouter les officines ici avec :
 * { id, name, category: 'Pharmacie', categoryKey: 'pharmacie', priorityRank, commune, address, hours, coverage, lat, lng, aliases }
 */
export const MSD_DAKAR_PHARMACIES_CATALOG = [];

export function normalizeFacilityName(value = '') {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const NORMALIZED_ALIAS_TO_FACILITY = new Map();
for (const facility of [...MSD_DAKAR_FACILITIES_CATALOG, ...MSD_DAKAR_PHARMACIES_CATALOG]) {
  NORMALIZED_ALIAS_TO_FACILITY.set(normalizeFacilityName(facility.name), facility);
  for (const alias of facility.aliases || []) {
    NORMALIZED_ALIAS_TO_FACILITY.set(normalizeFacilityName(alias), facility);
  }
}

function isValidCoordinatePair(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function parseCoordinatePair(rawLat, rawLng) {
  if (rawLat === null || rawLat === undefined || rawLat === '' || rawLng === null || rawLng === undefined || rawLng === '') {
    return null;
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  return isValidCoordinatePair(lat, lng) ? { lat, lng } : null;
}

export function matchMsdDakarFacility(locationOrName) {
  const rawName = typeof locationOrName === 'string' ? locationOrName : locationOrName?.name;
  const normalized = normalizeFacilityName(rawName);
  if (!normalized) return null;
  return NORMALIZED_ALIAS_TO_FACILITY.get(normalized) || null;
}

export function isMsdDakarFacility(locationOrName) {
  return Boolean(matchMsdDakarFacility(locationOrName));
}

export function getFacilityImage(locationOrName) {
  const matched = matchMsdDakarFacility(locationOrName);
  if (matched?.image) return matched.image;
  if (locationOrName && typeof locationOrName === 'object') {
    if (locationOrName.image) return locationOrName.image;
    if (locationOrName.type === 'office' || locationOrName.type === 'mutuelle') return '/inst_hero_real.png';
    if (locationOrName.type === 'pharmacy') return '/meds_hero_real.png';
    if (locationOrName.subtype === 'tradipraticien') return '/csu_info_hero_real.png';
  }
  return '/dakar_clinic.png';
}

/**
 * Retourne les structures conventionnées MSD de Dakar enrichies avec les données
 * issues de la base (/api/locations) et des coordonnées de secours vérifiées.
 * Par défaut, renvoie les 8 structures sanitaires (Poste de santé, Centres de santé, Hôpitaux).
 * Passer { includePharmacies: true } ou { customPharmacies: [...] } pour inclure les pharmacies conventionnées.
 */
export function getMsdDakarFacilities(locations = [], options = {}) {
  const { includePharmacies = false, customPharmacies = [], useFallbackCoords = true } = options;
  const locationList = Array.isArray(locations) ? locations : [];
  const pharmacySource = includePharmacies
    ? [...MSD_DAKAR_PHARMACIES_CATALOG, ...(Array.isArray(customPharmacies) ? customPharmacies : [])]
    : [];
  const catalog = [...MSD_DAKAR_FACILITIES_CATALOG, ...pharmacySource];

  return catalog.map((facility, index) => {
    const aliases = new Set([facility.name, ...(facility.aliases || [])].map(normalizeFacilityName));
    const match = locationList.find((location) => aliases.has(normalizeFacilityName(location?.name)));
    const dbCoordinates = match ? parseCoordinatePair(match.lat, match.lng) : null;
    const fallbackCoordinates = useFallbackCoords ? parseCoordinatePair(facility.lat, facility.lng) : null;
    const coordinates = dbCoordinates || fallbackCoordinates;

    return {
      id: facility.id,
      locationId: match?.id ?? null,
      name: facility.name,
      category: facility.category,
      categoryKey: facility.categoryKey,
      priorityRank: facility.priorityRank ?? index + 1,
      conventionneMSD: true,
      mutuelle: MSD_DAKAR_MUTUELLE_NAME,
      commune: match?.commune || facility.commune || '',
      address: match?.description || facility.address || '',
      hours: match?.hours || facility.hours || '24h/24',
      coverage: match?.coverage || facility.coverage || 'Tiers-payant MSD Dakar : 80%',
      image: facility.image || '/dakar_clinic.png',
      lat: coordinates?.lat ?? null,
      lng: coordinates?.lng ?? null,
    };
  });
}

export function haversineDistanceKm(from, to) {
  const fromCoordinates = parseCoordinatePair(from?.lat, from?.lng);
  const toCoordinates = parseCoordinatePair(to?.lat, to?.lng);
  if (!fromCoordinates || !toCoordinates) return null;
  const { lat: fromLat, lng: fromLng } = fromCoordinates;
  const { lat: toLat, lng: toLng } = toCoordinates;
  const radians = (degrees) => degrees * (Math.PI / 180);
  const deltaLat = radians(toLat - fromLat);
  const deltaLng = radians(toLng - fromLng);
  const a = Math.sin(deltaLat / 2) ** 2
    + Math.cos(radians(fromLat)) * Math.cos(radians(toLat)) * Math.sin(deltaLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function sortFacilitiesByDistance(facilities, position = null) {
  const sorted = facilities.map((facility, index) => ({
    ...facility,
    distanceKm: position ? haversineDistanceKm(position, facility) : null,
    sortIndex: index,
  })).sort((a, b) => {
    if (a.distanceKm === null && b.distanceKm !== null) return 1;
    if (a.distanceKm !== null && b.distanceKm === null) return -1;
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) return a.distanceKm - b.distanceKm;
    return a.sortIndex - b.sortIndex;
  }).map((facility) => {
    const clean = { ...facility };
    delete clean.sortIndex;
    return clean;
  });

  const firstWithDistance = sorted.find((f) => Number.isFinite(f.distanceKm));
  return sorted.map((facility) => ({
    ...facility,
    isNearest: Boolean(firstWithDistance && facility.id === firstWithDistance.id),
  }));
}

/**
 * Trie une liste générale de points (ex. filteredLocations dans Cartographie)
 * en plaçant toujours en tête les structures conventionnées MSD de Dakar,
 * classées par distance si la position est disponible.
 */
export function prioritizeLocationsForMsdDakar(locations = [], position = null) {
  if (!Array.isArray(locations)) return [];
  return locations.map((loc, index) => {
    const matched = matchMsdDakarFacility(loc);
    const distanceKm = position ? haversineDistanceKm(position, loc) : null;
    return {
      ...loc,
      isMsdDakar: Boolean(matched),
      msdCategory: matched?.category || null,
      msdPriorityRank: matched?.priorityRank ?? 9999,
      distanceKm,
      _sortIndex: index,
    };
  }).sort((a, b) => {
    if (a.isMsdDakar !== b.isMsdDakar) return a.isMsdDakar ? -1 : 1;
    if (a.isMsdDakar && b.isMsdDakar) {
      if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
        return a.distanceKm - b.distanceKm;
      }
      if (a.msdPriorityRank !== b.msdPriorityRank) return a.msdPriorityRank - b.msdPriorityRank;
    }
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return a._sortIndex - b._sortIndex;
  }).map((item) => {
    const clean = { ...item };
    delete clean._sortIndex;
    return clean;
  });
}

export function isMsdDakarMember(citizenUser) {
  if (!citizenUser) return false;
  const explicitCode = String(citizenUser.msdCode || citizenUser.msd_code || '').trim().toUpperCase();
  if (explicitCode) return explicitCode === 'DKR';
  const department = String(citizenUser.department || '').trim().toLowerCase();
  if (department) return department === 'dakar' || department === 'dakar plateau';
  const mutuelle = normalizeFacilityName(citizenUser.mutuelleName || citizenUser.mutuelle || '');
  if (mutuelle && mutuelle.includes('dakar') && (mutuelle.includes('msd') || mutuelle.includes('mutuelle de sante departementale'))) {
    return true;
  }
  const cmuNumber = String(citizenUser.cmuNumber || citizenUser.cmu_number || '').trim().toUpperCase();
  return /^DKR-DKR-\d{4}/.test(cmuNumber) || /^CMU-DKR-\d{4}/.test(cmuNumber);
}
