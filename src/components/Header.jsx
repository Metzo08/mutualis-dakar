import { cacheSet } from '../utils/offline';
import ProIcon from './ProIcon';

export default function Header({ 
  lang, 
  currentView, 
  setView, 
  setViewTab,
  servicesTab,
  portalMode, 
  setPortalMode, 
  citizenUser, 
  setCitizenUser,
  agentUser,
  setAgentUser,
  partnerUser,
  setPartnerUser,
  sidebarOpen
}) {
  // Translations dictionary for the sidebar navigation
  const dict = {
    fr: {
      tagline: 'Minsanté Sénégal',
      home: 'Tableau de bord',
      homeCitizen: 'Espace citoyen',
      beneficiaries: 'Bénéficiaires',
      map: 'Structures de santé',
      directory: 'Annuaire mutuelles',
      services: 'Adhésions & dons',
      servicesCitizen: 'Mon adhésion',
      depts: 'Unions & stats',
      profileGuest: 'Visiteur',
      profileGuestRole: 'Non connecté',
      profileCitizenRole: 'Assuré CSU',
      profileName: 'Agent CSU',
      profileRole: 'Superviseur régional',
      portalLabel: 'Portail actif',
      portalCitizen: 'Citoyen 🇸🇳',
      portalAgent: 'Agent 💼',
      btnLogout: 'Déconnexion',
      medicaments: 'Médicaments & soins',
      auditLogs: 'Journal d\'audit',
      complaints: 'Réclamations',
      dashboard: 'Tableau de bord CSU',
      claims: 'Prise en charge',
      notifications: 'Notifications',
      myClaims: 'Mes remboursements',
      cotisations: 'Cotisations',
      myCotisations: 'Mes cotisations',
      partner: 'Espace prestataire',
      regionalStats: 'Stats inter-régions',
      loyalty: 'Fidélité',
      payments: 'Paiement',
      profileNavCitizen: 'Mon compte',
      profileNavAgent: 'Mon profil',
      donateMenu: 'Faire un don',
      programmes: 'Programmes CSU'
    },
    wo: {
      tagline: 'Minsanté Sénégal',
      home: 'Tableau de bord',
      homeCitizen: 'Espace citoyen',
      beneficiaries: 'Ñi bokk',
      map: 'Fajukaay yi',
      directory: 'Annuaire mutuelle',
      services: 'Mbindu ak dons',
      servicesCitizen: 'Sa mbindu',
      depts: 'Diiwaan yi',
      profileGuest: 'Gan',
      profileGuestRole: 'Amul compte',
      profileCitizenRole: 'Ki bokk',
      profileName: 'Woyofal csu',
      profileRole: 'Njiit gobal',
      portalLabel: 'Portail',
      portalCitizen: 'Citoyen 🇸🇳',
      portalAgent: 'Agent 💼',
      btnLogout: 'Genn',
      medicaments: 'Garab & fajj',
      auditLogs: 'Registre audit',
      complaints: 'Réclamations',
      dashboard: 'Tableau CSU',
      claims: 'Prise en charge',
      notifications: 'Notifications',
      myClaims: 'Sama remboursement',
      cotisations: 'Cotisation',
      myCotisations: 'Sama cotisation',
      partner: 'Espace prestataire',
      regionalStats: 'Stats région',
      loyalty: 'Fidélité',
      payments: 'Fay',
      profileNavCitizen: 'Sama compte',
      profileNavAgent: 'Sama profil',
      donateMenu: 'Mayé (dons)',
      programmes: 'Përogaraam CSU'
    }
  };

  const t = dict[lang];

  const navigateTo = (viewName, tabName) => {
    setView(viewName);
    if (setViewTab && tabName) {
      setViewTab(viewName, tabName);
    }
  };

  // Déconnexion : révoque le refresh token côté serveur puis purge la session locale
  const handleLogout = () => {
    const refreshToken = localStorage.getItem('cmu-refresh-token');
    // Appel best-effort : on ne bloque pas la déconnexion locale en cas d'échec réseau
    fetch(`${window.API_BASE_URL}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken })
    }).catch(() => {});
    localStorage.removeItem('cmu-token');
    localStorage.removeItem('cmu-refresh-token');
    localStorage.removeItem('cmu-citizen-user');
    localStorage.removeItem('cmu-agent-user');
    localStorage.removeItem('cmu-partner-user');
    localStorage.removeItem('cmu-partner-token');
    localStorage.removeItem('cmu-portal-mode');
    cacheSet('citizenUser', null).catch(() => {});
    setCitizenUser(null);
    setAgentUser(null);
    if (setPartnerUser) setPartnerUser(null);
    setView('home');
  };

  // Determine current profile credentials based on portal mode and login session
  const getProfileInfo = () => {
    if (partnerUser) {
      return {
        name: partnerUser.contactName || partnerUser.structureName || 'Partenaire',
        role: partnerUser.structureName || 'Structure de soins',
        avatar: <ProIcon name="hospital" />
      };
    }
    if (portalMode === 'citizen') {
      if (citizenUser) {
        return {
          name: `${citizenUser.firstName} ${citizenUser.lastName}`,
          role: t.profileCitizenRole,
          avatar: <ProIcon name="user" />
        };
      } else {
        return {
          name: t.profileGuest,
          role: t.profileGuestRole,
          avatar: <ProIcon name="key" />
        };
      }
    } else {
      if (agentUser) {
        return {
          name: `${agentUser.firstName} ${agentUser.lastName}`,
          role: agentUser.role || t.profileRole,
          avatar: <ProIcon name="briefcase" />
        };
      } else {
        return {
          name: 'Agent de santé',
          role: 'Non connecté',
          avatar: <ProIcon name="lock" />
        };
      }
    }
  };

  const profile = getProfileInfo();

  return (
    <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`}>
      {/* 🇸🇳 1. En haut de page : Drapeau du Sénégal & Macaron National */}
      <div className="sidebar-brand-block mb-3 px-2 py-2.5 rounded-3 mx-2" style={{ background: 'rgba(255, 255, 255, 0.05)', border: '1px solid rgba(255, 255, 255, 0.12)' }}>
        <img 
          src="/senegal_flag.png" 
          alt="Drapeau du Sénégal" 
          style={{ width: '42px', height: '28px', objectFit: 'cover', borderRadius: '4px', border: '1.5px solid #d97706', boxShadow: '0 2px 5px rgba(0,0,0,0.25)', marginBottom: '0.35rem' }} 
        />
        <span className="fw-bold text-white d-block" style={{ fontSize: '0.74rem', letterSpacing: '0.5px', lineHeight: '1.2' }}>
          République du Sénégal
        </span>
        <small className="text-success fw-semibold d-block" style={{ fontSize: '0.62rem', marginTop: '0.15rem' }}>
          Un peuple - un but - une foi
        </small>
      </div>

      {/* 🌐 2. Sphère 3D Rotative SenMutuelles (Mutualité, Santé, Famille, Couverture) + UNAMUSC */}
      <div className="sidebar-brand-block mb-3 text-center" style={{ cursor: 'pointer', padding: '0 0.5rem' }} onClick={() => setView('home')}>
        <style>{`
          @keyframes senSphereRotate {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
          @keyframes senSphereFloat {
            0%, 100% { transform: translateY(0px) scale(1); }
            50% { transform: translateY(-3px) scale(1.03); }
          }
          .sen-sphere-orbit {
            position: relative;
            width: 84px;
            height: 84px;
            margin: 0 auto 0.5rem auto;
            border-radius: 50%;
            display: flex;
            align-items: center;
            justify-content: center;
            background: radial-gradient(circle at 32% 30%, rgba(255,255,255,0.98) 0%, rgba(240,253,244,0.92) 60%, rgba(16,185,129,0.22) 100%);
            box-shadow: 0 8px 24px rgba(5, 150, 105, 0.32), inset -6px -6px 14px rgba(15, 23, 42, 0.18), inset 4px 4px 10px rgba(255, 255, 255, 0.85);
            animation: senSphereFloat 4.5s ease-in-out infinite;
            overflow: hidden;
          }
          .sen-sphere-img {
            width: 96%;
            height: 96%;
            object-fit: cover;
            border-radius: 50%;
            animation: senSphereRotate 22s linear infinite;
            filter: contrast(1.04) saturate(1.08);
          }
          .sen-sphere-gloss {
            position: absolute;
            inset: 0;
            border-radius: 50%;
            background: radial-gradient(circle at 30% 25%, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0) 48%, rgba(15,23,42,0.22) 100%);
            pointer-events: none;
          }
        `}</style>
        <div className="sen-sphere-orbit" title="SenMutuelles — Mutuelle · Santé · Famille · Couverture · Solidarité">
          <img
            src="/senmutuelles-sphere.png"
            alt="Sphère SenMutuelles — Mutuelle, Santé, Famille, Couverture"
            className="sen-sphere-img"
            onError={(e) => { e.target.onerror = null; e.target.src = '/unamusc_logo.png'; }}
          />
          <div className="sen-sphere-gloss" />
        </div>
        <span className="fw-bold text-success d-block" style={{ fontSize: '0.92rem', letterSpacing: '0.4px', lineHeight: '1.2' }}>
          SenMutuelles
        </span>
        <small className="text-white-50 d-block" style={{ fontSize: '0.64rem', marginTop: '0.15rem', lineHeight: 1.3 }}>
          UNAMUSC Sénégal · Mutualité &amp; Solidarité
        </small>
      </div>

      {/* 💳 3. Logo Programme National de la Couverture Sanitaire */}
      <div className="sidebar-brand-block mb-3">
        <img src="/sencsu_logo.png" alt="Programme National de la Couverture Sanitaire du Sénégal" style={{ height: '32px', objectFit: 'contain' }} />
      </div>

      {/* Sidebar Profile Card */}
      <div className="sidebar-profile" onClick={() => (citizenUser || agentUser) && setView('profile')} style={{ cursor: (citizenUser || agentUser) ? 'pointer' : 'default', marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '0.75rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div className="sidebar-logo-icon" style={{ 
            background: 'linear-gradient(135deg, #3b82f6 0%, #1e40af 100%)',
            width: '40px',
            height: '40px',
            fontSize: '1rem',
            borderRadius: '50%',
            flexShrink: 0
          }}>
            {profile.avatar}
          </div>
          <div className="sidebar-profile-info" style={{ overflow: 'hidden' }}>
            <span className="sidebar-profile-name" style={{ fontWeight: '700', fontSize: '0.85rem' }}>{profile.name}</span>
            <span className="sidebar-profile-role" style={{ fontSize: '0.7rem', color: 'var(--text-sub)' }}>{profile.role}</span>
          </div>
        </div>
        
        {portalMode === 'citizen' && citizenUser && (
          <button 
            className="btn btn-outline btn-sm" 
            onClick={() => handleLogout() }
            style={{ width: '100%', padding: '0.25rem 0.5rem', fontSize: '0.7rem', borderRadius: '6px' }}
          >
            {t.btnLogout}
          </button>
        )}

        {portalMode === 'agent' && agentUser && (
          <button 
            className="btn btn-outline btn-sm" 
            onClick={() => handleLogout() }
            style={{ width: '100%', padding: '0.25rem 0.5rem', fontSize: '0.7rem', borderRadius: '6px' }}
          >
            {t.btnLogout}
          </button>
        )}

        {partnerUser && (
          <button 
            className="btn btn-outline btn-sm" 
            onClick={() => handleLogout() }
            style={{ width: '100%', padding: '0.25rem 0.5rem', fontSize: '0.7rem', borderRadius: '6px' }}
          >
            {t.btnLogout}
          </button>
        )}
      </div>

      {/* Sidebar Navigation Links (Filtered by Portal Mode) */}
      <nav className="sidebar-nav">
        {/* Home option */}
        <button 
          className={`nav-item ${currentView === 'home' ? 'active' : ''}`}
          onClick={() => navigateTo('home')}
        >
          <span className="nav-icon"><ProIcon name="bar-chart" /></span>
          {portalMode === 'citizen' ? t.homeCitizen : t.home}
        </button>

        {/* Programmes CSU (Public) */}
        <button 
          className={`nav-item ${currentView === 'programmes' ? 'active' : ''}`}
          onClick={() => navigateTo('programmes')}
        >
          <span className="nav-icon"><ProIcon name="shield-check" /></span>
          {t.programmes}
        </button>

        {/* Bons de commande & Lettres de garantie (Vue unique combinée) */}
        <button 
          className={`nav-item ${currentView === 'guarantees' || currentView === 'purchase-orders' ? 'active' : ''}`}
          onClick={() => navigateTo('guarantees')}
        >
          <span className="nav-icon"><ProIcon name="scroll-text" /></span>
          {lang === 'fr' ? 'Lettres de garantie (Hôpital 80%)' : 'Bataaxalu garansi (Hôpital)'}
        </button>

        <button
          className={`nav-item ${currentView === 'purchase-orders' ? 'active' : ''}`}
          onClick={() => navigateTo('purchase-orders')}
        >
          <span className="nav-icon"><ProIcon name="pill" /></span>
          {lang === 'fr' ? 'Bons de commande (Pharmacie 50%)' : 'Bonu garab (Pharmacie)'}
        </button>

        {/* Télémédecine WebRTC */}
        <button 
          className={`nav-item ${currentView === 'telemedicine' ? 'active' : ''}`}
          onClick={() => navigateTo('telemedicine')}
        >
          <span className="nav-icon"><ProIcon name="video" /></span>
          {lang === 'fr' ? 'Télémédecine' : 'Téléconsultation'}
        </button>

        {/* Dossier Médical & Antécédents */}
        <button 
          className={`nav-item ${currentView === 'medical-profile' ? 'active' : ''}`}
          onClick={() => navigateTo('medical-profile')}
        >
          <span className="nav-icon"><ProIcon name="stethoscope" /></span>
          {lang === 'fr' ? 'Dossier & radios' : 'Tére fajj'}
        </button>

        {/* Pôle Spécialités Médicales & Pathologies */}
        <button 
          className={`nav-item ${currentView === 'maternity' ? 'active' : ''}`}
          onClick={() => navigateTo('maternity')}
        >
          <span className="nav-icon"><ProIcon name="stethoscope" /></span>
          {lang === 'fr' ? 'Spécialités & pathologies' : 'Fajj ak wérug yaram'}
        </button>

        {/* Parrainage solidaire (Public Dedicated Page) */}
        <button 
          className={`nav-item ${currentView === 'parrainage-solidaire' ? 'active' : ''}`}
          onClick={() => navigateTo('parrainage-solidaire')}
        >
          <span className="nav-icon"><ProIcon name="handshake" /></span>
          {lang === 'fr' ? 'Parrainage solidaire' : 'Dimbalé (parrainage)'}
        </button>

        {/* Galerie CSU (Public) */}
        <button 
          className={`nav-item ${currentView === 'galerie' ? 'active' : ''}`}
          onClick={() => navigateTo('galerie')}
        >
          <span className="nav-icon"><ProIcon name="image" /></span>
          {lang === 'fr' ? 'Galerie CSU' : 'Natalu CSU'}
        </button>

        {/* Infos Sénégal (Public) */}
        <button 
          className={`nav-item ${currentView === 'infos-csu' ? 'active' : ''}`}
          onClick={() => navigateTo('infos-csu')}
        >
          <span className="nav-icon"><ProIcon name="info" color="#0284c7" /></span>
          {lang === 'fr' ? 'Infos Sénégal' : 'Xibaari Sénégal'}
        </button>

        {/* Blog experts (Public) */}
        <button 
          className={`nav-item ${currentView === 'blog-experts' ? 'active' : ''}`}
          onClick={() => navigateTo('blog-experts')}
        >
          <span className="nav-icon"><ProIcon name="pen-tool" /></span>
          {lang === 'fr' ? 'Espace blog & paroles d\'experts' : 'Waxu docteur'}
        </button>

        {/* Espace partenariat (Public) */}
        <button 
          className={`nav-item ${currentView === 'partnership' ? 'active' : ''}`}
          onClick={() => navigateTo('partnership')}
        >
          <span className="nav-icon"><ProIcon name="handshake" /></span>
          {lang === 'fr' ? 'Espace partenariat' : 'Pekou partenariat'}
        </button>

        {/* Espace RSE (Public) */}
        <button 
          className={`nav-item ${currentView === 'rse' ? 'active' : ''}`}
          onClick={() => navigateTo('rse')}
        >
          <span className="nav-icon"><ProIcon name="building2" /></span>
          {lang === 'fr' ? 'Espace RSE' : 'Espace RSE'}
        </button>

        {/* Mon compte / Connexion (Always visible) */}
        <button 
          className={`nav-item ${currentView === 'profile' || currentView === 'login' ? 'active' : ''}`}
          onClick={() => {
            if (citizenUser || agentUser) {
              navigateTo('profile');
            } else {
              navigateTo('login');
            }
          }}
        >
          <span className="nav-icon"><ProIcon name="user" /></span>
          {citizenUser || agentUser 
            ? (portalMode === 'citizen' ? t.profileNavCitizen : t.profileNavAgent) 
            : (lang === 'fr' ? 'Mon compte' : 'Sama compte')}
        </button>

        {/* Option 2: Beneficiaries list (Agent mode only) */}
        {portalMode === 'agent' && agentUser && (
          <button 
            className={`nav-item ${currentView === 'beneficiaries' ? 'active' : ''}`}
            onClick={() => navigateTo('beneficiaries')}
          >
            <span className="nav-icon"><ProIcon name="users" /></span>
            {t.beneficiaries}
          </button>
        )}

        {/* Option 3: Registration / cotisations (Citizen / Agent specific text) */}
        <button 
          className={`nav-item ${currentView === 'services' && servicesTab !== 'donate' ? 'active' : ''}`}
          onClick={() => navigateTo('services', 'register')}
        >
          <span className="nav-icon"><ProIcon name="credit-card" /></span>
          {portalMode === 'citizen' ? t.servicesCitizen : t.services}
        </button>

        {/* Dedicated: Faire un don (Public) */}
        <button 
          className={`nav-item ${currentView === 'services' && servicesTab === 'donate' ? 'active' : ''}`}
          onClick={() => navigateTo('services', 'donate')}
        >
          <span className="nav-icon"><ProIcon name="heart" color="#dc2626" /></span>
          {t.donateMenu}
        </button>

        {/* Option 4: Medicaments Directory (Public) */}
        <button 
          className={`nav-item ${currentView === 'medicaments' ? 'active' : ''}`}
          onClick={() => navigateTo('medicaments')}
        >
          <span className="nav-icon"><ProIcon name="pill" /></span>
          {t.medicaments}
        </button>

        {/* Option 5: Complaints (Citizen if logged in, or Agent) */}
        {(portalMode === 'agent' || citizenUser) && (
          <button 
            className={`nav-item ${currentView === 'complaints' ? 'active' : ''}`}
            onClick={() => navigateTo('complaints')}
          >
            <span className="nav-icon">📣</span>
            {t.complaints}
          </button>
        )}

        {/* Option 6: Structures de sante map */}
        <button 
          className={`nav-item ${currentView === 'map' ? 'active' : ''}`}
          onClick={() => navigateTo('map')}
        >
          <span className="nav-icon"><ProIcon name="hospital" /></span>
          {t.map}
        </button>

        {/* Option 7: Directory list */}
        <button 
          className={`nav-item ${currentView === 'directory' ? 'active' : ''}`}
          onClick={() => navigateTo('directory')}
        >
          <span className="nav-icon"><ProIcon name="folder" /></span>
          {t.directory}
        </button>

        {/* Option 8: Departmental stats (Agent & Citizen modes) */}
        {(((portalMode === 'agent' || portalMode === 'superadmin') && agentUser) || (portalMode === 'citizen' && citizenUser)) && (
          <button 
            className={`nav-item ${currentView === 'depts' ? 'active' : ''}`}
            onClick={() => navigateTo('depts')}
          >
            <span className="nav-icon"><ProIcon name="map-pin" /></span>
            {t.depts}
          </button>
        )}

        {/* Option 9: Journal d'Audit & Studio Cartes (Super Admin only) */}
        {/* Les DEUX modes sont acceptés : la connexion (Login ACC-11) installe
            portalMode='superadmin', tandis que le changement de profil (Profile
            « Tester ce profil ») installe portalMode='agent'. N'accepter qu'un
            seul des deux forçait le Super Admin à passer par Profil puis
            « Tester ce profil » pour voir le Studio Cartes apparaître. */}
        {agentUser && /^super\s*admin$/i.test(String(agentUser.role || '')) && (portalMode === 'agent' || portalMode === 'superadmin') && (
          <>
            <button 
              className={`nav-item ${currentView === 'audit-logs' ? 'active' : ''}`}
              onClick={() => setView('audit-logs')}
            >
              <span className="nav-icon"><ProIcon name="lock" /></span>
              {t.auditLogs}
            </button>

            <button 
              className={`nav-item ${currentView === 'card-studio' ? 'active' : ''}`}
              onClick={() => setView('card-studio')}
            >
              <span className="nav-icon"><ProIcon name="id-card" /></span>
              {lang === 'fr' ? 'Studio cartes' : 'Kartu CSU'}
            </button>
          </>
        )}

        {/* Option 10: Tableau de bord CSU (Agent MSD & Super Admin) */}
        {(portalMode === 'agent' || portalMode === 'superadmin') && agentUser && (
          <button
            className={`nav-item ${currentView === 'dashboard' ? 'active' : ''}`}
            onClick={() => setView('dashboard')}
          >
            <span className="nav-icon"><ProIcon name="bar-chart" /></span>
            {t.dashboard}
          </button>
        )}

        {/* Option 10bis: Gestion des comptes, cartes & codes d'accès assurés (Agent MSD & Super Admin) */}
        {(portalMode === 'agent' || portalMode === 'superadmin') && agentUser && (
          <button
            className={`nav-item ${currentView === 'accounts-cards' ? 'active' : ''}`}
            onClick={() => navigateTo('accounts-cards')}
          >
            <span className="nav-icon"><ProIcon name="key" /></span>
            {lang === 'fr' ? "Comptes, cartes & codes d'accès" : 'Kompte ak koodu assuré'}
          </button>
        )}

        {/* Modules 2 & 4 : importation contrôlée, sécurité, rapports Excel (Agent MSD & Super Admin) */}
        {(portalMode === 'agent' || portalMode === 'superadmin') && agentUser && (
          <>
            <button
              className={`nav-item ${currentView === 'import-control' ? 'active' : ''}`}
              onClick={() => setView('import-control')}
            >
              <span className="nav-icon"><ProIcon name="download" /></span>
              {lang === 'fr' ? 'Importation contrôlée' : 'Yóbbu kontrolé'}
            </button>
            <button
              className={`nav-item ${currentView === 'security-center' ? 'active' : ''}`}
              onClick={() => setView('security-center')}
            >
              <span className="nav-icon"><ProIcon name="shield-check" /></span>
              {lang === 'fr' ? 'Sécurité & surveillance' : 'Kaaraange'}
            </button>
            <button
              className={`nav-item ${currentView === 'excel-reports' ? 'active' : ''}`}
              onClick={() => setView('excel-reports')}
            >
              <span className="nav-icon"><ProIcon name="bar-chart" /></span>
              {lang === 'fr' ? 'Rapports Excel' : 'Rapport Excel'}
            </button>
          </>
        )}

        {/* Option 11: Prise en charge (Agent & Citizen modes) */}
        {((portalMode === 'agent' || portalMode === 'superadmin') ? agentUser : citizenUser) && (
          <button
            className={`nav-item ${currentView === 'claims' ? 'active' : ''}`}
            onClick={() => setView('claims')}
          >
            <span className="nav-icon"><ProIcon name="pill" /></span>
            {portalMode === 'agent' ? t.claims : t.myClaims}
          </button>
        )}

        {/* Option 12: Notifications (Agent MSD & Super Admin) */}
        {(portalMode === 'agent' || portalMode === 'superadmin') && agentUser && (
          <button
            className={`nav-item ${currentView === 'notifications' ? 'active' : ''}`}
            onClick={() => setView('notifications')}
          >
            <span className="nav-icon"><ProIcon name="bell" /></span>
            {t.notifications}
          </button>
        )}

        {/* Option 13: Cotisations (Agent & Citizen modes) */}
        {(portalMode === 'agent' ? agentUser : citizenUser) && (
          <button
            className={`nav-item ${currentView === 'cotisations' ? 'active' : ''}`}
            onClick={() => setView('cotisations')}
          >
            <span className="nav-icon"><ProIcon name="wallet" /></span>
            {portalMode === 'agent' ? t.cotisations : t.myCotisations}
          </button>
        )}

        {/* Option 14: Stats inter-régions (Super Admin only) */}
        {(portalMode === 'agent' || portalMode === 'superadmin') && agentUser && /^super\s*admin$/i.test(String(agentUser.role || '')) && (
          <button
            className={`nav-item ${currentView === 'regional-stats' ? 'active' : ''}`}
            onClick={() => setView('regional-stats')}
          >
            <span className="nav-icon"><ProIcon name="map" /></span>
            {t.regionalStats}
          </button>
        )}

        {/* Option 15: Espace partenaire (accessible aux agents/partenaires, et visiteurs non connectés) */}
        {(portalMode !== 'citizen' || !citizenUser) && (
          <button
            className={`nav-item ${currentView === 'partner' ? 'active' : ''}`}
            onClick={() => setView('partner')}
          >
            <span className="nav-icon"><ProIcon name="hospital" /></span>
            {t.partner}
          </button>
        )}

        {/* Option 16: Paiement en ligne (citoyen connecté) */}
        {citizenUser && (
          <button
            className={`nav-item ${currentView === 'payments' ? 'active' : ''}`}
            onClick={() => setView('payments')}
          >
            <span className="nav-icon"><ProIcon name="credit-card" /></span>
            {t.payments}
          </button>
        )}

        {/* Option 17: Programme fidélité (citoyen connecté) */}
        {citizenUser && (
          <button
            className={`nav-item ${currentView === 'loyalty' ? 'active' : ''}`}
            onClick={() => setView('loyalty')}
          >
            <span className="nav-icon"><ProIcon name="star" color="#f59e0b" /></span>
            {t.loyalty}
          </button>
        )}
        {/* Option 18: Super Admin Governance View — réservée au Super Admin AUTHENTIFIÉ */}
        {agentUser && /^super\s*admin$/i.test(String(agentUser.role || '')) && (
          <button
            className={`nav-item ${currentView === 'superadmin-governance' ? 'active' : ''}`}
            onClick={() => setView('superadmin-governance')}
            style={{ borderLeft: '3px solid #818cf8' }}
          >
            <span className="nav-icon"><ProIcon name="crown" /></span>
            {lang === 'fr' ? 'Gouvernance super admin' : 'Njiit bu rëy super admin'}
          </button>
        )}
      </nav>

    </aside>
  );
}
