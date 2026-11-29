import { useState, useEffect } from "react";
import { apiFetch } from '../utils/api';
import ProIcon from '../components/ProIcon';
import MsdAccountsAndDoctorsPanel from '../components/MsdAccountsAndDoctorsPanel';

// ═══════════════════════════════════════════════════════════════════════════
// MAINTENANCE PANEL — activer/désactiver le mode global.
//
// Une double confirmation est obligatoire à l'activation : un clic mal placé
// fermerait la plateforme à 463 bénéficiaires en plein jour. La désactivation
// est simple — la reprise du service ne doit JAMAIS être retardée par une
// cérémonie.
// ═══════════════════════════════════════════════════════════════════════════
function MaintenancePanel() {
  const [state, setState] = useState({ enabled: false, message: null });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draftMessage, setDraftMessage] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const res = await apiFetch('/api/admin/maintenance');
      if (res.ok) {
        const data = await res.json();
        setState({ enabled: Boolean(data.enabled), message: data.message || null });
        if (data.message) setDraftMessage(data.message);
      } else {
        setError(`Lecture de l'état impossible (HTTP ${res.status}).`);
      }
      // eslint-disable-next-line no-unused-vars -- Panneau de maintenance : le message affiché est déjà celui de `error`, la cause technique n'est pas exposée.
    } catch (e) {
      setError('Serveur injoignable.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await apiFetch('/api/admin/maintenance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !state.enabled, message: draftMessage || null })
      });
      if (res.ok) {
        const data = await res.json();
        setState({ enabled: Boolean(data.enabled), message: data.message || null });
        setConfirming(false);
      } else {
        setError(`Action refusée (HTTP ${res.status}).`);
      }
      // eslint-disable-next-line no-unused-vars -- Bascule du mode maintenance : seule la conséquence pour l'utilisateur est affichée, pas la cause technique.
    } catch (e) {
      setError('Serveur injoignable — l\'état n\'a pas changé.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <div className="card" style={{ padding: '2rem', borderRadius: '16px', textAlign: 'center', color: 'var(--text-sub)' }}>Chargement de l'état…</div>;

  return (
    <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px', borderLeft: state.enabled ? '6px solid #ef4444' : '6px solid #10b981' }}>
      <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: state.enabled ? '#dc2626' : '#059669', marginBottom: '0.4rem' }}>
        {state.enabled ? 'Plateforme en maintenance' : 'Plateforme opérationnelle'}
      </h3>
      <p style={{ fontSize: '0.88rem', color: 'var(--text-sub)', marginBottom: '1.5rem', lineHeight: 1.6 }}>
        le mode maintenance ferme l'accès à tous les utilisateurs sauf vous. Les sondes de santé
        restent actives (Le répartiteur ne retire pas les instances) et le samu 1515 Est affiché
        aux visiteurs en cas d'urgence médicale.
      </p>

      {error && (
        <div className="alert alert-warning" style={{ borderRadius: '12px', padding: '0.85rem 1rem', marginBottom: '1.25rem', fontSize: '0.86rem' }}>
          <ProIcon name="alert-triangle" color="#d97706" /> {error}
        </div>
      )}

      <div style={{ marginBottom: '1.25rem' }}>
        <label style={{ display: 'block', fontSize: '0.84rem', fontWeight: '700', color: 'var(--text-main)', marginBottom: '0.45rem' }}>
          Message affiché aux utilisateurs (optionnel) :
        </label>
        <textarea
          value={draftMessage}
          onChange={(e) => setDraftMessage(e.target.value)}
          placeholder="Ex : mise à jour du registre en cours — Retour du service vers 14 h 30."
          rows={2}
          maxLength={500}
          style={{
            width: '100%', borderRadius: '12px', border: '1px solid var(--border-color)',
            padding: '0.8rem 1rem', fontSize: '0.9rem', background: 'var(--bg-card-subtle)',
            color: 'var(--text-main)', resize: 'vertical'
          }}
        />
        <small style={{ color: 'var(--text-sub)', fontSize: '0.75rem' }}>
          {draftMessage.length}/500 caractères
        </small>
      </div>

      {!state.enabled && confirming && (
        <div style={{
          background: 'rgba(239, 68, 68, 0.08)', border: '2px solid #ef4444', borderRadius: '14px',
          padding: '1.1rem', marginBottom: '1.25rem'
        }}>
          <strong style={{ display: 'block', color: '#dc2626', fontSize: '0.92rem', marginBottom: '0.4rem' }}>
            <ProIcon name="alert-triangle" color="#d97706" /> Confirmer la fermeture de la plateforme
          </strong>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', margin: '0 0 0.85rem', lineHeight: 1.55 }}>
            Tous les utilisateurs non-admin verront l'écran de maintenance. Cliquez à nouveau pour confirmer.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={toggle}
            style={{
              background: '#dc2626', color: '#fff', border: 'none', borderRadius: '10px',
              padding: '0.65rem 1.4rem', fontWeight: '800', fontSize: '0.88rem', cursor: 'pointer'
            }}
          >
            {busy ? 'Application…' : 'Oui, fermer la plateforme'}
          </button>
        </div>
      )}

      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (state.enabled) {
            toggle(); // désactivation : pas de cérémonie, le service doit revenir vite
          } else {
            setConfirming(true); // activation : confirmation obligatoire
          }
        }}
        style={{
          background: state.enabled ? '#059669' : '#dc2626', color: '#ffffff', border: 'none',
          borderRadius: '14px', padding: '0.85rem 1.8rem', fontWeight: '800', fontSize: '0.92rem',
          cursor: busy ? 'wait' : 'pointer', boxShadow: '0 4px 14px rgba(0,0,0,0.12)'
        }}
      >
        {busy ? '…' : (state.enabled ? 'Réactiver la plateforme' : (confirming ? 'Annuler' : 'Activer le mode maintenance'))}
      </button>

      {confirming && (
        <button
          type="button"
          onClick={() => setConfirming(false)}
          style={{
            background: 'transparent', color: 'var(--text-sub)', border: '1px solid var(--border-color)',
            borderRadius: '14px', padding: '0.85rem 1.4rem', fontWeight: '700', fontSize: '0.9rem',
            cursor: 'pointer', marginLeft: '0.75rem'
          }}
        >
          Annuler
        </button>
      )}
    </div>
  );
}

