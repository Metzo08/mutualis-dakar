import ProIcon from './ProIcon';
/**
 * MobileTabBar Component — Bottom Tab Bar for Mobile Navigation
 * Accès direct 1-tap sur mobile (connecté ou non connecté) :
 * Accueil, Adhésion, Ma carte (scan QR), Galerie CSU et Aide Zahara.
 */
export default function MobileTabBar({ view, setView, lang = 'fr', setChatOpen = null }) {
  const tabs = [
    { id: 'home', icon: <ProIcon name="home" size={19} />, labelFr: 'Accueil', labelWo: 'Kër' },
    { id: 'services', icon: <ProIcon name="user-plus" size={19} />, labelFr: 'Adhésion', labelWo: 'Mbindu' },
    { id: 'verify', icon: <ProIcon name="credit-card" size={19} />, labelFr: 'Ma carte', labelWo: 'Samay kàrt' },
    { id: 'galerie', icon: <ProIcon name="image" size={19} />, labelFr: 'Galerie', labelWo: 'Natal' },
    { id: 'chatbot', icon: <ProIcon name="message-square" size={19} />, labelFr: 'Zahara', labelWo: 'Zahara' }
  ];

  return (
    <nav className="mobile-tab-bar" style={{
      display: 'none',
      position: 'fixed',
      bottom: 0,
      left: 0,
      right: 0,
      height: '64px',
      backgroundColor: 'var(--bg-card)',
      borderTop: '1px solid var(--border-color)',
      zIndex: 990,
      boxShadow: '0 -4px 20px rgba(0, 0, 0, 0.08)',
      justifyContent: 'space-around',
      alignItems: 'center',
      padding: '0 0.25rem'
    }}>
      {tabs.map((tab) => {
        const isActive = view === tab.id;
        const label = lang === 'fr' ? tab.labelFr : tab.labelWo;

        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              if (tab.id === 'chatbot') {
                window.dispatchEvent(new Event('open-zahara-chat'));
                if (setChatOpen) setChatOpen(true);
              } else {
                setView(tab.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              color: isActive ? 'var(--primary)' : 'var(--text-muted)',
              fontSize: '0.67rem',
              fontWeight: isActive ? '700' : '500',
              cursor: 'pointer',
              padding: '0.3rem 0',
              gap: '0.18rem',
              whiteSpace: 'nowrap',
              transition: 'all 0.15s ease'
            }}
          >
            <span style={{ fontSize: '1.15rem', lineHeight: 1 }}>{tab.icon}</span>
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
