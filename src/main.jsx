import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import App from './App.jsx';
import { isValidLanIp, rememberLanIp } from './utils/lanIp';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      gcTime: 10 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1
    }
  }
});

// Apprentissage silencieux de l'IP LAN du PC (QR codes des cartes CSU).
// Tant que le backend n'a pas répondu, src/utils/lanIp.js interroge
// lui-même /api/lan-ip — cette requête est donc un simple préchauffage.
try {
  const host = (typeof window !== 'undefined' && window.location && window.location.hostname) || '';
  const isLocalLanDev =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^192\.168\.|^10\.|^172\.(1[6-9]|2\d|3[01])\./.test(host);
  const apiBase = (typeof window !== 'undefined' && window.API_BASE_URL) || '';

  if (isLocalLanDev) fetch(`${apiBase}/api/lan-ip`)
    .then(res => (res && res.ok) ? res.json() : null)
    .then(data => {
      // On n'écrit que si le backend renvoie une vraie adresse : y mettre
      // 'localhost' ou null produirait un QR illisible sur le téléphone.
      if (data && isValidLanIp(data.ip)) {
        rememberLanIp(data.ip);
      }
    })
    .catch(() => {});
// eslint-disable-next-line no-unused-vars -- garde-fou volontaire : le préchauffage LAN ne doit jamais interrompre le démarrage de l'application.
} catch (e) {}

// Purge du service worker de dev obsolète : les anciens caches servaient une
// version périmée de l'application (les corrections semblaient « ne rien
// changer »). Uniquement en dev — le mode hors-ligne PWA reste intact en prod.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  (async () => {
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    // eslint-disable-next-line no-unused-vars -- purge du cache Best-Effort : un échec ici ne doit pas bloquer le rendu.
    } catch (e) { /* silencieux */ }
  })();
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>
);
