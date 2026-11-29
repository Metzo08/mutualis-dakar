import { useState, useEffect } from 'react';
import ProIcon from './ProIcon';

export default function MsdPlaidoyerPanel({ portalMode, agentUser, lang = 'fr' }) {
  const [plaidoyers, setPlaidoyers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [form, setForm] = useState({
    msdName: agentUser?.department ? `MSD de ${agentUser.department}` : 'MSD de Dakar',
    title: '',
    recipientName: '',
    recipientType: 'autorite',
    recipientContact: '',
    beneficiariesTarget: 100,
    budgetFcfa: 450000,
    message: ''
  });

  const canCreate = portalMode === 'agent' && Boolean(agentUser);

  const loadPlaidoyers = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${window.API_BASE_URL || ''}/api/plaidoyers`);
      if (res.ok) {
        const data = await res.json();
        setPlaidoyers(Array.isArray(data.plaidoyers) ? data.plaidoyers : []);
      }
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPlaidoyers();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.title.trim() || !form.recipientName.trim() || !form.message.trim()) return;
    setSaving(true);
    setFeedback('');
    try {
      const res = await fetch(`${window.API_BASE_URL || ''}/api/plaidoyers`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}`
        },
        body: JSON.stringify(form)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Enregistrement impossible');
      setShowForm(false);
      setForm((prev) => ({ ...prev, title: '', recipientName: '', recipientContact: '', message: '' }));
      setFeedback('Plaidoyer enregistré et prêt à être transmis à l\'autorité ou au mécène !');
      await loadPlaidoyers();
    } catch (err) {
      setFeedback(err.message || 'Erreur lors de l\'enregistrement.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Supprimer ce plaidoyer ?')) return;
    try {
      await fetch(`${window.API_BASE_URL || ''}/api/plaidoyers/${id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${localStorage.getItem('cmu-token') || ''}` }
      });
      await loadPlaidoyers();
    } catch {
      /* ignore */
    }
  };

  const buildShareText = (p) =>
    `PLAIDOYER OFFICIEL — ${p.msd_name} (SenMutuelles / UNAMUSC Sénégal)\n` +
    `Destinataire : ${p.recipient_name}\n` +
    `Objet : ${p.title}\n` +
    `Cible : ${Number(p.beneficiaries_target || 0).toLocaleString('fr-FR')} bénéficiaires · Budget sollicité : ${Number(p.budget_fcfa || 0).toLocaleString('fr-FR')} FCFA\n\n` +
    `${p.message}\n\n` +
    `Plateforme officielle : https://senmutuelles.cloud`;

  const openWhatsApp = (p) => {
    const digits = String(p.recipient_contact || '').replace(/[^0-9]/g, '');
    const text = encodeURIComponent(buildShareText(p));
    const url = digits.length >= 9 ? `https://wa.me/${digits.startsWith('221') ? digits : `221${digits}`}?text=${text}` : `https://wa.me/?text=${text}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const openEmail = (p) => {
    const mail = String(p.recipient_contact || '').includes('@') ? p.recipient_contact.trim() : '';
    const subject = encodeURIComponent(`[Plaidoyer CSU] ${p.title} — ${p.msd_name}`);
    const body = encodeURIComponent(buildShareText(p));
    window.location.href = `mailto:${mail}?subject=${subject}&body=${body}`;
  };

  return (
    <section
      className="card text-left mt-4 mb-4"
      style={{
        padding: '1.75rem',
        borderRadius: '20px',
        background: 'var(--bg-card)',
        border: '1.5px solid rgba(5, 150, 105, 0.25)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.06)'
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
        <div>
          <span className="badge" style={{ background: 'rgba(5, 150, 105, 0.14)', color: '#059669', fontWeight: 800, marginBottom: '0.45rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <ProIcon name="megaphone" size={14} /> Plaidoyers officiels des MSD
          </span>
          <h3 style={{ margin: 0, fontSize: '1.3rem', fontWeight: 850, color: 'var(--text-main)' }}>
            {lang === 'fr' ? 'Plaidoyers auprès des autorités & mécènes' : 'Plaidoyers MSD ci autorités ak mécènes'}
          </h3>
          <p style={{ margin: '0.3rem 0 0 0', fontSize: '0.86rem', color: 'var(--text-sub)' }}>
            Les Mutuelles de Santé Départementales (MSD) peuvent rédiger des plaidoyers chiffrés et les transmettre directement aux autorités locales, ministères ou mécènes de leur choix.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            style={{ borderRadius: '12px', fontWeight: 700, padding: '0.6rem 1.1rem', display: 'inline-flex', alignItems: 'center', gap: '0.45rem' }}
            onClick={() => setShowForm((v) => !v)}
          >
            <ProIcon name={showForm ? 'x' : 'plus'} size={15} />
            {showForm ? 'Fermer le formulaire' : 'Rédiger un plaidoyer MSD'}
          </button>
        )}
      </div>

      {feedback && (
        <div className="alert alert-success py-2 px-3 mb-3 small fw-bold" style={{ borderRadius: '12px' }}>
          {feedback}
        </div>
      )}

      {showForm && canCreate && (
        <form
          onSubmit={handleCreate}
          style={{
            padding: '1.25rem',
            borderRadius: '16px',
            background: 'var(--bg-card-subtle)',
            border: '1px solid var(--border-color)',
            marginBottom: '1.5rem',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.9rem'
          }}
        >
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.85rem' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">MSD émetteur</label>
              <input type="text" className="form-control" value={form.msdName} onChange={(e) => setForm({ ...form, msdName: e.target.value })} required />
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Type de destinataire</label>
              <select className="form-control" value={form.recipientType} onChange={(e) => setForm({ ...form, recipientType: e.target.value })}>
                <option value="autorite">Autorité (Maire, Gouverneur, Ministère, ANACMU)</option>
                <option value="mecene">Mécène / Entreprise RSE / Fondation</option>
                <option value="ong">ONG / Partenaire technique & financier</option>
              </select>
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Nom de l&apos;autorité ou du mécène *</label>
              <input type="text" className="form-control" placeholder="Ex: Mairie de Dakar, Fondation Sonatel..." value={form.recipientName} onChange={(e) => setForm({ ...form, recipientName: e.target.value })} required />
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Contact (WhatsApp ou E-mail)</label>
              <input type="text" className="form-control" placeholder="Ex: 77 123 45 67 ou contact@..." value={form.recipientContact} onChange={(e) => setForm({ ...form, recipientContact: e.target.value })} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.85rem' }}>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Objet du plaidoyer *</label>
              <input type="text" className="form-control" placeholder="Ex: Parrainage de 500 élèves de Daaras à Dakar" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Bénéficiaires ciblés</label>
              <input type="number" min={1} className="form-control" value={form.beneficiariesTarget} onChange={(e) => setForm({ ...form, beneficiariesTarget: e.target.value })} />
            </div>
            <div className="form-group" style={{ margin: 0 }}>
              <label className="form-label small fw-bold">Budget sollicité (FCFA)</label>
              <input type="number" min={0} step={1000} className="form-control" value={form.budgetFcfa} onChange={(e) => setForm({ ...form, budgetFcfa: e.target.value })} />
            </div>
          </div>

          <div className="form-group" style={{ margin: 0 }}>
            <label className="form-label small fw-bold">Argumentaire & demande officielle *</label>
            <textarea
              className="form-control"
              rows={3}
              placeholder="Exposez le besoin sanitaire, l'impact attendu pour les familles vulnérables et les modalités de prise en charge..."
              value={form.message}
              onChange={(e) => setForm({ ...form, message: e.target.value })}
              required
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem' }}>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowForm(false)}>Annuler</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? 'Enregistrement...' : 'Enregistrer le plaidoyer'}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>Chargement des plaidoyers...</div>
      ) : plaidoyers.length === 0 ? (
        <div style={{ padding: '1.25rem', borderRadius: '14px', background: 'var(--bg-card-subtle)', border: '1px dashed var(--border-color)', fontSize: '0.86rem', color: 'var(--text-sub)', textAlign: 'center' }}>
          Aucun plaidoyer enregistré pour le moment. {canCreate ? 'Cliquez sur « Rédiger un plaidoyer MSD » pour en créer et le transmettre.' : ''}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '1rem' }}>
          {plaidoyers.map((p) => (
            <div key={p.id} style={{ padding: '1.15rem', borderRadius: '16px', background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <span className="badge" style={{ background: 'rgba(5, 150, 105, 0.14)', color: '#059669', fontSize: '0.72rem', fontWeight: 800 }}>
                  {p.msd_name}
                </span>
                <span className="badge" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706', fontSize: '0.72rem', fontWeight: 700 }}>
                  {p.recipient_type === 'autorite' ? 'Autorité' : p.recipient_type === 'mecene' ? 'Mécène RSE' : 'ONG / Partenaire'}
                </span>
              </div>
              <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: 'var(--text-main)' }}>{p.title}</h4>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-sub)' }}>
                <strong>Destinataire :</strong> {p.recipient_name}
              </div>
              <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-sub)', lineHeight: 1.5, flex: 1 }}>
                {p.message}
              </p>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 700, color: 'var(--primary)', paddingTop: '0.45rem', borderTop: '1px solid var(--border-color)' }}>
                <span>{Number(p.beneficiaries_target || 0).toLocaleString('fr-FR')} bénéficiaires</span>
                <span>{Number(p.budget_fcfa || 0).toLocaleString('fr-FR')} FCFA</span>
              </div>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                <button type="button" className="btn btn-sm" style={{ flex: 1, background: '#059669', color: '#fff', border: 'none', borderRadius: '9px', fontSize: '0.76rem', fontWeight: 700, padding: '0.42rem 0.6rem', cursor: 'pointer' }} onClick={() => openWhatsApp(p)}>
                  Transmettre WhatsApp
                </button>
                <button type="button" className="btn btn-outline btn-sm" style={{ flex: 1, borderRadius: '9px', fontSize: '0.76rem', fontWeight: 700, padding: '0.42rem 0.6rem' }} onClick={() => openEmail(p)}>
                  Transmettre E-mail
                </button>
                {canCreate && (
                  <button type="button" style={{ background: 'rgba(239,68,68,0.1)', color: '#dc2626', border: '1px solid rgba(239,68,68,0.25)', borderRadius: '9px', fontSize: '0.74rem', fontWeight: 700, padding: '0.4rem 0.6rem', cursor: 'pointer' }} onClick={() => handleDelete(p.id)}>
                    Suppr.
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
