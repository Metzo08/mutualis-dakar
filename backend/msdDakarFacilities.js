'use strict';

const MSD_DAKAR_MUTUELLE_NAME = 'MSD mutuelle de santé départementale de Dakar';

const MSD_DAKAR_FACILITIES_CATALOG = [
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
 * Emplacement prêt pour la liste officielle des pharmacies conventionnées MSD de Dakar.
 */
const MSD_DAKAR_PHARMACIES_CATALOG = [];

function normalizeFacilityName(value = '') {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const NORMALIZED_ALIAS_MAP = new Map();
for (const facility of [...MSD_DAKAR_FACILITIES_CATALOG, ...MSD_DAKAR_PHARMACIES_CATALOG]) {
  NORMALIZED_ALIAS_MAP.set(normalizeFacilityName(facility.name), facility);
  for (const alias of facility.aliases || []) {
    NORMALIZED_ALIAS_MAP.set(normalizeFacilityName(alias), facility);
  }
}

function parseCoordinatePair(rawLat, rawLng) {
  if (rawLat === null || rawLat === undefined || rawLat === '' || rawLng === null || rawLng === undefined || rawLng === '') {
    return null;
  }
  const lat = Number(rawLat);
  const lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return { lat, lng };
}

function haversineDistanceKm(from, to) {
  const fromCoords = parseCoordinatePair(from && from.lat, from && from.lng);
  const toCoords = parseCoordinatePair(to && to.lat, to && to.lng);
  if (!fromCoords || !toCoords) return null;
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(toCoords.lat - fromCoords.lat);
  const dLng = rad(toCoords.lng - fromCoords.lng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(fromCoords.lat)) * Math.cos(rad(toCoords.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function matchMsdDakarFacility(locationOrName) {
  const raw = typeof locationOrName === 'string' ? locationOrName : (locationOrName && locationOrName.name);
  const normalized = normalizeFacilityName(raw);
  if (!normalized) return null;
  return NORMALIZED_ALIAS_MAP.get(normalized) || null;
}

function getMsdDakarFacilities(dbLocations = [], options = {}) {
  const { includePharmacies = false, category = null, position = null } = options;
  const rows = Array.isArray(dbLocations) ? dbLocations : [];
  const catalog = includePharmacies
    ? [...MSD_DAKAR_FACILITIES_CATALOG, ...MSD_DAKAR_PHARMACIES_CATALOG]
    : [...MSD_DAKAR_FACILITIES_CATALOG];

  let enriched = catalog.map((facility, idx) => {
    const aliases = new Set([facility.name, ...(facility.aliases || [])].map(normalizeFacilityName));
    const match = rows.find((row) => aliases.has(normalizeFacilityName(row && row.name)));
    const dbCoords = match ? parseCoordinatePair(match.lat, match.lng) : null;
    const coords = dbCoords || parseCoordinatePair(facility.lat, facility.lng);
    const distanceKm = position ? haversineDistanceKm(position, coords) : null;
    return {
      id: facility.id,
      locationId: match ? match.id : null,
      name: facility.name,
      category: facility.category,
      categoryKey: facility.categoryKey,
      priorityRank: facility.priorityRank || idx + 1,
      conventionneMSD: true,
      mutuelle: MSD_DAKAR_MUTUELLE_NAME,
      commune: (match && match.commune) || facility.commune,
      address: (match && match.description) || facility.address,
      hours: (match && match.hours) || facility.hours,
      coverage: (match && match.coverage) || facility.coverage,
      image: facility.image || '/dakar_clinic.png',
      lat: coords ? coords.lat : null,
      lng: coords ? coords.lng : null,
      distanceKm: Number.isFinite(distanceKm) ? Number(distanceKm.toFixed(2)) : null,
    };
  });

  if (category && category !== 'all') {
    const normCat = normalizeFacilityName(category);
    enriched = enriched.filter((f) => normalizeFacilityName(f.category) === normCat || normalizeFacilityName(f.categoryKey) === normCat);
  }

  enriched.sort((a, b) => {
    if (a.distanceKm !== null && b.distanceKm === null) return -1;
    if (a.distanceKm === null && b.distanceKm !== null) return 1;
    if (a.distanceKm !== null && b.distanceKm !== null && a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return a.priorityRank - b.priorityRank;
  });

  const firstWithDistance = enriched.find((f) => Number.isFinite(f.distanceKm));
  return enriched.map((f) => ({
    ...f,
    isNearest: Boolean(firstWithDistance && f.id === firstWithDistance.id),
  }));
}

function prioritizeLocationsForMsdDakar(rows = [], position = null) {
  if (!Array.isArray(rows)) return [];
  return rows.map((row, idx) => {
    const matched = matchMsdDakarFacility(row);
    const distanceKm = position ? haversineDistanceKm(position, row) : null;
    return {
      ...row,
      conventionne_msd_dakar: Boolean(matched),
      msd_category: matched ? matched.category : null,
      msd_priority_rank: matched ? matched.priorityRank : 9999,
      distance_km: Number.isFinite(distanceKm) ? Number(distanceKm.toFixed(2)) : null,
      _idx: idx,
    };
  }).sort((a, b) => {
    if (a.conventionne_msd_dakar !== b.conventionne_msd_dakar) {
      return a.conventionne_msd_dakar ? -1 : 1;
    }
    if (a.conventionne_msd_dakar && b.conventionne_msd_dakar) {
      if (a.distance_km !== null && b.distance_km !== null && a.distance_km !== b.distance_km) {
        return a.distance_km - b.distance_km;
      }
      if (a.msd_priority_rank !== b.msd_priority_rank) {
        return a.msd_priority_rank - b.msd_priority_rank;
      }
    }
    if (a.distance_km !== null && b.distance_km !== null && a.distance_km !== b.distance_km) {
      return a.distance_km - b.distance_km;
    }
    return a._idx - b._idx;
  }).map((row) => {
    const clean = { ...row };
    delete clean._idx;
    return clean;
  });
}

module.exports = {
  MSD_DAKAR_MUTUELLE_NAME,
  MSD_DAKAR_FACILITIES_CATALOG,
  MSD_DAKAR_PHARMACIES_CATALOG,
  normalizeFacilityName,
  parseCoordinatePair,
  haversineDistanceKm,
  matchMsdDakarFacility,
  getMsdDakarFacilities,
  prioritizeLocationsForMsdDakar,
};
