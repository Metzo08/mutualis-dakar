import { describe, expect, it } from 'vitest';
import {
  DAKAR_FALLBACK_ZONES,
  MSD_DAKAR_CATEGORIES,
  getMsdDakarFacilities,
  getFacilityImage,
  haversineDistanceKm,
  isMsdDakarFacility,
  isMsdDakarMember,
  prioritizeLocationsForMsdDakar,
  sortFacilitiesByDistance,
} from '../utils/msdDakarFacilities';

const locations = [
  { name: 'PS Grand Yoff 2', lat: 14.73634, lng: -17.45115, commune: 'GRAND YOFF', phone: 'must-not-leak' },
  { name: 'CS Nabil Choucair', lat: 14.74399, lng: -17.44405, commune: 'PATTE D OIE' },
  { name: 'CS Philippe Magueline Senghor', lat: 14.75617, lng: -17.47413, commune: 'YOFF' },
  { name: 'CS Abdou Aziz SY Dabakh', lat: 14.75743, lng: -17.43851, commune: 'PARCELLES ASSAINIES' },
  { name: "Institut D'hygiene Social Polyclinique", lat: 14.6781, lng: -17.4456, commune: 'MEDINA' },
  { name: 'Centre Hospitalier Universitaire DE Fann', lat: 14.69422, lng: -17.46499, commune: 'FANN' },
  { name: 'Centre Hospitalier Abass Ndao', lat: 14.68487, lng: -17.45505, commune: 'GUEULE TAPEE' },
  { name: 'Centre DE Geriatrie ET DE Gerontologie', lat: 14.72093, lng: -17.49177, commune: 'OUAKAM' },
  { name: 'Pharmacie Mame Abdou Aziz Sy Dabakh', lat: 14.75084, lng: -17.44044, commune: 'PARCELLES ASSAINIES' },
  { name: 'Hopital Aristide LE Dantec', lat: 14.65713, lng: -17.4365, commune: 'DAKAR PLATEAU' },
];