export default function SuperAdminGovernance({ setView, agentUser: propAgentUser }) {
  const agentUser = propAgentUser || (() => {
    try {
      return JSON.parse(localStorage.getItem('cmu-agent-user') || 'null');
    } catch {
      return null;
    }
  })();
  const [activeTab, setActiveTab] = useState('stats'); // 'stats', 'users', 'requests', 'communications', 'pages'
  const [searchTerm, setSearchTerm] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [toastMessage, setToastMessage] = useState('');

  // Sample data initialized from localStorage or defaults
  const [usersList, setUsersList] = useState([]);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [complaintsList, setComplaintsList] = useState([]);
  const [selectedUserEdit, setSelectedUserEdit] = useState(null);
  const [editRoleForm, setEditRoleForm] = useState({ role: '', status: 'active', note: '' });

  // Formulaire de création universelle de compte par le Super Admin
  const [dashboardStats, setDashboardStats] = useState(null);
  const [statsLoading, setStatsLoading] = useState(true);
  const [statsError, setStatsError] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    firstName: '',
    lastName: '',
    email: '',
    password: '',
    phone: '',
    roleCode: 'ACC-01',
    udmsName: 'UDMS Dakar Plateau',
    mutuelleName: 'Mutuelle de la Médina'
  });

  const triggerToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3500);
  };

  /**
   * Unifie les deux formes de réponse du dashboard en un contrat unique :
   *   { beneficiaries: {total, active, pending}, mutuelles, cotisationsAmount,
   *     donations, claims: {total, byStatus, reimbursedAmount},
   *     parrainage: {sponsorsCount, sponsoredCount, totalAmount},
   *     byPackage: [{package, count}], byMutuelle: [{name, count}],
   *     byCommune: [{commune, count}] }
   * Un champ absent reste `null` : il s'affichera « — », jamais un nombre
   * inventé. Aucune valeur de repli n'est introduite ici.
   */
  const normalizeDashboardStats = (raw) => {
    const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const list = (input, key) =>
      (Array.isArray(input) ? input : [])
        .map((r) => ({
          [key]: String(r[key] || r.name || r.commune || r.package || 'Non spécifié'),
          count: n(Number(r.count)) || 0
        }));

    // /api/dashboard/stats renvoie des objets imbriqués ; /api/dashboard/demo-stats
    // renvoie la même chose. On accepte aussi la forme plate historique.
    const ben = (raw && raw.beneficiaries) || {};
    const cl = (raw && raw.claims) || {};
    const par = (raw && raw.parrainage) || {};

    return {
      beneficiaries: {
        total: n(ben.total) ?? n(raw.totalBeneficiaries),
        active: n(ben.active) ?? n(raw.activeBeneficiaries),
        pending: n(ben.pending) ?? n(raw.pendingBeneficiaries)
      },
      mutuelles: n(raw.mutuelles) ?? n(raw.totalMutuelles),
      cotisationsAmount: n(raw.cotisationsAmount) ?? n(raw.totalContributions),
      donations: n(raw.donations) ?? n(raw.totalDonations),
      claims: {
        total: n(cl.total) ?? n(raw.totalClaims),
        reimbursedAmount: n(cl.reimbursedAmount),
        byStatus: list(cl.byStatus || raw.claimsByStatus, 'status')
      },
      parrainage: {
        sponsorsCount: n(par.sponsorsCount),
        sponsoredCount: n(par.sponsoredCount),
        totalAmount: n(par.totalAmount)
      },
      byPackage: list(raw.byPackage, 'package'),
      byMutuelle: list(raw.byMutuelle, 'name'),
      byCommune: list(raw.byCommune, 'commune'),
      adhesionsTrend: (Array.isArray(raw.adhesionsTrend) ? raw.adhesionsTrend : [])
        .map((r) => ({ date: r.date, count: n(Number(r.count)) || 0 }))
    };
  };

  const loadData = () => {
    // AUCUNE liste d'utilisateurs fictive n'est injectée. le registre des
    // comptes n'affiche QUE les données réellement enregistrées (localStorage
    // alimenté par les créations réelles de comptes). Ces 8 profils
    // « Modou Diop / Ibrahima Sarr / Fatou Diallo… » étaient du.seed de
    // démonstration : la gouvernance les prenait pour de vrais comptes, et
    // ils revenaient à CHAQUE réinitialisation du store.
    // La purge ci-dessous nettoie les anciennes graines persistées.
    try {
      const stored = localStorage.getItem('cmu-superadmin-users');
      if (stored) {
        const parsed = JSON.parse(stored);
        // Migration : on retire les profils de démonstration historiques.
        const DEMO_NAMES = new Set([
          'Modou Diop', 'Ibrahima Sarr', 'Fatou Diallo',
          'Dr. Cheikh Anta Diop', 'Aïssatou Sow', 'Dr. Fatou Sow',
          'Amadou Sall', 'Dr. Mamadou Ba'
        ]);
        const realUsers = Array.isArray(parsed) ? parsed.filter(u => !DEMO_NAMES.has(u && u.name)) : [];
        if (realUsers.length !== (Array.isArray(parsed) ? parsed.length : 0)) {
          localStorage.setItem('cmu-superadmin-users', JSON.stringify(realUsers));
        }
        setUsersList(realUsers);
      } else {
        setUsersList([]);
      }
      // eslint-disable-next-line no-unused-vars -- Annuaire utilisateurs illisible : on repart d'une liste vide plutôt que de casser le tableau de bord.
    } catch (e) {
      setUsersList([]);
    }

    // Load Pending Account Requests
    const storedReqs = localStorage.getItem('cmu-pending-account-requests');
    if (storedReqs) {
      try {
        setPendingRequests(JSON.parse(storedReqs));
        // eslint-disable-next-line no-unused-vars -- Demandes de compte illisibles : on repart d'une liste vide.
      } catch (e) {
        setPendingRequests([]);
      }
    }

    // Load complaints
    const storedComplaints = localStorage.getItem('cmu-complaints');
    if (storedComplaints) {
      try {
        setComplaintsList(JSON.parse(storedComplaints));
        // eslint-disable-next-line no-unused-vars -- Réclamations locales illisibles : on repart d'une liste vide.
      } catch (e) {
        setComplaintsList([]);
      }
    }
  };

  const fetchDashboardStats = async () => {
    setStatsLoading(true);
    setStatsError('');
    try {
      // /api/dashboard/stats exige un token agent/admin. La session Super
      // Admin de démonstration n'en a pas toujours : on tente d'abord la
      // route authentifiée, puis on bascule sur l'endpoint PUBLIC
      // /api/dashboard/demo-stats qui renvoie les MÊMES agrégats calculés
      // en base (et uniquement des compteurs, aucune donnée personnelle).
      // Ainsi les chiffres affichés sont TOUJOURS réels — jamais un seed.
      let response = await apiFetch('/api/dashboard/stats');
      if (response.status === 401 || response.status === 403) {
        response = await apiFetch('/api/dashboard/demo-stats');
      }
      if (!response.ok) {
        throw new Error(`HTTP error! Status: ${response.status}`);
      }
      const data = await response.json();
      setDashboardStats(normalizeDashboardStats(data));
    } catch (err) {
      console.error('Failed to fetch dashboard stats:', err);
      // AUCUN mode démonstration. Un tableau de bord de gouvernance qui
      // affiche des chiffres alors que l'API est injoignable est pire qu'un
      // écran vide : ces montants servent à décider un budget ou une
      // tarification. Écran vide + explication, jamais de valeur inventée.
      setDashboardStats(null);
      setStatsError("Statistiques indisponibles : l'API n'a pas répondu. Aucun chiffre de remplacement n'est affiché.");
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    fetchDashboardStats();
  }, []);

  // Création directe d'un compte par le Super Admin pour n'importe quel rôle et n'importe quelle UDMS
  const handleSuperAdminCreateAccount = (e) => {
    e.preventDefault();
    if (!createForm.firstName || !createForm.lastName || !createForm.email || !createForm.password) {
      triggerToast('Veuillez compléter tous les champs requis.');
      return;
    }

    const cmuNum = `SN-DK-${createForm.udmsName.split(' ')[1]?.toUpperCase() || 'REG'}-${Math.floor(1000 + Math.random() * 9000)}`;
    const newAccount = {
      id: Date.now(),
      firstName: createForm.firstName,
      lastName: createForm.lastName,
      name: `${createForm.firstName} ${createForm.lastName}`,
      email: createForm.email,
      identifier: createForm.email,
      phone: createForm.phone || '770000000',
      password: createForm.password,
      role: createForm.roleCode,
      type: createForm.roleCode.startsWith('ACC-0') && parseInt(createForm.roleCode.slice(-2)) <= 3 ? 'citizen' : createForm.roleCode.startsWith('ACC-09') || createForm.roleCode.startsWith('ACC-10') || createForm.roleCode.startsWith('ACC-11') ? 'agent' : 'partner',
      udmsName: createForm.udmsName,
      mutuelle: createForm.udmsName,
      cmuNumber: cmuNum,
      status: 'Actif',
      createdAt: new Date().toISOString(),
      userObj: {
        id: Date.now(),
        firstName: createForm.firstName,
        lastName: createForm.lastName,
        email: createForm.email,
        phone: createForm.phone || '770000000',
        cmuNumber: cmuNum,
        mutuelleName: createForm.udmsName,
        status: 'active'
      }
    };

    // Save in all accounts registry
    const existingAll = JSON.parse(localStorage.getItem('cmu-all-accounts') || '[]');
    existingAll.push(newAccount);
    localStorage.setItem('cmu-all-accounts', JSON.stringify(existingAll));

    // Save in superadmin users list
    const updatedUsers = [...usersList, newAccount];
    setUsersList(updatedUsers);
    localStorage.setItem('cmu-superadmin-users', JSON.stringify(updatedUsers));

    setShowCreateModal(false);
    triggerToast(`Compte créé et activé avec succès pour « ${newAccount.name} » (${createForm.udmsName}) ! Identifiants e-mail : ${createForm.email}`);
    setCreateForm({ firstName: '', lastName: '', email: '', password: '', phone: '', roleCode: 'ACC-01', udmsName: 'UDMS Dakar Plateau', mutuelleName: 'Mutuelle de la Médina' });
  };

  // Accordation / Approbation d'une demande d'ouverture de compte entamée par l'assuré
  const handleApproveAccountRequest = (reqId) => {
    const req = pendingRequests.find(r => r.id === reqId);
    if (!req) return;

    const cmuNum = `SN-DK-${req.udmsName.split(' ')[1]?.toUpperCase() || 'REG'}-${Math.floor(1000 + Math.random() * 9000)}`;
    const approvedAccount = {
      id: Date.now(),
      firstName: req.firstName,
      lastName: req.lastName,
      name: `${req.firstName} ${req.lastName}`,
      email: req.email,
      identifier: req.email,
      phone: req.phone,
      password: req.password || 'Csu2026!',
      role: req.profileType,
      type: 'citizen',
      udmsName: req.udmsName,
      mutuelle: req.udmsName,
      cmuNumber: cmuNum,
      status: 'Actif & approuvé',
      createdAt: new Date().toISOString(),
      userObj: {
        id: Date.now(),
        firstName: req.firstName,
        lastName: req.lastName,
        email: req.email,
        phone: req.phone,
        cmuNumber: cmuNum,
        mutuelleName: req.udmsName,
        packageType: 'individuel',
        status: 'active'
      }
    };

    // Update pending requests list
    const updatedReqs = pendingRequests.map(r => r.id === reqId ? { ...r, status: 'approved', cmuNumber: cmuNum } : r);
    setPendingRequests(updatedReqs);
    localStorage.setItem('cmu-pending-account-requests', JSON.stringify(updatedReqs));

    // Save in all accounts registry
    const existingAll = JSON.parse(localStorage.getItem('cmu-all-accounts') || '[]');
    existingAll.push(approvedAccount);
    localStorage.setItem('cmu-all-accounts', JSON.stringify(existingAll));

    // Save in users list
    const updatedUsers = [...usersList, approvedAccount];
    setUsersList(updatedUsers);
    localStorage.setItem('cmu-superadmin-users', JSON.stringify(updatedUsers));

    triggerToast(` Accès accordé et compte activé pour « ${req.firstName} ${req.lastName} » ! N° carte CSU généré : ${cmuNum}`);
  };

  const handleRefuseAccountRequest = (reqId) => {
    const updatedReqs = pendingRequests.map(r => r.id === reqId ? { ...r, status: 'refused' } : r);
    setPendingRequests(updatedReqs);
    localStorage.setItem('cmu-pending-account-requests', JSON.stringify(updatedReqs));
    triggerToast(`Demande d'ouverture de compte #${reqId} refusée.`);
  };

  const handleApplyUserCorrection = (userId) => {
    if (!editRoleForm.role) {
      triggerToast('Veuillez sélectionner un rôle valide.');
      return;
    }

    const updated = usersList.map(u => {
      if (u.id === userId) {
        return {
          ...u,
          role: editRoleForm.role,
          status: editRoleForm.status === 'active' ? 'Actif' : 'Suspendu'
        };
      }
      return u;
    });

    setUsersList(updated);
    localStorage.setItem('cmu-superadmin-users', JSON.stringify(updated));
    setSelectedUserEdit(null);
    triggerToast(`Correctif appliqué avec succès à l'utilisateur #${userId} !`);
  };

  const filteredUsers = usersList.filter(u => {
    const matchesSearch = u.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                          u.identifier.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          u.cmuNumber.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesRole = roleFilter === 'all' || u.type === roleFilter;
    return matchesSearch && matchesRole;
  });

  return (
    <div className="superadmin-view fade-in-up" style={{ padding: '1rem 0' }}>
      <style>{`
        @keyframes pulse-super {
          0%, 100% { opacity: 1; transform: scale(1) rotate(0deg); }
          50% { opacity: 0.8; transform: scale(0.95) rotate(2deg); }
        }
        @keyframes float-crown {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-6px); }
        }
        @keyframes shimmer {
          0% { background-position: -1000px 0; }
          100% { background-position: 1000px 0; }
        }
        .super-icon { animation: pulse-super 3s ease-in-out infinite; }
        .kpi-super:hover { transform: translateY(-4px); box-shadow: 0 12px 28px rgba(0,0,0,0.15) !important; }
      `}</style>

      {/* 🎨 HEADER PREMIUM MODERNISÉ */}
      <section className="position-relative overflow-hidden mb-4" style={{
        background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 50%, #4338ca 90%, #6366f1 100%)',
        borderRadius: '24px',
        padding: '2.5rem 2rem',
        color: '#fff',
        boxShadow: '0 20px 45px -10px rgba(67, 56, 202, 0.5)',
        border: '1.5px solid rgba(255, 255, 255, 0.2)'
      }}>
        <div style={{ position: 'absolute', top: '-30px', right: '-30px', width: '200px', height: '200px', background: 'rgba(99, 102, 241, 0.15)', borderRadius: '50%', pointerEvents: 'none', animation: 'float-crown 6s ease-in-out infinite' }} />
        <div style={{ position: 'absolute', bottom: '-40px', left: '25%', width: '160px', height: '160px', background: 'rgba(139, 92, 246, 0.12)', borderRadius: '50%', pointerEvents: 'none', animation: 'float-crown 8s ease-in-out infinite 1s' }} />

        <div className="container position-relative" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1.5rem', zIndex: 2 }}>
          <div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', background: 'rgba(255, 255, 255, 0.18)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', padding: '6px 16px', borderRadius: '30px', fontSize: '0.8rem', fontWeight: 'bold', marginBottom: '1rem', border: '1px solid rgba(255, 255, 255, 0.25)' }}>
              <span style={{ animation: 'float-crown 2s ease-in-out infinite' }}><ProIcon name="crown" /></span>
              <span>Super admin plateforme CMU</span>
            </div>

            <div className="d-flex align-items-center gap-3 mb-2">
              <div className="super-icon" style={{ width: '56px', height: '56px', borderRadius: '16px', background: 'rgba(255, 255, 255, 0.2)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.75rem', fontWeight: 'bold', color: '#ffffff', boxShadow: '0 8px 20px rgba(0,0,0,0.25)', border: '2px solid rgba(255,255,255,0.3)' }}>
                <ProIcon name="shield-check" />
              </div>
              <h1 style={{ color: '#fff', fontSize: '2.1rem', fontWeight: '850', margin: 0, textShadow: '0 3px 8px rgba(0,0,0,0.4)', letterSpacing: '-0.02em' }}>
                Gouvernance & supervision intégrale
              </h1>
            </div>

            <p style={{ color: 'rgba(199, 210, 254, 0.95)', fontSize: '0.98rem', margin: '0.5rem 0 0 0', maxWidth: '700px', lineHeight: '1.5', textShadow: '0 1px 3px rgba(0,0,0,0.2)' }}>
              Contrôle global des rôles, audit des communications et supervision complète de la plateforme UNAMUSC Sénégal
            </p>
          </div>
          
          <div style={{ background: 'rgba(255, 255, 255, 0.15)', backdropFilter: 'blur(15px)', WebkitBackdropFilter: 'blur(15px)', padding: '1.2rem 1.8rem', borderRadius: '18px', border: '1.5px solid rgba(255, 255, 255, 0.25)', textAlign: 'right', boxShadow: '0 8px 20px rgba(0,0,0,0.15)' }}>
            <div style={{ fontSize: '0.75rem', color: '#c7d2fe', fontWeight: 600 }}>Connecté en tant que</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 'bold', color: '#fff', marginTop: '4px' }}>Super administrateur</div>
            <div style={{ fontSize: '0.76rem', color: '#34d399', fontWeight: 'bold', marginTop: '6px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#34d399', boxShadow: '0 0 12px #34d399', animation: 'pulse-super 1.5s ease-in-out infinite' }} />
              Accès total illimité
            </div>
          </div>
        </div>
      </section>

      {/* 🎯 TABS MODERNISÉS */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '2rem', padding: '8px', background: 'var(--bg-card)', borderRadius: '16px', border: '1px solid var(--border-color)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', overflowX: 'auto', flexWrap: 'wrap' }}>
        {[
          { id: 'stats', icon: <ProIcon name="bar-chart" />, label: 'Tableau de bord', count: null },
          { id: 'users', icon: <ProIcon name="users" />, label: 'Utilisateurs', count: usersList.length },
          { id: 'requests', icon: <ProIcon name="edit" />, label: 'Demandes', count: pendingRequests.filter(r => r.status === 'pending').length },
          { id: 'communications', icon: <ProIcon name="lock" />, label: 'Communications', count: complaintsList.length },
          { id: 'pages', icon: <ProIcon name="map" />, label: 'Inspection', count: 32 },
          { id: 'maintenance', icon: <ProIcon name="wrench" />, label: 'Maintenance', count: null }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              flex: '0 0 auto', padding: '10px 18px', borderRadius: '12px', fontSize: '0.88rem', fontWeight: '700', border: 'none',
              background: activeTab === tab.id ? 'linear-gradient(135deg, #4338ca 0%, #6366f1 100%)' : 'transparent',
              color: activeTab === tab.id ? '#ffffff' : 'var(--text-main)', cursor: 'pointer',
              transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)', display: 'inline-flex', alignItems: 'center', gap: '8px',
              boxShadow: activeTab === tab.id ? '0 4px 12px rgba(67, 56, 202, 0.3)' : 'none', position: 'relative', overflow: 'hidden'
            }}
            onMouseEnter={(e) => { if (activeTab !== tab.id) e.currentTarget.style.background = 'rgba(67, 56, 202, 0.08)'; }}
            onMouseLeave={(e) => { if (activeTab !== tab.id) e.currentTarget.style.background = 'transparent'; }}
          >
            <span style={{ fontSize: '1.1rem' }}>{tab.icon}</span>
            <span>{tab.label}</span>
            {tab.count !== null && (
              <span style={{ background: activeTab === tab.id ? 'rgba(255,255,255,0.25)' : 'rgba(67, 56, 202, 0.15)', color: activeTab === tab.id ? '#ffffff' : '#4338ca', padding: '2px 8px', borderRadius: '10px', fontSize: '0.75rem', fontWeight: '800', minWidth: '24px', textAlign: 'center' }}>
                {tab.count}
              </span>
            )}
            {activeTab === tab.id && (
              <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '3px', background: '#ffffff', borderRadius: '10px 10px 0 0' }} />
            )}
          </button>
        ))}
      </div>

      {/* Tab 0: Statistiques générales */}
      {activeTab === 'stats' && (
        <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--primary)', margin: '0 0 1.5rem 0' }}>
            <ProIcon name="bar-chart" /> Statistiques de la plateforme UNAMUSC
          </h3>

          {statsLoading && (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-sub)' }}>
              <div style={{ fontSize: '2rem', marginBottom: '1rem' }}><ProIcon name="hourglass" /></div>
              <p>Chargement des statistiques en cours...</p>
            </div>
          )}

          {statsError && !statsLoading && !dashboardStats && (
            <div style={{ padding: '1.5rem', borderRadius: '12px', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.2)', color: '#ef4444', marginBottom: '1.5rem' }}>
              <strong><ProIcon name="alert-triangle" color="#d97706" /> Erreur de chargement des statistiques</strong>
              <p style={{ fontSize: '0.85rem', margin: '0.5rem 0 0' }}>{statsError}</p>
              <p style={{ fontSize: '0.82rem', margin: '0.5rem 0 0', color: 'var(--text-sub)' }}>
                Vérifiez que le backend est démarré (port 5000) et que vous êtes authentifié.
              </p>
              <button onClick={() => fetchDashboardStats()} className="btn btn-primary" style={{ marginTop: '0.75rem', borderRadius: '8px', fontSize: '0.85rem' }}><ProIcon name="refresh" /> Réessayer</button>
            </div>
          )}

          {statsError && !statsLoading && dashboardStats && (
            <div style={{ padding: '1rem 1.5rem', borderRadius: '12px', background: 'rgba(59,130,246,0.08)', border: '1px solid rgba(59,130,246,0.2)', color: '#3b82f6', marginBottom: '1.5rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span><ProIcon name="lightbulb" /></span>
              <span>{statsError}</span>
              <button onClick={() => fetchDashboardStats()} style={{ marginLeft: 'auto', background: 'transparent', border: '1px solid rgba(59,130,246,0.3)', borderRadius: '6px', padding: '0.25rem 0.6rem', fontSize: '0.78rem', color: '#3b82f6', cursor: 'pointer' }}><ProIcon name="refresh" /> Réessayer</button>
            </div>
          )}

          {dashboardStats && !statsLoading && (
            <>
              {/* 📊 KPI CARDS MODERNISÉES */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem', marginBottom: '2.5rem' }}>
                {(() => {
                  const S = dashboardStats;
                  const ben = S.beneficiaries || {};
                  const cl = S.claims || {};
                  const par = S.parrainage || {};
                  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
                  const cot = num(S.cotisationsAmount);
                  const dons = num(S.donations);
                  const fonds = (cot !== null || dons !== null) ? (cot || 0) + (dons || 0) : null;
                  const tot = num(ben.total);
                  const act = num(ben.active);
                  const taux = (tot && act !== null) ? Math.round((act / tot) * 100) : null;
                  
                  const kpis = [
                    { label: 'Assurés totaux', value: tot, icon: <ProIcon name="users" />, color: '#3b82f6', bgGradient: 'linear-gradient(135deg, rgba(59, 130, 246, 0.12) 0%, rgba(96, 165, 250, 0.18) 100%)', isMoney: false, view: 'beneficiaries', filter: { status: 'all' } },
                    { label: 'Assurés actifs', value: act, icon: <ProIcon name="credit-card" />, color: '#10b981', bgGradient: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(52, 211, 153, 0.18) 100%)', isMoney: false, view: 'beneficiaries', filter: { status: 'Actif' } },
                    { label: 'Dossiers en attente', value: num(ben.pending), icon: <ProIcon name="hourglass" />, color: '#f59e0b', bgGradient: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, rgba(251, 191, 36, 0.18) 100%)', isMoney: false, view: 'beneficiaries', filter: { status: 'En attente' } },
                    { label: 'Mutuelles actives', value: num(S.mutuelles), icon: <ProIcon name="clipboard-list" />, color: '#8b5cf6', bgGradient: 'linear-gradient(135deg, rgba(139, 92, 246, 0.12) 0%, rgba(167, 139, 250, 0.18) 100%)', isMoney: false, view: 'directory', filter: null },
                    { label: 'Cotisations', value: cot, icon: <ProIcon name="credit-card" />, color: '#0ea5e9', bgGradient: 'linear-gradient(135deg, rgba(14, 165, 233, 0.12) 0%, rgba(56, 189, 248, 0.18) 100%)', isMoney: true, view: 'cotisations', filter: null },
                    { label: 'Dons', value: dons, icon: <ProIcon name="heart" color="#dc2626" />, color: '#ec4899', bgGradient: 'linear-gradient(135deg, rgba(236, 72, 153, 0.12) 0%, rgba(244, 114, 182, 0.18) 100%)', isMoney: true, view: 'payments', filter: null },
                    { label: 'Fonds mobilisés', value: fonds, icon: <ProIcon name="hospital" />, color: '#06b6d4', bgGradient: 'linear-gradient(135deg, rgba(6, 182, 212, 0.12) 0%, rgba(34, 211, 238, 0.18) 100%)', isMoney: true, view: 'payments', filter: null },
                    { label: 'Taux couverture', value: taux, suffix: ' %', icon: <ProIcon name="trending-up" />, color: '#22c55e', bgGradient: 'linear-gradient(135deg, rgba(34, 197, 94, 0.12) 0%, rgba(74, 222, 128, 0.18) 100%)', isMoney: false, view: 'dashboard', filter: null },
                    { label: 'Prises en charge', value: num(cl.total), icon: <ProIcon name="clipboard-list" />, color: '#f59e0b', bgGradient: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, rgba(251, 191, 36, 0.18) 100%)', isMoney: false, view: 'claims', filter: null },
                    { label: 'Remboursements', value: num(cl.reimbursedAmount), icon: <ProIcon name="wallet" />, color: '#10b981', bgGradient: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(52, 211, 153, 0.18) 100%)', isMoney: true, view: 'claims', filter: null },
                    { label: 'Sponsors actifs', value: num(par.sponsorsCount), icon: <ProIcon name="handshake" />, color: '#8b5cf6', bgGradient: 'linear-gradient(135deg, rgba(139, 92, 246, 0.12) 0%, rgba(167, 139, 250, 0.18) 100%)', isMoney: false, view: 'parrainage-solidaire', filter: null },
                    { label: 'Filleuls', value: num(par.sponsoredCount), icon: <ProIcon name="gift" />, color: '#d97706', bgGradient: 'linear-gradient(135deg, rgba(217, 119, 6, 0.12) 0%, rgba(245, 158, 11, 0.18) 100%)', isMoney: false, view: 'parrainage-solidaire', filter: null },
                    { label: 'Fonds parrainage', value: num(par.totalAmount), icon: <ProIcon name="coins" />, color: '#059669', bgGradient: 'linear-gradient(135deg, rgba(5, 150, 105, 0.12) 0%, rgba(16, 185, 129, 0.18) 100%)', isMoney: true, view: 'parrainage-solidaire', filter: null }
                  ];
                  
                  return kpis.map((kpi, i) => (
                    <button key={i} onClick={() => { if (kpi.filter) { localStorage.setItem('superadminKpiFilter', JSON.stringify(kpi.filter)); localStorage.setItem('cmu-benef-filter', kpi.filter.status || 'all'); } if (setView && kpi.view) { setView(kpi.view); } }} className="kpi-super" style={{ padding: '1.5rem', borderRadius: '20px', background: kpi.bgGradient, border: 'none', borderLeft: `5px solid ${kpi.color}`, cursor: 'pointer', textAlign: 'left', position: 'relative', overflow: 'hidden', boxShadow: '0 4px 16px rgba(0,0,0,0.06)', transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)' }}>
                      <div className="d-flex justify-content-between align-items-start mb-3">
                        <div style={{ width: '52px', height: '52px', borderRadius: '14px', background: `${kpi.color}20`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.6rem', boxShadow: `0 4px 12px ${kpi.color}30` }}>
                          {kpi.icon}
                        </div>
                        <span style={{ fontSize: '0.7rem', padding: '4px 10px', borderRadius: '12px', background: `${kpi.color}15`, color: kpi.color, fontWeight: '700', border: `1px solid ${kpi.color}30` }}>
                          <ProIcon name="arrow-right" /> Cliquer
                        </span>
                      </div>
                      <div style={{ fontSize: kpi.isMoney ? '1.4rem' : '2.2rem', fontWeight: '800', color: kpi.color, lineHeight: 1.1, marginBottom: '8px', letterSpacing: '-0.02em' }}>
                        {typeof kpi.value === 'number' ? (kpi.isMoney ? `${kpi.value.toLocaleString('fr-FR')}` : `${kpi.value.toLocaleString('fr-FR')}${kpi.suffix || ''}`) : '—'}
                      </div>
                      {kpi.isMoney && typeof kpi.value === 'number' && (
                        <div style={{ fontSize: '0.8rem', fontWeight: 600, color: kpi.color, marginBottom: '6px' }}>FCFA</div>
                      )}
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-sub)', fontWeight: '600', lineHeight: '1.3' }}>
                        {kpi.label}
                      </div>
                      {typeof kpi.value === 'number' && (
                        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '4px', background: `${kpi.color}40`, borderRadius: '0 0 20px 20px' }}>
                          <div style={{ height: '100%', width: '100%', background: kpi.color, borderRadius: '0 0 20px 20px', animation: 'shimmer 3s infinite linear', backgroundSize: '1000px 100%' }} />
                        </div>
                      )}
                    </button>
                  ));
                })()}
              </div>

              {/* Répartition par package si dispo */}
              {dashboardStats.byPackage && (
                <div style={{ marginBottom: '1.5rem' }}>
                  <h4 style={{ fontSize: '1rem', fontWeight: '700', marginBottom: '0.75rem' }}><ProIcon name="package" /> Répartition par formule (cliquez pour inspecter les assurés)</h4>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem' }}>
                    {(() => {
                      // byPackage est un TABLEAU [{ package, count }] renvoyé
                      // par /api/dashboard/stats. Object.entries() sur un
                      // tableau donnait count = objet entier → crash React
                      // (« Objects are not valid as a React child »).
                      // On normalise donc ici, et on tolère aussi l'ancien
                      // format objet { formule: nombre } sans jamais rendre
                      // une valeur non primitive.
                      const toList = (input) => {
                        if (Array.isArray(input)) return input;
                        if (input && typeof input === 'object') {
                          return Object.entries(input).map(([k, v]) => ({
                            package: k,
                            count: typeof v === 'number' ? v : Number(v) || 0
                          }));
                        }
                        return [];
                      };
                      const list = toList(dashboardStats.byPackage);
                      if (list.length === 0) {
                        return (
                          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', margin: 0 }}>
                            Aucune formule enregistrée pour le moment.
                          </p>
                        );
                      }
                      return list.map((row, idx) => {
                        const pkg = row.package || row.name || 'Non spécifié';
                        const count = Number(row.count) || 0;
                        return (
                          <button
                            key={`${pkg}-${idx}`}
                            onClick={() => {
                              localStorage.setItem('cmu-benef-search', String(pkg));
                              if (setView) setView('beneficiaries');
                            }}
                            style={{ 
                              padding: '1rem', 
                              borderRadius: '12px', 
                              background: 'var(--bg-card-subtle)', 
                              border: '1px solid var(--border-color)',
                              textAlign: 'center',
                              cursor: 'pointer',
                              transition: 'all 0.2s ease'
                            }}
                            onMouseEnter={(e) => {
                              e.currentTarget.style.transform = 'translateY(-2px)';
                              e.currentTarget.style.borderColor = 'var(--primary)';
                            }}
                            onMouseLeave={(e) => {
                              e.currentTarget.style.transform = 'translateY(0)';
                              e.currentTarget.style.borderColor = 'var(--border-color)';
                            }}
                          >
                            <div style={{ fontSize: '1.3rem', fontWeight: '800', color: 'var(--primary)' }}>
                              {count.toLocaleString('fr-FR')}
                            </div>
                            <div style={{ fontSize: '0.78rem', color: 'var(--text-sub)', textTransform: 'none', fontWeight: '600' }}>
                              {String(pkg)}
                            </div>
                          </button>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}

              {/* Métadonnées de la requête */}
              <div style={{ padding: '1rem', borderRadius: '10px', background: 'rgba(59,130,246,0.05)', border: '1px solid rgba(59,130,246,0.15)', fontSize: '0.8rem', color: 'var(--text-sub)' }}>
                <ProIcon name="lightbulb" /> Les données sont récupérées en temps réel depuis le backend via <code>/api/dashboard/stats</code>.
                {!statsError && <span style={{ color: '#10b981' }}> ● synchronisé</span>}
              </div>
            </>
          )}

          {!dashboardStats && !statsLoading && !statsError && (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-sub)' }}>
              <div style={{ fontSize: '2rem', marginBottom: '1rem' }}><ProIcon name="inbox" /></div>
              <p>Aucune donnée statistique disponible pour le moment.</p>
              <button onClick={() => fetchDashboardStats()} className="btn btn-primary" style={{ marginTop: '0.75rem', borderRadius: '8px' }}><ProIcon name="refresh" /> Charger les statistiques</button>
            </div>
          )}
        </div>
      )}

      {/* Tab 1: Users & Roles Management */}
      {activeTab === 'users' && (
        <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
            <div>
              <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--primary)', margin: 0 }}>
                <ProIcon name="users" /> Annuaire centralisé des utilisateurs & rôles
              </h3>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-sub)' }}>
                Gestion et émission de comptes pour les 13 profils d'accès sur toutes les unions départementales & régionales
              </span>
            </div>
            
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button 
                className="btn btn-success" 
                style={{ borderRadius: '10px', fontWeight: '700', fontSize: '0.85rem' }}
                onClick={() => setShowCreateModal(true)}
              >
                <ProIcon name="plus" /> Créer un compte universel (13 profils & unions)
              </button>

              <input
                type="text"
                className="form-control"
                placeholder="Rechercher par nom, e-mail..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                style={{ minWidth: '220px', fontSize: '0.85rem' }}
              />

              <select
                className="form-control"
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                style={{ fontSize: '0.85rem' }}
              >
                <option value="all">Tous les types de rôles</option>
                <option value="citizen">Citoyens assurés</option>
                <option value="partner">Prestataires de santé</option>
                <option value="agent">Agents CMU / UDMS</option>
                <option value="superadmin">Super admins</option>
              </select>
            </div>
          </div>

          {/* User Table */}
          <div className="table-responsive">
            <table className="directory-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', background: 'var(--bg-card-subtle)' }}>
                  <th style={{ padding: '0.75rem' }}>ID</th>
                  <th style={{ padding: '0.75rem' }}>Nom / Structure</th>
                  <th style={{ padding: '0.75rem' }}>Identifiant / Email</th>
                  <th style={{ padding: '0.75rem' }}>Matricule CMU</th>
                  <th style={{ padding: '0.75rem' }}>Rôle attribué</th>
                  <th style={{ padding: '0.75rem' }}>Statut</th>
                  <th style={{ padding: '0.75rem' }}>Actions super admin</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map(user => (
                  <tr key={user.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.75rem', fontWeight: 'bold' }}>#{user.id}</td>
                    <td style={{ padding: '0.75rem' }}>
                      <strong>{user.name}</strong>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{user.mutuelle}</div>
                    </td>
                    <td style={{ padding: '0.75rem' }}>{user.identifier}</td>
                    <td style={{ padding: '0.75rem', fontFamily: 'monospace' }}>{user.cmuNumber}</td>
                    <td style={{ padding: '0.75rem' }}>
                      <span className={`badge ${
                        user.type === 'superadmin' ? 'badge-danger' :
                        user.type === 'agent' ? 'badge-primary' :
                        user.type === 'partner' ? 'badge-warning' : 'badge-success'
                      }`} style={{ padding: '0.25rem 0.6rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                        {user.role}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem' }}>
                      <span style={{ color: user.status.includes('Actif') ? 'var(--success)' : 'var(--danger)', fontWeight: 'bold', fontSize: '0.8rem' }}>
                        ● {user.status}
                      </span>
                    </td>
                    <td style={{ padding: '0.75rem' }}>
                      <button
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          setSelectedUserEdit(user);
                          setEditRoleForm({ role: user.role, status: user.status.includes('Actif') ? 'active' : 'suspended', note: '' });
                        }}
                        style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem' }}
                      >
                        <ProIcon name="edit" /> Éditer rôle & correctifs
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Edit Modal Overlay */}
          {selectedUserEdit && (
            <div style={{
              position: 'fixed',
              top: 0, left: 0, right: 0, bottom: 0,
              backgroundColor: 'rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 10000
            }}>
              <div className="card text-left" style={{ width: '450px', padding: '2rem', borderRadius: '16px', background: 'var(--bg-card)' }}>
                <h4 style={{ margin: '0 0 1rem 0', color: 'var(--primary)' }}>
                  <ProIcon name="edit" /> Application de correctif : {selectedUserEdit.name}
                </h4>

                <div className="form-group">
                  <label className="form-label">Rôle d'accès attribué</label>
                  <select
                    className="form-control"
                    value={editRoleForm.role}
                    onChange={(e) => setEditRoleForm({ ...editRoleForm, role: e.target.value })}
                  >
                    <option value="Citoyen Assuré">Citoyen assuré (accès citoyen)</option>
                    <option value="Prestataire de Santé">Prestataire de santé (accès privé santé)</option>
                    <option value="Superviseur Régional">Superviseur régional (accès agent)</option>
                    <option value="Super Admin">Super admin (accès total)</option>
                  </select>
                </div>

                <div className="form-group" style={{ marginTop: '1rem' }}>
                  <label className="form-label">Statut du compte</label>
                  <select
                    className="form-control"
                    value={editRoleForm.status}
                    onChange={(e) => setEditRoleForm({ ...editRoleForm, status: e.target.value })}
                  >
                    <option value="active">Actif & autorisé</option>
                    <option value="suspended">Suspendu pour révision</option>
                  </select>
                </div>

                <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem', justifyContent: 'flex-end' }}>
                  <button className="btn btn-outline btn-sm" onClick={() => setSelectedUserEdit(null)}>
                    Annuler
                  </button>
                  <button className="btn btn-primary btn-sm" onClick={() => handleApplyUserCorrection(selectedUserEdit.id)}>
                    <ProIcon name="save" /> Enregistrer correctif
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Communications Privées Prestataires */}
      {/* Tab 1.5: Pending Account Requests (Approval by Super Admin / Agent) */}
      {activeTab === 'requests' && (
        <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--primary)', marginBottom: '0.5rem' }}>
            <ProIcon name="edit" /> Demandes d'ouverture de compte en attente de validation
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', marginBottom: '1.5rem' }}>
            Examinez et accordez l'ouverture de compte pour les assurés et prestataires ayant entamé la procédure sur la plateforme.
          </p>

          {pendingRequests.length === 0 ? (
            <div className="text-center py-4 text-muted" style={{ fontSize: '0.9rem' }}>
              Aucune demande d'ouverture de compte en attente pour le moment.
            </div>
          ) : (
            <div className="table-responsive">
              <table className="directory-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', background: 'var(--bg-card-subtle)' }}>
                    <th style={{ padding: '0.75rem' }}>Demandeur</th>
                    <th style={{ padding: '0.75rem' }}>E-mail & téléphone</th>
                    <th style={{ padding: '0.75rem' }}>Profil souhaité</th>
                    <th style={{ padding: '0.75rem' }}>Union départementale (UDMS)</th>
                    <th style={{ padding: '0.75rem' }}>Statut</th>
                    <th style={{ padding: '0.75rem', textAlign: 'right' }}>Action super admin</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingRequests.map((req) => (
                    <tr key={req.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '0.75rem', fontWeight: 'bold' }}>
                        {req.firstName} {req.lastName}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <div><ProIcon name="mail" /> {req.email}</div>
                        <small className="text-muted"><ProIcon name="phone" /> {req.phone}</small>
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <span className="badge badge-info" style={{ padding: '0.25rem 0.6rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 'bold' }}>
                          {req.profileType}
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem', fontWeight: 'bold', color: 'var(--primary)' }}>
                        {req.udmsName}
                      </td>
                      <td style={{ padding: '0.75rem' }}>
                        <span className={`badge ${req.status === 'approved' ? 'badge-success' : req.status === 'refused' ? 'badge-danger' : 'badge-warning'}`} style={{ fontSize: '0.75rem', fontWeight: 'bold' }}>
                          {req.status === 'approved' ? 'Accordé & actif' : req.status === 'refused' ? 'Refusé' : '⏳ En attente validation'}
                        </span>
                      </td>
                      <td style={{ padding: '0.75rem', textAlign: 'right' }}>
                        {req.status === 'pending' ? (
                          <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
                            <button
                              className="btn btn-success btn-sm"
                              style={{ borderRadius: '8px', fontSize: '0.75rem', fontWeight: 'bold' }}
                              onClick={() => handleApproveAccountRequest(req.id)}
                            >
                              <ProIcon name="check-circle" color="#059669" /> Accorder l'ouverture
                            </button>
                            <button
                              className="btn btn-outline btn-sm"
                              style={{ borderRadius: '8px', fontSize: '0.75rem', color: 'var(--danger)' }}
                              onClick={() => handleRefuseAccountRequest(req.id)}
                            >
                              <ProIcon name="x-circle" color="#dc2626" /> Refuser
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: '0.78rem', color: 'var(--text-sub)' }}>
                            {req.status === 'approved' ? `Carte: ${req.cmuNumber}` : 'Traité'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Communications Privées Prestataires */}
      {activeTab === 'communications' && (
        <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--primary)', marginBottom: '1rem' }}>
            <ProIcon name="lock" /> Registre global des communications privées prestataires
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', marginBottom: '1.5rem' }}>
            En tant que super admin, vous disposez d'un droit de regard complet sur toutes les communications chiffrées/privées envoyées par les prestataires de santé aux destinataires spécifiés.
          </p>

          <div className="table-responsive">
            <table className="directory-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid var(--border-color)', textAlign: 'left', background: 'var(--bg-card-subtle)' }}>
                  <th style={{ padding: '0.75rem' }}>Code</th>
                  <th style={{ padding: '0.75rem' }}>Expéditeur (prestataire)</th>
                  <th style={{ padding: '0.75rem' }}>Destinataire exclusif</th>
                  <th style={{ padding: '0.75rem' }}>Objet / Sujet</th>
                  <th style={{ padding: '0.75rem' }}>Message privé</th>
                  <th style={{ padding: '0.75rem' }}>Date</th>
                  <th style={{ padding: '0.75rem' }}>Statut</th>
                </tr>
              </thead>
              <tbody>
                {complaintsList.map((item, idx) => (
                  <tr key={item.id || idx} style={{ borderBottom: '1px solid var(--border-color)' }}>
                    <td style={{ padding: '0.75rem', fontWeight: 'bold', fontFamily: 'monospace' }}>{item.id}</td>
                    <td style={{ padding: '0.75rem', color: 'var(--primary)', fontWeight: 'bold' }}>{item.sender}</td>
                    <td style={{ padding: '0.75rem', fontWeight: 'bold' }}>{item.recipient}</td>
                    <td style={{ padding: '0.75rem' }}>{item.subject}</td>
                    <td style={{ padding: '0.75rem', maxWidth: '300px' }}>{item.message}</td>
                    <td style={{ padding: '0.75rem', whiteSpace: 'nowrap' }}>{item.date}</td>
                    <td style={{ padding: '0.75rem' }}>
                      <span className="badge badge-success" style={{ fontSize: '0.75rem' }}>
                        {item.status || 'Audité Super Admin'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Maintenance — contrôle du mode global (Super Admin uniquement) */}
      {activeTab === 'maintenance' && (
        <MaintenancePanel />
      )}

      {/* Gestion centralisée des comptes MSD (max 10 sous-comptes/MSD) & Médecins Télémédecine */}
      <MsdAccountsAndDoctorsPanel agentUser={agentUser} />

      {/* Tab 3: Pages Inspection Navigator */}
      {activeTab === 'pages' && (
        <div className="card text-left" style={{ padding: '2rem', borderRadius: '16px' }}>
          <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--primary)', marginBottom: '1rem' }}>
            <ProIcon name="map" /> Navigateur d'inspection de toutes les vues de la plateforme
          </h3>
          <p style={{ fontSize: '0.85rem', color: 'var(--text-sub)', marginBottom: '1.5rem' }}>
            Accédez directement à n'importe quelle page de l'application en mode super-utilisateur pour vérifier la conformité du design et des données.
          </p>

          <div className="grid grid-4" style={{ gap: '1rem' }}>
            {[
              { id: 'home', title: 'Tableau de bord / Accueil', desc: 'Portail principal & KPIs' },
              { id: 'beneficiaries', title: 'Base des assurés', desc: 'Gestion des bénéficiaires' },
              { id: 'partner', title: 'Portail prestataire privé', desc: 'Tiers-payant & prise en charge' },
              { id: 'partnership', title: 'Espace partenariat public', desc: 'Formulaire de collaboration RSE' },
              { id: 'complaints', title: 'Réclamations & messagerie', desc: 'Flux de communication privés' },
              { id: 'depts', title: 'Unions & statistiques', desc: 'Données régionales Dakar' },
              { id: 'medicaments', title: 'Médicaments pris en charge', desc: 'Annuaire pharmaceutique' },
              { id: 'audit-logs', title: 'Journal d\'Audit', desc: 'Registre de sécurité & traçabilité' },
              { id: 'card-studio', title: 'Studio cartes CSU (PDF/NFC)', desc: 'Impression CNI Recto/Verso & puces' },
              { id: 'map', title: 'Cartographie sanitaire', desc: 'Carte des structures de soins' },
              { id: 'directory', title: 'Annuaire des mutuelles', desc: 'Base nationale des mutuelles' },
              { id: 'blog-experts', title: 'Espace Blog & Paroles d\'Experts', desc: 'Articles & conseils santé' }
            ].map(p => (
              <div 
                key={p.id}
                onClick={() => setView(p.id)}
                style={{
                  padding: '1.25rem',
                  border: '1px solid var(--border-color)',
                  borderRadius: '12px',
                  background: 'var(--bg-card-subtle)',
                  cursor: 'pointer',
                  transition: 'transform 0.2s, border-color 0.2s'
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--primary)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--border-color)'; e.currentTarget.style.transform = 'translateY(0)'; }}
              >
                <div style={{ fontWeight: 'bold', fontSize: '0.95rem', color: 'var(--primary)', marginBottom: '0.25rem' }}>
                  {p.title}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-sub)' }}>
                  {p.desc}
                </div>
                <div style={{ marginTop: '0.75rem', fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 'bold' }}>
                  Inspecter la vue →
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Création Universelle de Compte CSU par Super Admin */}
      {showCreateModal && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.65)',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          zIndex: 10000,
          padding: '1rem'
        }}>
          <div className="card fade-in-up" style={{
            maxWidth: '560px',
            width: '100%',
            background: 'var(--bg-card)',
            border: '1px solid var(--border-color)',
            borderRadius: '24px',
            padding: '2rem',
            boxShadow: 'var(--shadow-lg)'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
              <h3 style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--primary)', margin: 0 }}>
                <ProIcon name="plus" /> Création universelle de compte CSU (13 profils & unions)
              </h3>
              <button className="btn btn-outline btn-sm" onClick={() => setShowCreateModal(false)} style={{ borderRadius: '8px' }}>
                <ProIcon name="x" />️
              </button>
            </div>

            <form onSubmit={handleSuperAdminCreateAccount} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>Prénom *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Ex: Mamadou"
                    value={createForm.firstName}
                    onChange={(e) => setCreateForm({ ...createForm, firstName: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>Nom *</label>
                  <input
                    type="text"
                    className="form-control"
                    placeholder="Ex: Ndiaye"
                    value={createForm.lastName}
                    onChange={(e) => setCreateForm({ ...createForm, lastName: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>E-mail unique *</label>
                  <input
                    type="email"
                    className="form-control"
                    placeholder="ex: mamadou.ndiaye@csu.sn"
                    value={createForm.email}
                    onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
                    required
                  />
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>Mot de passe unique *</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Ex: pass2026!"
                    value={createForm.password}
                    onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>Rôle d'accès (13 profils) *</label>
                  <select
                    className="form-control"
                    value={createForm.roleCode}
                    onChange={(e) => setCreateForm({ ...createForm, roleCode: e.target.value })}
                  >
                    <option value="ACC-01">ACC-01 • Assuré individuel / Famille</option>
                    <option value="ACC-02">ACC-02 • Élève / Étudiant (CSU jeunes)</option>
                    <option value="ACC-03">ACC-03 • Bénéficiaire BSF (filet social)</option>
                    <option value="ACC-04">ACC-04 • Médecin / Praticien traitant</option>
                    <option value="ACC-05">ACC-05 • Infirmier / Sage-femme</option>
                    <option value="ACC-06">ACC-06 • Pharmacien d'officine</option>
                    <option value="ACC-07">ACC-07 • Biologie & radiologie</option>
                    <option value="ACC-08">ACC-08 • Direction EPS & gestion hôpital</option>
                    <option value="ACC-09">ACC-09 • Agent mutuelle UDMS</option>
                    <option value="ACC-10">ACC-10 • Superviseur régional URMSCD</option>
                    <option value="ACC-11">ACC-11 • Super admin anacsu</option>
                    <option value="ACC-12">ACC-12 • Entreprise / Employeur</option>
                    <option value="ACC-13">ACC-13 • Parrain solidaire RSE</option>
                  </select>
                </div>
                <div>
                  <label className="form-label" style={{ fontSize: '0.78rem', fontWeight: '700' }}>Union départementale / Régionale *</label>
                  <select
                    className="form-control"
                    value={createForm.udmsName}
                    onChange={(e) => setCreateForm({ ...createForm, udmsName: e.target.value })}
                  >
                    <option value="UDMS Dakar Plateau">UDMS Dakar Plateau</option>
                    <option value="UDMS Pikine Ouest">UDMS Pikine Ouest</option>
                    <option value="UDMS Guédiawaye">UDMS Guédiawaye</option>
                    <option value="UDMS Rufisque">UDMS Rufisque</option>
                    <option value="URMSCD Région de Dakar">URMSCD région de Dakar</option>
                    <option value="ANACSU Siège National">Anacsu siège national</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem' }}>
                <button type="button" className="btn btn-outline" style={{ flex: 1 }} onClick={() => setShowCreateModal(false)}>
                  Annuler
                </button>
                <button type="submit" className="btn btn-success" style={{ flex: 1, fontWeight: '800' }}>
                  <ProIcon name="zap" /> Créer & activer le compte
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Toast Overlay */}
      {toastMessage && (
        <div style={{
          position: 'fixed',
          bottom: '2rem',
          left: '50%',
          transform: 'translateX(-50%)',
          backgroundColor: '#1e1b4b',
          color: '#fff',
          padding: '0.8rem 1.5rem',
          borderRadius: '30px',
          boxShadow: 'var(--shadow-lg)',
          zIndex: 10000,
          fontWeight: 'bold',
          fontSize: '0.9rem',
          border: '1px solid #4338ca'
        }}>
          <ProIcon name="check-circle" color="#059669" /> {toastMessage}
        </div>
      )}
    </div>
  );
}
