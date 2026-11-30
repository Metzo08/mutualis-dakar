import { useState } from 'react';
import { API_BASE, setTokens } from '../utils/api';
import ProIcon from '../components/ProIcon';

// Comptes de démonstration supprimés définitivement : authentification 100% serveur (JWT + bcrypt).
export const PRESET_ACCOUNTS_13 = [];
const IS_DEMO_ENABLED = false;

export default function Login({ lang, setView, portalMode, setPortalMode, setCitizenUser, setAgentUser, setPartnerUser }) {
  const [selectedAccCode, setSelectedAccCode] = useState(IS_DEMO_ENABLED ? 'ACC-01' : '');
  const [emailInput, setEmailInput] = useState(IS_DEMO_ENABLED ? 'modou.diop@csu.sn' : '');
  const [passwordInput, setPasswordInput] = useState(IS_DEMO_ENABLED ? 'Modou2026!' : '');
  
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // (la demande d'ouverture de compte a été supprimée — réservée au SuperAdmin/Agent en back-office)

  const handleSelectPreset = (code) => {
    setSelectedAccCode(code);
    setError('');
    const found = PRESET_ACCOUNTS_13.find(a => a.code === code);
    if (found) {
      setEmailInput(found.email);
      setPasswordInput(found.password);
    }
  };

  /**
   * Récupère un VRAI jeton d'accès auprès du backend pour les portals agent
   * et super admin. Sans ce jeton, les routes protégées (enregistrement du
   * logo d'un parrain, gestion des marchands…) répondent 401 : la session
   * applicative seule ne suffit pas.
   *
   * L'échec n'est PAS bloquant : la session locale reste valide et
   * l'application fonctionne comme avant, seule la synchronisation serveur
   * est indisponible.
   */
  const syncBackendSession = async (username, password) => {
    if (!username || !password) return false;
    try {
      const res = await fetch(`${API_BASE}/api/auth/agent/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      if (!res.ok) return false;
      const data = await res.json();
      if (data && (data.token || data.accessToken)) {
        setTokens(data.token || data.accessToken, data.refreshToken);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!emailInput || !passwordInput) {
      setError('Veuillez remplir votre e-mail et votre mot de passe.');
      return;
    }

    setError('');
    setLoading(true);

    // En production (IS_DEMO_ENABLED === false) : authentification 100% serveur (JWT + bcrypt),
    // aucun compte démo ni contournement localStorage n'est accepté.
    // Supporte automatiquement Agent / Super Admin (/api/auth/agent/login) ET Assuré (/api/auth/citizen/login).
    if (!IS_DEMO_ENABLED) {
      try {
        const identifier = emailInput.trim();
        const tryAgentFirst = portalMode === 'agent' || portalMode === 'superadmin' || identifier.includes('@');

        const attemptAgentLogin = async () => {
          const res = await fetch(`${API_BASE}/api/auth/agent/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: identifier, password: passwordInput })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && (data.token || data.accessToken) && data.agent) {
            setTokens(data.token || data.accessToken, data.refreshToken);
            const isSuper = /^super\s*admin$/i.test(String(data.agent.role || ''));
            const mode = isSuper ? 'superadmin' : 'agent';
            localStorage.setItem('cmu-portal-mode', mode);
            localStorage.setItem('cmu-agent-user', JSON.stringify(data.agent));
            localStorage.removeItem('cmu-citizen-user');
            if (setCitizenUser) setCitizenUser(null);
            if (setAgentUser) setAgentUser(data.agent);
            if (setPortalMode) setPortalMode(mode);
            if (setView) setView(isSuper ? 'superadmin-governance' : 'dashboard');
            return { ok: true };
          }
          return { ok: false, status: res.status, error: data.error };
        };

        const attemptCitizenLogin = async () => {
          const res = await fetch(`${API_BASE}/api/auth/citizen/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier, cmuNumber: identifier, phone: identifier, password: passwordInput, pin: passwordInput, pinCode: passwordInput })
          });
          const data = await res.json().catch(() => ({}));
          const citizen = data.citizen || data.user;
          if (res.ok && (data.token || data.accessToken) && citizen) {
            setTokens(data.token || data.accessToken, data.refreshToken);
            localStorage.setItem('cmu-portal-mode', 'citizen');
            localStorage.setItem('cmu-citizen-user', JSON.stringify(citizen));
            localStorage.removeItem('cmu-agent-user');
            if (setAgentUser) setAgentUser(null);
            if (setCitizenUser) setCitizenUser(citizen);
            if (setPortalMode) setPortalMode('citizen');
            if (setView) setView('home');
            return { ok: true };
          }
          return { ok: false, status: res.status, error: data.error };
        };

        const first = tryAgentFirst ? await attemptAgentLogin() : await attemptCitizenLogin();
        if (first.ok) {
          setLoading(false);
          return;
        }
        // Si l'utilisateur a saisi un compte de l'autre type (ex: code CMU ou email agent), on tente le second endpoint
        const second = tryAgentFirst ? await attemptCitizenLogin() : await attemptAgentLogin();
        if (second.ok) {
          setLoading(false);
          return;
        }
        setError(first.error || second.error || 'Identifiants invalides. Vérifiez votre identifiant et mot de passe.');
      } catch {
        setError('Serveur d\'authentification injoignable. Veuillez réessayer.');
      }
      setLoading(false);
      return;
    }

    // Mode développement local uniquement : profils de test rapides
    const matchedPreset = PRESET_ACCOUNTS_13.find(
      a => (a.email.toLowerCase() === emailInput.trim().toLowerCase() || (a.user.phone && a.user.phone === emailInput.trim())) && 
           a.password === passwordInput
    );

    let matchedDynamic = null;
    try {
      const stored = localStorage.getItem('cmu-all-accounts');
      if (stored) {
        const parsed = JSON.parse(stored);
        matchedDynamic = parsed.find(
          u => (u.email.toLowerCase() === emailInput.trim().toLowerCase() || (u.phone && u.phone === emailInput.trim())) && 
               u.password === passwordInput && u.status !== 'refused'
        );
      }
    } catch (e) {
      console.warn('Error reading stored accounts:', e);
    }

    setTimeout(() => {
      setLoading(false);

      if (matchedPreset) {
        const { portal, view, user, code } = matchedPreset;
        let rbacMode = portal;
        if (code === 'ACC-04' || code === 'ACC-07' || code === 'ACC-08') rbacMode = 'doctor';
        else if (code === 'ACC-05') rbacMode = 'midwife';
        else if (code === 'ACC-06') rbacMode = 'pharmacist';
        else if (code === 'ACC-11') rbacMode = 'superadmin';
        else if (code === 'ACC-09' || code === 'ACC-10') rbacMode = 'agent';
        else if (code === 'ACC-01' || code === 'ACC-02' || code === 'ACC-03') rbacMode = 'citizen';

        localStorage.setItem('cmu-portal-mode', rbacMode);
        if (portal === 'citizen' || rbacMode === 'citizen') {
          localStorage.setItem('cmu-citizen-user', JSON.stringify(user));
          if (setCitizenUser) setCitizenUser(user);
        } else if (portal === 'agent' || rbacMode === 'agent' || rbacMode === 'superadmin' || rbacMode === 'pharmacist') {
          localStorage.setItem('cmu-agent-user', JSON.stringify(user));
          if (setAgentUser) setAgentUser(user);
          // Jeton backend : indispensable pour les routes protégées.
          syncBackendSession(emailInput.trim(), passwordInput);
        } else {
          localStorage.setItem('cmu-partner-user', JSON.stringify(user));
          if (setPartnerUser) setPartnerUser(user);
        }
        if (setPortalMode) setPortalMode(rbacMode);
        if (setView) setView(view);
      } else if (matchedDynamic) {
        const portal = matchedDynamic.portal || (matchedDynamic.type === 'agent' || matchedDynamic.type === 'superadmin' ? 'agent' : matchedDynamic.type === 'partner' ? 'partner' : 'citizen');
        const view = matchedDynamic.targetView || (portal === 'agent' ? 'beneficiaries' : portal === 'partner' ? 'partner' : 'profile');
        const userObj = matchedDynamic.userObj || matchedDynamic;

        localStorage.setItem('cmu-portal-mode', portal);
        if (portal === 'citizen') {
          localStorage.setItem('cmu-citizen-user', JSON.stringify(userObj));
          if (setCitizenUser) setCitizenUser(userObj);
        } else if (portal === 'agent') {
          localStorage.setItem('cmu-agent-user', JSON.stringify(userObj));
          if (setAgentUser) setAgentUser(userObj);
          syncBackendSession(matchedDynamic.email || matchedDynamic.username || emailInput.trim(), passwordInput);
        } else if (portal === 'partner') {
          localStorage.setItem('cmu-partner-user', JSON.stringify(userObj));
          if (setPartnerUser) setPartnerUser(userObj);
        }
        if (setPortalMode) setPortalMode(portal);
        if (setView) setView(view);
      } else {
        setError('E-mail ou mot de passe incorrect. Veuillez vérifier vos identifiants ou faire une demande d\'ouverture de compte.');
      }
    }, 400);
  };

  // (handler de demande d'ouverture supprimé — fonctionnalité retirée de la page login)

  return (
    <div className="login-view fade-in-up" style={{ minHeight: '85vh', paddingBottom: '3rem' }}>
      {/* Banner */}
      <section className="banner-mini" style={{
        background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.5) 0%, rgba(16, 185, 129, 0.3) 100%), url("/csu_login_portal_unique.jpg") center/cover no-repeat',
        border: '1px solid rgba(255, 255, 255, 0.45)',
        borderRadius: '24px',
        padding: '3rem 2rem',
        minHeight: '200px',
        marginBottom: '2rem',
        color: '#fff',
        boxShadow: '0 14px 40px rgba(0, 0, 0, 0.25)',
        textAlign: 'center'
      }}>
        <div className="container" style={{ position: 'relative', zIndex: 2 }}>
          <h1 style={{ color: '#fff', fontSize: '2.2rem', fontWeight: '800', marginBottom: '0.5rem', textShadow: '0 2px 4px rgba(0,0,0,0.3)' }}>
            <ProIcon name="key" /> Portail unique d'authentification CSU Sénégal
          </h1>
          <p style={{ color: '#f8fafc', fontSize: '1.05rem', fontWeight: '500', maxWidth: '750px', margin: '0 auto', textShadow: '0 1px 2px rgba(0,0,0,0.3)' }}>
            Connexion sécurisée par e-mail & mot de passe unique pour les 13 profils d'accès nationaux.
          </p>
        </div>
      </section>

      {successMsg && (
        <div style={{
          maxWidth: '950px',
          margin: '0 auto 1.5rem auto',
          backgroundColor: '#059669',
          color: '#ffffff',
          padding: '1rem 1.5rem',
          borderRadius: '14px',
          fontWeight: '700',
          fontSize: '0.92rem',
          boxShadow: '0 8px 24px rgba(5, 150, 105, 0.3)'
        }}>
          {successMsg}
        </div>
      )}

      {/* Sélection rapide des 13 profils d'accès (développement local uniquement — masquée en production) */}
      {IS_DEMO_ENABLED && (
      <div style={{ maxWidth: '1100px', margin: '0 auto 2.5rem auto', padding: '0 1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
          <div>
            <h3 style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--text-main)', marginBottom: '0.25rem' }}>
              <ProIcon name="shield-check" /> Sélection d'accès aux 13 profils (identifiants dédiés) :
            </h3>
            <span style={{ fontSize: '0.82rem', color: 'var(--text-sub)' }}>
              Cliquez sur n'importe quel profil pour pré-remplir ses identifiants uniques e-mail & mot de passe
            </span>
          </div>
        </div>

        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '0.85rem'
        }}>
          {PRESET_ACCOUNTS_13.map((acc) => {
            const isSel = selectedAccCode === acc.code;
            return (
              <div
                key={acc.code}
                onClick={() => handleSelectPreset(acc.code)}
                style={{
                  background: isSel ? 'var(--bg-card)' : 'var(--bg-card-subtle)',
                  border: isSel ? '2px solid var(--primary)' : '1px solid var(--border-color)',
                  borderRadius: '16px',
                  padding: '1rem 0.85rem',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                  transform: isSel ? 'translateY(-3px)' : 'none',
                  boxShadow: isSel ? '0 8px 20px rgba(5, 150, 105, 0.25)' : 'var(--shadow-sm)'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                  <span style={{ fontSize: '1.4rem' }}>{acc.icon}</span>
                  <span style={{ fontSize: '0.62rem', fontWeight: '800', background: 'var(--primary-subtle)', color: 'var(--primary)', padding: '0.15rem 0.45rem', borderRadius: '6px' }}>
                    {acc.code}
                  </span>
                </div>
                <div style={{ fontSize: '0.84rem', fontWeight: '700', color: 'var(--text-main)', marginBottom: '0.2rem', lineHeight: '1.3' }}>
                  {acc.title}
                </div>
                <div style={{ fontSize: '0.72rem', color: 'var(--text-sub)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  <ProIcon name="mail" /> {acc.email}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      )}

      {/* Formulaire de Connexion Unifié */}
      <div style={{ maxWidth: '500px', margin: '0 auto', padding: '0 1rem' }}>
        <div className="card" style={{
          padding: '2.5rem 2rem',
          background: 'var(--bg-card)',
          border: '1px solid var(--border-color)',
          borderRadius: '24px',
          boxShadow: 'var(--shadow-lg)',
          textAlign: 'left',
          position: 'relative',
          overflow: 'hidden'
        }}>
          {/* Accent Tricolore */}
          <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '5px', display: 'flex' }}>
            <div style={{ flex: 1, backgroundColor: '#00853f' }}></div>
            <div style={{ flex: 1, backgroundColor: '#fdef42' }}></div>
            <div style={{ flex: 1, backgroundColor: '#e31b23' }}></div>
          </div>

          <div style={{ marginBottom: '1.5rem', textAlign: 'center' }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: '800', color: 'var(--primary)' }}>
              <ProIcon name="lock" /> Se connecter à sa session CSU
            </h2>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-sub)', marginTop: '0.25rem' }}>
              Profil sélectionné : <strong>{PRESET_ACCOUNTS_13.find(a => a.code === selectedAccCode)?.title || 'Compte personnel'}</strong>
            </p>
          </div>

          {error && (
            <div style={{
              backgroundColor: 'rgba(220, 38, 38, 0.1)',
              color: 'var(--danger)',
              padding: '0.75rem 1rem',
              borderRadius: '10px',
              fontSize: '0.85rem',
              fontWeight: '600',
              marginBottom: '1.25rem',
              borderLeft: '4px solid var(--danger)'
            }}>
              <ProIcon name="alert-triangle" color="#d97706" /> {error}
            </div>
          )}

          <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontWeight: '700', fontSize: '0.85rem' }}>
                Adresse e-mail unique ou n° portable
              </label>
              <input
                type="text"
                className="form-control"
                style={{ background: 'var(--bg-card-subtle)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.7rem 0.9rem' }}
                placeholder="ex: modou.diop@csu.sn ou 771234567"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                required
              />
            </div>

            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label" style={{ fontWeight: '700', fontSize: '0.85rem' }}>
                Mot de passe unique
              </label>
              <input
                type="password"
                className="form-control"
                style={{ background: 'var(--bg-card-subtle)', color: 'var(--text-main)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.7rem 0.9rem' }}
                placeholder="••••••••"
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '0.8rem', borderRadius: '12px', fontWeight: '800', fontSize: '0.95rem' }} disabled={loading}>
              {loading ? 'Connexion en cours...' : '🚀 Se connecter au portail CSU'}
            </button>

            <div style={{
              marginTop: '0.5rem',
              padding: '0.75rem 1rem',
              background: 'var(--bg-card-subtle)',
              borderRadius: '12px',
              fontSize: '0.75rem',
              color: 'var(--text-sub)',
              border: '1px dashed var(--border-color)',
              lineHeight: '1.4'
            }}>
              <ProIcon name="lightbulb" /> <strong>Identifiants uniques :</strong> Chaque profil possède son adresse e-mail et son mot de passe dédiés. Le Super Admin et les Agents peuvent également accorder l'ouverture de votre compte.
            </div>
          </form>
        </div>
      </div>

    </div>
  );
}