describe('réseau de structures MSD Dakar', () => {
  it('retient les huit structures officielles dans les 3 catégories exactes et exclut les pharmacies par défaut', () => {
    const facilities = getMsdDakarFacilities(locations);
    expect(facilities).toHaveLength(8);
    expect(facilities.map(({ id }) => id)).toEqual([
      'grand-yoff-2', 'nabil-choucair', 'philippe-senghor', 'mame-abdou-aziz-dabakh',
      'ihs-polyclinique', 'fann', 'abass-ndao', 'geriatrie-ouakam',
    ]);
    expect(facilities.filter((f) => f.category === 'Poste de santé')).toHaveLength(1);
    expect(facilities.filter((f) => f.category === 'Centre de santé')).toHaveLength(4);
    expect(facilities.filter((f) => f.category === 'Hôpital')).toHaveLength(3);
    expect(facilities.some(({ name }) => name.toLowerCase().includes('pharmacie'))).toBe(false);
    expect(facilities[0]).not.toHaveProperty('phone');
  });

  it('fournit des coordonnées GPS de secours même si la base /api/locations est vide', () => {
    const facilities = getMsdDakarFacilities([]);
    expect(facilities).toHaveLength(8);
    expect(facilities.every((f) => Number.isFinite(f.lat) && Number.isFinite(f.lng))).toBe(true);
  });

  it('propose la structure MSD la plus proche selon la géolocalisation dans plusieurs quartiers de Dakar', () => {
    const facilities = getMsdDakarFacilities(locations);

    const nearGrandYoff = sortFacilitiesByDistance(facilities, { lat: 14.7365, lng: -17.4512 });
    expect(nearGrandYoff[0].id).toBe('grand-yoff-2');
    expect(nearGrandYoff[0].isNearest).toBe(true);
    expect(nearGrandYoff[1].id).toBe('nabil-choucair');

    const nearOuakam = sortFacilitiesByDistance(facilities, { lat: 14.721, lng: -17.491 });
    expect(nearOuakam[0].id).toBe('geriatrie-ouakam');
    expect(nearOuakam[0].isNearest).toBe(true);

    const nearFann = sortFacilitiesByDistance(facilities, { lat: 14.6945, lng: -17.465 });
    expect(nearFann[0].id).toBe('fann');
    expect(nearFann[0].isNearest).toBe(true);

    const nearMedina = sortFacilitiesByDistance(facilities, { lat: 14.678, lng: -17.4455 });
    expect(nearMedina[0].id).toBe('ihs-polyclinique');
    expect(nearMedina[1].id).toBe('abass-ndao');

    const nearParcelles = sortFacilitiesByDistance(facilities, { lat: 14.758, lng: -17.4385 });
    expect(nearParcelles[0].id).toBe('mame-abdou-aziz-dabakh');
  });

  it('place après les structures classables celles sans coordonnées', () => {
    const facilities = [
      { id: 'unknown', lat: null, lng: null },
      { id: 'known', lat: 14.73634, lng: -17.45115 },
    ];
    expect(sortFacilitiesByDistance(facilities, { lat: 14.735, lng: -17.45 }).map(({ id }) => id))
      .toEqual(['known', 'unknown']);
    expect(haversineDistanceKm({ lat: 0, lng: 0 }, { lat: null, lng: null })).toBeNull();
  });

  it('place toujours les structures conventionnées MSD Dakar en tête de l’annuaire général', () => {
    // Position très proche de l'Hôpital Le Dantec (non conventionné MSD Dakar)
    const plateauPos = { lat: 14.6572, lng: -17.4366 };
    const ranked = prioritizeLocationsForMsdDakar([
      { id: 100, name: 'Hopital Aristide LE Dantec', lat: 14.65713, lng: -17.4365 },
      { id: 101, name: 'Centre Hospitalier Universitaire DE Fann', lat: 14.69422, lng: -17.46499 },
      { id: 102, name: "Institut D'hygiene Social Polyclinique", lat: 14.6781, lng: -17.4456 },
    ], plateauPos);

    expect(ranked[0].name).toBe("Institut D'hygiene Social Polyclinique");
    expect(ranked[0].isMsdDakar).toBe(true);
    expect(ranked[1].name).toBe('Centre Hospitalier Universitaire DE Fann');
    expect(ranked[1].isMsdDakar).toBe(true);
    expect(ranked[2].name).toBe('Hopital Aristide LE Dantec');
    expect(ranked[2].isMsdDakar).toBe(false);
    expect(isMsdDakarFacility('PS Grand Yoff 2')).toBe(true);
    expect(isMsdDakarFacility('Hopital Aristide LE Dantec')).toBe(false);
  });

  it('est prêt à accueillir la liste des pharmacies conventionnées MSD Dakar', () => {
    expect(MSD_DAKAR_CATEGORIES.some((c) => c.key === 'Pharmacie')).toBe(true);
    expect(DAKAR_FALLBACK_ZONES.length).toBeGreaterThanOrEqual(8);

    const withPharmacies = getMsdDakarFacilities(locations, {
      includePharmacies: true,
      customPharmacies: [
        {
          id: 'pharm-test-grand-yoff',
          name: 'Pharmacie Conventionnée Grand Yoff',
          category: 'Pharmacie',
          categoryKey: 'pharmacie',
          priorityRank: 101,
          commune: 'Grand Yoff',
          lat: 14.7364,
          lng: -17.451,
        },
      ],
    });
    expect(withPharmacies).toHaveLength(9);
    expect(withPharmacies.some((f) => f.category === 'Pharmacie' && f.id === 'pharm-test-grand-yoff')).toBe(true);
  });

  it('détecte les assurés MSD Dakar et exclut les assurés d’autres départements', () => {
    expect(isMsdDakarMember({ msdCode: 'DKR' })).toBe(true);
    expect(isMsdDakarMember({ cmuNumber: 'DKR-DKR-2026-0001' })).toBe(true);
    expect(isMsdDakarMember({ mutuelleName: 'MSD mutuelle de santé départementale de Dakar' })).toBe(true);
    expect(isMsdDakarMember({ msdCode: 'PKN', cmuNumber: 'DKR-DKR-2026-0001' })).toBe(false);
    expect(isMsdDakarMember(null)).toBe(false);
  });

  it('associe une image locale dédiée à chacune des 8 structures MSD Dakar sans lien externe cassé', () => {
    expect(getFacilityImage('CS Nabil Choucair')).toBe('/structures-msd/nabil-choucair.jpg');
    expect(getFacilityImage('PS Grand Yoff 2')).toBe('/structures-msd/grand-yoff-2.jpg');
    expect(getFacilityImage('Centre Hospitalier Universitaire DE Fann')).toBe('/structures-msd/fann.jpg');
    expect(getFacilityImage('Centre Hospitalier Abass Ndao')).toBe('/structures-msd/abass-ndao.jpg');
    expect(getFacilityImage("Institut D'hygiene Social Polyclinique")).toBe('/structures-msd/ihs-polyclinique.jpg');
    expect(getFacilityImage('CS Philippe Magueline Senghor')).toBe('/structures-msd/philippe-senghor.jpg');
    expect(getFacilityImage('CS Abdou Aziz SY Dabakh')).toBe('/structures-msd/mame-abdou-aziz-dabakh.jpg');
    expect(getFacilityImage('Centre DE Geriatrie ET DE Gerontologie')).toBe('/structures-msd/geriatrie-ouakam.jpg');
    expect(getFacilityImage({ name: 'Autre clinique', type: 'hospital' })).toBe('/dakar_clinic.png');
  });
});
