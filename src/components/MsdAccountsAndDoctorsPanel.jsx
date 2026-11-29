import { useState, useEffect } from 'react';
import ProIcon from './ProIcon';

const DEPARTEMENTS_SENEGAL = [
  'Dakar', 'Pikine', 'Guédiawaye', 'Rufisque', 'Keur Massar',
  'Thiès', 'Mbour', 'Tivaouane', 'Saint-Louis', 'Diourbel',
  'Kaolack', 'Ziguinchor', 'Louga', 'Tambacounda', 'Kolda', 'Fatick', 'Matam', 'Kaffrine', 'Kédougou', 'Sédhiou'
];

export default function MsdAccountsAndDoctorsPanel({ agentUser }) {
  const isSuperAdmin = Boolean(
    agentUser && (
      String(agentUser.role || '').toLowerCase().includes('super') ||
      String(agentUser.role || '').toLowerCase() === 'admin'
    )
  );
  const myDept = agentUser?.department || 'Dakar';

  const [tab, setTab] = useState('msd'); // 'msd' | 'doctors'
  const [accounts, setAccounts] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const [msdForm, setMsdForm] = useState({
    department: myDept,
    accountType: isSuperAdmin ? 'msd_principal' : 'sous_compte',
    fullName: '',
    username: '',
    password: '',
    roleLabel: isSuperAdmin ? 'Responsable MSD' : 'Agent sous-compte MSD',
    phone: ''
  });

  const [docForm, setDocForm] = useState({
    fullName: '',
    specialty: 'Médecine Générale',
    cnomNumber: '',
    msdDepartment: myDept,
    structureName: '',
    phone: '',
    email: '',
    password: ''
  });

  const loadAll = async () => {
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}` };
      const [accRes, docRes] = await Promise.all([
        fetch(`${window.API_BASE_URL || ''}/api/msd-accounts`, { headers }),
        fetch(`${window.API_BASE_URL || ''}/api/doctors`)
      ]);
      if (accRes.ok) {
        const d = await accRes.json();
        setAccounts(Array.isArray(d.accounts) ? d.accounts : []);
      }
      if (docRes.ok) {
        const d = await docRes.json();
        setDoctors(Array.isArray(d.doctors) ? d.doctors : []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const subCountForSelectedDept = accounts.filter(
    (a) => String(a.department).toLowerCase() === String(msdForm.department).toLowerCase() && a.account_type === 'sous_compte'
  ).length;

  const handleCreateMsdAccount = async (e) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await fetch(`${window.API_BASE_URL || ''}/api/msd-accounts`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}`
        },
        body: JSON.stringify({
          ...msdForm,
          msdName: `MSD de ${msdForm.department}`
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création impossible');
      setMsg(`Compte créé avec succès pour ${msdForm.fullName} (MSD de ${msdForm.department}).`);
      setMsdForm((p) => ({ ...p, fullName: '', username: '', password: '', phone: '' }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const handleCreateDoctor = async (e) => {
    e.preventDefault();
    setMsg('');
    setErr('');
    try {
      const res = await fetch(`${window.API_BASE_URL || ''}/api/doctors`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}`
        },
        body: JSON.stringify(docForm)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Création médecin impossible');
      setMsg(`Compte médecin créé : ${docForm.fullName} (${docForm.msdDepartment}).`);
      setDocForm((p) => ({ ...p, fullName: '', cnomNumber: '', structureName: '', phone: '', email: '', password: '' }));
      await loadAll();
    } catch (e2) {
      setErr(e2.message);
    }
  };

  const handleDeleteAccount = async (id) => {
    if (!window.confirm('Supprimer ce compte MSD ?')) return;
    await fetch(`${window.API_BASE_URL || ''}/api/msd-accounts/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}` }
    });
    await loadAll();
  };

  const handleDeleteDoctor = async (id) => {
    if (!window.confirm('Retirer ce médecin du registre de télémédecine ?')) return;
    await fetch(`${window.API_BASE_URL || ''}/api/doctors/${id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}` }
    });
    await loadAll();
  };

  return (
    <div className="card text-left" style={{ padding: '1.75rem', borderRadius: '18px', border: '1px solid var(--border-color)', marginTop: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 850, color: 'var(--primary)' }}>
            <ProIcon name="users" size={18} /> Comptes MSD (max 10 sous-comptes) &amp; Médecins Télémédecine
          </h3>
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.84rem', color: 'var(--text-sub)' }}>
            {isSuperAdmin
              ? 'Super Admin : créez les comptes des MSD, leurs sous-comptes (jusqu\'à 10 par MSD) ainsi que les professionnels de santé de chaque département.'
              : `MSD de ${myDept} : créez jusqu'à 10 sous-comptes agents et accréditez les médecins de votre département.`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'msd' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => { setTab('msd'); setMsg(''); setErr(''); }}
          >
            Comptes &amp; Sous-comptes MSD ({accounts.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === 'doctors' ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => { setTab('doctors'); setMsg(''); setErr(''); }}
          >
            Médecins Télémédecine ({doctors.length})
          </button>
        </div>
      </div>

      {msg && <div className="alert alert-success py-2 px-3 small fw-bold mb-3">{msg}</div>}
      {err && <div className="alert alert-danger py-2 px-3 small fw-bold mb-3">{err}</div>}

      {tab === 'msd' ? (
        <>
          <form onSubmit={handleCreateMsdAccount} style={{ padding: '1.2rem', borderRadius: '14px', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', marginBottom: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <strong style={{ fontSize: '0.92rem' }}>Créer un compte MSD ou sous-compte</strong>
              <span className="badge" style={{ background: subCountForSelectedDept >= 10 ? 'rgba(239,68,68,0.15)' : 'rgba(5,150,105,0.15)', color: subCountForSelectedDept >= 10 ? '#dc2626' : '#059669', fontWeight: 800 }}>
                Quota {msdForm.department} : {subCountForSelectedDept} / 10 sous-comptes
              </span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem' }}>
              <div>
                <label className="form-label small fw-bold">Département MSD</label>
                <select
                  className="form-control"
                  value={msdForm.department}
                  disabled={!isSuperAdmin}
                  onChange={(e) => setMsdForm({ ...msdForm, department: e.target.value })}
                >
                  {DEPARTEMENTS_SENEGAL.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label small fw-bold">Type de compte</label>
                <select
                  className="form-control"
                  value={msdForm.accountType}
                  disabled={!isSuperAdmin}
                  onChange={(e) => setMsdForm({ ...msdForm, accountType: e.target.value })}
                >
                  {isSuperAdmin && <option value="msd_principal">Compte Principal MSD</option>}
                  <option value="sous_compte">Sous-compte MSD (max 10)</option>
                </select>
              </div>
              <div>
                <label className="form-label small fw-bold">Nom complet *</label>
                <input type="text" className="form-control" placeholder="Ex: Fatou Diagne" value={msdForm.fullName} onChange={(e) => setMsdForm({ ...msdForm, fullName: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Identifiant / E-mail *</label>
                <input type="text" className="form-control" placeholder="Ex: agent1.dakar@senmutuelles.sn" value={msdForm.username} onChange={(e) => setMsdForm({ ...msdForm, username: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Mot de passe (min 6 car.) *</label>
                <input type="password" className="form-control" minLength={6} value={msdForm.password} onChange={(e) => setMsdForm({ ...msdForm, password: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Téléphone</label>
                <input type="text" className="form-control" placeholder="77..." value={msdForm.phone} onChange={(e) => setMsdForm({ ...msdForm, phone: e.target.value })} />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary btn-sm" disabled={msdForm.accountType === 'sous_compte' && subCountForSelectedDept >= 10}>
                + Créer le compte MSD
              </button>
            </div>
          </form>

          {loading ? (
            <div className="small text-muted">Chargement...</div>
          ) : accounts.length === 0 ? (
            <div className="small text-muted">Aucun compte MSD ou sous-compte créé pour le moment.</div>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>MSD / Département</th>
                    <th>Type</th>
                    <th>Nom complet</th>
                    <th>Identifiant</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.id}>
                      <td><strong>{a.msd_name}</strong> ({a.department})</td>
                      <td>
                        <span className="badge" style={{ background: a.account_type === 'msd_principal' ? '#059669' : '#0284c7', color: '#fff' }}>
                          {a.account_type === 'msd_principal' ? 'Principal MSD' : 'Sous-compte'}
                        </span>
                      </td>
                      <td>{a.full_name}</td>
                      <td style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{a.username}</td>
                      <td>
                        <button type="button" className="btn btn-sm" style={{ color: '#dc2626', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '8px', padding: '0.2rem 0.55rem' }} onClick={() => handleDeleteAccount(a.id)}>
                          Suppr.
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <>
          <form onSubmit={handleCreateDoctor} style={{ padding: '1.2rem', borderRadius: '14px', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', marginBottom: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
            <strong style={{ fontSize: '0.92rem' }}>Créer un compte Professionnel de Santé / Médecin (Télémédecine)</strong>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.75rem' }}>
              <div>
                <label className="form-label small fw-bold">Département MSD</label>
                <select className="form-control" value={docForm.msdDepartment} disabled={!isSuperAdmin} onChange={(e) => setDocForm({ ...docForm, msdDepartment: e.target.value })}>
                  {DEPARTEMENTS_SENEGAL.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
              <div>
                <label className="form-label small fw-bold">Nom complet du praticien *</label>
                <input type="text" className="form-control" placeholder="Ex: Dr. Aminata Ndiaye" value={docForm.fullName} onChange={(e) => setDocForm({ ...docForm, fullName: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Spécialité</label>
                <input type="text" className="form-control" value={docForm.specialty} onChange={(e) => setDocForm({ ...docForm, specialty: e.target.value })} />
              </div>
              <div>
                <label className="form-label small fw-bold">N° Ordre CNOM</label>
                <input type="text" className="form-control" placeholder="Ex: CNOM-SN-..." value={docForm.cnomNumber} onChange={(e) => setDocForm({ ...docForm, cnomNumber: e.target.value })} />
              </div>
              <div>
                <label className="form-label small fw-bold">Structure / Hôpital</label>
                <input type="text" className="form-control" placeholder="Ex: Centre de santé..." value={docForm.structureName} onChange={(e) => setDocForm({ ...docForm, structureName: e.target.value })} />
              </div>
              <div>
                <label className="form-label small fw-bold">E-mail de connexion *</label>
                <input type="email" className="form-control" placeholder="medecin@..." value={docForm.email} onChange={(e) => setDocForm({ ...docForm, email: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Mot de passe *</label>
                <input type="password" className="form-control" minLength={6} value={docForm.password} onChange={(e) => setDocForm({ ...docForm, password: e.target.value })} required />
              </div>
              <div>
                <label className="form-label small fw-bold">Téléphone</label>
                <input type="text" className="form-control" placeholder="77..." value={docForm.phone} onChange={(e) => setDocForm({ ...docForm, phone: e.target.value })} />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="submit" className="btn btn-primary btn-sm">+ Accréditer ce médecin</button>
            </div>
          </form>

          {doctors.length === 0 ? (
            <div className="p-3 rounded-3 text-center small" style={{ background: 'var(--bg-card-subtle)', border: '1px dashed var(--border-color)', color: 'var(--text-sub)' }}>
              Aucun médecin n&apos;est encore enregistré en production. Utilisez le formulaire ci-dessus pour créer le premier compte professionnel de santé.
            </div>
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead>
                  <tr>
                    <th>Praticien</th>
                    <th>Spécialité</th>
                    <th>Département MSD</th>
                    <th>E-mail</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {doctors.map((d) => (
                    <tr key={d.id}>
                      <td><strong>{d.full_name}</strong>{d.cnom_number ? <div className="small text-muted">{d.cnom_number}</div> : null}</td>
                      <td>{d.specialty}</td>
                      <td>{d.msd_department}</td>
                      <td style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{d.email}</td>
                      <td>
                        <button type="button" className="btn btn-sm" style={{ color: '#dc2626', border: '1px solid rgba(239,68,68,0.3)', borderRadius: '8px', padding: '0.2rem 0.55rem' }} onClick={() => handleDeleteDoctor(d.id)}>
                          Retirer
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
