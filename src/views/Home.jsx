import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { API_BASE, setTokens } from '../utils/api';
import ProIcon from '../components/ProIcon';

export default function Home({ lang, setView, setViewTab, portalMode, setPortalMode, citizenUser, setCitizenUser, agentUser, setAgentUser }) {
  const [qrCodeUrl, setQrCodeUrl] = useState('');

  useEffect(() => {
    if (citizenUser) {
      const origin = (typeof window !== 'undefined' && window.location && window.location.origin) ? window.location.origin : 'https://senmutuelles.cloud';
      const qrTarget = citizenUser.cmuNumber
        ? `${origin}/#/verify?code=${encodeURIComponent(citizenUser.cmuNumber)}`
        : (citizenUser.phone || 'SENMUTUELLES');
      QRCode.toDataURL(qrTarget, {
        margin: 1,
        width: 150,
        color: {
          dark: '#0f172a',
          light: '#ffffff'
        }
      })
      .then(url => setQrCodeUrl(url))
      .catch(err => console.error('Error generating QR Code:', err));
    } else {
      setQrCodeUrl('');
    }
  }, [citizenUser]);

  // ─── Redirection automatique vers le tableau de bord dédié selon le rôle ───
  // Au lieu d'afficher les 4 étapes génériques, on oriente l'utilisateur vers son espace métier.
  useEffect(() => {
    if (!setView) return;
    if (portalMode === 'superadmin') {
      setView('dashboard'); // Tableau de bord (statistiques plateforme) — différent de la gouvernance
    } else if (portalMode === 'agent') {
      setView('dashboard');
    } else if (portalMode === 'doctor' || portalMode === 'midwife') {
      setView('telemedicine');
    } else if (portalMode === 'pharmacist') {
      setView('purchase-orders');
    }
    // citizen et visiteurs non connectés → restent sur Home (4 étapes + hero)
  }, [portalMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const [nowTick, setNowTick] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 10000);
    return () => clearInterval(timer);
  }, []);

  const getRelativeTimeString = (createdAt) => {
    if (!createdAt) return 'Récemment';
    const timestamp = typeof createdAt === 'number' ? createdAt : new Date(createdAt).getTime();
    if (isNaN(timestamp)) return 'Récemment';
    
    const diffMs = nowTick - timestamp;
    const diffSec = Math.max(1, Math.floor(diffMs / 1000));
    
    if (diffSec < 60) {
      return `Il y a ${diffSec} sec`;
    }
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) {
      return `Il y a ${diffMin} min`;
    }
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) {
      return `Il y a ${diffHours} h`;
    }
    const diffDays = Math.floor(diffHours / 24);
    return `Il y a ${diffDays} j`;
  };

  const [recentActivities, setRecentActivities] = useState(() => {
    const baseTime = Date.now();
    return [
      { 
        id: 1, 
        type: 'join', 
        text: 'Nouvelle adhésion famille', 
        detail: 'Famille Fall, mutuelle de la Médina', 
        createdAt: baseTime - 3 * 60 * 1000, 
        source: 'OM PAY' 
      },
      { 
        id: 2, 
        type: 'payment', 
        text: 'Paiement de cotisation', 
        detail: 'Modou Diop, renouvellement 2026', 
        createdAt: baseTime - 12 * 60 * 1000, 
        source: 'Wave pay' 
      },
      { 
        id: 3, 
        type: 'donation', 
        text: 'Don en ligne enregistré', 
        detail: 'Donateur anonyme, 10 000 FCFA', 
        createdAt: baseTime - 32 * 60 * 1000, 
        source: 'Don mutuelle' 
      }
    ];
  });

  const handlePrintCoverageReport = () => {
    const printWin = window.open('', '_blank', 'width=950,height=1100');
    if (!printWin) {
      alert("Veuillez autoriser les fenêtres surgissantes (pop-ups) pour imprimer le rapport.");
      return;
    }

    const commCount = stats.coverageDetails?.communautaires?.count 
      ? stats.coverageDetails.communautaires.count.toLocaleString('fr-FR') 
      : '1 725 981';
    const commPct = stats.coverageDetails?.communautaires?.pct || '55.6';

    const ipmCount = stats.coverageDetails?.ipm?.count 
      ? stats.coverageDetails.ipm.count.toLocaleString('fr-FR') 
      : '654 354';
    const ipmPct = stats.coverageDetails?.ipm?.pct || '21.4';

    const resteCount = stats.coverageDetails?.reste?.count 
      ? stats.coverageDetails.reste.count.toLocaleString('fr-FR') 
      : '724 948';
    const restePct = stats.coverageDetails?.reste?.pct || '23.0';

    const origin = window.location.origin;

    printWin.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Rapport_Couverture_Mutuelles_UNAMUSC_${new Date().toISOString().slice(0,10)}</title>
          <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.0/dist/css/bootstrap.min.css">
          <style>
            @page { size: A4 portrait; margin: 12mm; }
            body { background: #ffffff !important; color: #0f172a !important; font-family: 'Inter', system-ui, Arial, sans-serif; padding: 2rem; }
            .report-card { border: 2px solid #059669; border-radius: 16px; padding: 2.5rem; background: #ffffff; box-shadow: 0 10px 30px rgba(0,0,0,0.05); }
            .no-print { margin-bottom: 2rem; text-align: center; }
            @media print {
              .no-print { display: none !important; }
              body { padding: 0 !important; }
              .report-card { border: none !important; padding: 0 !important; }
            }
          </style>
        </head>
        <body>
          <div class="no-print">
            <button onclick="window.print()" class="btn btn-success btn-lg fw-bold px-4 py-2 me-2" style="background: #059669; border-color: #059669;">
              <ProIcon name="printer" /> Imprimer / Télécharger PDF
            </button>
            <button onclick="window.close()" class="btn btn-outline-secondary btn-lg fw-bold px-4 py-2">
              <ProIcon name="x-circle" color="#dc2626" /> Fermer
            </button>
          </div>

          <div class="report-card">
            <!-- Entête Officiel : Drapeau Sénégal SVG & Logo UNAMUSC -->
            <div class="d-flex justify-content-between align-items-center mb-4 border-bottom pb-4">
              <div class="d-flex align-items-center gap-3">
                <!-- Drapeau Sénégal SVG Haute Résolution -->
                <svg width="54" height="36" viewBox="0 0 900 600" style="border-radius: 6px; box-shadow: 0 3px 8px rgba(0,0,0,0.18); border: 1px solid rgba(0,0,0,0.15); flex-shrink: 0;">
                  <rect width="300" height="600" fill="#00853f"/>
                  <rect x="300" width="300" height="600" fill="#fdef42"/>
                  <rect x="600" width="300" height="600" fill="#e31b23"/>
                  <polygon points="450,210 479,300 574,300 497,355 526,445 450,390 374,445 403,355 326,300 421,300" fill="#00853f"/>
                </svg>

                <div>
                  <h6 class="fw-bold mb-0" style="color: #047857; font-size: 0.95rem;">République du Sénégal</h6>
                  <small class="text-muted fw-semibold d-block" style="font-size: 0.78rem;">Un peuple — Un but — Une foi</small>
                  <strong class="d-block mt-0.5" style="color: #0f172a; font-size: 0.82rem;">Agence nationale de la couverture maladie universelle (sen-CSU)</strong>
                </div>
              </div>

              <div class="d-flex align-items-center gap-3 text-end">
                <!-- Logo UNAMUSC -->
                <img 
                  src="${origin}/unamusc_logo.png" 
                  onerror="this.onerror=null; this.src='${origin}/logo_partner_unamusc.png';" 
                  alt="UNAMUSC Sénégal" 
                  style="height: 55px; width: auto; object-fit: contain;" 
                />
                <span class="badge bg-success-subtle text-success border border-success px-3 py-2 fw-bold d-inline-block" style="font-size: 0.85rem; border-radius: 10px;">
                  <ProIcon name="landmark" /> UDMS Dakar / UNAMUSC
                </span>
              </div>
            </div>

            <!-- Titre Principal -->
            <div class="text-center my-4 p-4 rounded-4" style="background: #f0fdf4; border: 1.5px solid #a7f3d0;">
              <h3 class="fw-extrabold mb-1" style="color: #047857; letter-spacing: 0.2px;">
                Rapport national de couverture par type de mutuelle
              </h3>
              <p class="text-muted fw-medium mb-2" style="font-size: 0.95rem;">
                Statistiques consolidées d'adhésion & répartition des bénéficiaires CSU
              </p>
              <div class="d-flex justify-content-center gap-3 mt-2">
                <span class="badge bg-success text-white px-3 py-1.5 fw-bold" style="font-size: 0.82rem;">Date d'édition : ${new Date().toLocaleDateString('fr-FR')}</span>
                <span class="badge bg-dark text-white px-3 py-1.5 fw-bold" style="font-size: 0.82rem;">Mois en cours : août 2026</span>
              </div>
            </div>

            <!-- Tableau récapitulatif -->
            <div class="table-responsive my-4">
              <table class="table align-middle" style="width: 100%; border-collapse: collapse;">
                <thead>
                  <tr style="background: #f8fafc; border-bottom: 2px solid #cbd5e1;">
                    <th style="padding: 1.1rem 1rem; font-size: 0.9rem; font-weight: 800;">Type de mutuelle / Organisme</th>
                    <th style="padding: 1.1rem 1rem; font-size: 0.9rem; font-weight: 800; text-align: right;">Bénéficiaires couverts</th>
                    <th style="padding: 1.1rem 1rem; font-size: 0.9rem; font-weight: 800; text-align: right;">Part relat. (%)</th>
                    <th style="padding: 1.1rem 1rem; font-size: 0.9rem; font-weight: 800; text-align: center;">Taux d'efficience</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style="border-bottom: 1px solid #f1f5f9;">
                    <td style="padding: 1.1rem 1rem; font-weight: 700; font-size: 0.96rem;"><ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Mutuelles communautaires (UDMS)</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #047857; font-size: 1.1rem;">${commCount}</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #047857; font-size: 1.05rem;">${commPct}%</td>
                    <td style="padding: 1.1rem 1rem; text-align: center;"><span class="badge bg-success px-3 py-1.5 text-white fw-bold" style="font-size: 0.8rem; border-radius: 8px;">Excellent (>80%)</span></td>
                  </tr>
                  <tr style="border-bottom: 1px solid #f1f5f9;">
                    <td style="padding: 1.1rem 1rem; font-weight: 700; font-size: 0.96rem;"><ProIcon name="status-green" color="#3b82f6" fill="#3b82f6" size={10} /> IPM-tiers (secteur privé & entreprises)</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #2563eb; font-size: 1.1rem;">${ipmCount}</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #2563eb; font-size: 1.05rem;">${ipmPct}%</td>
                    <td style="padding: 1.1rem 1rem; text-align: center;"><span class="badge bg-primary px-3 py-1.5 text-white fw-bold" style="font-size: 0.8rem; border-radius: 8px;">Bon (60%-80%)</span></td>
                  </tr>
                  <tr style="border-bottom: 1px solid #f1f5f9;">
                    <td style="padding: 1.1rem 1rem; font-weight: 700; font-size: 0.96rem;"><ProIcon name="status-amber" color="#f97316" fill="#f97316" size={10} /> Reste des mutuelles (scolaires, corporatives)</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #d97706; font-size: 1.1rem;">${resteCount}</td>
                    <td style="padding: 1.1rem 1rem; text-align: right; font-weight: 800; color: #d97706; font-size: 1.05rem;">${restePct}%</td>
                    <td style="padding: 1.1rem 1rem; text-align: center;"><span class="badge bg-warning text-dark px-3 py-1.5 fw-bold" style="font-size: 0.8rem; border-radius: 8px;">Moyen (50%-60%)</span></td>
                  </tr>
                </tbody>
              </table>
            </div>

            <!-- Notes & Cachet -->
            <div class="row mt-5 pt-3 border-top align-items-center">
              <div class="col-8">
                <small class="text-muted d-block fw-semibold" style="line-height: 1.5;">
                  Ce rapport officiel est généré dynamiquement par le système d'information <strong>SenMutuelles</strong>.<br />
                  Toutes les données de couverture maladie sont certifiées et authentifiées par l'UNAMUSC.
                </small>
              </div>
              <div class="col-4 text-end">
                <div class="border border-success rounded-3 p-3 d-inline-block text-center" style="background: #f0fdf4; border-width: 2px !important;">
                  <strong class="d-block" style="font-size: 0.78rem; color: #047857;">Cachet officiel UNAMUSC</strong>
                  <span style="font-size: 0.72rem; color: #059669; font-weight: 700;"><ProIcon name="check" color="#059669" /> Certifié conforme</span>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `);
    printWin.document.close();
  };

  const [stats, setStats] = useState({
    beneficiariesCount: 0,
    activeBeneficiariesCount: 0,
    mutuellesCount: 0,
    donationsSum: 0,
    coverageDetails: {
      communautaires: { count: 1725981, pct: '55.6' },
      ipm: { count: 654354, pct: '21.4' },
      reste: { count: 724948, pct: '23.0' }
    }
  });

  const [loginPhone, setLoginPhone] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);
  const [loginError, setLoginError] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  // `statsError` et `rufisqueTotal` sont alimentés par la requête des statistiques
  // mais jamais rendus : seuls leurs setters sont conservés (réinitialisation).
  const [, setStatsError] = useState(false);
  const [, setRufisqueTotal] = useState(720000);

  const [hoveredRegion, setHoveredRegion] = useState(null);

  const defaultRegionsMapData = [
    { id: 'dakar', name: 'Dakar', x: 80, y: 180, couv: 89.4, color: 'var(--primary)', mutuelles: 52, assures: '1 240 000', structures: 128 },
    { id: 'thies', name: 'Thiès', x: 120, y: 170, couv: 75.2, color: 'var(--success)', mutuelles: 38, assures: '850 000', structures: 74 },
    { id: 'diourbel', name: 'Diourbel', x: 150, y: 180, couv: 71.0, color: 'var(--success)', mutuelles: 24, assures: '620 000', structures: 42 },
    { id: 'fatick', name: 'Fatick', x: 150, y: 205, couv: 64.2, color: 'var(--success)', mutuelles: 18, assures: '310 000', structures: 28 },
    { id: 'kaolack', name: 'Kaolack', x: 190, y: 210, couv: 62.3, color: 'var(--success)', mutuelles: 22, assures: '450 000', structures: 35 },
    { id: 'kaffrine', name: 'Kaffrine', x: 230, y: 215, couv: 58.7, color: 'var(--secondary)', mutuelles: 14, assures: '210 000', structures: 18 },
    { id: 'saintlouis', name: 'Saint-Louis', x: 180, y: 110, couv: 68.5, color: 'var(--success)', mutuelles: 29, assures: '530 000', structures: 49 },
    { id: 'louga', name: 'Louga', x: 160, y: 140, couv: 60.1, color: 'var(--success)', mutuelles: 16, assures: '340 000', structures: 22 },
    { id: 'matam', name: 'Matam', x: 300, y: 120, couv: 49.8, color: 'var(--danger)', mutuelles: 12, assures: '180 000', structures: 15 },
    { id: 'tambacounda', name: 'Tambacounda', x: 340, y: 230, couv: 53.1, color: 'var(--secondary)', mutuelles: 15, assures: '290 000', structures: 19 },
    { id: 'kedougou', name: 'Kédougou', x: 420, y: 280, couv: 45.2, color: 'var(--danger)', mutuelles: 8, assures: '95 000', structures: 9 },
    { id: 'kolda', name: 'Kolda', x: 200, y: 280, couv: 55.6, color: 'var(--secondary)', mutuelles: 14, assures: '240 000', structures: 16 },
    { id: 'sedhiou', name: 'Sédhiou', x: 150, y: 290, couv: 51.3, color: 'var(--secondary)', mutuelles: 10, assures: '150 000', structures: 12 },
    { id: 'ziguinchor', name: 'Ziguinchor', x: 110, y: 300, couv: 65.4, color: 'var(--success)', mutuelles: 20, assures: '380 000', structures: 31 }
  ];

  const [regionsMapData, setRegionsMapData] = useState(defaultRegionsMapData);

  useEffect(() => {
    fetch(`${window.API_BASE_URL}/api/coverage/regions`)
      .then(res => {
        if (!res.ok) throw new Error('API Error');
        return res.json();
      })
      .then(data => {
        if (data && data.length > 0) {
          setRegionsMapData(data);
        }
      })
      .catch(err => console.warn('Failed to fetch regional coverage, using local fallback:', err));
  }, []);

  const [activeCampaign, setActiveCampaign] = useState({
    title_fr: 'Soutenir la solidarité régionale',
    title_wo: 'Dimbalél wa Dakar yi',
    description_fr: 'Soutenez les familles les plus vulnérables de Dakar en finançant leur couverture santé annuelle (4 500 FCFA).',
    description_wo: 'Dimbalél wa Dakar yi gënë néewal doole ngir ñu mënë am fajj wér-gi-yaram (4 500 FCFA).',
    target_amount: 1000000,
    baseline_amount: 720000,
    collected_amount: 720000
  });

  useEffect(() => {
    fetch(`${window.API_BASE_URL}/api/campaign/active`)
      .then(res => {
        if (!res.ok) throw new Error('API Error');
        return res.json();
      })
      .then(data => {
        if (data && data.title_fr) {
          setActiveCampaign(data);
          setRufisqueTotal(data.collected_amount);
        }
      })
      .catch(err => console.warn('Failed to fetch active campaign, using default:', err));
  }, [citizenUser]);

  const [loyalty, setLoyalty] = useState(null);

  useEffect(() => {
    if (citizenUser) {
      const token = localStorage.getItem('cmu-token') || '';
      fetch(`${window.API_BASE_URL}/api/loyalty/${citizenUser.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
        .then(res => res.json())
        .then(data => {
          if (data && data.totalPoints !== undefined) {
            setLoyalty(data);
          }
        })
        .catch(err => console.warn('Error fetching loyalty in home:', err));
    } else {
      setLoyalty(null);
    }
  }, [citizenUser]);

  const dict = {
    fr: {
      heroTitle: 'Santé pour tous, partout au Sénégal.',
      heroSub: 'Gérez et suivez l\'évolution de la couverture maladie universelle au Sénégal en temps réel. Assurez l\'accès aux soins de chaque famille.',
      btnNew: 'Nouveau bénéficiaire',
      btnStats: 'Voir les statistiques',
      stat1Title: 'Bénéficiaires actifs',
      stat2Title: 'Structures conventionnées',
      stat3Title: 'Cotisations perçues',
      stat4Title: 'Mutuelles de santé',
      card1Title: 'Couverture par type de mutuelle',
      card2Title: 'Activité récente',
      card3Title: 'Couverture par région',
      printBtn: 'Imprimer',
      viewAll: 'Voir l\'historique complet',
      showMonth: 'Ce mois',
      citizenLoginTitle: 'Accéder à mon espace assuré',
      citizenLoginDesc: 'Saisissez votre numéro de portable pour consulter votre dossier, télécharger votre carte QR de santé et payer votre cotisation annuelle.',
      phoneLabel: 'Numéro de portable',
      pinLabel: 'Code PIN (4 chiffres)',
      loginBtn: 'Se connecter',
      loginDemoHint: 'Indice démo : connectez-vous avec 771234567 (PIN: 1234)',
      citizenCardTitle: 'Votre carte QR CMU',
      citizenWelcome: 'Espace assuré de',
      statusActiveMsg: 'Votre couverture CMU est active. Vous bénéficiez du tiers-payant jusqu\'à 80% dans les hôpitaux agréés.',
      statusSuspendedMsg: 'Votre couverture Est suspendue. Veuillez régulariser votre cotisation annuelle pour réactiver vos droits.',
      btnRenewCot: 'Renouveler ma cotisation (4 500 FCFA)',
      familyTitle: 'Membres de ma famille couverts',
      btnNewMember: 'Ajouter un ayant droit'
    },
    wo: {
      heroTitle: 'Wér-gi-yaram ngir ñëpp, fan yëpp ci Sénégal.',
      heroSub: 'Saytu ak topal couverture maladie universelle ci Sénégal ci internet. Dimbalé ñëpp ñu am fajj gu baax.',
      btnNew: 'Bokk bu bees',
      btnStats: 'Xool statistiques yi',
      stat1Title: 'Ñi bokk te fay',
      heroBadge: 'Région bu ndakaaru 🇸🇳',
      heroTitle: 'Yombat wér-gi-yaram ci ndakaaru',
      heroSubtitle: 'Bindu ci mutuelle, fayal sa cotisation ci Wave walla Orange Money, am sa carte numérique.',
      heroBtnAdhesion: 'Bindu léegi',
      heroBtnMap: 'Xool fajukaay yi',
      statBeneficiaries: 'Ñi am carte',
      statMutuelles: 'Mutuelles',
      statHospitals: 'Fajukaay',
      statCoverage: 'Couverture',
      citizenWelcome: 'Dalal ak jàmm ci sa espace CSU !',
      citizenWelcomeDesc: 'Fayal sa cotisation te xool sa carte wér-gi-yaram.',
      citizenLoginPrompt: 'Xoolal sa carte CSU ak say droit',
      citizenLoginDesc: 'Duggalal sa portable ngir xool sa carte CSU, sa cotisation ak sa njabot.',
      phonePlaceholder: 'Ex: 77 123 45 67',
      pinPlaceholder: 'Code PIN (ex: 1234)',
      btnLogin: 'Duggu ci sama compte',
      demoNote: 'Duggu ko ak : 771234567 walla 779876543 (PIN: 1234)',
      citizenCardTitle: 'Sa carte QR CSU',
      statusActiveMsg: 'Sa wér-gi-yaram baax na. Mën nga fajjoo Ba 80% ci fajukaay yi nu agréer.',
      statusSuspendedMsg: 'Sa wér-gi-yaram teye nanu ko. Fayal sa cotisation annuel ngir réactiver say droits.',
      btnRenewCot: 'Fayal sa cotisation (4 500 FCFA)',
      familyTitle: 'Sa njabot gu bokk',
      btnNewMember: 'Duggal sa bokk'
    }
  };

  const t = dict[lang];

  // Fetch stats dynamically from backend
  useEffect(() => {
    setStatsLoading(true);
    setStatsError(false);
    fetch(`${window.API_BASE_URL}/api/stats`)
      .then(res => {
        if (!res.ok) throw new Error('API Error');
        return res.json();
      })
      .then(data => {
        if (data) setStats(data);
        setStatsLoading(false);
      })
      .catch((err) => {
        console.error('Error fetching stats, using fallback:', err);
        setStatsError(true);
        setStatsLoading(false);
        setStats({
          beneficiariesCount: 245080,
          activeBeneficiariesCount: 210450,
          mutuellesCount: 42,
          donationsSum: 845000,
          coverageDetails: {
            communautaires: { count: 1720480, pct: '49.9' },
            ipm: { count: 650290, pct: '18.8' },
            reste: { count: 432180, pct: '12.5' }
          }
        });
      });
  }, [citizenUser]);

  // Fetch recent activities from audit logs (réservé aux agents/admins)
  useEffect(() => {
    if (portalMode !== 'agent') return; // les citoyens n'ont pas accès aux logs
    const token = localStorage.getItem('cmu-token');
    if (!token) return;
    fetch(`${window.API_BASE_URL}/api/audit-logs?limit=5`, {
      headers: { 'Authorization': `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(payload => {
        // L'API retourne { data, pagination } ; on reste tolérant aux arrays (fallback)
        const data = Array.isArray(payload) ? payload : (payload.data || []);
        if (data && Array.isArray(data)) {
          const mapped = data.slice(0, 5).map(log => {
            let type = 'join';
            if (log.action.includes('COTISATION') || log.action.includes('PAYMENT')) {
              type = 'payment';
            } else if (log.action.includes('DON')) {
              type = 'donation';
            }
            
            const logDate = new Date(log.created_at);
            const timeStr = isNaN(logDate.getTime()) 
              ? 'Récemment' 
              : logDate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
            
            const formattedText = log.action 
              ? log.action.charAt(0).toUpperCase() + log.action.slice(1).toLowerCase().replace(/_/g, ' ')
              : '';
            
            return {
              id: log.id,
              type,
              text: formattedText,
              detail: log.details,
              time: timeStr,
              source: log.actor || 'Système'
            };
          });
          setRecentActivities(mapped);
        }
      })
      .catch(err => console.error('Error fetching activities:', err));
  }, [citizenUser, portalMode]);

  // Citizen Authentication (POST-based with PIN code)
  const handleCitizenLogin = async (e) => {
    e.preventDefault();
    const identifier = String(loginPhone || '').trim();
    if (!identifier || !loginPin) return;
    setLoginLoading(true);
    setLoginError(null);

    try {
      const tryAgentFirst = identifier.includes('@');

      const doCitizen = async () => {
        const res = await fetch(`${API_BASE}/api/auth/citizen/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            identifier,
            cmuNumber: identifier,
            phone: identifier,
            pinCode: loginPin,
            pin: loginPin,
            password: loginPin,
          })
        });
        const data = await res.json().catch(() => ({}));
        const citizen = data.citizen || data.user;
        if (res.ok && citizen) {
          if (data.token || data.accessToken) {
            setTokens(data.token || data.accessToken, data.refreshToken);
          }
          localStorage.setItem('cmu-portal-mode', 'citizen');
          localStorage.setItem('cmu-citizen-user', JSON.stringify(citizen));
          localStorage.removeItem('cmu-agent-user');
          if (setAgentUser) setAgentUser(null);
          if (setPortalMode) setPortalMode('citizen');
          setCitizenUser(citizen);
          return { ok: true };
        }
        return { ok: false, error: data.error };
      };

      const doAgent = async () => {
        const res = await fetch(`${API_BASE}/api/auth/agent/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: identifier, password: loginPin })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && (data.token || data.accessToken) && data.agent) {
          setTokens(data.token || data.accessToken, data.refreshToken);
          const isSuper = /^super\s*admin$/i.test(String(data.agent.role || ''));
          const mode = isSuper ? 'superadmin' : 'agent';
          localStorage.setItem('cmu-portal-mode', mode);
          localStorage.setItem('cmu-agent-user', JSON.stringify(data.agent));
          localStorage.removeItem('cmu-citizen-user');
          setCitizenUser(null);
          if (setAgentUser) setAgentUser(data.agent);
          if (setPortalMode) setPortalMode(mode);
          setView(isSuper ? 'superadmin-governance' : 'dashboard');
          return { ok: true };
        }
        return { ok: false, error: data.error };
      };

      const first = tryAgentFirst ? await doAgent() : await doCitizen();
      if (first.ok) {
        setLoginLoading(false);
        return;
      }
      const second = tryAgentFirst ? await doCitizen() : await doAgent();
      if (second.ok) {
        setLoginLoading(false);
        return;
      }
      setLoginLoading(false);
      setLoginError(
        first.error || second.error || (lang === 'fr'
          ? "Aucun compte trouvé ou code d'accès incorrect."
          : "Guissunuko assuré walla code bi baaxul.")
      );
    } catch {
      setLoginLoading(false);
      setLoginError(
        lang === 'fr'
          ? 'Serveur momentanément injoignable. Vérifiez votre connexion internet.'
          : 'Connexion internet bi amul.'
      );
    }
  };

  if (portalMode === 'agent') {
    return (
      <div className="dashboard-view fade-in-up" style={{ padding: '2rem 1.5rem', maxWidth: '1250px', margin: '0 auto' }}>
        {/* Main KPI Stats Row */}
        <div className="grid grid-4" style={{ marginBottom: '2rem' }}>
          {/* Card 1 */}
          <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
            <div className="stat-label">{t.stat1Title}</div>
            <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0', fontSize: '1.8rem', whiteSpace: 'nowrap' }}>
              {statsLoading ? '...' : (stats.activeBeneficiariesCount ? stats.activeBeneficiariesCount.toLocaleString('fr-FR') : '--')}
            </div>
            <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
              ▲ +1.2% {lang === 'fr' ? 'ce mois' : 'weer bi'}
            </span>
            <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
              <div style={{ width: '85%', height: '100%', backgroundColor: 'var(--primary)' }}></div>
            </div>
          </div>

          {/* Card 2 */}
          <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
            <div className="stat-label">{t.stat2Title}</div>
            <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0', fontSize: '1.8rem', whiteSpace: 'nowrap' }}>
              {statsLoading ? '...' : (stats.structuresCount || stats.mutuellesCount || '--')}
            </div>
            <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
              <ProIcon name="check" color="#059669" /> 97% {lang === 'fr' ? 'de couverture' : 'couverture'}
            </span>
            <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
              <div style={{ width: '97%', height: '100%', backgroundColor: 'var(--success)' }}></div>
            </div>
          </div>

          {/* Card 3 */}
          <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
            <div className="stat-label">{t.stat3Title}</div>
            <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0', fontSize: '1.8rem', whiteSpace: 'nowrap' }}>
              {statsLoading ? '...' : (stats.cotisationsSum !== undefined ? `${stats.cotisationsSum.toLocaleString('fr-FR')} FCFA` : '0 FCFA')}
            </div>
            <span className="badge badge-info" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem', color: 'var(--secondary)', backgroundColor: 'rgba(255, 127, 17, 0.12)' }}>
              <ProIcon name="credit-card" /> Wave & OM
            </span>
            <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
              <div style={{ width: '74%', height: '100%', backgroundColor: 'var(--secondary)' }}></div>
            </div>
          </div>

          {/* Card 4 */}
          <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
            <div className="stat-label">{t.stat4Title}</div>
            <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0', fontSize: '1.8rem', whiteSpace: 'nowrap' }}>
              {statsLoading ? '...' : (stats.mutuellesCount || '--')}
            </div>
            <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
              ▲ +5 {lang === 'fr' ? 'nouvelles' : 'bees'}
            </span>
            <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
              <div style={{ width: '90%', height: '100%', backgroundColor: 'var(--warning)' }}></div>
            </div>
          </div>
        </div>

        {/* Grid Dashboard Widgets */}
        <div className="grid grid-2">
          {/* Left Widget Column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            {/* Card: Coverage Type */}
            <div className="card" style={{ flex: 1, textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h3 style={{ fontSize: '1.1rem' }}>{t.card1Title}</h3>
                <div style={{ display: 'flex', gap: '0.5rem' }}>
                  <span className="badge" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-sub)' }}>{t.showMonth}</span>
                  <button className="btn-text" style={{ fontSize: '0.8rem', padding: '0 0.5rem', cursor: 'pointer', background: 'transparent', border: 'none', color: 'var(--primary)' }} onClick={handlePrintCoverageReport}>{t.printBtn}</button>
                </div>
              </div>

              {/* Coverage bars list */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                    <span>Mutuelles communautaires</span>
                    <strong>{stats.coverageDetails?.communautaires?.count ? stats.coverageDetails.communautaires.count.toLocaleString('fr-FR') : '1 720 480'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.communautaires?.pct || '49.9'}%)</span></strong>
                  </div>
                  <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                    <div style={{ width: `${stats.coverageDetails?.communautaires?.pct || '49.9'}%`, height: '100%', background: 'linear-gradient(90deg, var(--primary) 0%, var(--primary-hover) 100%)' }}></div>
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                    <span>IPM-tiers (entreprises)</span>
                    <strong>{stats.coverageDetails?.ipm?.count ? stats.coverageDetails.ipm.count.toLocaleString('fr-FR') : '650 290'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.ipm?.pct || '18.8'}%)</span></strong>
                  </div>
                  <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                    <div style={{ width: `${stats.coverageDetails?.ipm?.pct || '18.8'}%`, height: '100%', background: 'linear-gradient(90deg, var(--success) 0%, var(--success-dark) 100%)' }}></div>
                  </div>
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                    <span>Reste des mutuelles (scolaires, etc.)</span>
                    <strong>{stats.coverageDetails?.reste?.count ? stats.coverageDetails.reste.count.toLocaleString('fr-FR') : '432 180'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.reste?.pct || '12.5'}%)</span></strong>
                  </div>
                  <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                    <div style={{ width: `${stats.coverageDetails?.reste?.pct || '12.5'}%`, height: '100%', background: 'linear-gradient(90deg, var(--secondary) 0%, #d85c00 100%)' }}></div>
                  </div>
                </div>
              </div>
            </div>

            {/* Card: Recent Activity */}
            <div className="card" style={{ textAlign: 'left' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h3 style={{ fontSize: '1.1rem' }}>{t.card2Title}</h3>
                {agentUser && agentUser.role === 'Super Admin' ? (
                  <button className="btn-text" style={{ fontSize: '0.8rem', padding: '0', cursor: 'pointer', background: 'transparent', border: 'none', color: 'var(--primary)' }} onClick={() => setView('audit-logs')}>{t.viewAll} →</button>
                ) : (
                  <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}></span>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {recentActivities.map(act => (
                  <div key={act.id} style={{ display: 'flex', gap: '0.75rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.75rem', alignItems: 'center' }}>
                    <div style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '50%',
                      backgroundColor: act.type === 'join' ? 'rgba(59,130,246,0.1)' : act.type === 'payment' ? 'rgba(16,185,129,0.1)' : 'rgba(255,127,17,0.1)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '1rem',
                      flexShrink: 0
                    }}>
                      {act.type === 'join' ? '👤' : act.type === 'payment' ? <ProIcon name="wallet" /> : <ProIcon name="heart" color="#dc2626" />}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: '600', fontSize: '0.85rem', color: 'var(--text-main)' }}>{act.text}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{act.detail}</div>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flexShrink: 0 }}>
                      <span className="badge" style={{ fontSize: '0.65rem', padding: '0.1rem 0.4rem', backgroundColor: 'rgba(0,0,0,0.03)', color: 'var(--text-muted)' }}>{act.source}</span>
                      <small style={{ color: 'var(--text-muted)', fontSize: '0.7rem', marginTop: '0.2rem' }}>
                        {getRelativeTimeString(act.createdAt || act.time)}
                      </small>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Widget Column - Senegal Map Coverage */}
          <div className="card" style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
            <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>{t.card3Title}</h3>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-sub)', marginBottom: '1.5rem' }}>
              Visualisation de la couverture maladie universelle par région sanitaire (points chauds).
            </p>

            {/* SVG Map of Senegal - Stylized Vector Layout */}
            <div style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'var(--bg-card-subtle)',
              border: '1px solid var(--border-color)',
              borderRadius: '12px',
              padding: '1rem',
              position: 'relative',
              minHeight: '280px'
            }}>
              <svg viewBox="0 0 500 350" style={{ width: '100%', height: '100%', maxHeight: '300px' }}>
                {/* Stylized background paths representing Senegal outline map */}
                <path d="M 50,150 L 150,100 L 250,120 L 350,160 L 450,140 L 480,240 L 380,320 L 280,260 L 230,300 L 150,220 L 70,260 Z" fill="none" stroke="rgba(15, 23, 42, 0.06)" strokeWidth="3" />
                <path d="M 50,150 L 150,100 L 250,120 L 350,160 L 450,140 L 480,240 L 380,320 L 280,260 L 230,300 L 150,220 L 70,260 Z" fill="rgba(10, 88, 202, 0.02)" />
                
                {/* Dynamic Regions */}
                {regionsMapData.map(reg => {
                  const isHovered = hoveredRegion === reg.id;
                  const rBase = reg.couv > 80 ? 6 : reg.couv > 60 ? 4 : 3;
                  const rOuter = reg.couv > 80 ? 18 : reg.couv > 60 ? 12 : 10;
                  
                  return (
                    <g 
                      key={reg.id} 
                      onMouseEnter={() => setHoveredRegion(reg.id)}
                      onMouseLeave={() => setHoveredRegion(null)}
                      onClick={() => setHoveredRegion(hoveredRegion === reg.id ? null : reg.id)}
                      onTouchStart={(e) => {
                        e.preventDefault();
                        setHoveredRegion(hoveredRegion === reg.id ? null : reg.id);
                      }}
                      style={{ cursor: 'pointer', transition: 'all 0.2s ease' }}
                    >
                      <circle 
                        cx={reg.x} 
                        cy={reg.y} 
                        r={isHovered ? rOuter + 4 : rOuter} 
                        fill={reg.color} 
                        opacity="0.15" 
                        stroke={reg.color} 
                        strokeWidth={isHovered ? "2" : "1"} 
                        style={{ transition: 'all 0.3s ease' }}
                      />
                      <circle 
                        cx={reg.x} 
                        cy={reg.y} 
                        r={isHovered ? rBase + 2 : rBase} 
                        fill={reg.color} 
                        style={{ transition: 'all 0.3s ease' }}
                      />
                      <text 
                        x={reg.x + 12} 
                        y={reg.y - 4} 
                        fill="var(--text-main)" 
                        fontSize={isHovered ? "12" : "9"} 
                        fontWeight={isHovered ? "bold" : "normal"}
                        style={{ transition: 'all 0.2s ease', pointerEvents: 'none' }}
                      >
                        {reg.name}
                      </text>
                      {(isHovered || reg.couv > 80) && (
                        <text 
                          x={reg.x + 12} 
                          y={reg.y + 8} 
                          fill={reg.color} 
                          fontSize={isHovered ? "10" : "8"} 
                          fontWeight="bold"
                          style={{ transition: 'all 0.2s ease', pointerEvents: 'none' }}
                        >
                          {reg.couv}% de couv.
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>

              {hoveredRegion && (() => {
                const reg = regionsMapData.find(r => r.id === hoveredRegion);
                if (!reg) return null;
                return (
                  <div style={{
                    position: 'absolute',
                    left: `${(reg.x / 500) * 100}%`,
                    top: `${(reg.y / 350) * 100}%`,
                    transform: 'translate(-50%, -110%)',
                    background: 'var(--bg-card)',
                    border: '2px solid var(--primary)',
                    borderRadius: '12px',
                    padding: '0.75rem 1rem',
                    boxShadow: 'var(--shadow-lg)',
                    zIndex: 10,
                    pointerEvents: 'none',
                    width: '180px',
                    fontSize: '0.8rem',
                    color: 'var(--text-main)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: '800', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.25rem', marginBottom: '0.25rem' }}>
                      <span style={{ color: 'var(--primary)' }}><ProIcon name="map-pin" /> {reg.name}</span>
                      <span className="badge badge-success" style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem', backgroundColor: reg.color, color: '#fff' }}>{reg.couv}%</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Assurés' : 'Assuré yi'} :</span>
                      <span style={{ fontWeight: 'bold' }}>{reg.assures}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Mutuelles' : 'Mutuelle'} :</span>
                      <span style={{ fontWeight: 'bold' }}>{reg.mutuelles}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Structures' : 'Fajukaay'} :</span>
                      <span style={{ fontWeight: 'bold' }}>{reg.structures}</span>
                    </div>
                  </div>
                );
              })()}

              <div style={{
                position: 'absolute',
                bottom: '10px',
                left: '10px',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.25rem',
                backgroundColor: 'var(--bg-card)',
                padding: '0.4rem 0.6rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                fontSize: '0.65rem'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--primary)' }}></span>
                  <span>Excellent (&gt;80%)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--success)' }}></span>
                  <span>Bon (60%-80%)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--secondary)' }}></span>
                  <span>Moyen (50%-60%)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--danger)' }}></span>
                  <span>Faible (&lt;50%)</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-view fade-in-up">
      <style>{`
        @keyframes pulse-home {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.8; transform: scale(0.95); }
        }
        @keyframes float-home {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-10px); }
        }
        .home-icon { animation: pulse-home 2s ease-in-out infinite; }
        .home-card:hover { transform: translateY(-6px); box-shadow: 0 16px 32px rgba(0,0,0,0.12) !important; }
      `}</style>

      {/* 📱 GUICHET D'ACCÈS IMMÉDIAT (MOBILE-FIRST : SCANNER SA CARTE OU SE CONNECTER DÈS L'OUVERTURE) */}
      {!citizenUser && !agentUser && (
        <section
          className="card mb-4 shadow-sm"
          style={{
            borderRadius: '22px',
            padding: '1.35rem 1.25rem',
            border: '2px solid rgba(5, 150, 105, 0.3)',
            background: 'var(--bg-card)',
            boxShadow: '0 12px 32px rgba(5, 150, 105, 0.12)',
          }}
        >
          <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
            <div className="d-flex align-items-center gap-2.5">
              <img
                src="/senmutuelles-app-192.png"
                alt="SenMutuelles"
                style={{ width: '44px', height: '44px', borderRadius: '50%', objectFit: 'contain', border: '1.5px solid rgba(5, 150, 105, 0.25)', background: '#fff' }}
              />
              <div style={{ textAlign: 'left' }}>
                <h2 style={{ fontSize: '1.15rem', fontWeight: 850, margin: 0, color: 'var(--text-main)', lineHeight: 1.25 }}>
                  {lang === 'fr' ? 'Accéder à mon espace personnel' : 'Duggu ci sama espace CSU'}
                </h2>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-sub)' }}>
                  {lang === 'fr' ? 'Scannez votre carte CSU ou saisissez vos identifiants' : 'Scannél sa carte walla duggal sa code'}
                </span>
              </div>
            </div>
          </div>

          {/* Action N°1 : Scanner directement la carte QR avec l'appareil photo du téléphone */}
          <button
            type="button"
            onClick={() => {
              try { sessionStorage.setItem('cmu-auto-open-qr', '1'); } catch {}
              setView('verify');
            }}
            style={{
              width: '100%',
              padding: '0.95rem 1.15rem',
              borderRadius: '14px',
              border: 'none',
              background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
              color: '#ffffff',
              fontSize: '0.98rem',
              fontWeight: 850,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.6rem',
              boxShadow: '0 8px 20px rgba(5, 150, 105, 0.32)',
              cursor: 'pointer',
              marginBottom: '1rem',
            }}
          >
            <ProIcon name="qr-code" color="#ffffff" size={20} />
            <span>{lang === 'fr' ? 'Scanner ma carte QR CSU' : 'Scannél sama carte QR'}</span>
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.9rem' }}>
            <div style={{ flex: 1, height: '1px', background: 'var(--border-color)' }} />
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase' }}>
              {lang === 'fr' ? 'ou saisir mon code / identifiant' : 'walla duggal code'}
            </span>
            <div style={{ flex: 1, height: '1px', background: 'var(--border-color)' }} />
          </div>

          {loginError && (
            <div style={{
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              color: 'var(--danger)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              padding: '0.65rem 0.9rem',
              borderRadius: '10px',
              marginBottom: '0.9rem',
              fontSize: '0.84rem',
              fontWeight: 600,
              textAlign: 'left',
            }}>
              <ProIcon name="alert-triangle" color="#dc2626" /> {loginError}
            </div>
          )}

          {/* Action N°2 : Connexion directe par Code CMU / Téléphone / E-mail Agent */}
          <form onSubmit={handleCitizenLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', textAlign: 'left' }}>
            <div>
              <label className="form-label mb-1 fw-bold" style={{ fontSize: '0.82rem', color: 'var(--text-main)' }}>
                {lang === 'fr' ? 'N° Carte CSU, Téléphone ou Identifiant' : 'N° Carte CSU, Téléphone walla Identifiant'}
              </label>
              <input
                type="text"
                className="form-control"
                placeholder={lang === 'fr' ? 'Ex : DKR-DKR-2026-2243.1 ou 77...' : 'Ex : DKR-DKR-2026-2243.1 walla 77...'}
                value={loginPhone}
                onChange={(e) => setLoginPhone(e.target.value)}
                style={{ borderRadius: '12px', padding: '0.75rem 0.95rem', fontSize: '0.92rem' }}
                required
              />
            </div>
            <div>
              <label className="form-label mb-1 fw-bold" style={{ fontSize: '0.82rem', color: 'var(--text-main)' }}>
                {lang === 'fr' ? 'Code d\'accès / Mot de passe' : 'Code d\'accès / Mot de passe'}
              </label>
              <input
                type="password"
                maxLength={64}
                className="form-control"
                placeholder={lang === 'fr' ? 'Votre code personnel ou mot de passe' : 'Sa code walla mot de passe'}
                value={loginPin}
                onChange={(e) => setLoginPin(e.target.value)}
                style={{ borderRadius: '12px', padding: '0.75rem 0.95rem', fontSize: '0.92rem' }}
                required
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary fw-bold"
              disabled={loginLoading}
              style={{ width: '100%', padding: '0.82rem', borderRadius: '12px', fontSize: '0.94rem', fontWeight: 800 }}
            >
              {loginLoading
                ? (lang === 'fr' ? 'Vérification en cours…' : 'Xaaral tuuti…')
                : (lang === 'fr' ? 'Ouvrir mon espace sécurisé' : 'Ubbi sama espace')}
            </button>
          </form>
        </section>
      )}

      {/* 🎨 HERO BANNER MODERNISÉ */}
      <section className="position-relative overflow-hidden mb-5" style={{
        background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.92) 0%, rgba(16, 185, 129, 0.85) 50%, rgba(34, 197, 94, 0.88) 100%), url("/csu_hero_bg_real.png") center/cover no-repeat',
        borderRadius: '24px',
        padding: '3.5rem 2.5rem',
        color: '#fff',
        boxShadow: '0 20px 45px -10px rgba(5, 150, 105, 0.45)',
        border: '1.5px solid rgba(255, 255, 255, 0.2)'
      }}>
        <div style={{ position: 'absolute', top: '-40px', right: '-40px', width: '220px', height: '220px', background: 'rgba(255,255,255,0.1)', borderRadius: '50%', pointerEvents: 'none', animation: 'float-home 6s ease-in-out infinite' }} />
        <div style={{ position: 'absolute', bottom: '-50px', left: '30%', width: '180px', height: '180px', background: 'rgba(255,255,255,0.08)', borderRadius: '50%', pointerEvents: 'none', animation: 'float-home 8s ease-in-out infinite 1s' }} />

        <div className="container position-relative" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-2 mb-3">
            <span style={{ background: 'rgba(255,255,255,0.2)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', color: '#ffffff', padding: '6px 16px', borderRadius: '20px', fontSize: '0.8rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '8px', border: '1px solid rgba(255,255,255,0.3)' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#34d399', boxShadow: '0 0 12px #34d399', animation: 'pulse-home 1.5s ease-in-out infinite' }} />
              <ProIcon name="sparkles" /> Couverture sanitaire universelle - UNAMUSC Sénégal
            </span>
          </div>

          <div className="d-flex align-items-center gap-3 mb-3">
            <div className="home-icon" style={{ width: '56px', height: '56px', borderRadius: '16px', background: 'rgba(255, 255, 255, 0.2)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.75rem', fontWeight: 'bold', color: '#ffffff', boxShadow: '0 8px 20px rgba(0,0,0,0.2)', border: '2px solid rgba(255,255,255,0.3)' }}>
              <ProIcon name="hospital" />
            </div>
            <h1 style={{ fontSize: '2.3rem', fontWeight: '850', margin: 0, color: '#fff', textShadow: '0 3px 8px rgba(0,0,0,0.3)', letterSpacing: '-0.02em' }}>
              {t.heroTitle}
            </h1>
          </div>

          <p style={{ color: 'rgba(255,255,255,0.95)', fontSize: '1.05rem', lineHeight: '1.6', marginBottom: '2rem', maxWidth: '700px', textShadow: '0 1px 3px rgba(0,0,0,0.2)' }}>
            {t.heroSub}
          </p>

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setView('services')} style={{ background: 'rgba(255,255,255,0.95)', color: '#059669', border: '2px solid #ffffff', borderRadius: '14px', fontSize: '0.95rem', fontWeight: '700', padding: '0.85rem 1.75rem', boxShadow: '0 8px 24px rgba(0,0,0,0.2)', transition: 'all 0.3s', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '1.2rem' }}>+</span> {t.btnNew}
            </button>
            <button className="btn" onClick={() => setView('parrainage-solidaire')} style={{ background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', color: '#ffffff', border: '1.5px solid rgba(255,255,255,0.4)', borderRadius: '14px', fontSize: '0.95rem', fontWeight: '700', padding: '0.85rem 1.75rem', transition: 'all 0.3s', display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
              <ProIcon name="handshake" /> {lang === 'fr' ? 'Parrainage solidaire' : 'Dimbalé'}
            </button>
            <button className="btn" onClick={() => setView('directory')} style={{ background: 'transparent', color: '#ffffff', border: '1.5px solid rgba(255,255,255,0.5)', borderRadius: '14px', fontSize: '0.95rem', fontWeight: '700', padding: '0.85rem 1.75rem', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', transition: 'all 0.3s' }}>
              {lang === 'fr' ? 'Trouver une mutuelle' : 'Mutuelle yi'}
            </button>
          </div>
        </div>
      </section>

      {/* 💡 SECTION COMMENT ÇA MARCHE - MODERNISÉE */}
      <section style={{ marginBottom: '3rem', textAlign: 'left', padding: '0 0.5rem' }}>
        <div className="d-flex align-items-center gap-3 mb-3">
          <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.15) 0%, rgba(16, 185, 129, 0.25) 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', boxShadow: '0 4px 12px rgba(5,150,105,0.2)' }}>
            <ProIcon name="lightbulb" />
          </div>
          <div>
            <h2 style={{ fontSize: '1.5rem', fontWeight: '850', margin: 0, color: 'var(--text-main)', letterSpacing: '-0.01em' }}>
              {lang === 'fr' ? 'Fonctionnement de la plateforme' : 'Naka la plateforme bi di doxé'}
            </h2>
            <p style={{ fontSize: '0.88rem', color: 'var(--text-sub)', margin: '4px 0 0 0' }}>
              {lang === 'fr' ? 'Découvrez comment SenMutuelles facilite votre couverture maladie en 4 étapes simples' : 'Xoolal naka nga mënë amé sa assurance'}
            </p>
          </div>
        </div>

        <div className="grid grid-4" style={{ gap: '1.25rem' }}>
          {[
            { icon: <ProIcon name="user" />, color: '#3b82f6', title: lang === 'fr' ? 'Choisir son profil' : 'Tann sa profil', desc: lang === 'fr' ? 'Connectez-vous en tant que citoyen, prestataire ou parrain solidaire' : 'Duggal en tant que citoyen, prestataire walla parrain' },
            { icon: <ProIcon name="handshake" />, color: '#10b981', title: lang === 'fr' ? 'Enrôler & parrainer' : 'Mbindu & parrainer', desc: lang === 'fr' ? 'Inscrivez votre famille ou parrainez des talibés et élèves via l\'espace solidaire' : 'Mbindal sa njaboot walla parrainél ay élève' },
            { icon: <ProIcon name="credit-card" />, color: '#f59e0b', title: lang === 'fr' ? 'Cotiser en ligne' : 'Fay sa cotisation', desc: lang === 'fr' ? 'Réglez instantanément par Wave, Orange Money ou carte bancaire' : 'Fayal par Wave walla Orange Money' },
            { icon: <ProIcon name="hospital" />, color: '#059669', title: lang === 'fr' ? 'Soins tiers-payant' : 'Fajj tiers-payant', desc: lang === 'fr' ? 'Présentez votre carte QR pour une prise en charge immédiate à 80%' : 'Wane sa carte QR ngir 80% fajj' }
          ].map((step, i) => (
            <div key={i} className="card home-card" style={{ padding: '1.5rem', background: `linear-gradient(135deg, ${step.color}08 0%, ${step.color}15 100%)`, border: 'none', borderLeft: `4px solid ${step.color}`, borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '12px', boxShadow: '0 4px 16px rgba(0,0,0,0.06)', transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)', cursor: 'pointer' }}>
              <div className="d-flex align-items-center justify-content-between">
                <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: `${step.color}20`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', boxShadow: `0 4px 12px ${step.color}30` }}>
                  {step.icon}
                </div>
                <span style={{ background: `${step.color}15`, color: step.color, padding: '4px 12px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: '800', border: `1px solid ${step.color}30` }}>
                  Étape {i + 1}
                </span>
              </div>
              <h4 style={{ margin: 0, fontWeight: '800', fontSize: '1rem', color: 'var(--text-main)', letterSpacing: '-0.01em' }}>
                {step.title}
              </h4>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-sub)', lineHeight: '1.5' }}>
                {step.desc}
              </p>
              <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '3px', background: `${step.color}30`, borderRadius: '0 0 16px 16px' }}>
                <div style={{ height: '100%', width: '100%', background: step.color, borderRadius: '0 0 16px 16px' }} />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ======================= PORTAL MODE CITIZEN ======================= */}
      {portalMode === 'citizen' && (
        <div className="fade-in-up">
          {/* Guest State (Not Connected) */}
          {!citizenUser ? (
            <>
              <div className="grid grid-3" style={{ gap: '2rem' }}>
              {/* Login card */}
              <div className="card text-left citizen-login-card">
                <h2 style={{ fontSize: '1.5rem', color: 'var(--primary)', marginBottom: '0.5rem', position: 'relative', zIndex: 2 }}>
                  <ProIcon name="key" /> {t.citizenLoginTitle}
                </h2>
                <p style={{ color: 'var(--text-sub)', fontSize: '0.9rem', marginBottom: '2rem' }}>
                  {t.citizenLoginDesc}
                </p>

                {loginError && (
                  <div style={{
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    color: 'var(--danger)',
                    border: '1px solid rgba(239, 68, 68, 0.2)',
                    padding: '0.75rem 1rem',
                    borderRadius: '8px',
                    marginBottom: '1.25rem',
                    fontSize: '0.85rem',
                    fontWeight: '500'
                  }}>
                    <ProIcon name="alert-triangle" color="#d97706" /> {loginError}
                  </div>
                )}

                <form onSubmit={handleCitizenLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
                  <div className="form-group" style={{ margin: '0' }}>
                    <label className="form-label">{lang === 'fr' ? 'Téléphone ou N° carte CSU' : 'Téléphone walla N° carte CSU'}</label>
                    <input 
                      type="text" 
                      className="form-control" 
                      placeholder="Ex: 77 123 45 67 ou DKR_2600027.0" 
                      value={loginPhone}
                      onChange={(e) => setLoginPhone(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group" style={{ margin: '0' }}>
                    <label className="form-label">{lang === 'fr' ? 'Code PIN / Mot de passe' : 'Code PIN / Mot de passe'}</label>
                    <input 
                      type="password" 
                      maxLength={64}
                      className="form-control" 
                      placeholder={lang === 'fr' ? 'Votre code PIN ou mot de passe' : 'Sa code PIN walla mot de passe'} 
                      value={loginPin}
                      onChange={(e) => setLoginPin(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={loginLoading}>
                    {loginLoading ? '...' : t.loginBtn}
                  </button>
                </form>

                <div style={{ marginTop: '1.25rem', padding: '0.85rem', background: 'var(--bg-card-subtle)', borderRadius: '10px', fontSize: '0.78rem', color: 'var(--text-sub)', border: '1px dashed var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                  <div>
                    <ProIcon name="lightbulb" /> {lang === 'fr'
                      ? 'Premier accès ? Utilisez les 4 derniers chiffres de votre téléphone, ou scannez votre carte QR pour définir votre propre mot de passe.'
                      : 'Ndiorte ? Jëfandikool 4 chiffres yu mujj ci sa téléphone, walla scannél sa carte QR ngir def sa mot de passe.'}
                  </div>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem', fontWeight: 700 }}
                    onClick={() => setView('verify')}
                  >
                    <ProIcon name="camera" size={15} /> {lang === 'fr' ? 'Scanner ma carte QR' : 'Scanner sama carte QR'}
                  </button>
                </div>
              </div>

              {/* Informative card */}
              <div className="card text-left" style={{ padding: '2rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', overflow: 'hidden', minWidth: 0 }}>
                <div>
                  <h2 style={{ fontSize: '1.45rem', color: 'var(--secondary)', marginBottom: '1rem', lineHeight: 1.25 }}>
                    <ProIcon name="megaphone" /> {lang === 'fr' ? 'Des questions sur la CMU ?' : 'Am nga laaj ci CMU ?'}
                  </h2>
                  <p style={{ color: 'var(--text-sub)', lineHeight: '1.6', marginBottom: '1rem', fontSize: '0.92rem' }}>
                    {lang === 'fr'
                      ? "La couverture maladie universelle vous permet de bénéficier d'une prise en charge des frais de consultations, de médicaments et d'hospitalisations."
                      : 'Couverture maladie universelle bi day dimbali ci fay consultation, garab ak hospitalisation.'}
                  </p>
                  <p style={{ color: 'var(--text-sub)', lineHeight: '1.6', fontSize: '0.92rem', margin: 0 }}>
                    {lang === 'fr' ? (
                      <>Utilisez le <strong>chatbot IA</strong> en bas à droite pour poser vos questions en <strong>français</strong> ou en <strong>wolof</strong>. Notre assistant répond instantanément à toutes vos interrogations.</>
                    ) : (
                      <>Jëfandikool <strong>chatbot IA</strong> bi ci suuf ngir laaj ci <strong>français</strong> walla ci <strong>wolof</strong>. Dina la tontu ci saa si.</>
                    )}
                  </p>
                </div>
                
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.65rem', marginTop: '1.75rem', width: '100%' }}>
                  <button
                    className="btn btn-outline btn-sm"
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', padding: '0.65rem 0.75rem', fontSize: '0.82rem', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.25 }}
                    onClick={() => setView('map')}
                  >
                    <ProIcon name="hospital" size={15} /> {lang === 'fr' ? 'Carte structures' : 'Carte fajukaay'}
                  </button>
                  <button
                    className="btn btn-outline btn-sm"
                    style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem', padding: '0.65rem 0.75rem', fontSize: '0.82rem', whiteSpace: 'normal', textAlign: 'center', lineHeight: 1.25 }}
                    onClick={() => setView('directory')}
                  >
                    <ProIcon name="folder" size={15} /> {lang === 'fr' ? 'Annuaire mutuelles' : 'Annuaire mutuelle'}
                  </button>
                </div>
              </div>

              {/* Donation Card */}
              <div className="card text-left" style={{ padding: '2rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', borderLeft: '5px solid var(--secondary)', overflow: 'hidden', minWidth: 0 }}>
                <div>
                  <span className="badge badge-warning" style={{ marginBottom: '1rem', backgroundColor: 'rgba(217, 119, 6, 0.12)', color: 'var(--secondary)' }}>
                    <ProIcon name="heart" color="#dc2626" /> {lang === 'fr' ? 'Solidarité nationale' : 'Mayé & dimbelé'}
                  </span>
                  <h2 style={{ fontSize: '1.45rem', color: 'var(--text-main)', marginBottom: '1rem', lineHeight: 1.25 }}>
                    {lang === 'fr' ? (activeCampaign?.title_fr || 'Soutenir la solidarité régionale') : (activeCampaign?.title_wo || 'Dimbalél wa Dakar yi')}
                  </h2>
                  <p style={{ color: 'var(--text-sub)', lineHeight: '1.6', marginBottom: '1.5rem', fontSize: '0.92rem' }}>
                    {lang === 'fr' ? (activeCampaign?.description_fr || '') : (activeCampaign?.description_wo || '')}
                  </p>
                  {/* Goal Progress bar */}
                  <div style={{ marginBottom: '1.5rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '0.35rem', fontSize: '0.8rem', fontWeight: 'bold', marginBottom: '0.5rem' }}>
                      <span>{lang === 'fr' ? 'Fonds de solidarité régionale' : 'Fonds de solidarité'}</span>
                      <span style={{ color: 'var(--secondary)' }}>
                        {Math.min(100, Math.round(((activeCampaign?.collected_amount || 0) / (activeCampaign?.target_amount || 1)) * 100))}% · {(activeCampaign?.collected_amount || 0).toLocaleString('fr-FR')} / {(activeCampaign?.target_amount || 1).toLocaleString('fr-FR')} FCFA
                      </span>
                    </div>
                    <div style={{ height: '8px', backgroundColor: 'var(--border-color)', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{ width: `${Math.min(100, ((activeCampaign?.collected_amount || 0) / (activeCampaign?.target_amount || 1)) * 100)}%`, height: '100%', backgroundColor: 'var(--secondary)', transition: 'width 0.4s ease' }}></div>
                    </div>
                  </div>
                </div>
                <button 
                  className="btn btn-secondary" 
                  style={{ width: '100%' }} 
                  onClick={() => {
                    if (setViewTab) {
                      setViewTab('services', 'donate');
                    } else {
                      setView('services');
                    }
                  }}
                >
                  ❤️ {lang === 'fr' ? 'Faire un don maintenant' : 'Mayé tey'}
                </button>
              </div>
            </div>

            {/* Premium Parrainage solidaire Banner */}
            <div className="card text-left parrainage-teaser-banner">
              <div style={{ position: 'relative', zIndex: 2 }}>
                <span className="badge" style={{ marginBottom: '0.75rem', padding: '0.35rem 0.75rem', backgroundColor: 'rgba(255, 255, 255, 0.2)', color: '#ffffff' }}>
                  <ProIcon name="handshake" /> {lang === 'fr' ? 'Solidarité active' : 'Dimbelé sa réew'}
                </span>
                <h3 style={{ fontSize: '1.6rem', fontWeight: '800', margin: '0 0 0.5rem 0', color: '#ffffff' }}>
                  {lang === 'fr' ? 'Parrainage solidaire : offrez la santé à ceux qui en ont besoin' : 'Dimbalé ak parrainage : fayal wér-gi-yaram gni ko yelloo'}
                </h3>
                <p style={{ color: '#f1f5f9', fontSize: '0.95rem', lineHeight: '1.6', maxWidth: '800px', margin: '0 0 1.5rem 0' }}>
                  {lang === 'fr' 
                    ? "En tant que bienfaiteur, vous pouvez financer la couverture maladie universelle (carte de membre + cotisation annuelle de 12 mois) pour des bénéficiaires vulnérables. Parrainez des élèves de Daara ou d'écoles élémentaires au tarif collectif de 1 000 FCFA/an, ou sélectionnez des ménages complets et des filleuls individuels."
                    : "Fayal assurance wér-gi-yaram ay élève Daara walla école (1 000 FCFA/at) walla ay njaboot yu néewal doole ci Dakar ngir ñu mënë fajjoo ci wér-gi-yaram gu woor."}
                </p>
                
                <div style={{ display: 'flex', gap: '2rem', flexWrap: 'wrap', marginBottom: '2rem', fontSize: '0.9rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '1.5rem' }}><ProIcon name="user" /></span>
                    <div>
                      <strong style={{ display: 'block', color: '#a7f3d0' }}>{lang === 'fr' ? 'Individuel' : 'Individuel'}</strong>
                      <span style={{ color: '#cbd5e1' }}>4 500 FCFA / Pers.</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '1.5rem' }}><ProIcon name="users" /></span>
                    <div>
                      <strong style={{ display: 'block', color: '#fde047' }}>{lang === 'fr' ? 'Ménages' : 'Njaboot'}</strong>
                      <span style={{ color: '#cbd5e1' }}>1 000 FCFA + 3 500 FCFA / Pers.</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontSize: '1.5rem' }}><ProIcon name="graduation-cap" /></span>
                    <div>
                      <strong style={{ display: 'block', color: '#a5f3fc' }}>{lang === 'fr' ? 'Écoles & daaras' : 'Daara & écoles'}</strong>
                      <span style={{ color: '#cbd5e1' }}>1 000 FCFA / Élève</span>
                    </div>
                  </div>
                </div>

                <button 
                  className="btn" 
                  style={{ backgroundColor: '#ffffff', border: 'none', color: '#047857', alignSelf: 'flex-start', padding: '0.8rem 1.75rem', fontWeight: 'bold', borderRadius: '10px', boxShadow: '0 4px 10px rgba(0,0,0,0.15)', cursor: 'pointer', transition: 'all 0.2s' }} 
                  onClick={() => setView('parrainage-solidaire')}
                >
                  <ProIcon name="handshake" /> {lang === 'fr' ? 'Accéder à l\'espace parrainage' : 'Parrainer des bénéficiaires'}
                </button>
              </div>
            </div>
          </>
        ) : (
            /* Connected Assuré Espace */
            <div className="grid grid-2" style={{ gap: '1.75rem', alignItems: 'start' }}>
              {/* Digital Member Card & Basic detail */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', alignItems: 'center' }}>
                <div className="digital-health-card" style={{
                  background: 'linear-gradient(135deg, var(--primary) 0%, var(--primary-dark) 100%)',
                  boxShadow: '0 12px 28px rgba(5, 150, 105, 0.24)',
                  margin: '0 auto',
                  width: '100%',
                  maxWidth: '430px',
                  textAlign: 'left'
                }}>
                  <div className="digital-card-pattern"></div>
                  <div className="digital-card-logo">
                    <span style={{ fontWeight: '800', fontSize: '1.2rem', letterSpacing: '1px' }}>SenMutuelles</span>
                    <div className="digital-card-chip"></div>
                  </div>
                  
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div className="digital-card-label">Adhérent</div>
                      <div className="digital-card-value" style={{ fontSize: '1.3rem', textTransform: 'none' }}>
                        {citizenUser.firstName} {citizenUser.lastName}
                      </div>
                      <div className="digital-card-label" style={{ marginTop: '0.75rem' }}>Mutuelle</div>
                      <div className="digital-card-value">{citizenUser.mutuelleName}</div>
                    </div>
                    
                    <div className="digital-card-qr" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff', padding: '4px', borderRadius: '6px', width: '74px', height: '74px' }}>
                      {qrCodeUrl ? (
                        <img src={qrCodeUrl} alt="QR Code CSU" style={{ width: '100%', height: '100%', borderRadius: '4px' }} />
                      ) : (
                        <div style={{ width: '100%', height: '100%', backgroundColor: '#fff' }} />
                      )}
                    </div>
                  </div>

                  <div className="digital-card-details">
                    <div>
                      <div className="digital-card-label">ID CSU</div>
                      <div className="digital-card-value" style={{ fontFamily: 'monospace' }}>{citizenUser.cmuNumber}</div>
                    </div>
                    <div>
                      <div className="digital-card-label">Validité</div>
                      <div className="digital-card-value">12 / 2027</div>
                    </div>
                  </div>
                </div>

                {loyalty && (
                  <div className="card text-left" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderLeft: '5px solid var(--primary)', cursor: 'pointer', margin: '0' }} onClick={() => setView('loyalty')}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                      <div style={{ fontSize: '2rem' }}><ProIcon name="star" color="#f59e0b" /></div>
                      <div>
                        <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 'bold' }}>
                          Fidélité : {loyalty.totalPoints} points
                        </h4>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: 'var(--text-sub)' }}>
                          Rang : {loyalty.level} — Cliquez pour voir vos badges
                        </p>
                      </div>
                    </div>
                    <span style={{ fontSize: '1.2rem', color: 'var(--primary)' }}>→</span>
                  </div>
                )}

              </div>

              {/* Status and Family list column */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', textAlign: 'left' }}>
                {/* Status indicator banner */}
                <div className={`card`} style={{ 
                  borderLeft: citizenUser.status === 'active' ? '5px solid var(--success)' : '5px solid var(--danger)',
                  padding: '1.5rem'
                }}>
                  <h3 style={{ color: citizenUser.status === 'active' ? 'var(--success)' : citizenUser.status === 'observation' ? '#d97706' : 'var(--danger)', fontSize: '1.08rem', marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    {citizenUser.status === 'active'
                      ? <><ProIcon name="check-circle" color="#059669" size={18} /> Couverture active</>
                      : citizenUser.status === 'observation'
                        ? <><ProIcon name="hourglass" color="#d97706" size={18} /> Période d&apos;observation (30 jours)</>
                        : <><ProIcon name="alert-triangle" color="#dc2626" size={18} /> Couverture inactive</>}
                  </h3>
                  <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', marginBottom: '1.25rem' }}>
                    {citizenUser.status === 'active' ? t.statusActiveMsg : t.statusSuspendedMsg}
                  </p>
                  
                  {citizenUser.status !== 'active' && (
                    <button className="btn btn-secondary btn-sm" onClick={() => setView('services')}>
                      <ProIcon name="credit-card" /> {t.btnRenewCot}
                    </button>
                  )}
                </div>

                {/* Family member card lists */}
                <div className="card" style={{ padding: '1.5rem' }}>
                  <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem' }}><ProIcon name="users" />‍ {t.familyTitle}</h3>
                  
                  {citizenUser.familyMembers && citizenUser.familyMembers.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                      {citizenUser.familyMembers.map((member, idx) => (
                        <div key={idx} style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          padding: '0.75rem 1rem',
                          background: 'var(--bg-card-subtle)',
                          border: '1px solid var(--border-color)',
                          borderRadius: '8px',
                          fontSize: '0.85rem'
                        }}>
                          <span style={{ fontWeight: '700' }}>{member.name}</span>
                          <span style={{ color: 'var(--text-sub)' }}>
                            {member.relation === 'conjoint' ? 'Conjoint' : 'Enfant'} — {member.age} ans
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)' }}>
                      Aucun ayant droit (famille) rattaché à votre carte.
                    </p>
                  )}
                  
                  <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.25rem' }}>
                    <button className="btn btn-outline btn-sm" style={{ flex: 1 }} onClick={() => setViewTab('services', 'register', 'familial')}>
                      + {t.btnNewMember}
                    </button>
                     <button className="btn btn-success btn-sm" style={{ flex: 1, backgroundColor: 'var(--success)', border: 'none', color: '#fff' }} onClick={() => setViewTab('parrainage-solidaire')}>
                       <ProIcon name="handshake" /> {lang === 'fr' ? 'Parrainer' : 'Parrainer'}
                     </button>
                  </div>
                </div>

                {/* Donation Card (Connected User) */}
                <div className="card text-left" style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', borderLeft: '5px solid var(--secondary)' }}>
                  <div>
                    <span className="badge badge-warning" style={{ marginBottom: '0.75rem', backgroundColor: 'rgba(217, 119, 6, 0.12)', color: 'var(--secondary)' }}>
                      <ProIcon name="heart" color="#dc2626" /> {lang === 'fr' ? 'Solidarité nationale' : 'Mayé & dimbelé'}
                    </span>
                    <h3 style={{ fontSize: '1.1rem', marginBottom: '0.5rem' }}>
                      {lang === 'fr' ? (activeCampaign?.title_fr || '') : (activeCampaign?.title_wo || '')}
                    </h3>
                    <p style={{ color: 'var(--text-sub)', fontSize: '0.82rem', lineHeight: '1.5', marginBottom: '1rem' }}>
                      {lang === 'fr' ? (activeCampaign?.description_fr || '') : (activeCampaign?.description_wo || '')}
                    </p>
                    {/* Goal Progress bar */}
                    <div style={{ marginBottom: '1rem' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', fontWeight: 'bold', marginBottom: '0.25rem' }}>
                        <span>{lang === 'fr' ? 'Fonds régional' : 'Fonds de solidarité'}</span>
                        <span>
                          {Math.min(100, Math.round(((activeCampaign?.collected_amount || 0) / (activeCampaign?.target_amount || 1)) * 100))}% ({(activeCampaign?.collected_amount || 0).toLocaleString('fr-FR')} / {(activeCampaign?.target_amount || 1).toLocaleString('fr-FR')} FCFA)
                        </span>
                      </div>
                      <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, ((activeCampaign?.collected_amount || 0) / (activeCampaign?.target_amount || 1)) * 100)}%`, height: '100%', backgroundColor: 'var(--secondary)' }}></div>
                      </div>
                    </div>
                  </div>
                  <button 
                    className="btn btn-secondary btn-sm" 
                    style={{ width: '100%', borderRadius: '8px' }} 
                    onClick={() => {
                      if (setViewTab) {
                        setViewTab('services', 'donate');
                      } else {
                        setView('services');
                      }
                    }}
                  >
                    <ProIcon name="heart" color="#ffffff" size={15} /> {lang === 'fr' ? 'Faire un don maintenant' : 'Mayé tey'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ======================= PORTAL MODE AGENT ======================= */}
      {portalMode === 'agent' && (
        <div className="fade-in-up">
          {/* Main KPI Stats Row */}
          <div className="grid grid-4" style={{ marginBottom: '2rem' }}>
            {/* Card 1 */}
            <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
              <div className="stat-label">{t.stat1Title}</div>
              <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0' }}>
                {statsLoading ? '...' : (stats.activeBeneficiariesCount ? stats.activeBeneficiariesCount.toLocaleString('fr-FR') : '--')}
              </div>
              <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
                ▲ +1.2% {lang === 'fr' ? 'ce mois' : 'weer bi'}
              </span>
              <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
                <div style={{ width: '85%', height: '100%', backgroundColor: 'var(--primary)' }}></div>
              </div>
            </div>

            {/* Card 2 */}
            <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
              <div className="stat-label">{t.stat2Title}</div>
              <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0' }}>
                {statsLoading ? '...' : (stats.structuresCount || stats.mutuellesCount || '--')}
              </div>
              <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
                <ProIcon name="check" color="#059669" /> 97% {lang === 'fr' ? 'de couverture' : 'couverture'}
              </span>
              <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
                <div style={{ width: '97%', height: '100%', backgroundColor: 'var(--success)' }}></div>
              </div>
            </div>

            {/* Card 3 */}
            <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
              <div className="stat-label">{t.stat3Title}</div>
              <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0' }}>
                {statsLoading ? '...' : (stats.cotisationsSum !== undefined ? `${stats.cotisationsSum.toLocaleString('fr-FR')} FCFA` : '0 FCFA')}
              </div>
              <span className="badge badge-info" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem', color: 'var(--secondary)', backgroundColor: 'rgba(255, 127, 17, 0.12)' }}>
                <ProIcon name="credit-card" /> Wave & OM
              </span>
              <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
                <div style={{ width: '74%', height: '100%', backgroundColor: 'var(--secondary)' }}></div>
              </div>
            </div>

            {/* Card 4 */}
            <div className="card text-left" style={{ padding: '1.5rem', position: 'relative', overflow: 'hidden' }}>
              <div className="stat-label">{t.stat4Title}</div>
              <div className="stat-number" style={{ color: 'var(--text-main)', margin: '0.5rem 0' }}>
                {statsLoading ? '...' : (stats.mutuellesCount || '--')}
              </div>
              <span className="badge badge-success" style={{ padding: '0.15rem 0.5rem', fontSize: '0.7rem' }}>
                ▲ +5 {lang === 'fr' ? 'nouvelles' : 'bees'}
              </span>
              <div style={{ height: '3px', backgroundColor: 'var(--border-color)', borderRadius: '2px', overflow: 'hidden', marginTop: '0.75rem' }}>
                <div style={{ width: '90%', height: '100%', backgroundColor: 'var(--warning)' }}></div>
              </div>
            </div>
          </div>

          {/* Grid Dashboard Widgets */}
          <div className="grid grid-2">
            {/* Left Widget Column */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              {/* Card: Coverage Type */}
              <div className="card" style={{ flex: 1, textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                  <h3 style={{ fontSize: '1.1rem' }}>{t.card1Title}</h3>
                  <div style={{ display: 'flex', gap: '0.5rem' }}>
                    <span className="badge" style={{ backgroundColor: 'var(--bg-card-subtle)', color: 'var(--text-sub)' }}>{t.showMonth}</span>
                    <button className="btn-text" style={{ fontSize: '0.8rem', padding: '0 0.5rem', cursor: 'pointer', background: 'transparent', border: 'none', color: 'var(--primary)' }} onClick={() => window.print()}>{t.printBtn}</button>
                  </div>
                </div>

                {/* Coverage bars list */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                      <span>Mutuelles communautaires</span>
                      <strong>{stats.coverageDetails?.communautaires?.count ? stats.coverageDetails.communautaires.count.toLocaleString('fr-FR') : '1 720 480'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.communautaires?.pct || '49.9'}%)</span></strong>
                    </div>
                    <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{ width: `${stats.coverageDetails?.communautaires?.pct || '49.9'}%`, height: '100%', background: 'linear-gradient(90deg, var(--primary) 0%, var(--primary-hover) 100%)' }}></div>
                    </div>
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                      <span>IPM-tiers (entreprises)</span>
                      <strong>{stats.coverageDetails?.ipm?.count ? stats.coverageDetails.ipm.count.toLocaleString('fr-FR') : '650 290'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.ipm?.pct || '18.8'}%)</span></strong>
                    </div>
                    <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{ width: `${stats.coverageDetails?.ipm?.pct || '18.8'}%`, height: '100%', background: 'linear-gradient(90deg, var(--success) 0%, var(--success-dark) 100%)' }}></div>
                    </div>
                  </div>

                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '0.4rem' }}>
                      <span>Reste des mutuelles (scolaires, etc.)</span>
                      <strong>{stats.coverageDetails?.reste?.count ? stats.coverageDetails.reste.count.toLocaleString('fr-FR') : '432 180'} <span style={{ color: 'var(--text-muted)' }}>({stats.coverageDetails?.reste?.pct || '12.5'}%)</span></strong>
                    </div>
                    <div style={{ height: '6px', backgroundColor: 'var(--border-color)', borderRadius: '3px', overflow: 'hidden' }}>
                      <div style={{ width: `${stats.coverageDetails?.reste?.pct || '12.5'}%`, height: '100%', background: 'linear-gradient(90deg, var(--secondary) 0%, #d85c00 100%)' }}></div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Card: Recent Activity */}
              <div className="card" style={{ textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                  <h3 style={{ fontSize: '1.1rem' }}>{t.card2Title}</h3>
                  <button className="btn-text" style={{ fontSize: '0.8rem', padding: '0', cursor: 'pointer', background: 'transparent', border: 'none', color: 'var(--primary)' }} onClick={() => setView('services')}>{t.viewAll} →</button>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {recentActivities.map(act => (
                    <div key={act.id} style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '0.85rem 1rem',
                      backgroundColor: 'var(--bg-card-subtle)',
                      border: '1px solid var(--border-color)',
                      borderRadius: '10px'
                    }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <div style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '50%',
                          backgroundColor: act.type === 'join' ? 'rgba(59,130,246,0.1)' : act.type === 'payment' ? 'rgba(16,185,129,0.1)' : 'rgba(255,127,17,0.1)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '1rem'
                        }}>
                          {act.type === 'join' ? '👤' : act.type === 'payment' ? <ProIcon name="wallet" /> : <ProIcon name="heart" color="#dc2626" />}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          <span style={{ fontSize: '0.85rem', fontWeight: '600' }}>{act.text}</span>
                          <span style={{ fontSize: '0.75rem', color: 'var(--text-sub)' }}>{act.detail}</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                        <span className="badge" style={{
                          fontSize: '0.65rem',
                          padding: '0.1rem 0.4rem',
                          backgroundColor: 'rgba(0,0,0,0.03)',
                          color: 'var(--text-muted)'
                        }}>{act.source}</span>
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', marginTop: '0.2rem' }}>{act.time}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Widget Column - Senegal Map Coverage */}
            <div className="card" style={{ display: 'flex', flexDirection: 'column', textAlign: 'left' }}>
              <h3 style={{ fontSize: '1.1rem', marginBottom: '1rem' }}>{t.card3Title}</h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-sub)', marginBottom: '1.5rem' }}>
                Visualisation de la couverture maladie universelle par région sanitaire (points chauds).
              </p>

              {/* SVG Map of Senegal - Stylized Vector Layout */}
              <div style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'var(--bg-card-subtle)',
                border: '1px solid var(--border-color)',
                borderRadius: '12px',
                padding: '1rem',
                position: 'relative',
                minHeight: '280px'
              }}>
                <svg viewBox="0 0 500 350" style={{ width: '100%', height: '100%', maxHeight: '300px' }}>
                  {/* Stylized background paths representing Senegal outline map */}
                  <path d="M 50,150 L 150,100 L 250,120 L 350,160 L 450,140 L 480,240 L 380,320 L 280,260 L 230,300 L 150,220 L 70,260 Z" fill="none" stroke="rgba(15, 23, 42, 0.06)" strokeWidth="3" />
                  <path d="M 50,150 L 150,100 L 250,120 L 350,160 L 450,140 L 480,240 L 380,320 L 280,260 L 230,300 L 150,220 L 70,260 Z" fill="rgba(10, 88, 202, 0.02)" />
                  
                  {/* Dynamic Regions */}
                  {regionsMapData.map(reg => {
                    const isHovered = hoveredRegion === reg.id;
                    const rBase = reg.couv > 80 ? 6 : reg.couv > 60 ? 4 : 3;
                    const rOuter = reg.couv > 80 ? 18 : reg.couv > 60 ? 12 : 10;
                    
                    return (
                      <g 
                        key={reg.id} 
                        onMouseEnter={() => setHoveredRegion(reg.id)}
                        onMouseLeave={() => setHoveredRegion(null)}
                        onClick={() => setHoveredRegion(hoveredRegion === reg.id ? null : reg.id)}
                        onTouchStart={(e) => {
                          e.preventDefault();
                          setHoveredRegion(hoveredRegion === reg.id ? null : reg.id);
                        }}
                        style={{ cursor: 'pointer', transition: 'all 0.2s ease' }}
                      >
                        <circle 
                          cx={reg.x} 
                          cy={reg.y} 
                          r={isHovered ? rOuter + 4 : rOuter} 
                          fill={reg.color} 
                          opacity="0.15" 
                          stroke={reg.color} 
                          strokeWidth={isHovered ? "2" : "1"} 
                          style={{ transition: 'all 0.3s ease' }}
                        />
                        <circle 
                          cx={reg.x} 
                          cy={reg.y} 
                          r={isHovered ? rBase + 2 : rBase} 
                          fill={reg.color} 
                          style={{ transition: 'all 0.3s ease' }}
                        />
                        <text 
                          x={reg.x + 12} 
                          y={reg.y - 4} 
                          fill="var(--text-main)" 
                          fontSize={isHovered ? "12" : "9"} 
                          fontWeight={isHovered ? "bold" : "normal"}
                          style={{ transition: 'all 0.2s ease', pointerEvents: 'none' }}
                        >
                          {reg.name}
                        </text>
                        {(isHovered || reg.couv > 80) && (
                          <text 
                            x={reg.x + 12} 
                            y={reg.y + 8} 
                            fill={reg.color} 
                            fontSize={isHovered ? "10" : "8"} 
                            fontWeight="bold"
                            style={{ transition: 'all 0.2s ease', pointerEvents: 'none' }}
                          >
                            {reg.couv}% de couv.
                          </text>
                        )}
                      </g>
                    );
                  })}
                </svg>

                {hoveredRegion && (() => {
                  const reg = regionsMapData.find(r => r.id === hoveredRegion);
                  if (!reg) return null;
                  return (
                    <div style={{
                      position: 'absolute',
                      left: `${(reg.x / 500) * 100}%`,
                      top: `${(reg.y / 350) * 100}%`,
                      transform: 'translate(-50%, -110%)',
                      background: 'var(--bg-card)',
                      border: '2px solid var(--primary)',
                      borderRadius: '12px',
                      padding: '0.75rem 1rem',
                      boxShadow: 'var(--shadow-lg)',
                      zIndex: 10,
                      pointerEvents: 'none',
                      width: '180px',
                      fontSize: '0.8rem',
                      color: 'var(--text-main)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem'
                    }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: '800', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.25rem', marginBottom: '0.25rem' }}>
                        <span style={{ color: 'var(--primary)' }}><ProIcon name="map-pin" /> {reg.name}</span>
                        <span className="badge badge-success" style={{ fontSize: '0.7rem', padding: '0.1rem 0.4rem', backgroundColor: reg.color, color: '#fff' }}>{reg.couv}%</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Assurés' : 'Assuré yi'} :</span>
                        <span style={{ fontWeight: 'bold' }}>{reg.assures}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Mutuelles' : 'Mutuelle'} :</span>
                        <span style={{ fontWeight: 'bold' }}>{reg.mutuelles}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span style={{ color: 'var(--text-sub)' }}>{lang === 'fr' ? 'Structures' : 'Fajukaay'} :</span>
                        <span style={{ fontWeight: 'bold' }}>{reg.structures}</span>
                      </div>
                    </div>
                  );
                })()}

                <div style={{
                  position: 'absolute',
                  bottom: '10px',
                  left: '10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.25rem',
                  backgroundColor: 'var(--bg-card)',
                  padding: '0.4rem 0.6rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  fontSize: '0.65rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--primary)' }}></span>
                    <span>Excellent (&gt;80%)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--success)' }}></span>
                    <span>Bon (60%-80%)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--secondary)' }}></span>
                    <span>Moyen (50%-60%)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: 'var(--danger)' }}></span>
                    <span>Faible (&lt;50%)</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
