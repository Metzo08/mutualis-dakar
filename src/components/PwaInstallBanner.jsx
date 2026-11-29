import { useState, useEffect } from 'react';
import ProIcon from './ProIcon';

export default function PwaInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [visible, setVisible] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    // Ne pas afficher si l'app est déjà installée (mode standalone)
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    if (isStandalone) return;

    const dismissedAt = Number(sessionStorage.getItem('senmutuelles-pwa-dismissed') || '0');
    if (dismissedAt > 0) return;

    const ua = window.navigator.userAgent || '';
    const iosDevice = /iPad|iPhone|iPod/.test(ua) && !window.MSStream;
    setIsIos(iosDevice);

    // Sur iOS, proposer immédiatement la bannière d'ajout à l'écran d'accueil
    if (iosDevice) {
      setVisible(true);
    }

    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
      setVisible(true);
    };

    const onAppInstalled = () => {
      setVisible(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    // Fallback Android/mobile : afficher la bannière même si l'événement tarde légèrement
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const timer = setTimeout(() => {
      if (isMobile) setVisible(true);
    }, 1800);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      setInstalling(true);
      try {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        if (choice && choice.outcome === 'accepted') {
          setVisible(false);
        }
      } catch {
        /* ignore */
      } finally {
        setInstalling(false);
        setDeferredPrompt(null);
      }
      return;
    }
    alert(
      isIos
        ? 'Sur iPhone/iPad : touchez le bouton Partager (↑) en bas de Safari, puis sélectionnez « Sur l\'écran d\'accueil ».'
        : 'Dans le menu de votre navigateur (⋮ en haut à droite), sélectionnez « Installer l\'application » ou « Ajouter à l\'écran d\'accueil ».'
    );
  };

  const handleDismiss = () => {
    try {
      sessionStorage.setItem('senmutuelles-pwa-dismissed', String(Date.now()));
    } catch {}
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <div
      style={{
        position: 'fixed',
        top: '12px',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'calc(100% - 24px)',
        maxWidth: '520px',
        zIndex: 99998,
        background: 'linear-gradient(135deg, #065f46 0%, #059669 100%)',
        color: '#ffffff',
        borderRadius: '16px',
        padding: '0.8rem 1rem',
        boxShadow: '0 14px 36px rgba(5, 150, 105, 0.42)',
        border: '1.5px solid rgba(255, 255, 255, 0.28)',
        display: 'flex',
        alignItems: 'center',
        gap: '0.8rem'
      }}
    >
      <img
        src="/favicon-sphere.png"
        alt="SenMutuelles"
        style={{ width: '44px', height: '44px', borderRadius: '12px', background: '#ffffff', padding: '2px', flexShrink: 0, objectFit: 'contain' }}
      />
      <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <div style={{ fontWeight: 850, fontSize: '0.9rem', lineHeight: 1.2 }}>
          Installer l&apos;application SenMutuelles
        </div>
        <div style={{ fontSize: '0.74rem', opacity: 0.92, lineHeight: 1.3, marginTop: '2px' }}>
          {isIos
            ? 'Touchez Partager (↑) puis « Sur l\'écran d\'accueil »'
            : 'Accès rapide à votre carte QR, paiements et soins CSU'}
        </div>
      </div>
      <button
        type="button"
        onClick={handleInstallClick}
        disabled={installing}
        style={{
          background: '#ffffff',
          color: '#047857',
          border: 'none',
          borderRadius: '10px',
          padding: '0.48rem 0.85rem',
          fontWeight: 800,
          fontSize: '0.78rem',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
          flexShrink: 0
        }}
      >
        {installing ? '...' : 'Installer'}
      </button>
      <button
        type="button"
        onClick={handleDismiss}
        aria-label="Fermer"
        style={{
          background: 'rgba(255,255,255,0.18)',
          color: '#ffffff',
          border: 'none',
          borderRadius: '50%',
          width: '28px',
          height: '28px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          flexShrink: 0
        }}
      >
        <ProIcon name="x" size={14} />
      </button>
    </div>
  );
}
