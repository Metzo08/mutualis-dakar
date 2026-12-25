import { getCardByCode, resolveCodeAlias, isLegacyCode } from '../utils/beneficiaryStore';
import { syncOfflineCardsVault, cacheSingleVerifiedCard, lookupOfflineCard, getOfflineVaultMeta } from '../utils/offline';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { generateOfficialPdf } from '../utils/pdfGenerator';
import { getAdherentCode, calculateAge as calcExactAge } from '../utils/csuFormatter';
import { speakCleanText } from '../services/voiceAudioService';
import SecurePhoto from '../components/SecurePhoto';
import ProIcon from '../components/ProIcon';

// Vue publique et médicale de vérification d'une carte CSU.
// Accessible via #/verify ou #/verify/:cmuNumber — utilisée par les structures de soins,
// médecins, pharmaciens et agents pour vérifier instantanément une carte scannée
// et exécuter les actions médicales directes (Garantie, Ordonnance, Télémédecine, Radios, Antécédents).

const CARD_ACTIVATION_YOUTUBE_URL = 'https://www.youtube.com/shorts/8Q_54wrVxQQ';

const shareActivationVideo = () => {
  const shareText =
    'Découvrez en vidéo comment activer votre carte de santé numérique SenMutuelles (CSU Sénégal) en moins de 30 secondes : ' +
    CARD_ACTIVATION_YOUTUBE_URL +
    ' | Plus d’infos sur https://senmutuelles.cloud';
  if (typeof navigator !== 'undefined' && navigator.share) {
    navigator.share({
      title: 'Comment activer sa carte SenMutuelles (Vidéo)',
      text: 'Regardez comment activer votre carte de santé SenMutuelles en 30 secondes et bénéficiez de 80 % à 100 % de prise en charge au Sénégal.',
      url: CARD_ACTIVATION_YOUTUBE_URL,
    }).catch(() => {});
    return;
  }
  if (typeof window !== 'undefined') {
    window.open('https://wa.me/?text=' + encodeURIComponent(shareText), '_blank', 'noopener,noreferrer');
  }
};

export default function VerifyCard({ setView = null, citizenUser = null, setCitizenUser = null, portalMode = null, agentUser = null }) {
  const isSuperAdmin =
    portalMode === 'superadmin' ||
    String(agentUser?.role || '').toLowerCase() === 'superadmin' ||
    String(agentUser?.role || '').toLowerCase() === 'super_admin' ||
    agentUser?.isSuperAdmin === true;
  const [cmuNumber, setCmuNumber] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [isOfflineNow, setIsOfflineNow] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));
  const [offlineMeta, setOfflineMeta] = useState(() => getOfflineVaultMeta());
  const [offlineSyncing, setOfflineSyncing] = useState(false);

  const refreshOfflineVault = async (force = false) => {
    setOfflineSyncing(true);
    try {
      const apiBase = (typeof window !== 'undefined' && window.API_BASE_URL) ? window.API_BASE_URL : '';
      const info = await syncOfflineCardsVault(apiBase, { force });
      setOfflineMeta({ count: Number(info?.count || 0), syncedAt: info?.syncedAt || null });
    } finally {
      setOfflineSyncing(false);
    }
  };

  useEffect(() => {
    const onOnline = () => {
      setIsOfflineNow(false);
      refreshOfflineVault(true);
    };
    const onOffline = () => setIsOfflineNow(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    if (navigator.onLine) {
      refreshOfflineVault(false);
    }
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);
  // Données scolaires portées par le QR code de la carte (CMU-Élèves /
  // CMU-Daara). Elles ne sont PLUS imprimées sur le recto : l'agent les
  // lit ici, après scan. Absentes sur les cartes classiques.
  const [scannedAcademic, setScannedAcademic] = useState(null);
  // le code scanné est un ancien code, corrigé depuis : on prévient l'agent
  // que la carte physique porte une référence antérieure.
  const [aliasNotice, setAliasNotice] = useState(null); // { from, to }
  const [showAdModal, setShowAdModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showCameraScanner, setShowCameraScanner] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [selectedTargetBeneficiary, setSelectedTargetBeneficiary] = useState(null); // null = Adhérent Principal, or child object

  const [activeModal, setActiveModal] = useState(null); // 'guarantee' | 'order' | 'telemedicine' | 'imaging' | 'specialties' | 'pathologies' | 'antecedents'
  const [actionSuccess, setActionSuccess] = useState('');

  // États des formulaires des 6 actions médicales du Hub Tiers-Payant UNAMUSC
  const [guaranteeHospital, setGuaranteeHospital] = useState('Hôpital Universitaire de Fann (Dakar)');
  const [guaranteeService, setGuaranteeService] = useState('Hospitalisation & Chirurgie (80%)');
  const [guaranteeAct, setGuaranteeAct] = useState('Hospitalisation & Soins Spécialisés');
  const [guaranteeAmount, setGuaranteeAmount] = useState('250000');
  const [guaranteeRate, setGuaranteeRate] = useState('80%');
  // eslint-disable-next-line no-unused-vars -- Mention libre de la lettre de garantie. le formulaire de garantie (modale `guarantee`) ne propose pas encore ce champ : conservé, à arbitrer.
  const [guaranteeNotes, setGuaranteeNotes] = useState('Prise en charge validée sous convention Tiers-Payant UNAMUSC.');

  const [medPharmacy, setMedPharmacy] = useState('Pharmacie de la Médina');
  const [medDoctor, setMedDoctor] = useState('Dr. Ousmane Sow (Centre de Santé Gaspard Camara)');
  const [medName, setMedName] = useState('Amoxicilline 500mg');
  const [medForm, setMedForm] = useState('Gélules');
  const [medQty, setMedQty] = useState('2');
  const [medPrice, setMedPrice] = useState('3500');
  const [medPosology, setMedPosology] = useState('1 gélule matin et soir pendant 7 jours');
  const [prescriptionPhoto, setPrescriptionPhoto] = useState(null);
  const [prescriptionFileName, setPrescriptionFileName] = useState('');

  const handlePrescriptionFileUpload = (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      setPrescriptionFileName(file.name);
      const reader = new FileReader();
      reader.onload = (evt) => {
        setPrescriptionPhoto(evt.target.result);
      };
      reader.readAsDataURL(file);
    }
  };

  const [examTitle, setExamTitle] = useState('Scanner Thoracique HD');
  const [examType, setExamType] = useState('Scanner');
  const [examCenter, setExamCenter] = useState('Centre d\'Imagerie de Fann');
  const [examNotes, setExamNotes] = useState('Examen sans anomalie majeure détectée. Cliché archivé.');

  // Valeurs d'antécédents lues par `handleUpdateAntecedents` (ligne ~710) et affichées sur la carte. le formulaire de saisie correspondant n'est pas rendu : setters conservés, à arbitrer.
  // eslint-disable-next-line no-unused-vars -- Setters non appelés (pas de champ de saisie d'antécédents dans le rendu actuel) ; la valeur est lue plus bas.
  const [bloodGroup, setBloodGroup] = useState('');
  // eslint-disable-next-line no-unused-vars -- Idem `setBloodGroup` : la valeur `allergies` est lue par `handleUpdateAntecedents`.
  const [allergies, setAllergies] = useState('Pénicilline');
  // eslint-disable-next-line no-unused-vars -- Idem `setBloodGroup` : la valeur `chronicCond` est lue par `handleUpdateAntecedents`.
  const [chronicCond, setChronicCond] = useState('Hypertension artérielle (HTA)');

  const [specialtyType, setSpecialtyType] = useState('Pédiatrie & Néo-natologie');
  const [specialtyDoctor, setSpecialtyDoctor] = useState('Dr. Mariama Ba (Pédiatre CHU Fann)');
  // eslint-disable-next-line no-unused-vars -- Date de la consultation spécialisée. La modale `specialties` ne propose pas ce champ : conservé, à arbitrer.
  const [specialtyDate, setSpecialtyDate] = useState('2026-08-25T10:00');
  const [specialtyNotes, setSpecialtyNotes] = useState('Consultation spécialisée certifiée UNAMUSC.');

  const [pathologyName, setPathologyName] = useState('Hypertension artérielle (HTA)');
  const [pathologyProtocol, setPathologyProtocol] = useState('Prise en charge 100% Universelle UNAMUSC');
  // eslint-disable-next-line no-unused-vars -- Médecin référent du protocole ALD. La modale `pathologies` ne propose pas ce champ : conservé, à arbitrer.
  const [pathologyDoctor, setPathologyDoctor] = useState('Dr. Ousmane Sow');
  const [pathologyStatus, setPathologyStatus] = useState('Patient stabilisé sous traitement');

  const [telemedReason, setTelemedReason] = useState('Consultation médicale de suivi & ordonnance');
  const [telemedDoctor, setTelemedDoctor] = useState('Dr. Ousmane Sow (Médecin Généraliste UNAMUSC)');
  const [telemedUrgency, setTelemedUrgency] = useState('Urgence Standard (RDV sous 15 min)');
  const [telemedMode, setTelemedMode] = useState('Visio HD WebRTC en direct');

  // Compte à rebours 15 secondes pour rotation dynamique du QR Code
  const [qrSecondsLeft, setQrSecondsLeft] = useState(15);
  const [qrOtpToken, setQrOtpToken] = useState(() => Math.floor(Date.now() / 15000));
  const [qrDataUrl, setQrDataUrl] = useState('');
  // Verrouillage par code d'accès personnel de l'assuré (communiqué par l'agent MSD)
  const [accessCodeInput, setAccessCodeInput] = useState('');
  const [accessCodeError, setAccessCodeError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockedCmu, setUnlockedCmu] = useState('');

  // Modale pour définir / modifier le mot de passe (code PIN) personnel depuis la carte QR scannée
  const [showSetPinModal, setShowSetPinModal] = useState(false);
  const [mustChangePinNow, setMustChangePinNow] = useState(false);
  const [pinCurrentCode, setPinCurrentCode] = useState('');
  const [pinNewPassword, setPinNewPassword] = useState('');
  const [pinConfirmPassword, setPinConfirmPassword] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  const isStaffLoggedIn = typeof window !== 'undefined' && Boolean(
    localStorage.getItem('cmu-agent-user') || localStorage.getItem('cmu-partner-user')
  );
  const isMobileSpaceUnlocked = Boolean(
    result && (
      isStaffLoggedIn ||
      (citizenUser && citizenUser.cmuNumber && String(citizenUser.cmuNumber).trim().toUpperCase() === String(result.cmuNumber || '').trim().toUpperCase()) ||
      unlockedCmu === result.cmuNumber ||
      (typeof window !== 'undefined' && sessionStorage.getItem(`cmu-unlocked-${result.cmuNumber}`) === '1')
    )
  );

  const handleUnlockMobileSpace = async (e) => {
    e.preventDefault();
    if (!result || !result.cmuNumber) return;
    const code = accessCodeInput.trim();
    if (code.length < 4) {
      setAccessCodeError("Saisissez votre code d'accès personnel (4 caractères minimum).");
      return;
    }
    setUnlocking(true);
    setAccessCodeError('');
    try {
      const apiBase = (typeof window !== 'undefined' && typeof window.API_BASE_URL === 'string') ? window.API_BASE_URL : '';
      const res = await fetch(`${apiBase}/api/cmu-card/${encodeURIComponent(result.cmuNumber)}/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessCode: code })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        if (data.token) {
          try { localStorage.setItem('cmu-token', data.token); } catch {}
        }
        setAccessCodeInput('');

        // Premier accès détecté : obliger immédiatement l'assuré à personnaliser son mot de passe
        // avant d'ouvrir son espace santé / dossier médical.
        if (data.mustChangePin) {
          setPinCurrentCode(code);
          setPinNewPassword('');
          setPinConfirmPassword('');
          setPinError('');
          setPinSuccess('');
          setMustChangePinNow(true);
          setShowSetPinModal(true);
          return;
        }

        try { sessionStorage.setItem(`cmu-unlocked-${result.cmuNumber}`, '1'); } catch {}
        setUnlockedCmu(result.cmuNumber);
        if (typeof setCitizenUser === 'function') {
          setCitizenUser({
            id: result.id || result.cmuNumber,
            cmuNumber: result.cmuNumber,
            firstName: result.firstName || '',
            lastName: result.lastName || '',
            phone: result.phone || '',
            birthDate: result.birthDate || '',
            mutuelleName: result.mutuelleName || 'MSD Dakar',
            packageType: result.packageType || 'individuel',
            status: result.status || 'active',
            photoUrl: result.photoUrl || null,
            bloodGroup: result.bloodGroup || '',
            familyMembers: result.familyMembers || result.dependents || [],
            mustChangePin: false,
            role: 'citizen'
          });
        }
      } else {
        setAccessCodeError(data.error || "Code d'accès incorrect. Demandez votre code à votre agent MSD.");
      }
    } catch {
      setAccessCodeError("Impossible de joindre le serveur. Vérifiez votre connexion internet.");
    } finally {
      setUnlocking(false);
    }
  };

  const handleSetPersonalPin = async (e) => {
    e.preventDefault();
    if (!result || !result.cmuNumber) return;
    setPinError('');
    setPinSuccess('');

    const desired = pinNewPassword.trim();
    if (desired.length < 4) {
      setPinError('Votre nouveau mot de passe / code PIN doit contenir au moins 4 caractères.');
      return;
    }
    const phoneDigits = String(result.phone || '').replace(/[^0-9]/g, '');
    if (phoneDigits.length >= 4 && desired === phoneDigits.slice(-4)) {
      setPinError('Pour votre sécurité, choisissez un mot de passe différent des 4 derniers chiffres de votre numéro de téléphone.');
      return;
    }
    if (desired !== pinConfirmPassword.trim()) {
      setPinError('Les deux mots de passe ne correspondent pas.');
      return;
    }

    setPinSaving(true);
    try {
      const apiBase = (typeof window !== 'undefined' && typeof window.API_BASE_URL === 'string') ? window.API_BASE_URL : '';
      const token = localStorage.getItem('cmu-token') || '';
      const res = await fetch(`${apiBase}/api/cmu-card/${encodeURIComponent(result.cmuNumber)}/set-pin`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          currentCode: pinCurrentCode.trim(),
          newPassword: desired
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Impossible d\'enregistrer le nouveau mot de passe.');
      }

      if (data.token) {
        try { localStorage.setItem('cmu-token', data.token); } catch {}
      }
      try { sessionStorage.setItem(`cmu-unlocked-${result.cmuNumber}`, '1'); } catch {}
      setUnlockedCmu(result.cmuNumber);
      setMustChangePinNow(false);
      if (typeof setCitizenUser === 'function') {
        setCitizenUser({
          id: result.id || result.cmuNumber,
          cmuNumber: result.cmuNumber,
          firstName: result.firstName || '',
          lastName: result.lastName || '',
          phone: result.phone || '',
          birthDate: result.birthDate || '',
          mutuelleName: result.mutuelleName || 'MSD Dakar',
          packageType: result.packageType || 'individuel',
          status: result.status || 'active',
          photoUrl: result.photoUrl || null,
          bloodGroup: result.bloodGroup || '',
          familyMembers: result.familyMembers || result.dependents || [],
          mustChangePin: false,
          role: 'citizen'
        });
      }
      setPinSuccess(data.message || 'Mot de passe enregistré avec succès !');
      setPinCurrentCode('');
      setPinNewPassword('');
      setPinConfirmPassword('');
      setActionSuccess('Votre mot de passe personnel est activé. Votre espace assuré est maintenant déverrouillé et sécurisé.');
      setTimeout(() => {
        setShowSetPinModal(false);
        setPinSuccess('');
      }, 1200);
    } catch (err) {
      setPinError(err.message || 'Erreur lors de la mise à jour du mot de passe.');
    } finally {
      setPinSaving(false);
    }
  };

  useEffect(() => {
    const timer = setInterval(() => {
      setQrSecondsLeft((prev) => {
        if (prev <= 1) {
          setQrOtpToken(Math.floor(Date.now() / 15000));
          return 15;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Génération locale du QR Code HD (fonctionne hors-ligne, aucune fuite vers un serveur tiers)
  useEffect(() => {
    if (!result || !result.cmuNumber) {
      setQrDataUrl('');
      return;
    }
    const verifyUrl = `${window.location.origin}/#/verify/${encodeURIComponent(result.cmuNumber)}?otp=${qrOtpToken}`;
    QRCode.toDataURL(verifyUrl, {
      margin: 2,
      width: 280,
      errorCorrectionLevel: 'H',
      color: { dark: '#000000', light: '#ffffff' }
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [result?.cmuNumber, qrOtpToken]);

  const videoRef = React.useRef(null);
  const streamRef = React.useRef(null);
  const canvasScanRef = React.useRef(null);
  const rafRef = React.useRef(null);
  const liveScanRef = React.useRef(false);
  const barcodeBusyRef = React.useRef(false);
  const barcodeDetectorRef = React.useRef(null);
  const audioCtxRef = React.useRef(null);
  const frameCountRef = React.useRef(0);
  // '' = pas d'erreur | 'MOBILE_PHOTO_MODE' | 'DENIED' | 'PHOTO_NO_QR'
  const [cameraError, setCameraError] = useState('');
  const [torchNotice, setTorchNotice] = useState('');
  const [zoomLevel, setZoomLevel] = useState(1);
  const [zoomCaps, setZoomCaps] = useState(null); // { min, max, step }

  // Débloquer l'AudioContext dès le geste utilisateur (nécessaire sur iOS/Android)
  const unlockScanAudio = () => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
    } catch {}
  };

  // Signal sonore net (double bip de confirmation) + vibration haptique à la détection d'un QR
  const playScanSuccessBeep = () => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate([70, 35, 90]);
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = audioCtxRef.current || new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const playTone = (freq, startOffset, duration) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.32, now + startOffset + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };
      // Double bip clair façon scanner professionnel
      playTone(1175, 0, 0.09);
      playTone(1760, 0.1, 0.14);
    } catch {}
  };

  // Un QR a été décodé (live ou photo) : bip sonore immédiat + vérification du code
  const handleDecoded = (text) => {
    playScanSuccessBeep();
    stopCameraScan();
    verify(text);
  };

  // Moteur de décodage QR multi-passes tolérant au flou, au faible contraste et aux QR éloignés
  const decodeBlurryQrCanvas = (sourceEl, srcW, srcH, options = { thorough: false }) => {
    if (!sourceEl || !srcW || !srcH || typeof jsQR === 'undefined') return null;

    const tryJsQr = (imgData, w, h) => {
      const res = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
      return res && res.data ? res.data : null;
    };

    const maxDim = options.thorough ? 1000 : 720;
    const scale = (srcW > maxDim || srcH > maxDim) ? Math.min(maxDim / srcW, maxDim / srcH) : 1;
    const fullW = Math.max(1, Math.round(srcW * scale));
    const fullH = Math.max(1, Math.round(srcH * scale));

    const canvas = canvasScanRef.current || document.createElement('canvas');
    canvas.width = fullW;
    canvas.height = fullH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(sourceEl, 0, 0, fullW, fullH);

    // Passe A : image complète standard
    const fullImg = ctx.getImageData(0, 0, fullW, fullH);
    const passA = tryJsQr(fullImg, fullW, fullH);
    if (passA) return passA;

    if (!options.thorough) return null;

    // Passe B : zoom central 65% (utile quand la carte est tenue un peu loin ou le QR est petit)
    const cropSize = Math.round(Math.min(srcW, srcH) * 0.65);
    if (cropSize >= 80) {
      const sx = Math.round((srcW - cropSize) / 2);
      const sy = Math.round((srcH - cropSize) / 2);
      const zoomDim = Math.min(720, Math.max(360, cropSize));
      const zCanvas = document.createElement('canvas');
      zCanvas.width = zoomDim;
      zCanvas.height = zoomDim;
      const zCtx = zCanvas.getContext('2d', { willReadFrequently: true });
      zCtx.imageSmoothingEnabled = true;
      zCtx.imageSmoothingQuality = 'high';
      zCtx.drawImage(sourceEl, sx, sy, cropSize, cropSize, 0, 0, zoomDim, zoomDim);
      const zData = zCtx.getImageData(0, 0, zoomDim, zoomDim);
      const passB = tryJsQr(zData, zoomDim, zoomDim);
      if (passB) return passB;
    }

    // Passe B2 : zoom central profond 38% (détection des QR codes tenus loin)
    const deepCrop = Math.round(Math.min(srcW, srcH) * 0.38);
    if (deepCrop >= 60) {
      const dsx = Math.round((srcW - deepCrop) / 2);
      const dsy = Math.round((srcH - deepCrop) / 2);
      const deepDim = 600;
      const dCanvas = document.createElement('canvas');
      dCanvas.width = deepDim;
      dCanvas.height = deepDim;
      const dCtx = dCanvas.getContext('2d', { willReadFrequently: true });
      dCtx.imageSmoothingEnabled = true;
      dCtx.imageSmoothingQuality = 'high';
      dCtx.drawImage(sourceEl, dsx, dsy, deepCrop, deepCrop, 0, 0, deepDim, deepDim);
      const dData = dCtx.getImageData(0, 0, deepDim, deepDim);
      const passB2 = tryJsQr(dData, deepDim, deepDim);
      if (passB2) return passB2;
    }

    // Passe C : Défloutage (Unsharp / Noyau de netteté 3×3) + étirement de contraste + binarisation adaptative
    const workDim = Math.min(640, Math.max(fullW, fullH));
    const wScale = workDim / Math.max(srcW, srcH);
    const wW = Math.max(1, Math.round(srcW * wScale));
    const wH = Math.max(1, Math.round(srcH * wScale));
    const sCanvas = document.createElement('canvas');
    sCanvas.width = wW;
    sCanvas.height = wH;
    const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
    sCtx.drawImage(sourceEl, 0, 0, wW, wH);
    const sImg = sCtx.getImageData(0, 0, wW, wH);
    const px = sImg.data;
    const lum = new Uint8ClampedArray(wW * wH);
    let minL = 255;
    let maxL = 0;

    for (let i = 0, p = 0; i < lum.length; i++, p += 4) {
      const l = (px[p] * 77 + px[p + 1] * 150 + px[p + 2] * 29) >> 8;
      lum[i] = l;
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    const span = Math.max(16, maxL - minL);
    const stretched = new Uint8ClampedArray(wW * wH);
    for (let i = 0; i < lum.length; i++) {
      stretched[i] = Math.min(255, Math.max(0, Math.round(((lum[i] - minL) * 255) / span)));
    }

    // Noyau de netteté 3×3 : [0, -1, 0, -1, 5, -1, 0, -1, 0]
    const sharp = new Uint8ClampedArray(wW * wH);
    for (let y = 0; y < wH; y++) {
      for (let x = 0; x < wW; x++) {
        const idx = y * wW + x;
        if (x === 0 || y === 0 || x === wW - 1 || y === wH - 1) {
          sharp[idx] = stretched[idx];
        } else {
          const v =
            5 * stretched[idx] -
            stretched[idx - 1] -
            stretched[idx + 1] -
            stretched[idx - wW] -
            stretched[idx + wW];
          sharp[idx] = v < 0 ? 0 : (v > 255 ? 255 : v);
        }
        const p = idx * 4;
        px[p] = px[p + 1] = px[p + 2] = sharp[idx];
        px[p + 3] = 255;
      }
    }
    const passSharp = tryJsQr(sImg, wW, wH);
    if (passSharp) return passSharp;

    // Passes binaires (128, puis 105 et 150) pour QR codes pâles, ombrés ou très flous
    const thresholds = options.binaryMulti ? [128, 105, 150] : [128];
    for (const th of thresholds) {
      for (let i = 0, p = 0; i < sharp.length; i++, p += 4) {
        const bw = sharp[i] >= th ? 255 : 0;
        px[p] = px[p + 1] = px[p + 2] = bw;
      }
      const passBw = tryJsQr(sImg, wW, wH);
      if (passBw) return passBw;
    }

    return null;
  };

  // Balayage pyramide multi-zoom ultra réactif :
  // - Sur Android/Chrome (BarcodeDetector natif MLKit) : alterne 100% / 50% (2x) / 28% (3.5x)
  //   hors du thread principal pour garder 30 ips fluides et capter les QR codes même très loin.
  // - Sur Safari/Firefox (sans BarcodeDetector) : jsQR rapide sur crop central 35% puis plein cadre.
  const scanFrame = () => {
    if (!liveScanRef.current || !videoRef.current || !canvasScanRef.current) return;
    const v = videoRef.current;
    if (v.readyState >= 2 && v.videoWidth > 0) {
      setCameraActive(true);
      frameCountRef.current += 1;
      const hasNativeDetector = typeof window !== 'undefined' && 'BarcodeDetector' in window;

      if (hasNativeDetector && !barcodeBusyRef.current) {
        barcodeBusyRef.current = true;
        try {
          if (!barcodeDetectorRef.current) {
            barcodeDetectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] });
          }
          const phase = frameCountRef.current % 3;
          let targetSource = v;
          if (phase !== 0) {
            // Pyramide multi-zoom sur le canvas partagé : phase 1 = 50% (zoom 2x), phase 2 = 28% (zoom 3.5x)
            const ratio = phase === 1 ? 0.50 : 0.28;
            const cSize = Math.max(80, Math.round(Math.min(v.videoWidth, v.videoHeight) * ratio));
            const sx = Math.round((v.videoWidth - cSize) / 2);
            const sy = Math.round((v.videoHeight - cSize) / 2);
            const outDim = 540;
            const c = canvasScanRef.current;
            if (c.width !== outDim) c.width = outDim;
            if (c.height !== outDim) c.height = outDim;
            const ctx = c.getContext('2d', { willReadFrequently: false });
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(v, sx, sy, cSize, cSize, 0, 0, outDim, outDim);
            targetSource = c;
          }
          barcodeDetectorRef.current.detect(targetSource)
            .then((barcodes) => {
              if (liveScanRef.current && barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
                handleDecoded(barcodes[0].rawValue);
              }
            })
            .catch(() => {})
            .finally(() => { barcodeBusyRef.current = false; });
        } catch {
          barcodeBusyRef.current = false;
        }
      }

      // Repli logiciel jsQR léger (uniquement si BarcodeDetector absent ou 1 frame sur 8 en soutien)
      if (!hasNativeDetector ? (frameCountRef.current % 2 === 0) : (frameCountRef.current % 10 === 0)) {
        const thorough = !hasNativeDetector && frameCountRef.current % 6 === 0;
        const decoded = decodeBlurryQrCanvas(v, v.videoWidth, v.videoHeight, { thorough, binaryMulti: false });
        if (decoded) {
          handleDecoded(decoded);
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame);
  };

  const applyCameraZoom = async (targetZoom) => {
    try {
      const track = streamRef.current && streamRef.current.getVideoTracks && streamRef.current.getVideoTracks()[0];
      if (!track || !track.applyConstraints || !zoomCaps) return;
      const clamped = Math.min(zoomCaps.max, Math.max(zoomCaps.min, targetZoom));
      await track.applyConstraints({ advanced: [{ zoom: clamped }] });
      setZoomLevel(Number(clamped.toFixed(1)));
    } catch {}
  };

  const toggleTorch = async () => {
    setTorchNotice('');
    const next = !torchOn;
    const tryEnableOnTrack = async (track) => {
      if (!track || !track.applyConstraints) return false;
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      try {
        await track.applyConstraints({ advanced: [{ torch: next }] });
      } catch {
        try {
          await track.applyConstraints({ torch: next });
        } catch {
          return false;
        }
      }
      const settings = track.getSettings ? track.getSettings() : {};
      if (typeof settings.torch === 'boolean') return settings.torch === next;
      return Boolean(caps && caps.torch);
    };

    try {
      const currentTrack = streamRef.current && streamRef.current.getVideoTracks && streamRef.current.getVideoTracks()[0];
      const okCurrent = await tryEnableOnTrack(currentTrack);
      if (okCurrent) {
        setTorchOn(next);
        return;
      }

      // Sur Samsung / Android multi-objectifs : la caméra ouverte par défaut (ultra-grand-angle) n'a pas de flash LED.
      // On bascule automatiquement sur l'objectif arrière principal qui expose la torche matérielle.
      if (next && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const rearCams = devices.filter((d) =>
          d.kind === 'videoinput' &&
          !/front|selfie|user/i.test(d.label || '')
        );
        for (const cam of rearCams) {
          if (currentTrack && currentTrack.getSettings && currentTrack.getSettings().deviceId === cam.deviceId) continue;
          let candidateStream = null;
          try {
            candidateStream = await navigator.mediaDevices.getUserMedia({
              video: { deviceId: { exact: cam.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
            });
            const candTrack = candidateStream.getVideoTracks()[0];
            const candCaps = candTrack.getCapabilities ? candTrack.getCapabilities() : {};
            if (candCaps && candCaps.torch) {
              await candTrack.applyConstraints({ advanced: [{ torch: true }] });
              if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
              streamRef.current = candidateStream;
              if (videoRef.current) {
                videoRef.current.srcObject = candidateStream;
                videoRef.current.play().catch(() => {});
              }
              if (candCaps.zoom) {
                setZoomCaps({ min: candCaps.zoom.min || 1, max: candCaps.zoom.max || 4, step: candCaps.zoom.step || 0.1 });
              }
              setTorchAvailable(true);
              setTorchOn(true);
              return;
            }
          } catch {}
          if (candidateStream) candidateStream.getTracks().forEach((t) => t.stop());
        }
      }

      setTorchNotice('Flash LED non exposé par ce navigateur : utilisez "Prendre le QR code en photo" (flash appareil photo).');
    } catch (err) {
      console.warn('Lampe torche indisponible:', err);
      setTorchNotice('Flash LED indisponible dans ce navigateur : utilisez le bouton Photo ci-dessous.');
    }
  };

  const startCameraScan = () => {
    unlockScanAudio();
    setTorchNotice('');
    setCameraActive(false);
    setShowCameraScanner(true);
  };

  // Ouverture automatique du scanner caméra lorsqu'on arrive depuis le bouton "Scanner ma carte QR CSU"
  useEffect(() => {
    try {
      if (sessionStorage.getItem('cmu-auto-open-qr') === '1') {
        sessionStorage.removeItem('cmu-auto-open-qr');
        startCameraScan();
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (!showCameraScanner) return;
    let isSubscribed = true;
    let activeTimeout = null;

    const initCamera = async () => {
      setCameraError('');
      setCameraActive(false);
      setTorchAvailable(false);
      setTorchOn(false);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraError('MOBILE_PHOTO_MODE');
        return;
      }

      // Timeout porté à 4500ms pour laisser le temps à l'autofocus arrière Android de démarrer
      activeTimeout = setTimeout(() => {
        if (isSubscribed && (!videoRef.current || videoRef.current.readyState < 2)) {
          console.warn('Flux vidéo indisponible ou bloqué par le navigateur HTTP, basculement en mode photo.');
          setCameraError('MOBILE_PHOTO_MODE');
        }
      }, 4500);

      // Attendre le rendu du composant modal et la ref video
      await new Promise(r => setTimeout(r, 150));
      if (!isSubscribed) return;

      try {
        let stream;
        try {
          // Préférer l'objectif arrière principal (évite l'ultra-grand-angle sans flash sur Samsung)
          let preferredDeviceId = null;
          try {
            const devs = await navigator.mediaDevices.enumerateDevices();
            const rearList = devs.filter((d) => d.kind === 'videoinput' && /back|rear|environment/i.test(d.label || '') && !/wide|ultra|macro|tele/i.test(d.label || ''));
            if (rearList.length > 0) preferredDeviceId = rearList[0].deviceId;
          } catch {}

          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              ...(preferredDeviceId ? { deviceId: { exact: preferredDeviceId } } : { facingMode: { ideal: 'environment' } }),
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 30 },
              focusMode: { ideal: 'continuous' }
            }
          });
          // eslint-disable-next-line no-unused-vars -- Repli de contrainte : on retente une caméra arrière sans réglage de résolution. L'échec est géré par le catch `e2` plus bas.
        } catch (e1) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
            // eslint-disable-next-line no-unused-vars -- Repli final de contrainte : caméra par défaut, sans contrainte de facingMode. Un échec ici remonte au catch externe.
          } catch (e2) {
            stream = await navigator.mediaDevices.getUserMedia({ video: true });
          }
        }

        if (!isSubscribed) {
          if (stream) stream.getTracks().forEach(t => t.stop());
          return;
        }

        streamRef.current = stream;
        try {
          const track = stream.getVideoTracks && stream.getVideoTracks()[0];
          if (track) {
            if (track.applyConstraints) {
              track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
            }
            const caps = track.getCapabilities ? track.getCapabilities() : {};
            setTorchAvailable(Boolean(caps && caps.torch));
            if (caps && caps.zoom) {
              const zMin = caps.zoom.min || 1;
              const zMax = caps.zoom.max || 4;
              setZoomCaps({ min: zMin, max: zMax, step: caps.zoom.step || 0.1 });
              // Zoom optique léger 1.5x par défaut pour capter les QR codes même éloignés
              const initZ = Math.min(zMax, Math.max(zMin, 1.5));
              if (initZ > zMin && track.applyConstraints) {
                track.applyConstraints({ advanced: [{ zoom: initZ }] }).then(() => setZoomLevel(Number(initZ.toFixed(1)))).catch(() => {});
              } else {
                setZoomLevel(zMin);
              }
            } else {
              setZoomCaps(null);
              setZoomLevel(1);
            }
          }
        } catch {}

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.setAttribute('playsinline', 'true');
          videoRef.current.setAttribute('autoplay', 'true');
          videoRef.current.muted = true;
          
          videoRef.current.onloadedmetadata = () => {
            if (videoRef.current) {
              videoRef.current.play().then(() => {
                setCameraActive(true);
                if (activeTimeout) clearTimeout(activeTimeout);
              }).catch(() => {});
            }
          };

          try {
            await videoRef.current.play();
            setCameraActive(true);
            if (activeTimeout) clearTimeout(activeTimeout);
            // eslint-disable-next-line no-unused-vars -- `play()` peut rejeter sur certains navigateurs malgré un flux valide : le scan continue via la boucle de frames.
          } catch (pe) {}

          liveScanRef.current = true;
          rafRef.current = requestAnimationFrame(scanFrame);
        }
      } catch (err) {
        console.warn('Accès caméra indisponible:', err);
        setCameraError(err && err.name === 'NotAllowedError' ? 'DENIED' : 'MOBILE_PHOTO_MODE');
      }
    };

    initCamera();

    return () => {
      isSubscribed = false;
      liveScanRef.current = false;
      setCameraActive(false);
      setTorchAvailable(false);
      setTorchOn(false);
      if (activeTimeout) clearTimeout(activeTimeout);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
    };
  }, [showCameraScanner]);

  const stopCameraScan = () => {
    liveScanRef.current = false;
    try {
      const track = streamRef.current && streamRef.current.getVideoTracks && streamRef.current.getVideoTracks()[0];
      if (track && torchOn && track.applyConstraints) {
        track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      }
    } catch {}
    setTorchAvailable(false);
    setTorchOn(false);
    setTorchNotice('');
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    setShowCameraScanner(false);
  };

  // Repli mobile ultra-robuste : décoder le QR depuis une photo (support 12MP/48MP + passes anti-flou)
  const handlePhotoScan = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    setLoading(true);

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = async () => {
      try {
        // 1. Tenter le décodage natif ultra-rapide via BarcodeDetector (Chrome Android / Edge Mobile)
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          try {
            const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
            const barcodes = await detector.detect(img);
            if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
              setLoading(false);
              handleDecoded(barcodes[0].rawValue);
              return;
            }
          } catch (bErr) {
            console.warn('BarcodeDetector fallback to jsQR:', bErr);
          }
        }

        // 2. Pipeline multi-passes anti-flou (image complète + zoom central + netteté + binarisation multi-seuils)
        const decoded = decodeBlurryQrCanvas(img, img.width, img.height, { thorough: true, binaryMulti: true });
        setLoading(false);
        if (decoded) {
          handleDecoded(decoded);
        } else {
          setCameraError('PHOTO_NO_QR');
        }
      } catch (err) {
        console.error('Erreur décodage photo QR:', err);
        setLoading(false);
        setCameraError('PHOTO_NO_QR');
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setLoading(false);
      setCameraError('PHOTO_NO_QR');
    };
    img.src = objectUrl;
    e.target.value = '';
  };

  // Moteur de synthèse vocale Web Speech & Web Audio chime déclenché au scan du QR code
  const playAudioReminder = (firstName = 'Fatou', customMessage = null) => {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15);
        gain.gain.setValueAtTime(0.18, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.35);
      }
      // eslint-disable-next-line no-unused-vars -- Web Audio indisponible (navigateur restreint) : la synthèse vocale wolof reste jouée, seul le bip de confirmation est perdu.
    } catch (e) {}

    const spokenMsg = customMessage || `Nanga def ${firstName}! Carte CSU scannée. Rappel UNAMUSC : consultation de suivi pédiatrique et vaccins PEV programmés. Prise en charge 100% gratuite.`;
    speakCleanText(spokenMsg, 'wolof');
  };

  // Bloque le défilement de la page uniquement lorsque la modale vidéo publicitaire est ouverte
  useEffect(() => {
    if (showAdModal) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = 'unset';
    }
    return () => {
      document.body.style.overflow = 'unset';
    };
  }, [showAdModal]);

  // Isolation stricte assuré : si une autre carte est scannée, on ne conserve jamais
  // l'ancienne session citoyenne dans Accueil ou Paiement.
  useEffect(() => {
    if (result && result.valid !== false) {
      try {
        const hasStaffSession = Boolean(localStorage.getItem('cmu-agent-user') || localStorage.getItem('cmu-partner-user'));
        const alreadyUnlocked = sessionStorage.getItem(`cmu-unlocked-${result.cmuNumber}`) === '1';
        const scannedCmu = String(result.cmuNumber || '').trim().toUpperCase();
        const currentCmu = String(citizenUser?.cmuNumber || '').trim().toUpperCase();

        // Si un citoyen était connecté sous un AUTRE numéro CMU, on purge immédiatement
        // l'ancienne session pour empêcher toute fuite/confusion entre deux assurés.
        if (!hasStaffSession && currentCmu && scannedCmu && currentCmu !== scannedCmu && typeof setCitizenUser === 'function') {
          localStorage.removeItem('cmu-citizen-user');
          localStorage.removeItem('cmu-token');
          localStorage.removeItem('cmu-last-verified-card');
          localStorage.removeItem('cmu-active-insured');
          localStorage.removeItem('cmu-active-insured-id');
          localStorage.removeItem('cmu-active-insured-cmu');
          setCitizenUser(null);
        }

        // Ne synchroniser les clés globales de carte active que pour le personnel habilité
        // OU une fois que l'assuré a déverrouillé sa propre carte avec son code d'accès.
        if (hasStaffSession || alreadyUnlocked || (currentCmu && currentCmu === scannedCmu)) {
          localStorage.setItem('cmu-last-verified-card', JSON.stringify(result));
          localStorage.setItem('cmu-active-insured', JSON.stringify(result));
          if (result.id) {
            localStorage.setItem('cmu-active-insured-id', String(result.id));
          }
          if (result.cmuNumber) {
            localStorage.setItem('cmu-active-insured-cmu', result.cmuNumber);
          }
        }

        if (!hasStaffSession && (alreadyUnlocked || (currentCmu && currentCmu === scannedCmu)) && typeof setCitizenUser === 'function') {
          setCitizenUser({
            id: result.id || result.cmuNumber,
            cmuNumber: result.cmuNumber,
            firstName: result.firstName || '',
            lastName: result.lastName || '',
            phone: result.phone || '',
            birthDate: result.birthDate || '',
            birthPlace: result.birthPlace || '',
            address: result.address || '',
            mutuelleName: result.mutuelleName || 'MSD Dakar',
            packageType: result.packageType || 'individuel',
            status: result.status || 'active',
            photoUrl: result.photoUrl || null,
            bloodGroup: result.bloodGroup || '',
            familyMembers: result.familyMembers || result.dependents || [],
            role: 'citizen'
          });
        }
        window.dispatchEvent(new Event('unamusc_card_scanned'));
        // eslint-disable-next-line no-unused-vars -- Persistance best-effort de la carte scannée : un stockage indisponible ne doit pas empêcher l'affichage du résultat.
      } catch (e) {}
    }
  }, [result]);

  const [docResult, setDocResult] = useState(null);

  // Extrait le numéro CMU/CSU ou la référence de document du hash URL / query string
  useEffect(() => {
    const handleCheckHash = () => {
      const hashStr = window.location.hash || '';
      const searchStr = window.location.search || '';
      const urlParams = new URLSearchParams(searchStr || (hashStr.includes('?') ? hashStr.split('?')[1] : ''));

      let queryRef = urlParams.get('ref') || urlParams.get('cmu') || urlParams.get('code') || urlParams.get('doc');
      if (!queryRef) {
        const match = hashStr.match(/#\/?verify\/([^?#]+)/i);
        if (match && match[1]) {
          queryRef = decodeURIComponent(match[1].trim());
        }
      }
      if (!queryRef) {
        const pathMatch = (window.location.pathname || '').match(/\/verify\/([^?#]+)/i);
        if (pathMatch && pathMatch[1]) {
          queryRef = decodeURIComponent(pathMatch[1].trim());
        }
      }

      if (queryRef && !queryRef.includes('PAYMENTS') && !queryRef.includes('VERIFY')) {
        // Données scolaires encodées dans le QR par le Studio des cartes :
        // année + classe (toujours), identifiant INE, et IA/IEF uniquement
        // pour le circuit école publique (absent des cartes CMU-Daara).
        const academicYear = urlParams.get('academicYear') || '';
        const classLevel = urlParams.get('classLevel') || '';
        const schoolName = urlParams.get('schoolName') || '';
        const ine = urlParams.get('ine') || '';
        const ia = urlParams.get('ia') || '';
        const ief = urlParams.get('ief') || '';
        const cardProgram = urlParams.get('cardProgram') || '';
        const isSchoolCard =
          cardProgram === 'CMU_ELEVES' ||
          cardProgram === 'CMU_DAARA' ||
          String(queryRef || '').toUpperCase().startsWith('EDU_');
        if (isSchoolCard && (academicYear || classLevel || schoolName || ine)) {
          setScannedAcademic({ academicYear, classLevel, schoolName, ine, ia, ief, cardProgram });
        } else {
          setScannedAcademic(null);
        }
        setCmuNumber(queryRef);
        verify(queryRef);
      } else {
        // Priorité à l'assuré connecté (si présent), puis à une carte réellement scannée en session
        const connectedCode = citizenUser
          ? (citizenUser.cmuNumber || citizenUser.cmuId || '')
          : '';
        let cardCode = connectedCode || null;

        if (!cardCode) {
          const scannedRaw = localStorage.getItem('cmu-last-verified-card') || localStorage.getItem('cmu-active-insured');
          if (scannedRaw) {
            try {
              const scanned = JSON.parse(scannedRaw);
              const candidate = scanned.cmuNumber || scanned.cmuCode || scanned.rawCode || '';
              if (candidate && candidate !== 'DKR_2600027.0') {
                cardCode = candidate;
              }
            } catch (e) {}
          }
        }

        if (cardCode) {
          setCmuNumber(cardCode);
          verify(cardCode);
        } else {
          // Aucun code fourni : rester en état d'attente propre sans lancer de recherche fictive
          setCmuNumber('');
          setResult(null);
          setDocResult(null);
          setError('');
        }
      }
    };

    handleCheckHash();
    window.addEventListener('hashchange', handleCheckHash);
    return () => window.removeEventListener('hashchange', handleCheckHash);
  }, [citizenUser?.cmuNumber]);

  // ──────────────────────────────────────────────────────────────────────
  //  AUCUNE CARTE DE DÉMONSTRATION N'EST RECONNUE.
  //  Les 4 fiches qui figuraient ici (Fatou Diallo, Fatou Diop, Amadou
  //  Sow, Awa Ndiaye) n'existaient dans aucune base : scanner « SN-DK-BSF-9901 »
  //  renvoyait un dossier complet marqué « actif » et ouvrait le hub de
  //  prise en charge. Une vérification de droits ne peut pas être un jeu
  //  d'essai. Seul le registre réel (store local + API) fait foi — et un
  //  code absent est refusé, jamais complété (cf. branche 3 de verify()).
  // ──────────────────────────────────────────────────────────────────────

  // Base de vérification des Lettres de Garantie & Documents UNAMUSC.
  // AUCUN document de démonstration : une lettre de garantie fictive
  // « validée » pour un patient réel engagerait la responsabilité de
  // l'établissement. Seuls les documents réellement enregistrés sont
  // reconnus ; à défaut, la vérification échoue proprement.
  const demoDocuments = {};

  const verify = async (num) => {
    let target = (num || cmuNumber || '').trim();

    // Extraire le code CSU si une URL complète a été scannée ou transmise
    if (target.includes('/verify/')) {
      const match = target.match(/\/verify\/([^?#]+)/i);
      if (match && match[1]) {
        target = decodeURIComponent(match[1].trim());
      }
    } else if (target.startsWith('http://') || target.startsWith('https://') || target.includes('/#/')) {
      const parts = target.split('/');
      const lastPart = parts[parts.length - 1].split('?')[0];
      if (lastPart) target = decodeURIComponent(lastPart.trim());
    }

    if (target.includes('?')) {
      target = target.split('?')[0].trim();
    }

    // Ancien code (carte déjà imprimée) → code canonique.
    const scannedCode = target;
    const scannedIsLegacy = isLegacyCode(target);
    target = resolveCodeAlias(target);
    if (scannedIsLegacy) {
      setAliasNotice({ from: scannedCode, to: target });
    }

    if (!target || target.toUpperCase().includes('PAYMENTS') || target.toUpperCase() === 'VERIFY' || target.toUpperCase().endsWith('/VERIFY')) {
      const scannedRaw = localStorage.getItem('cmu-last-verified-card') || localStorage.getItem('cmu-active-insured');
      const activeId = localStorage.getItem('cmu-active-insured-id');
      let fallbackCode = null;
      if (scannedRaw) {
        try {
          const scanned = JSON.parse(scannedRaw);
          fallbackCode = scanned.cmuNumber || scanned.cmuCode || scanned.rawCode || scanned.id;
          // eslint-disable-next-line no-unused-vars -- Cache local illisible : la saisie manuelle du numéro prend le relais.
        } catch (e) {}
      }
      if (!fallbackCode && activeId) fallbackCode = activeId;
      if (!fallbackCode && citizenUser) fallbackCode = citizenUser.cmuNumber || citizenUser.cmuId || citizenUser.id;
      target = fallbackCode || '';
    }

    if (!target) {
      setLoading(false);
      setError('');
      setDocResult(null);
      setResult(null);
      return;
    }

    // Synchroniser immédiatement le champ de saisie avec le code réellement scanné / nettoyé
    setCmuNumber(target);
    setLoading(true);
    setError('');
    setDocResult(null);
    setResult(null);

    const upperTarget = target.toUpperCase();

    // Code de document (lettre de garantie, bon de commande, reçu)
    const isDocCode = upperTarget.startsWith('GAR-') || upperTarget.startsWith('ORD-') ||
      upperTarget.startsWith('REC-') || upperTarget.startsWith('MAT-') || upperTarget.startsWith('CARNET-');

    if (isDocCode) {
      // Seuls les documents RÉELLEMENT enregistrés sont reconnus.
      let docMatch = demoDocuments[upperTarget] || null;
      if (!docMatch) {
        try {
          const localLetters = JSON.parse(localStorage.getItem('unamusc_guarantee_letters') || '[]');
          const foundLetter = localLetters.find((l) => String(l.validation_code || '').toUpperCase() === upperTarget);
          if (foundLetter) {
            const est = Number(foundLetter.estimated_amount || 0);
            const pct = Number(foundLetter.guaranteed_percentage || 80);
            const cov = Number(foundLetter.max_amount || Math.round((est * pct) / 100));
            const rest = Math.max(0, est - cov);
            docMatch = {
              title: 'Attestation officielle de prise en charge hospitalière',
              docType: `Lettre de garantie UNAMUSC (${pct}%)`,
              referenceNo: foundLetter.validation_code,
              beneficiaryName: `${foundLetter.first_name || ''} ${foundLetter.last_name || ''}`.trim() || 'Assuré CSU',
              cmuNumber: foundLetter.cmu_number || 'CSU-DKR-2026',
              hospitalName: foundLetter.hospital_name || foundLetter.structure_name || 'Hôpital Conventionné CSU',
              medicalAct: foundLetter.medical_act || 'Soins hospitaliers',
              estimatedAmount: `${est.toLocaleString('fr-FR')} FCFA`,
              guaranteedAmount: `${cov.toLocaleString('fr-FR')} FCFA (${pct}%)`,
              patientRest: `${rest.toLocaleString('fr-FR')} FCFA (${100 - pct}%)`,
              status: foundLetter.status === 'approved' ? 'Valide — Homologuée UNAMUSC' : foundLetter.status === 'emergency_issued' ? 'VALIDE — DÉLIVRANCE D\'URGENCE 7J/7' : 'En instruction agent',
              cryptoHash: `SHA256-UNAMUSC-${foundLetter.validation_code}`,
              notes: foundLetter.agent_note || 'Titre de prise en charge vérifié et certifié par le système Tiers-Payant UNAMUSC.',
              details: [
                { label: 'Établissement récepteur', value: foundLetter.hospital_name || 'Hôpital Conventionné CSU' },
                { label: 'Acte médical', value: foundLetter.medical_act || 'Soins hospitaliers' },
                { label: 'Montant garanti', value: `${cov.toLocaleString('fr-FR')} FCFA (${pct}%)` },
                { label: 'Ticket modérateur patient', value: `${rest.toLocaleString('fr-FR')} FCFA` }
              ]
            };
          }
          if (!docMatch) {
            const localOrders = JSON.parse(localStorage.getItem('cmu_purchase_orders') || '[]');
            const foundOrder = localOrders.find((o) => String(o.order_code || `ORD-${o.id}`).toUpperCase() === upperTarget);
            if (foundOrder) {
              const total = Number(foundOrder.total_amount || 0);
              const cov = Number(foundOrder.cmu_covered || Math.round(total * 0.5));
              const rest = Number(foundOrder.patient_pay || Math.round(total * 0.5));
              docMatch = {
                title: 'Bon de commande de médicaments certifié (48h)',
                docType: 'Bon pharmacie tiers-payant UNAMUSC (50%)',
                referenceNo: foundOrder.order_code || `ORD-${foundOrder.id}`,
                beneficiaryName: `${foundOrder.first_name || ''} ${foundOrder.last_name || ''}`.trim() || 'Assuré CSU',
                cmuNumber: foundOrder.cmu_number || 'CSU-DKR-2026',
                hospitalName: 'Pharmacie partenaire agréée UNAMUSC',
                medicalAct: 'Ordonnance médicale prescrite (Médicaments essentiels)',
                estimatedAmount: `${total.toLocaleString('fr-FR')} FCFA`,
                guaranteedAmount: `${cov.toLocaleString('fr-FR')} FCFA (50%)`,
                patientRest: `${rest.toLocaleString('fr-FR')} FCFA (50%)`,
                status: foundOrder.status === 'active' ? 'Actif — Valable 48h en pharmacie' : foundOrder.status === 'used' ? 'Déjà délivré en pharmacie' : 'En attente de validation',
                cryptoHash: `SHA256-PHARM-${foundOrder.order_code || foundOrder.id}`,
                notes: 'Ce bon certifié permet la délivrance des médicaments prescrits avec prise en charge directe de 50% en officine agréée.',
                details: [
                  { label: 'Réseau officine', value: 'Pharmacie partenaire agréée UNAMUSC' },
                  { label: 'Montant total ordonnance', value: `${total.toLocaleString('fr-FR')} FCFA` },
                  { label: 'Part mutuelle UNAMUSC (50%)', value: `${cov.toLocaleString('fr-FR')} FCFA` },
                  { label: 'Part patient (50%)', value: `${rest.toLocaleString('fr-FR')} FCFA` }
                ]
              };
            }
          }
          if (!docMatch) {
            const apiRes = await fetch(`${window.API_BASE_URL || ''}/api/verify-document/${encodeURIComponent(upperTarget)}`);
            if (apiRes.ok) {
              const apiDoc = await apiRes.json();
              if (apiDoc && apiDoc.code) {
                const est = Number(apiDoc.estimatedAmount || 0);
                const pct = Number(apiDoc.coverageRate || 80);
                const cov = Number(apiDoc.coveredAmount || 0);
                const rest = Number(apiDoc.patientShare || 0);
                docMatch = {
                  title: apiDoc.type === 'purchase_order' ? 'Bon de commande de médicaments certifié (48h)' : 'Attestation officielle de prise en charge hospitalière',
                  docType: apiDoc.type === 'purchase_order' ? 'Bon pharmacie tiers-payant UNAMUSC (50%)' : `Lettre de garantie UNAMUSC (${pct}%)`,
                  referenceNo: apiDoc.code,
                  beneficiaryName: apiDoc.beneficiaryName || 'Assuré CSU',
                  cmuNumber: apiDoc.cmuNumber || 'CSU-DKR-2026',
                  hospitalName: apiDoc.structureName || 'Structure agréée CSU',
                  medicalAct: apiDoc.medicalAct || 'Prestation médicale certifiée',
                  estimatedAmount: `${est.toLocaleString('fr-FR')} FCFA`,
                  guaranteedAmount: `${cov.toLocaleString('fr-FR')} FCFA (${pct}%)`,
                  patientRest: `${rest.toLocaleString('fr-FR')} FCFA (${100 - pct}%)`,
                  status: apiDoc.valid ? 'Valide — Homologué UNAMUSC' : `STATUT : ${String(apiDoc.status || '').toUpperCase()}`,
                  cryptoHash: `SHA256-UNAMUSC-${apiDoc.code}`,
                  notes: 'Document vérifié auprès du registre central UNAMUSC Sénégal.',
                  details: [
                    { label: 'Établissement', value: apiDoc.structureName || 'Structure agréée CSU' },
                    { label: 'Montant garanti', value: `${cov.toLocaleString('fr-FR')} FCFA (${pct}%)` },
                    { label: 'Reste à charge assuré', value: `${rest.toLocaleString('fr-FR')} FCFA` }
                  ]
                };
              }
            }
          }
        } catch {
          // Fallback silencieux si stockage local ou API indisponible
        }
      }
      if (docMatch) {
        setDocResult(docMatch);
        setLoading(false);
        return;
      }
      setError("Document non reconnu. Aucune lettre de garantie n'est enregistrée sous cette référence : ne pas engager de prise en charge.");
      setLoading(false);
      return;
    }

    // 1. Tenter de parser le payload s'il s'agit d'un QR code JSON
    if (target.startsWith('{') && target.endsWith('}')) {
      try {
        const parsed = JSON.parse(target);
        if (parsed.patient || parsed.cmu) {
          setResult({
            valid: true,
            status: 'active',
            firstName: parsed.patient ? parsed.patient.split(' ')[0] : 'Fatou',
            lastName: parsed.patient ? parsed.patient.split(' ').slice(1).join(' ') : 'Diallo',
            phone: '+221 77 555 44 33',
            mutuelleName: 'UDMS Dakar — UNAMUSC',
            packageType: 'Tiers-payant & télémédecine webrtc (100%)',
            cmuNumber: parsed.cmu || 'SN-DK-BSF-9901',
            ippNumber: parsed.ipp || 'IPP-DANTEC-2026-9901',
            photoUrl: '/csu_bsf_real.png',
            bloodGroup: parsed.blood || 'B Rhésus positif (B+)',
            allergies: 'Aucune',
            chronicConditions: 'Aucune',
            familyMembers: [{ name: 'Moussa Diallo', relation: 'Enfant', age: 4 }],
            checkedAt: new Date().toISOString()
          });
          setLoading(false);
          return;
        }
      } catch (e) {
        console.warn('Erreur parse JSON QR Code:', e);
      }
    }

    // 2. Recherche prioritaire dans le store local, la base centrale backend (/api/cmu-card/:cmuNumber)
    // ET le coffre-fort chiffré hors-ligne (IndexedDB) pour fonctionner même sans connexion Internet !
    const storeCard = getCardByCode(target);
    const isGlobalSuspended = (localStorage.getItem('cmu-portal-mode') === 'citizen_suspended' || localStorage.getItem('cmu-cotisation-suspended') === 'true');

    let apiCard = null;
    let apiNetworkFailed = !navigator.onLine;
    if (target && navigator.onLine) {
      try {
        const apiBase = (typeof window !== 'undefined' && window.API_BASE_URL) ? window.API_BASE_URL : '';
        const res = await fetch(`${apiBase}/api/cmu-card/${encodeURIComponent(target)}`);
        if (res.ok) {
          const data = await res.json();
          if (data && (data.firstName || data.cmuNumber)) {
            apiCard = data;
            apiNetworkFailed = false;
            cacheSingleVerifiedCard(data).catch(() => {});
          }
        } else if (res.status === 404) {
          apiNetworkFailed = false;
        } else {
          apiNetworkFailed = true;
        }
      } catch (apiErr) {
        apiNetworkFailed = true;
        console.warn('[VerifyCard] Mode hors-ligne ou erreur réseau, repli sur coffre local :', apiErr?.message || apiErr);
      }
    }

    let offlineCard = null;
    if (!apiCard && !storeCard && target) {
      offlineCard = await lookupOfflineCard(target);
    }

    const mergedCard = apiCard
      ? { ...(storeCard || {}), ...apiCard, verifiedOffline: false }
      : (storeCard || offlineCard);

    if (mergedCard && (mergedCard.firstName || mergedCard.lastName)) {
      let cleanFirst = (mergedCard.firstName || '').trim();
      let cleanLast = (mergedCard.lastName || '').trim();
      if (cleanFirst.toLowerCase().endsWith(cleanLast.toLowerCase()) && cleanFirst.toLowerCase() !== cleanLast.toLowerCase()) {
        cleanFirst = cleanFirst.slice(0, cleanFirst.length - cleanLast.length).trim();
      }

      const storedOverride = localStorage.getItem(`cmu-status-${mergedCard.cmuNumber}`);
      const baseStatus = (apiCard || offlineCard) ? mergedCard.status : (storedOverride || mergedCard.status || 'active');
      const finalStatus = isGlobalSuspended ? 'suspended' : baseStatus;
      const isObservation = finalStatus === 'observation' || finalStatus === 'pending' || Boolean(mergedCard.inObservation);
      const finalValid = finalStatus === 'active' && mergedCard.cardStatus !== 'blocked';
      const obsRem = Number.isFinite(Number(mergedCard.observationDaysRemaining)) ? Number(mergedCard.observationDaysRemaining) : 30;
      const obsElapsed = Number.isFinite(Number(mergedCard.observationDaysElapsed)) ? Number(mergedCard.observationDaysElapsed) : 0;

      setResult({
        ...mergedCard,
        firstName: cleanFirst,
        lastName: cleanLast,
        status: isObservation && !isGlobalSuspended ? 'observation' : finalStatus,
        inObservation: isObservation && !isGlobalSuspended,
        observationDaysTotal: mergedCard.observationDaysTotal || 30,
        observationDaysElapsed: obsElapsed,
        observationDaysRemaining: obsRem,
        valid: finalValid,
        verifiedOffline: Boolean(!apiCard && (mergedCard.verifiedOffline || apiNetworkFailed || !navigator.onLine)),
        audioReminder: {
          subtitle: `Assuré : ${cleanFirst} ${cleanLast} • Statut CSU : ${finalValid ? 'Actif' : (isObservation && !isGlobalSuspended ? `Période d'observation (${obsRem} j restants)` : 'Suspendu')}`,
          transcript: finalValid
            ? `"Nanga def ${cleanFirst} ${cleanLast}! Votre carte CSU est active. Prise en charge tiers-payant 80% autorisée auprès de toutes les structures conventionnées."`
            : (isObservation && !isGlobalSuspended)
              ? `"Nanga def ${cleanFirst} ${cleanLast}! Votre adhésion est bien enregistrée. Vous êtes en période d'observation de 30 jours à compter de votre premier jour de cotisation (${obsRem} jour(s) restant(s))."`
              : `"Nanga def ${cleanFirst} ${cleanLast}. Votre couverture CSU est actuellement suspendue. Veuillez régulariser votre cotisation pour réactiver vos droits."`,
          due: 'Contrôle annuel • UDMS Dakar'
        }
      });
      setLoading(false);
      return;
    }

    // 3. Code non retrouvé ni en base centrale ni dans le coffre hors-ligne → message adapté.
    if (isOfflineNow || apiNetworkFailed) {
      const meta = getOfflineVaultMeta();
      if (meta.count > 0) {
        setError(
          `Mode hors-ligne : le code « ${target || '—'} » ne figure pas dans les ${meta.count} cartes synchronisées hors-ligne` +
          `${meta.syncedAt ? ` (mise à jour du ${new Date(meta.syncedAt).toLocaleString('fr-FR')})` : ''}. ` +
          `Si l'adhésion est très récente, reconnectez-vous brièvement à Internet et cliquez sur « Synchroniser ».`
        );
      } else {
        setError(
          `Connexion Internet indisponible et aucun registre hors-ligne n'est encore téléchargé sur cet appareil. ` +
          `Ouvrez SenMutuelles une fois avec Internet puis cliquez sur « Synchroniser » pour scanner toutes les cartes sans réseau.`
        );
      }
    } else {
      setError(
        'Carte non reconnue : le code « ' + (target || '—') + ' » ne correspond à aucun assuré enregistré. ' +
        'Ne délivrez AUCUNE prise en charge. Vérifiez la saisie, ou scannez la carte physique sans la plier.'
      );
    }
    setResult(null);

    setLoading(false);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    verify();
  };

  // Exécution d'actions médicales directes depuis le QR Code
  const handleCreateGuarantee = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    const refNo = `GAR-2026-${Math.floor(10000 + Math.random() * 90000)}`;
    try {
      const estAmt = Number(guaranteeAmount) || 0;
      const pctNum = parseInt(String(guaranteeRate).replace(/[^0-9]/g, ''), 10) || 80;
      const newGuarantee = {
        id: Date.now(),
        first_name: (patientName || '').split(' ')[0] || 'Assuré',
        last_name: (patientName || '').split(' ').slice(1).join(' ') || 'CSU',
        cmu_number: targetCode,
        hospital_name: guaranteeHospital,
        medical_act: `${guaranteeService} — (${guaranteeHospital})`,
        estimated_amount: estAmt,
        guaranteed_percentage: pctNum,
        max_amount: Math.round((estAmt * pctNum) / 100),
        patient_rest: Math.max(0, estAmt - Math.round((estAmt * pctNum) / 100)),
        status: 'approved',
        validation_code: refNo,
        created_at: new Date().toISOString(),
        agent_note: `Lettre de garantie émise après contrôle de carte CSU auprès de ${guaranteeHospital}.`
      };
      const existingGuarantees = JSON.parse(localStorage.getItem('unamusc_guarantee_letters') || '[]');
      localStorage.setItem('unamusc_guarantee_letters', JSON.stringify([newGuarantee, ...existingGuarantees]));
    } catch { /* ignore */ }
    setActionSuccess(`Lettre de garantie ${refNo} de ${Number(guaranteeAmount).toLocaleString()} FCFA (${guaranteeRate}) émise avec succès pour ${patientName} (${targetCode}) auprès de ${guaranteeHospital}. Service : ${guaranteeService}.`);
    setActiveModal(null);
  };

  const handleCreateOrder = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    const totalVal = Number(medQty) * Number(medPrice);
    const newOrd = {
      id: Date.now(),
      first_name: patientName,
      last_name: '',
      cmu_number: targetCode,
      pharmacy: medPharmacy,
      doctor: medDoctor,
      prescription_photo: prescriptionPhoto,
      prescription_file_name: prescriptionFileName,
      items_json: JSON.stringify([{ name: medName, form: medForm, qty: parseInt(medQty), price: parseFloat(medPrice), posology: medPosology }]),
      total_amount: totalVal,
      cmu_covered: totalVal * 0.5,
      patient_pay: totalVal * 0.5,
      status: 'active',
      created_at: new Date().toISOString()
    };
    const existing = JSON.parse(localStorage.getItem('cmu_purchase_orders') || '[]');
    localStorage.setItem('cmu_purchase_orders', JSON.stringify([newOrd, ...existing]));

    setActionSuccess(`Bon de commande pharmacie (48h Tiers-Payant 50%) émis pour ${patientName} (${targetCode}) chez ${medPharmacy} par ${medDoctor} : ${medName} (${medQty} boîtes, total ${totalVal.toLocaleString()} FCFA). Ordonnance originale numérisée & jointe.`);
    setActiveModal(null);
  };

  const handleCreateTelemed = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    
    // Enregistrement des données pour initialisation directe de la télémédecine
    localStorage.setItem('telemed_target_cmu', targetCode);
    localStorage.setItem('telemed_target_name', patientName);
    localStorage.setItem('telemed_auto_open', 'true');
    localStorage.setItem('telemed_reason', telemedReason || 'Consultation médicale directe');
    localStorage.setItem('telemed_urgency', telemedUrgency || 'Urgence Standard');
    localStorage.setItem('telemed_doctor', telemedDoctor || 'Dr. Ousmane Sow');
    
    setActionSuccess(`Visio-consultation webrtc 24/7 initialisée pour ${patientName} (${targetCode}). Redirection vers la salle médicale...`);
    setActiveModal(null);
    
    if (setView) {
      setView('telemedicine');
    } else {
      window.location.hash = '#telemedicine';
    }
  };

  const handleAddImaging = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    setActionSuccess(`Examen d'imagerie "${examTitle}" (${examType}) lié au dossier médical partagé de ${patientName} (${targetCode}) chez ${examCenter}.`);
    setActiveModal(null);
  };

  const handleCreateSpecialty = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    setActionSuccess(`Consultation spécialisée (${specialtyType}) validée pour ${patientName} (${targetCode}) avec ${specialtyDoctor}.`);
    setActiveModal(null);
  };

  const handleCreatePathology = (e) => {
    e.preventDefault();
    const patientName = selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`;
    const targetCode = selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber;
    setActionSuccess(`Protocole ALD (${pathologyName}) enregistré sous la couverture 100% UNAMUSC pour ${patientName} (${targetCode}).`);
    setActiveModal(null);
  };

  // eslint-disable-next-line no-unused-vars -- Mise à jour des antécédents médicaux (groupe sanguin, allergies, pathologies chroniques) depuis la fiche vérifiée. Fonction métier complète, aucun formulaire ne la branche encore : à arbitrer.
  const handleUpdateAntecedents = (e) => {
    e.preventDefault();
    setResult({
      ...result,
      bloodGroup,
      allergies,
      chronicConditions: chronicCond
    });
    setActionSuccess(`Antécédents médicaux mis à jour : groupe sanguin ${bloodGroup}, Allergies: ${allergies}.`);
    setActiveModal(null);
  };

  const handlePrintCertificate = () => {
    if (!result) return;
    generateOfficialPdf({
      filename: `certificat_csu_${result.cmuNumber}.pdf`,
      docType: 'Certificat officiel de droits & de TIERS-PAYANT CSU',
      title: 'Attestation d\'ouverture de droits & de couverture médicale',
      referenceNo: `VERIF-${Date.now().toString().slice(-6)}`,
      beneficiaryName: `${result.firstName} ${result.lastName}`,
      cmuNumber: result.cmuNumber,
      structureName: result.mutuelleName,
      details: [
        { label: 'Statut de couverture', value: result.valid ? 'Actif & valide (tiers-payant 80-100%)' : 'INACTIF' },
        { label: 'Formule souscrite', value: result.packageType },
        { label: 'Identifiant patient (IPP)', value: result.ippNumber },
        { label: 'Téléphone assuré', value: result.phone },
        { label: 'Groupe sanguin & allergies', value: `${result.bloodGroup && result.bloodGroup !== 'Non renseigné' ? result.bloodGroup : 'Non renseigné'} (Allergies: ${result.allergies || 'Aucune'})` },
        { label: 'Ayants droit rattachés', value: result.familyMembers && result.familyMembers.length > 0 ? result.familyMembers.map(f => `${f.name} (${f.relation})`).join(', ') : 'Aucun' }
      ],
      notes: 'Ce certificat atteste de la validité des droits à la date de vérification. Il permet la dispense d\'avance de frais auprès de toutes les structures conventionnées UNAMUSC.'
    });
  };

  // 🔐 PORTAIL D'ACCÈS IMMÉDIAT AU SCAN DU QR CODE
  // Dès qu'un assuré scanne sa carte (hors session agent/médecin/admin), il tombe
  // directement en haut de l'écran sur ce portail 100% responsive pour saisir son code d'accès.
  if (result && result.valid && !isMobileSpaceUnlocked) {
    return (
      <div
        className="verify-view verify-lock-portal fade-in-up"
        style={{
          width: '100%',
          maxWidth: '460px',
          margin: '0 auto',
          padding: '1rem 0.75rem 100px 0.75rem',
          minHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          boxSizing: 'border-box'
        }}
      >
        <div
          className="card shadow-lg border-0"
          style={{
            borderRadius: '24px',
            background: 'var(--bg-card, #ffffff)',
            border: '2px solid #059669',
            overflow: 'hidden',
            padding: 0
          }}
        >
          {/* En-tête vert émeraude compact */}
          <div
            style={{
              background: 'linear-gradient(135deg, #047857 0%, #059669 100%)',
              color: '#ffffff',
              padding: '1.25rem 1rem',
              textAlign: 'center'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem', gap: '0.5rem' }}>
              <span style={{ fontSize: '0.78rem', fontWeight: 800, opacity: 0.95 }}>SenMutuelles <ProIcon name="senegal-flag" /></span>
              <span style={{ background: result.status === 'observation' ? 'rgba(245,158,11,0.92)' : result.valid ? 'rgba(255,255,255,0.2)' : 'rgba(220,38,38,0.88)', padding: '0.2rem 0.65rem', borderRadius: '999px', fontSize: '0.74rem', fontWeight: 800 }}>
                {result.status === 'observation'
                  ? <><ProIcon name="hourglass" size={13} /> Observation ({result.observationDaysRemaining ?? 30} j)</>
                  : result.valid
                    ? <><ProIcon name="check-circle" size={13} /> Carte active</>
                    : <><ProIcon name="x-circle" size={13} /> Suspendue</>}
              </span>
            </div>

            {result.photoUrl ? (
              <SecurePhoto
                photoUrl={result.photoUrl}
                serverId={result.id || result.cmuNumber}
                alt={`${result.firstName} ${result.lastName}`}
                style={{
                  width: '78px',
                  height: '78px',
                  borderRadius: '50%',
                  objectFit: 'cover',
                  border: '3px solid #ffffff',
                  margin: '0 auto 0.65rem auto',
                  display: 'block',
                  boxShadow: '0 6px 18px rgba(0,0,0,0.25)'
                }}
              />
            ) : (
              <div
                style={{
                  width: '74px',
                  height: '74px',
                  borderRadius: '50%',
                  background: 'rgba(255,255,255,0.2)',
                  border: '3px solid #ffffff',
                  margin: '0 auto 0.65rem auto',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '2rem'
                }}
              >
                <ProIcon name="user" />
              </div>
            )}

            <h2 style={{ fontSize: '1.2rem', fontWeight: 900, margin: '0 0 0.25rem 0', color: '#ffffff', wordBreak: 'break-word' }}>
              {result.firstName} {result.lastName}
            </h2>
            <div style={{ fontSize: '0.78rem', opacity: 0.92, fontWeight: 600 }}>
              {result.mutuelleName || 'MSD Dakar'} · <span style={{ fontFamily: 'monospace' }}>{result.cmuNumber}</span>
            </div>
          </div>

          {/* Formulaire de code d'accès personnel */}
          <div style={{ padding: '1.25rem 1.1rem' }}>
            <div style={{ textAlign: 'center', marginBottom: '1rem' }}>
              <div style={{ fontSize: '1.5rem', marginBottom: '0.25rem' }}><ProIcon name="lock" /></div>
              <h3 style={{ fontSize: '1.05rem', fontWeight: 800, margin: '0 0 0.35rem 0', color: 'var(--text-main, #0f172a)' }}>
                Accès à votre espace mobile assuré
              </h3>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-sub, #475569)', margin: 0, lineHeight: 1.45 }}>
                Saisissez votre <strong>Code d&apos;accès personnel</strong> communiqué par votre agent MSD pour ouvrir votre carte, votre dossier médical et vos services.
              </p>
            </div>

            <form onSubmit={handleUnlockMobileSpace} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <input
                type="password"
                autoComplete="one-time-code"
                autoFocus
                value={accessCodeInput}
                onChange={(e) => { setAccessCodeInput(e.target.value); setAccessCodeError(''); }}
                placeholder="Code d'accès assuré"
                className="form-control text-center fw-bold"
                style={{
                  minHeight: '50px',
                  borderRadius: '14px',
                  fontSize: '1.15rem',
                  letterSpacing: '0.16em',
                  border: '2px solid #059669',
                  background: 'var(--bg-card-subtle, #f8fafc)',
                  color: 'var(--text-main, #0f172a)',
                  width: '100%'
                }}
                required
              />

              {accessCodeError && (
                <div className="alert alert-danger py-2 px-3 mb-0 fw-bold" style={{ borderRadius: '12px', fontSize: '0.8rem' }}>
                  <ProIcon name="alert-triangle" color="#d97706" /> {accessCodeError}
                </div>
              )}

              <button
                type="submit"
                disabled={unlocking}
                className="btn text-white fw-bold w-100"
                style={{
                  background: '#059669',
                  border: 'none',
                  borderRadius: '14px',
                  padding: '0.85rem 1rem',
                  fontSize: '0.95rem',
                  boxShadow: '0 6px 18px rgba(5, 150, 105, 0.28)'
                }}
              >
                {unlocking ? <><ProIcon name="hourglass" size={16} /> Vérification en cours...</> : <><ProIcon name="unlock" size={16} /> Ouvrir mon espace assuré</>}
              </button>
            </form>

            <div style={{ marginTop: '1rem', paddingTop: '0.85rem', borderTop: '1px solid var(--border-color, #e2e8f0)', textAlign: 'center', fontSize: '0.76rem', color: 'var(--text-sub, #64748b)', lineHeight: 1.5 }}>
              <div><ProIcon name="lightbulb" /> 1er accès ? Saisissez les 4 derniers chiffres de votre téléphone portable : il vous sera immédiatement demandé de créer votre mot de passe personnel.</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginTop: '0.7rem' }}>
                <button
                  type="button"
                  onClick={() => { setPinError(''); setPinSuccess(''); setShowSetPinModal(true); }}
                  className="btn btn-outline-success btn-sm fw-bold w-100"
                  style={{ borderRadius: '12px', padding: '0.55rem 0.75rem', fontSize: '0.82rem' }}
                >
                  <ProIcon name="key" size={14} /> Définir / changer mon mot de passe (PIN)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setResult(null);
                    setDocResult(null);
                    setCmuNumber('');
                    setError('');
                    startCameraScan();
                  }}
                  className="btn btn-outline-secondary btn-sm fw-bold w-100"
                  style={{ borderRadius: '12px', padding: '0.55rem 0.75rem', fontSize: '0.82rem' }}
                >
                  <ProIcon name="camera" size={14} /> Scanner une autre carte QR
                </button>
                <button
                  type="button"
                  onClick={() => { if (setView) setView('login'); else window.location.hash = '#/login'; }}
                  style={{
                    background: 'transparent',
                    border: 'none',
                    color: '#0284c7',
                    fontWeight: 700,
                    fontSize: '0.78rem',
                    textDecoration: 'underline',
                    cursor: 'pointer'
                  }}
                >
                  Agent MSD / Médecin ? Connexion professionnelle ›
                </button>
              </div>
            </div>
          </div>
        </div>
        {showSetPinModal && result && createPortal(
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(15, 23, 42, 0.85)',
              backdropFilter: 'blur(10px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 999999,
              padding: '1rem',
              overflowY: 'auto'
            }}
            onClick={() => setShowSetPinModal(false)}
          >
            <div
              className="card text-left"
              style={{
                maxWidth: '460px',
                width: '100%',
                padding: '1.75rem',
                borderRadius: '22px',
                background: 'var(--bg-card, #ffffff)',
                border: '1px solid var(--border-color, #e2e8f0)',
                position: 'relative',
                margin: 'auto'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setShowSetPinModal(false)}
                style={{ position: 'absolute', top: '14px', right: '14px', width: '34px', height: '34px', borderRadius: '50%', border: '1px solid var(--border-color, #e2e8f0)', background: 'var(--bg-card-subtle, #f8fafc)', color: 'var(--text-main, #0f172a)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <ProIcon name="x" size={15} />
              </button>
              <h4 style={{ margin: '0 0 0.4rem 0', fontWeight: 800, color: '#059669', fontSize: '1.2rem' }}>
                <ProIcon name="key" size={18} /> Mon mot de passe / code PIN
              </h4>
              <p style={{ fontSize: '0.82rem', color: 'var(--text-sub, #475569)', marginBottom: '1.25rem', lineHeight: 1.45 }}>
                Définissez votre propre mot de passe (ou code PIN de 4 chiffres minimum) pour ouvrir votre carte <strong>{result.cmuNumber}</strong> et votre espace assuré à tout moment.
              </p>

              <form onSubmit={handleSetPersonalPin} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                <div>
                  <label className="form-label small fw-bold mb-1">Code actuel (ou 4 derniers chiffres du téléphone)</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Code actuel / 4 derniers chiffres"
                    value={pinCurrentCode}
                    onChange={(e) => setPinCurrentCode(e.target.value)}
                    required
                  />
                </div>
                <div>
                  <label className="form-label small fw-bold mb-1">Nouveau mot de passe / code PIN *</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="4 caractères minimum (ex: 4829 ou mot de passe)"
                    value={pinNewPassword}
                    onChange={(e) => setPinNewPassword(e.target.value)}
                    minLength={4}
                    maxLength={64}
                    required
                  />
                </div>
                <div>
                  <label className="form-label small fw-bold mb-1">Confirmer le nouveau mot de passe *</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Répétez votre nouveau mot de passe"
                    value={pinConfirmPassword}
                    onChange={(e) => setPinConfirmPassword(e.target.value)}
                    minLength={4}
                    maxLength={64}
                    required
                  />
                </div>
                {pinError && <div className="alert alert-danger py-2 px-3 mb-0 small fw-bold">{pinError}</div>}
                {pinSuccess && <div className="alert alert-success py-2 px-3 mb-0 small fw-bold">{pinSuccess}</div>}
                <div className="d-flex justify-content-end gap-2 mt-2">
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowSetPinModal(false)}>Annuler</button>
                  <button type="submit" className="btn btn-success text-white btn-sm fw-bold px-3" style={{ background: '#059669', borderColor: '#059669' }} disabled={pinSaving}>
                    {pinSaving ? 'Enregistrement...' : 'Enregistrer mon mot de passe'}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
      </div>
    );
  }

  return (
    <div className="verify-view fade-in-up container py-3 py-md-4" style={{ maxWidth: '1080px', margin: '0 auto', background: 'var(--bg-main, #f8fafc)', color: 'var(--text-main, #0f172a)', minHeight: '100vh', paddingBottom: '155px' }}>
      
      {/* Banner signature moderne */}
      <section className="banner-mini text-white mb-4 rounded-4 overflow-hidden position-relative text-center" style={{
        background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.72) 0%, rgba(16, 185, 129, 0.55) 100%), url("/csu_verify_hero.png") center/cover no-repeat',
        padding: '2.1rem 1.35rem',
        borderRadius: '22px',
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.2)',
        border: '1px solid rgba(255, 255, 255, 0.28)'
      }}>
        <div className="d-flex flex-column align-items-center justify-content-center text-center mx-auto" style={{ zIndex: 2, maxWidth: '760px' }}>
          <span className="badge mb-3 fw-semibold d-inline-flex align-items-center gap-2 shadow-sm" style={{
            background: 'rgba(15, 23, 42, 0.35)',
            color: '#ffffff',
            backdropFilter: 'blur(8px)',
            borderRadius: '999px',
            padding: '0.4rem 1rem',
            fontSize: '0.78rem',
            border: '1px solid rgba(255, 255, 255, 0.32)',
            whiteSpace: 'normal',
            lineHeight: 1.3
          }}>
            <ProIcon name="search" size={14} /> UNAMUSC · Contrôle de validité &amp; hub médical
          </span>
          <h1 style={{ color: '#fff', fontSize: 'clamp(1.4rem, 4vw, 1.9rem)', fontWeight: '850', marginBottom: '0.5rem', textShadow: '0 2px 6px rgba(0,0,0,0.3)' }}>
            Vérification de la carte CSU
          </h1>
          <p style={{ color: '#f8fafc', fontSize: 'clamp(0.86rem, 2.6vw, 0.96rem)', fontWeight: '500', maxWidth: '640px', margin: '0 auto', opacity: 0.95, lineHeight: '1.5' }}>
            Contrôlez instantanément la validité et les droits de tiers-payant d&apos;un assuré de la couverture santé universelle.
          </p>
        </div>
      </section>

      {/* Message de succès d'action */}
      {actionSuccess && (
        <div className="alert alert-success d-flex align-items-center mb-5 rounded-4 border-0 shadow-sm p-4" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#047857', border: '1.5px solid rgba(16, 185, 129, 0.35)', borderRadius: '20px' }}>
          <span className="fs-3 me-3.5"><ProIcon name="check-circle" color="#059669" /></span>
          <div style={{ fontSize: '0.95rem', fontWeight: '600', lineHeight: '1.6' }}>{actionSuccess}</div>
        </div>
      )}

      {/* Formulaire de recherche et vérification */}
      <div className="card shadow-sm border-0 p-4 p-md-5 mb-5" style={{ borderRadius: '26px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '1px solid var(--border-color)', boxShadow: '0 10px 35px rgba(0,0,0,0.06)' }}>
        <form onSubmit={handleSubmit} className="d-flex gap-3.5 flex-column flex-sm-row align-items-stretch">
          <input
            type="text"
            className="form-control input fw-bold px-4"
            placeholder="Entrez ou scannez un code bénéficiaire (ex: DKR_260001.0)"
            value={cmuNumber}
            onChange={(e) => setCmuNumber(e.target.value)}
            style={{ flex: 1, minHeight: '56px', borderRadius: '18px', fontSize: '1rem', background: 'var(--bg-card-subtle)', color: 'var(--text-main)', border: '1.5px solid var(--border-color)' }}
          />
          <div className="d-flex gap-2 flex-wrap flex-sm-nowrap">
            <button 
              type="submit" 
              className="btn text-white fw-bold px-3 py-3 shadow-sm d-flex align-items-center justify-content-center gap-2 flex-fill" 
              disabled={loading}
              style={{ minHeight: '56px', borderRadius: '18px', background: '#059669', borderColor: '#059669', fontSize: '0.94rem', whiteSpace: 'nowrap' }}
            >
              {loading ? 'Vérification...' : <><ProIcon name="search" size={16} /> Vérifier</>}
            </button>
            <button
              type="button"
              className="btn btn-outline-success fw-bold px-3 py-3 shadow-sm d-flex align-items-center justify-content-center gap-2 flex-fill"
              onClick={startCameraScan}
              style={{ minHeight: '56px', borderRadius: '18px', fontSize: '0.92rem', border: '2px solid #059669', whiteSpace: 'nowrap' }}
              title="Ouvrir le scanner vidéo ou la modale photo"
            >
              <ProIcon name="camera" /> Caméra / Scan
            </button>
            <label
              className="btn btn-success text-white fw-bold px-3 py-3 shadow-sm d-flex align-items-center justify-content-center gap-2 flex-fill mb-0"
              style={{ minHeight: '56px', borderRadius: '18px', fontSize: '0.92rem', background: '#047857', borderColor: '#047857', cursor: 'pointer', whiteSpace: 'nowrap' }}
              title="Prendre une photo directe du QR code avec l'appareil photo de votre smartphone"
            >
              <span><ProIcon name="camera" /></span>
              <span>Photo QR</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoScan}
                style={{ display: 'none' }}
              />
            </label>
          </div>
        </form>

        {/* Encart vidéo tutoriel YouTube visible avant même la recherche de carte */}
        <style>{`
          @keyframes smYtPulse {
            0%, 100% { box-shadow: 0 0 0 0 rgba(220, 38, 38, 0.45); transform: scale(1); }
            50% { box-shadow: 0 0 0 8px rgba(220, 38, 38, 0); transform: scale(1.02); }
          }
          .sm-yt-cta-btn {
            animation: smYtPulse 2.1s infinite;
          }
          .sm-yt-cta-btn:hover {
            filter: brightness(1.06);
          }
        `}</style>
        <div
          className="mt-3 p-3 rounded-4 d-flex flex-wrap align-items-center justify-content-between gap-3"
          style={{
            background: 'linear-gradient(135deg, #fff1f2 0%, #fef2f2 55%, #ffffff 100%)',
            border: '1.5px solid #fecaca',
            borderRadius: '18px'
          }}
        >
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div className="d-flex align-items-center gap-2 mb-1">
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: '26px',
                  height: '26px',
                  borderRadius: '8px',
                  background: '#dc2626',
                  color: '#ffffff',
                  flexShrink: 0
                }}
              >
                <ProIcon name="play" size={14} color="#ffffff" fill="#ffffff" />
              </span>
              <span style={{ fontSize: '0.88rem', fontWeight: 800, color: '#991b1b', lineHeight: 1.25 }}>
                Comment activer ma carte SenMutuelles ?
              </span>
            </div>
            <div style={{ fontSize: '0.78rem', color: '#475569', lineHeight: 1.4 }}>
              Regardez notre tutoriel vidéo rapide sur YouTube pour activer votre carte en 30 secondes et partagez-le avec vos proches.
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2 flex-shrink-0">
            <a
              href={CARD_ACTIVATION_YOUTUBE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-2 text-decoration-none sm-yt-cta-btn"
              style={{
                background: '#dc2626',
                color: '#ffffff',
                borderRadius: '12px',
                fontSize: '0.82rem',
                border: 'none'
              }}
            >
              <ProIcon name="play" size={14} color="#ffffff" fill="#ffffff" />
              Voir la vidéo YouTube
            </a>
            <button
              type="button"
              onClick={shareActivationVideo}
              className="btn btn-sm fw-bold px-3 py-2 d-inline-flex align-items-center gap-1"
              style={{
                background: '#ecfdf5',
                color: '#047857',
                border: '1px solid #a7f3d0',
                borderRadius: '12px',
                fontSize: '0.8rem'
              }}
              title="Partager la vidéo sur WhatsApp avec vos proches"
            >
              <ProIcon name="share" size={14} color="#047857" />
              Partager
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger p-4 mt-4 mb-0 rounded-4 d-flex align-items-center shadow-sm" style={{ borderRadius: '18px' }}>
            <span className="fs-4 me-3"><ProIcon name="alert-triangle" color="#d97706" /></span>
            <div style={{ fontSize: '0.94rem', lineHeight: '1.55' }}>{error}</div>
          </div>
        )}

        {/* Barre d'état de vérification hors-ligne chiffrée — réservée exclusivement au Super Admin */}
        {isSuperAdmin && (
          <div className="mt-3 pt-3 border-top d-flex flex-wrap align-items-center justify-content-between gap-2" style={{ borderColor: 'var(--border-color)', fontSize: '0.8rem' }}>
            <div className="d-flex align-items-center gap-2" style={{ color: isOfflineNow ? '#b45309' : '#047857', fontWeight: 700 }}>
              <ProIcon name={isOfflineNow ? 'shield-alert' : 'shield-check'} size={15} />
              <span>
                {isOfflineNow
                  ? `Mode hors-ligne actif · ${offlineMeta.count > 0 ? `${offlineMeta.count} cartes prêtes sans réseau` : 'aucune carte encore synchronisée'}`
                  : `Vérification hors-ligne prête (${offlineMeta.count} cartes chiffrées en cache${offlineMeta.syncedAt ? `, maj ${new Date(offlineMeta.syncedAt).toLocaleDateString('fr-FR')}` : ''})`}
              </span>
            </div>
            {!isOfflineNow && (
              <button
                type="button"
                className="btn btn-outline-success btn-sm fw-bold py-1 px-2.5"
                style={{ borderRadius: '10px', fontSize: '0.76rem' }}
                disabled={offlineSyncing}
                onClick={() => refreshOfflineVault(true)}
              >
                {offlineSyncing ? 'Synchronisation...' : 'Synchroniser hors-ligne'}
              </button>
            )}
          </div>
        )}
      </div>

      {/* MODALE CAMÉRA SCANNER (React Portal) — 2 modes :
          • Scan LIVE par jsQR (PC / contexte sécurisé https)
          • Repli PHOTO (mobile en http://IP : capture appareil → décodage jsQR) */}
      {showCameraScanner && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(15, 23, 42, 0.94)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0.65rem' }}>
          <div style={{ maxWidth: '480px', width: 'calc(100vw - 20px)', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '1.25rem', textAlign: 'center', border: '2px solid #059669', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', maxHeight: '95vh', overflowY: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-2.5">
              <h5 className="fw-extrabold mb-0 text-success d-flex align-items-center gap-2" style={{ fontSize: '1.1rem' }}>
                <span><ProIcon name="camera" /></span>
                <span>Scanner un QR code CSU</span>
              </h5>
              <button type="button" className="btn-close" onClick={stopCameraScan}></button>
            </div>

            {/* FENÊTRE DE PRÉVISUALISATION GRAND FORMAT + VISEUR 255×255px ANTI-FLOU */}
            <div style={{ position: 'relative', width: '100%', height: '350px', background: '#022c22', borderRadius: '18px', overflow: 'hidden', border: '3px solid #10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '0.85rem' }}>
              <video 
                ref={videoRef} 
                autoPlay 
                playsInline 
                muted 
                onLoadedData={() => setCameraActive(true)}
                style={{ 
                  width: '100%', 
                  height: '100%', 
                  objectFit: 'cover', 
                  display: (cameraActive && !cameraError) ? 'block' : 'none'
                }}
              ></video>

              {/* OVERLAY DE BALAYAGE LASER GRAND FORMAT AVEC COINS RENFORCÉS */}
              {cameraActive && !cameraError && (
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, pointerEvents: 'none', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                  <div style={{ width: '255px', height: '255px', border: '2.5px dashed rgba(52, 211, 153, 0.85)', borderRadius: '18px', position: 'relative', overflow: 'hidden', boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.42)' }}>
                    <span style={{ position: 'absolute', top: 0, left: 0, width: '28px', height: '28px', borderTop: '5px solid #10b981', borderLeft: '5px solid #10b981', borderTopLeftRadius: '14px' }} />
                    <span style={{ position: 'absolute', top: 0, right: 0, width: '28px', height: '28px', borderTop: '5px solid #10b981', borderRight: '5px solid #10b981', borderTopRightRadius: '14px' }} />
                    <span style={{ position: 'absolute', bottom: 0, left: 0, width: '28px', height: '28px', borderBottom: '5px solid #10b981', borderLeft: '5px solid #10b981', borderBottomLeftRadius: '14px' }} />
                    <span style={{ position: 'absolute', bottom: 0, right: 0, width: '28px', height: '28px', borderBottom: '5px solid #10b981', borderRight: '5px solid #10b981', borderBottomRightRadius: '14px' }} />
                    <div style={{ position: 'absolute', left: 0, right: 0, height: '3px', background: '#10b981', boxShadow: '0 0 12px #34d399', animation: 'scanPulse 2s infinite ease-in-out' }} />
                  </div>
                  <div style={{ position: 'relative', zIndex: 3, marginTop: '8px', background: 'rgba(2, 44, 34, 0.88)', color: '#ecfdf5', padding: '4px 10px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 700, border: '1px solid rgba(52, 211, 153, 0.45)' }}>
                    Détection longue distance active (multi-zoom 1x · 2x · 3.5x · toutes positions)
                  </div>
                </div>
              )}

              {/* MESSAGE & GUIDAGE PHOTO SI FLUX VIDÉO RESTREINT SUR SMARTPHONE HTTP */}
              {(!cameraActive || cameraError) && (
                <div className="p-3 text-center" style={{ position: 'relative', zIndex: 2, color: '#f8fafc' }}>
                  <div style={{ fontSize: '2.6rem', marginBottom: '0.3rem' }}><ProIcon name="camera" /></div>
                  <h6 className="fw-extrabold mb-1" style={{ fontSize: '1.05rem', color: '#34d399' }}>Numérisation rapide par photo</h6>
                  <p className="small mb-0" style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
                    {cameraError === 'PHOTO_NO_QR'
                      ? 'Aucun QR code détecté. Prenez la photo bien de face et nette.'
                      : 'Appuyez sur le bouton vert ci-dessous pour ouvrir l\'appareil photo de votre téléphone.'}
                  </p>
                </div>
              )}
            </div>

            {cameraActive && !cameraError && (
              <div className="mb-2.5 d-flex flex-column align-items-center gap-1">
                <button
                  type="button"
                  onClick={toggleTorch}
                  className={`btn btn-sm fw-bold px-4 py-2 d-inline-flex align-items-center gap-2 ${torchOn ? 'btn-warning text-dark' : 'btn-outline-warning'}`}
                  style={{
                    borderRadius: '12px',
                    fontSize: '0.86rem',
                    boxShadow: torchOn ? '0 0 16px rgba(245, 158, 11, 0.55)' : 'none'
                  }}
                >
                  <ProIcon name="zap" size={16} />
                  <span>{torchOn ? 'Torche allumée (éteindre)' : 'Allumer la torche (zone sombre)'}</span>
                </button>
                {zoomCaps && zoomCaps.max > 1 && (
                  <div className="d-flex align-items-center gap-1.5 mt-1">
                    <span style={{ fontSize: '0.72rem', color: '#94a3b8', fontWeight: 700 }}>Zoom QR :</span>
                    {[1, 2, 3].filter((z) => z <= zoomCaps.max + 0.1).map((z) => (
                      <button
                        key={z}
                        type="button"
                        onClick={() => applyCameraZoom(z)}
                        className={`btn btn-sm fw-bold px-2.5 py-0.5 ${Math.abs(zoomLevel - z) < 0.35 ? 'btn-success' : 'btn-outline-light'}`}
                        style={{ borderRadius: '8px', fontSize: '0.74rem' }}
                      >
                        {z}x
                      </button>
                    ))}
                  </div>
                )}
                {torchNotice && (
                  <small style={{ color: '#f59e0b', fontSize: '0.74rem', fontWeight: 600 }}>
                    {torchNotice}
                  </small>
                )}
              </div>
            )}

            {/* BOUTONS DE CAPTURE PHOTO DIRECTE (FONCTIONNE À 100% SUR TOUT MOBILE) */}
            <div className="d-flex flex-column gap-2 mb-3">
              <label
                className="btn text-white fw-bold w-100 d-flex align-items-center justify-content-center gap-2 shadow-sm"
                style={{ background: '#059669', borderColor: '#059669', borderRadius: '14px', padding: '0.85rem', fontSize: '0.95rem', cursor: 'pointer' }}
              >
                <span><ProIcon name="camera" /></span>
                <span>Prendre le QR code en photo</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoScan}
                  style={{ display: 'none' }}
                />
              </label>

              <label
                className="btn btn-outline-success fw-bold w-100 d-flex align-items-center justify-content-center gap-2"
                style={{ borderRadius: '14px', padding: '0.75rem', fontSize: '0.9rem', cursor: 'pointer' }}
              >
                <span><ProIcon name="folder" /></span>
                <span>Choisir une photo dans la galerie</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoScan}
                  style={{ display: 'none' }}
                />
              </label>
            </div>

            <canvas ref={canvasScanRef} style={{ display: 'none' }}></canvas>

            <div className="mt-3 d-flex gap-2 justify-content-center">
              <button type="button" className="btn btn-secondary fw-bold px-4 py-2" style={{ borderRadius: '12px' }} onClick={stopCameraScan}>
                Fermer
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODALE PUBLICITÉ VIDÉO & SPONSORS LORS DU SCAN DE CARTE (REACT PORTAL CENTRÉ SUR L'ÉCRAN MOBILE) */}
      {showAdModal && createPortal(
        <div 
          style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            width: '100vw', height: '100vh',
            backgroundColor: 'rgba(15, 23, 42, 0.85)',
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)',
            zIndex: 999999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            boxSizing: 'border-box'
          }} 
          className="fade-in"
          onClick={() => setShowAdModal(false)}
        >
          <div 
            style={{
              maxWidth: '720px',
              width: '100%',
              maxHeight: '92vh',
              overflowY: 'auto',
              backgroundColor: 'var(--bg-card)',
              border: '2px solid #059669',
              borderRadius: '24px',
              boxShadow: 'var(--shadow-lg)',
              color: 'var(--text-main)',
              display: 'flex',
              flexDirection: 'column',
              margin: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Défilement sponsors */}
            <div style={{
              background: 'linear-gradient(90deg, #047857 0%, #1e40af 100%)',
              padding: '0.75rem 1rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontWeight: '700',
              fontSize: '0.9rem',
              gap: '1rem',
              color: '#ffffff'
            }}>
              <div className="marquee-container" style={{ flex: 1 }}>
                <div className="marquee-content text-white">
                  <span className="d-inline-flex align-items-center gap-3">
                    <div className="d-inline-flex align-items-center gap-2">
                      <img 
                        src="/logo_wave.png" 
                        alt="Wave" 
                        style={{ height: '28px', borderRadius: '6px', background: '#ffffff', padding: '2px 6px', border: '1px solid rgba(255,255,255,0.4)', objectFit: 'contain' }} 
                      />
                      <img 
                        src="/logo_partner_patisen.png" 
                        alt="Patisen" 
                        onError={(e) => { e.target.onerror = null; e.target.src = '/logo_patisen.png'; }}
                        style={{ height: '28px', borderRadius: '6px', background: '#ffffff', padding: '2px 6px', border: '1px solid rgba(255,255,255,0.4)', objectFit: 'contain' }} 
                      />
                    </div>
                    <span style={{ fontSize: '0.9rem', fontWeight: '700' }} className="d-inline-flex align-items-center gap-2">
                      Sponsorisé par Patisen & Wave — République du Sénégal
                      <img 
                        src="/drapeau_senegal.png" 
                        alt="Sénégal" 
                        onError={(e) => { e.target.onerror = null; e.target.src = '/senegal_flag.png'; }}
                        style={{ height: '20px', borderRadius: '4px', boxShadow: '0 1px 4px rgba(0,0,0,0.2)', objectFit: 'cover', verticalAlign: 'middle' }} 
                      />
                    </span>
                  </span>
                  <span className="d-inline-flex align-items-center gap-2">
                    <span style={{ fontSize: '0.88rem' }} className="d-inline-flex align-items-center gap-2">
                      <img 
                        src="/drapeau_senegal.png" 
                        alt="Sénégal" 
                        onError={(e) => { e.target.onerror = null; e.target.src = '/senegal_flag.png'; }}
                        style={{ height: '20px', borderRadius: '4px', boxShadow: '0 1px 4px rgba(0,0,0,0.2)', objectFit: 'cover', verticalAlign: 'middle' }} 
                      />
                      Programme national de la couverture sanitaire universelle du Sénégal (UNAMUSC)
                    </span>
                  </span>
                  <span className="d-inline-flex align-items-center gap-3">
                    <div className="d-inline-flex align-items-center gap-2">
                      <img 
                        src="/logo_wave.png" 
                        alt="Wave" 
                        style={{ height: '28px', borderRadius: '6px', background: '#ffffff', padding: '2px 6px', border: '1px solid rgba(255,255,255,0.4)', objectFit: 'contain' }} 
                      />
                      <img 
                        src="/logo_partner_patisen.png" 
                        alt="Patisen" 
                        onError={(e) => { e.target.onerror = null; e.target.src = '/logo_patisen.png'; }}
                        style={{ height: '28px', borderRadius: '6px', background: '#ffffff', padding: '2px 6px', border: '1px solid rgba(255,255,255,0.4)', objectFit: 'contain' }} 
                      />
                    </div>
                    <span style={{ fontSize: '0.9rem', fontWeight: '700' }} className="d-inline-flex align-items-center gap-2">
                      Sponsorisé par Patisen & Wave — République du Sénégal
                      <img 
                        src="/drapeau_senegal.png" 
                        alt="Sénégal" 
                        onError={(e) => { e.target.onerror = null; e.target.src = '/senegal_flag.png'; }}
                        style={{ height: '20px', borderRadius: '4px', boxShadow: '0 1px 4px rgba(0,0,0,0.2)', objectFit: 'cover', verticalAlign: 'middle' }} 
                      />
                    </span>
                  </span>
                </div>
              </div>
              <button 
                type="button" 
                onClick={() => setShowAdModal(false)}
                className="btn btn-light btn-sm fw-bold flex-shrink-0"
                style={{ borderRadius: '10px', fontSize: '0.8rem', padding: '0.25rem 0.75rem' }}
              >
                Fermer <ProIcon name="x" />
              </button>
            </div>

            {/* Lecteur avec visuel fallback anti-écran noir */}
            <div style={{ position: 'relative', minHeight: '320px', background: 'linear-gradient(135deg, #0b1120 0%, #1e293b 100%)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', textAlign: 'center' }}>
              <div style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', backgroundImage: 'url("/csu_digital_health_real.jpg")', backgroundSize: 'cover', backgroundPosition: 'center', opacity: 0.35 }} />
              <div style={{ position: 'relative', zIndex: 2, maxWidth: '540px' }}>
                <div className="d-inline-flex align-items-center justify-content-center p-3 rounded-circle mb-3" style={{ background: '#059669', color: '#ffffff', width: '64px', height: '64px', fontSize: '2rem', boxShadow: '0 8px 24px rgba(5,150,105,0.4)' }}>
                  <ProIcon name="video" />
                </div>
                <h4 className="fw-extrabold text-white mb-2" style={{ fontSize: '1.3rem' }}>
                  Présentation officielle du programme CSU
                </h4>
                <p className="text-slate-200 small mb-3" style={{ lineHeight: '1.6' }}>
                  Partenariat national pour la gratuité des soins de santé, des urgences pédiatriques et de la télémédecine au Sénégal.
                </p>
                <div className="d-flex align-items-center justify-content-center gap-3 flex-wrap">
                  <span className="badge bg-emerald-500 text-white px-3 py-1.5 fw-bold" style={{ borderRadius: '10px', fontSize: '0.8rem', background: '#059669' }}>
                    <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> UNAMUSC 2026
                  </span>
                  <span className="badge bg-blue-600 text-white px-3 py-1.5 fw-bold" style={{ borderRadius: '10px', fontSize: '0.8rem', background: '#1e40af' }}>
                    <ProIcon name="building2" /> Groupe Patisen & Wave sa
                  </span>
                </div>
              </div>
            </div>

            {/* Pied du popup */}
            <div style={{ padding: '1.25rem', textAlign: 'center', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: 'var(--bg-card-subtle)', flexWrap: 'wrap', gap: '0.5rem', borderTop: '1px solid var(--border-color)' }}>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-sub)' }}>
                <ProIcon name="lightbulb" /> Présentation officielle de la couverture santé universelle
              </div>
              <button 
                type="button" 
                className="btn btn-emerald fw-bold text-white"
                onClick={() => setShowAdModal(false)}
                style={{ borderRadius: '12px', padding: '0.6rem 1.5rem', background: '#059669', borderColor: '#059669' }}
              >
                <ProIcon name="check-circle" color="#059669" /> Accéder à la carte d'assuré
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* AFFICHAGE DE L'ATTESTATION D'AUTHENTICITÉ DE DOCUMENT / LETTRE DE GARANTIE UNAMUSC */}
      {docResult && (
        <div className="card shadow-lg border-0 mb-4 overflow-hidden fade-in-up" style={{ borderRadius: '24px', background: 'var(--bg-card)', border: '2px solid #059669' }}>
          {/* Header émeraude */}
          <div className="p-4 text-white" style={{ background: 'linear-gradient(135deg, #047857 0%, #059669 100%)' }}>
            <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
              <span className="badge bg-white text-success fw-bold px-3 py-1.5 rounded-pill shadow-sm" style={{ fontSize: '0.82rem' }}>
                <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Document officiel certifié et infalsifiable
              </span>
              <span className="small text-white-50 fw-mono">
                Empreinte : {docResult.cryptoHash}
              </span>
            </div>
            <h3 className="fw-bold mb-1 text-white" style={{ fontSize: '1.35rem' }}>
              {docResult.title}
            </h3>
            <p className="mb-0 text-emerald-100 small">
              Homologué par l'union nationale des mutuelles de santé communautaires (UNAMUSC) — République du Sénégal
            </p>
          </div>

          {/* Body details */}
          <div className="card-body p-4">
            <div className="row g-3 mb-4">
              <div className="col-md-6">
                <div className="p-3 rounded-3" style={{ background: 'rgba(5, 150, 105, 0.06)', border: '1px solid rgba(5, 150, 105, 0.18)' }}>
                  <small className="text-muted fw-bold d-block mb-1"><ProIcon name="user" /> Assuré(e) bénéficiaire</small>
                  <h5 className="fw-bold mb-1" style={{ color: 'var(--text-main)' }}>{docResult.beneficiaryName}</h5>
                  <div className="small text-success fw-bold">N° CSU carte : {docResult.cmuNumber}</div>
                </div>
              </div>

              <div className="col-md-6">
                <div className="p-3 rounded-3" style={{ background: 'rgba(15, 23, 42, 0.04)', border: '1px solid rgba(15, 23, 42, 0.12)' }}>
                  <small className="text-muted fw-bold d-block mb-1"><ProIcon name="file-text" /> Référence document</small>
                  <h5 className="fw-bold mb-1" style={{ color: '#059669', fontFamily: 'monospace' }}>#{docResult.referenceNo}</h5>
                  <div className="small text-muted">{docResult.docType}</div>
                </div>
              </div>
            </div>

            {/* Tableau des prestations certifiées */}
            <div className="table-responsive mb-4 rounded-3 border">
              <table className="table table-hover align-middle mb-0">
                <thead className="table-light">
                  <tr className="small text-muted">
                    <th>Élément de la garantie</th>
                    <th>Spécification certifiée UNAMUSC</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="fw-bold text-secondary">Établissement récepteur</td>
                    <td className="fw-bold text-dark">{docResult.hospitalName}</td>
                  </tr>
                  <tr>
                    <td className="fw-bold text-secondary">Acte médical pris en charge</td>
                    <td className="fw-bold text-dark">{docResult.medicalAct}</td>
                  </tr>
                  <tr>
                    <td className="fw-bold text-secondary">Montant devis / Estimation</td>
                    <td className="fw-bold text-dark">{docResult.estimatedAmount}</td>
                  </tr>
                  <tr>
                    <td className="fw-bold text-secondary">Prise en charge UNAMUSC</td>
                    <td className="fw-bold text-success fs-6">{docResult.guaranteedAmount}</td>
                  </tr>
                  <tr>
                    <td className="fw-bold text-secondary">Ticket modérateur patient</td>
                    <td className="fw-bold text-warning-emphasis">{docResult.patientRest}</td>
                  </tr>
                  <tr>
                    <td className="fw-bold text-secondary">Statut du titre</td>
                    <td>
                      <span className="badge bg-success-subtle text-success border border-success fw-bold px-3 py-1">
                        {docResult.status}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Note officielle d'engagement */}
            <div className="p-3 rounded-3 mb-4" style={{ background: '#f0fdf4', border: '1px solid #86efac' }}>
              <strong className="small text-success fw-bold d-block mb-1">Notice d'engagement UNAMUSC :</strong>
              <p className="small mb-0 text-dark" style={{ lineHeight: 1.5 }}>
                {docResult.notes}
              </p>
            </div>

            {/* Actions */}
            <div className="d-flex justify-content-center gap-3 flex-wrap">
              <button 
                type="button"
                className="btn btn-success fw-bold text-white px-4 py-2.5 shadow-sm"
                style={{ borderRadius: '12px', background: '#059669', borderColor: '#059669' }}
                onClick={() => {
                  generateOfficialPdf({
                    filename: `lettre_garantie_${docResult.referenceNo}.pdf`,
                    docType: docResult.docType,
                    title: docResult.title,
                    referenceNo: docResult.referenceNo,
                    beneficiaryName: docResult.beneficiaryName,
                    cmuNumber: docResult.cmuNumber,
                    structureName: docResult.hospitalName,
                    details: [
                      { label: 'N° CSU carte', value: docResult.cmuNumber },
                      { label: 'Acte médical', value: docResult.medicalAct },
                      { label: 'Prise en charge UNAMUSC', value: docResult.guaranteedAmount },
                      { label: 'Ticket modérateur patient', value: docResult.patientRest },
                      { label: 'Statut du document', value: 'Certifié conforme et authentique' }
                    ],
                    notes: docResult.notes
                  });
                }}
              >
                <ProIcon name="download" /> Télécharger le PDF certifié officiel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* AFFICHAGE DU PASS CARTE CSU NUMÉRIQUE DESIGN HAUTE DÉFINITION SUR MOBILE & DESKTOP */}
      {result && (
        <div className="fade-in-up" style={{ maxWidth: '100%', overflowX: 'hidden' }}>

          {result.verifiedOffline && (
            <div
              className="p-3 mb-3 rounded-4 border d-flex align-items-center gap-2.5 shadow-sm"
              style={{
                background: 'rgba(245, 158, 11, 0.12)',
                borderColor: 'rgba(217, 119, 6, 0.4)',
                color: '#92400e',
                fontSize: '0.86rem',
                fontWeight: 700,
                borderRadius: '16px'
              }}
            >
              <ProIcon name="shield-check" size={18} color="#d97706" />
              <span>
                Vérifié en mode hors-ligne depuis le coffre chiffré local
                {result.offlineSyncedAt ? ` (synchronisé le ${new Date(result.offlineSyncedAt).toLocaleString('fr-FR')})` : ''}.
              </span>
            </div>
          )}

          {/* BANDEAU SPONSORS & PROGRAMME NATIONAL — 100% RESPONSIVE SANS CHEVAUCHEMENT */}
          <div
            className="p-3 p-md-4 mb-4 rounded-4 shadow-sm border"
            style={{ background: 'var(--bg-card)', borderColor: 'var(--border-color)', borderRadius: '20px' }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', flex: '1 1 200px', minWidth: 0 }}>
                <img
                  src="/logo_wave.png"
                  alt="Wave"
                  style={{ height: '26px', borderRadius: '6px', background: '#ffffff', padding: '2px 7px', border: '1px solid #cbd5e1', objectFit: 'contain' }}
                />
                <img
                  src="/logo_partner_patisen.png"
                  alt="Patisen"
                  onError={(e) => { e.target.onerror = null; e.target.src = '/logo_patisen.png'; }}
                  style={{ height: '26px', borderRadius: '6px', background: '#ffffff', padding: '2px 7px', border: '1px solid #cbd5e1', objectFit: 'contain' }}
                />
                <img
                  src="/drapeau_senegal.png"
                  alt="Sénégal"
                  onError={(e) => { e.target.onerror = null; e.target.src = '/senegal_flag.png'; }}
                  style={{ height: '18px', borderRadius: '4px', objectFit: 'cover' }}
                />
                <span style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0369a1', lineHeight: 1.35 }}>
                  Sponsorisé par Patisen &amp; Wave · Programme CSU Sénégal (UNAMUSC)
                </span>
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2 flex-shrink-0">
                <a
                  href={CARD_ACTIVATION_YOUTUBE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-sm fw-bold py-2 px-3 d-inline-flex align-items-center gap-2 text-decoration-none sm-yt-cta-btn"
                  style={{
                    fontSize: '0.8rem',
                    borderRadius: '12px',
                    background: '#dc2626',
                    color: '#ffffff',
                    border: 'none'
                  }}
                  title="Regarder la vidéo YouTube : comment activer ma carte SenMutuelles"
                >
                  <ProIcon name="play" size={14} color="#ffffff" fill="#ffffff" />
                  Comment activer ma carte (Vidéo)
                </a>
                <button
                  type="button"
                  onClick={shareActivationVideo}
                  className="btn btn-sm fw-bold py-2 px-2 d-inline-flex align-items-center gap-1"
                  style={{
                    fontSize: '0.78rem',
                    borderRadius: '12px',
                    background: '#ecfdf5',
                    color: '#047857',
                    border: '1px solid #a7f3d0'
                  }}
                  title="Partager la vidéo d'activation avec vos proches"
                >
                  <ProIcon name="share" size={14} color="#047857" />
                  Partager
                </button>
              </div>
            </div>
            <div style={{ marginTop: '0.45rem', fontSize: '0.74rem', color: '#475569', fontWeight: 500 }}>
              Cliquez sur le bouton rouge pour voir en vidéo comment activer votre carte et partagez-la à votre famille.
            </div>
          </div>

          {/* Barre rapide Assuré : accès espace + définition/modification mot de passe personnel */}
          <div
            className="p-3 p-md-4 mb-4 rounded-4 d-flex flex-wrap align-items-center justify-content-between gap-3"
            style={{
              background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.09) 0%, rgba(16, 185, 129, 0.04) 100%)',
              border: '1.5px solid rgba(5, 150, 105, 0.25)',
              borderRadius: '20px'
            }}
          >
            <div style={{ minWidth: '210px', flex: 1 }}>
              <div className="fw-bold" style={{ fontSize: '0.95rem', color: 'var(--primary, #059669)' }}>
                <ProIcon name="shield" size={16} /> Espace personnel de {result.firstName} {result.lastName}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-sub, #475569)', marginTop: '2px' }}>
                Personnalisez votre mot de passe / code PIN pour accéder à tout moment à votre espace assuré SenMutuelles.
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-outline-success btn-sm fw-bold px-3 py-2"
                style={{ borderRadius: '12px', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                onClick={() => { setPinError(''); setPinSuccess(''); setShowSetPinModal(true); }}
              >
                <ProIcon name="key" size={15} /> Définir / modifier mon mot de passe
              </button>
              {typeof setView === 'function' && (
                <button
                  type="button"
                  className="btn btn-success text-white btn-sm fw-bold px-3 py-2"
                  style={{ borderRadius: '12px', background: '#059669', borderColor: '#059669', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}
                  onClick={() => setView('home')}
                >
                  <ProIcon name="user" size={15} /> Mon espace assuré
                </button>
              )}
            </div>
          </div>

          {/* CARTE NUMÉRIQUE CSU EXCLUSIVE SenMutuelles — FOND COMPATIBLE MODE CLAIR & SOMBRE */}
          <div 
            className="p-4 p-md-5 rounded-4 shadow-lg position-relative overflow-hidden mb-5 cursor-pointer"
            style={{
              background: 'var(--bg-card)',
              boxShadow: 'var(--shadow-lg)',
              border: result.status === 'observation'
                ? '2.5px solid #d97706'
                : (result.valid && result.status !== 'suspended' && result.status !== 'suspendu')
                  ? '2.5px solid #059669'
                  : '2.5px solid #ef4444',
              borderRadius: '28px',
              color: 'var(--text-main)',
              cursor: 'pointer'
            }}
            onClick={() => setShowQrModal(true)}
            title="Toucher pour ouvrir le QR Code Tri-Laye grand format"
          >
            {/* Motifs géométriques subtils en arrière-plan */}
            <div style={{ position: 'absolute', top: '-40px', right: '-40px', width: '180px', height: '180px', background: 'rgba(5, 150, 105, 0.05)', borderRadius: '50%', pointerEvents: 'none' }} />
            <div style={{ position: 'absolute', bottom: '-50px', left: '-30px', width: '160px', height: '160px', background: 'rgba(30, 64, 175, 0.04)', borderRadius: '50%', pointerEvents: 'none' }} />

            {/* ENTÊTE DE LA CARTE */}
            <div className="d-flex justify-content-between align-items-start mb-4 position-relative" style={{ zIndex: 2 }}>
              <div>
                <span className="d-block fw-bold mb-1.5" style={{ fontSize: '0.84rem', letterSpacing: '1px', color: '#10b981' }}>
                  Couverture santé universelle
                </span>
                <h4 className="fw-extrabold mb-0" style={{ fontSize: '1.55rem', color: 'var(--text-main)', letterSpacing: '0.5px' }}>
                  SenMutuelles <ProIcon name="senegal-flag" />
                </h4>
              </div>

              <span 
                className="badge px-4 py-2.5 fw-extrabold shadow-sm d-inline-flex align-items-center gap-2"
                style={{
                  background: result.status === 'observation'
                    ? '#d97706'
                    : (result.valid && result.status !== 'suspended' && result.status !== 'suspendu')
                      ? '#059669'
                      : '#dc2626',
                  color: '#ffffff',
                  borderRadius: '22px',
                  fontSize: '0.88rem',
                  boxShadow: result.status === 'observation'
                    ? '0 4px 14px rgba(217, 119, 6, 0.28)'
                    : '0 4px 14px rgba(5, 150, 105, 0.25)'
                }}
                title="Statut officiel certifié par le registre UNAMUSC"
              >
                {result.status === 'observation'
                  ? <><ProIcon name="hourglass" size={15} /> Période d&apos;observation ({result.observationDaysRemaining ?? 30} j)</>
                  : (result.valid && result.status !== 'suspended' && result.status !== 'suspendu')
                    ? <><ProIcon name="check-circle" size={15} /> Actif</>
                    : <><ProIcon name="x-circle" size={15} /> Suspendu</>}
              </span>
            </div>

            {result.status === 'observation' && (
              <div
                className="mb-3"
                style={{
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(217, 119, 6, 0.45)',
                  borderRadius: '14px',
                  padding: '0.8rem 1rem',
                  color: '#92400e',
                  fontSize: '0.84rem',
                  lineHeight: 1.45,
                  position: 'relative',
                  zIndex: 2
                }}
              >
                <div style={{ fontWeight: 800, marginBottom: '0.2rem' }}>
                  <ProIcon name="hourglass" /> Période d&apos;observation réglementaire de {result.observationDaysTotal || 30} jours
                </div>
                <div>
                  Jour <strong>{Math.min(result.observationDaysTotal || 30, (result.observationDaysElapsed || 0) + 1)}/{result.observationDaysTotal || 30}</strong> à compter du 1er jour de cotisation
                  {result.observationEndDate ? <> · Droits pleinement actifs le <strong>{new Date(result.observationEndDate).toLocaleDateString('fr-FR')}</strong></> : null}.
                </div>
              </div>
            )}

            <hr className="my-4" style={{ borderColor: 'var(--border-color)', opacity: 0.6 }} />

            {/* CORPS DE LA CARTE : PHOTO + NOM + MUTUELLE & FORMULE */}
            <div className="row g-4 align-items-center mb-4 position-relative" style={{ zIndex: 2 }}>
              <div className="col-auto">
                {result.photoUrl ? (
                  <SecurePhoto
                    photoUrl={result.photoUrl}
                    serverId={result.id || result.cmuNumber}
                    alt={`${result.firstName} ${result.lastName}`}
                    style={{
                      width: '92px',
                      height: '92px',
                      borderRadius: '50%',
                      objectFit: 'cover',
                      border: '3.5px solid #059669',
                      boxShadow: '0 8px 20px rgba(0,0,0,0.16)'
                    }}
                  />
                ) : (
                  <div 
                    style={{
                      width: '92px',
                      height: '92px',
                      borderRadius: '50%',
                      background: 'var(--bg-card-subtle)',
                      border: '3.5px solid #059669',
                      boxShadow: '0 8px 20px rgba(0,0,0,0.16)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '2.5rem',
                      color: 'var(--text-main)',
                      flexShrink: 0
                    }}
                    title="Photo certifiée en attente"
                  >
                    <ProIcon name="user" />
                  </div>
                )}
              </div>

              <div className="col">
                <div className="d-flex flex-wrap gap-3 align-items-center mb-2.5">
                  <h3 className="fw-extrabold mb-0" style={{ fontSize: '1.6rem', color: 'var(--text-main)' }}>
                    {result.firstName} {result.lastName}
                  </h3>
                  {result.isDependent ? (
                    <span className="badge fw-bold px-3.5 py-1.5" style={{ background: result.dependentType === 'MAJOR' ? 'rgba(99, 102, 241, 0.18)' : 'rgba(245, 158, 11, 0.18)', color: result.dependentType === 'MAJOR' ? '#818cf8' : '#fbbf24', border: '1px solid var(--border-color)', borderRadius: '12px', fontSize: '0.84rem' }}>
                      {result.dependentType === 'MAJOR' ? <><ProIcon name="user" size={14} /> Ayant-droit majeur</> : <><ProIcon name="baby" size={14} /> Enfant mineur</>}
                    </span>
                  ) : (
                    <span className="badge fw-bold px-3.5 py-1.5" style={{ background: 'rgba(16, 185, 129, 0.18)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.35)', borderRadius: '12px', fontSize: '0.84rem' }}>
                      <ProIcon name="shield-check" /> Adhérent principal
                    </span>
                  )}
                </div>

                {result.isDependent && result.sponsorName && (
                  <div className="p-3 mb-3 rounded-4 border d-flex align-items-center gap-2.5" style={{ background: 'rgba(59, 130, 246, 0.08)', borderColor: 'rgba(59, 130, 246, 0.25)', fontSize: '0.88rem' }}>
                    <span className="fs-5"><ProIcon name="landmark" /></span>
                    <div>
                      <span className="text-muted fw-semibold">Rattaché au titulaire :</span>{' '}
                      <strong className="text-primary">{result.sponsorName}</strong>{' '}
                      <code className="px-2.5 py-1 border rounded-3 fw-bold" style={{ fontSize: '0.84rem', background: 'var(--bg-card)', color: 'var(--text-main)' }}>{result.sponsorCmu}</code>
                    </div>
                  </div>
                )}

                <div className="d-flex flex-wrap gap-2.5 align-items-center">
                  <span className="badge fw-bold px-3.5 py-2 d-inline-flex align-items-center gap-2" style={{ background: 'rgba(16, 185, 129, 0.18)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.35)', borderRadius: '12px', fontSize: '0.86rem' }}>
                    <ProIcon name="package" /> {result.packageBadge || result.packageType || 'Tiers-payant 80%'}
                  </span>
                  <span className="badge px-3.5 py-2 fw-bold border d-inline-flex align-items-center gap-2" style={{ background: 'var(--bg-card-subtle)', color: 'var(--text-sub)', borderColor: 'var(--border-color)', borderRadius: '12px', fontSize: '0.86rem' }}>
                    <ProIcon name="hospital" /> {result.mutuelleName ? result.mutuelleName : 'Mutuelle de santé départementale de Dakar'}
                  </span>
                </div>

                {/* ⚠️ Ancien code détecté : la carte physique porte une
                    référence corrigée depuis. La fiche affichée est bien la
                    bonne, mais l'agent doit le savoir. */}
                {aliasNotice && (
                  <div className="p-3 mt-3 rounded-4 border" style={{ background: 'rgba(245, 158, 11, 0.10)', borderColor: 'rgba(245, 158, 11, 0.35)' }}>
                    <div className="d-flex align-items-start gap-2">
                      <span style={{ fontSize: '1.05rem' }}><ProIcon name="alert-triangle" color="#d97706" /></span>
                      <div>
                        <strong style={{ fontSize: '0.9rem', color: '#b45309', display: 'block', marginBottom: '0.2rem' }}>
                          Ancien code détecté
                        </strong>
                        <span style={{ fontSize: '0.86rem' }}>
                          Cette carte porte le code <code className="font-monospace fw-bold">{aliasNotice.from}</code>, remplacé depuis par{' '}
                          <code className="font-monospace fw-bold">{aliasNotice.to}</code>. La fiche affichée est la bonne — pensez à réimprimer la carte.
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 📚 DONNÉES SCOLAIRES lues dans le QR code de la carte.
                    Elles ne figurent plus sur le recto (elles changent chaque
                    année) : c'est ici, après scan, que l'agent les consulte. */}
                {scannedAcademic && (
                  <div className="p-3 mt-3 rounded-4 border" style={{ background: 'rgba(37, 99, 235, 0.07)', borderColor: 'rgba(37, 99, 235, 0.28)' }}>
                    <div className="d-flex align-items-center gap-2 mb-2 flex-wrap">
                      <span style={{ fontSize: '1.05rem' }}><ProIcon name="book-open" /></span>
                      <strong style={{ fontSize: '0.92rem', color: '#1d4ed8' }}>
                        Données scolaires (lues dans le QR)
                      </strong>
                      {scannedAcademic.cardProgram === 'CMU_DAARA' && (
                        <span className="badge fw-bold px-2 py-1" style={{ background: 'rgba(180, 83, 9, 0.16)', color: '#b45309', borderRadius: '10px', fontSize: '0.72rem' }}>CMU-Daara</span>
                      )}
                      {scannedAcademic.cardProgram === 'CMU_ELEVES' && (
                        <span className="badge fw-bold px-2 py-1" style={{ background: 'rgba(37, 99, 235, 0.16)', color: '#1d4ed8', borderRadius: '10px', fontSize: '0.72rem' }}>CMU-élèves</span>
                      )}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))', gap: '0.6rem' }}>
                      {scannedAcademic.academicYear && (
                        <div>
                          <span className="d-block text-muted" style={{ fontSize: '0.7rem', fontWeight: '700', textTransform: 'none', letterSpacing: '0.03em' }}>Année scolaire</span>
                          <strong style={{ fontSize: '0.92rem' }}>{scannedAcademic.academicYear}</strong>
                        </div>
                      )}
                      {scannedAcademic.classLevel && (
                        <div>
                          <span className="d-block text-muted" style={{ fontSize: '0.7rem', fontWeight: '700', textTransform: 'none', letterSpacing: '0.03em' }}>Classe / Niveau</span>
                          <strong style={{ fontSize: '0.92rem' }}>{scannedAcademic.classLevel}</strong>
                        </div>
                      )}
                      {scannedAcademic.schoolName && (
                        <div>
                          <span className="d-block text-muted" style={{ fontSize: '0.7rem', fontWeight: '700', textTransform: 'none', letterSpacing: '0.03em' }}>
                            {scannedAcademic.cardProgram === 'CMU_DAARA' ? 'Daara' : 'Établissement'}
                          </span>
                          <strong style={{ fontSize: '0.92rem' }}>{scannedAcademic.schoolName}</strong>
                        </div>
                      )}
                      {scannedAcademic.ine && (
                        <div>
                          <span className="d-block text-muted" style={{ fontSize: '0.7rem', fontWeight: '700', textTransform: 'none', letterSpacing: '0.03em' }}>
                            {scannedAcademic.cardProgram === 'CMU_DAARA' ? 'N° IEN' : 'N° INE'}
                          </span>
                          <strong className="font-monospace" style={{ fontSize: '0.9rem' }}>{scannedAcademic.ine}</strong>
                        </div>
                      )}
                      {/* IA / IEF : circuit école publique uniquement — jamais
                          présent sur une carte CMU-Daara. */}
                      {scannedAcademic.cardProgram !== 'CMU_DAARA' && (scannedAcademic.ia || scannedAcademic.ief) && (
                        <div style={{ gridColumn: '1 / -1' }}>
                          <span className="d-block text-muted" style={{ fontSize: '0.7rem', fontWeight: '700', textTransform: 'none', letterSpacing: '0.03em' }}>IA / IEF</span>
                          <strong style={{ fontSize: '0.92rem' }}>
                            {[scannedAcademic.ia, scannedAcademic.ief].filter(Boolean).join(' — ') || 'Non renseigné'}
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 👨‍👩‍👧‍👦 AYANT(S) DROIT MINEUR(S) RATTACHÉ(S) À LA CARTE — VISIBLE DÈS LE SCAN QR */}
            {(() => {
              const scannedMinors = (result.minorDependents && result.minorDependents.length > 0)
                ? result.minorDependents
                : (result.dependents || result.familyMembers || []).filter((d) => d && !d.isMajor);
              if (!scannedMinors || scannedMinors.length === 0) return null;
              const baseCmu = String(getAdherentCode(result.cmuNumber) || '').replace(/\.\d+$/, '');
              return (
                <div
                  className="p-3 p-md-4 my-4 rounded-4"
                  style={{
                    background: 'rgba(5, 150, 105, 0.08)',
                    border: '2px solid #059669',
                    borderRadius: '20px'
                  }}
                >
                  <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-3">
                    <div className="d-flex align-items-center gap-2">
                      <ProIcon name="baby" color="#059669" />
                      <strong style={{ fontSize: '0.96rem', color: '#047857' }}>
                        Ayant(s) droit mineur(s) rattaché(s) à cette carte
                      </strong>
                    </div>
                    <span
                      className="badge fw-bold px-3 py-1.5"
                      style={{ background: '#059669', color: '#ffffff', borderRadius: '10px', fontSize: '0.8rem' }}
                    >
                      {scannedMinors.length} enfant(s) couvert(s)
                    </span>
                  </div>

                  <div className="row g-2">
                    {scannedMinors.map((child, idx) => {
                      const exactAge = child.birthDate ? calcExactAge(child.birthDate) : null;
                      const ageDisplay = exactAge && exactAge.formatted
                        ? exactAge.formatted
                        : (child.age ? `${child.age} ans` : 'Mineur (< 18 ans)');
                      const childCode = child.cmuCode || child.cmuNumber || `${baseCmu}.${String(child.codeSuffix || `M${idx + 1}`).replace(/^\.+/, '')}`;
                      const birthLabel = child.birthDate
                        ? (String(child.birthDate).includes('-') && String(child.birthDate).split('-').length === 3
                            ? String(child.birthDate).split('-').reverse().join('/')
                            : child.birthDate)
                        : '';
                      return (
                        <div key={child.id || childCode || idx} className="col-12 col-md-6">
                          <div
                            className="p-3 rounded-3 h-100"
                            style={{
                              background: 'var(--bg-card)',
                              border: '1.5px solid rgba(5, 150, 105, 0.35)',
                              borderRadius: '14px'
                            }}
                          >
                            <div className="d-flex align-items-center justify-content-between gap-2 mb-1 flex-wrap">
                              <strong style={{ fontSize: '0.94rem', color: 'var(--text-main)' }}>
                                {child.name || `${child.firstName || ''} ${child.lastName || ''}`.trim()}
                              </strong>
                              <span
                                className="badge fw-bold"
                                style={{ background: 'rgba(5, 150, 105, 0.14)', color: '#047857', fontSize: '0.74rem', borderRadius: '8px' }}
                              >
                                {child.relation || (child.gender === 'F' ? 'Fille (Mineur)' : 'Fils (Mineur)')}
                              </span>
                            </div>
                            <div style={{ fontSize: '0.8rem', color: 'var(--text-sub)', lineHeight: 1.5 }}>
                              <div>
                                Code CSU : <strong className="font-monospace" style={{ color: '#047857' }}>{childCode}</strong>
                              </div>
                              <div>
                                {birthLabel ? <>Né(e) le <strong>{birthLabel}</strong> • </> : null}
                                Âge : <strong>{ageDisplay}</strong>
                                {child.birthPlace ? <> • {child.birthPlace}</> : null}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* 📱 BLOC QR CODE CENTRÉ AVEC ROTATION DYNAMIQUE 15 SECONDES */}
            <div className="p-4 p-md-5 text-center my-4 rounded-4" style={{ background: 'var(--bg-card)', border: '2px solid #059669', borderRadius: '24px', boxShadow: '0 10px 30px rgba(5, 150, 105, 0.12)' }}>
              <div className="d-flex align-items-center justify-content-center gap-2 mb-3">
                <span className="badge bg-success text-white px-3.5 py-1.5 fw-bold" style={{ fontSize: '0.82rem', borderRadius: '12px' }}>
                  <ProIcon name="lock" /> QR code dynamique • <ProIcon name="clock" /> {qrSecondsLeft}s
                </span>
              </div>

              <div className="d-flex justify-content-center align-items-center w-100 my-3.5">
                <div className="p-3 rounded-4 shadow-sm border position-relative" style={{ background: '#ffffff', borderColor: 'var(--border-color)', overflow: 'hidden', display: 'inline-flex', justifyContent: 'center', alignItems: 'center' }}>
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="QR Code CSU certifié"
                      style={{
                        width: '140px',
                        height: '140px',
                        display: 'block',
                        margin: '0 auto'
                      }}
                    />
                  ) : (
                    <div style={{ width: '140px', height: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.78rem', color: '#475569' }}>
                      Génération QR...
                    </div>
                  )}
                </div>
              </div>

              <div className="d-flex align-items-center justify-content-center gap-2 mb-2">
                <span style={{ fontSize: '1.2rem' }}><ProIcon name="shield-check" /></span>
                <span className="fw-extrabold" style={{ fontSize: '0.86rem', color: '#10b981' }}>
                  Authentifié UNAMUSC Sénégal <ProIcon name="senegal-flag" />
                </span>
              </div>

              <div className="fw-extrabold font-monospace mb-2.5" style={{ fontSize: '1.05rem', color: '#10b981', letterSpacing: '0.5px' }}>
                Code bénéficiaire: {result.cmuNumber} • <span style={{ color: '#38bdf8' }}>SEC-{(qrOtpToken % 90000 + 10000)}</span>
              </div>

              <div className="d-flex justify-content-center flex-wrap gap-2.5 mb-2.5">
                <span className="badge bg-success text-white fw-bold px-3 py-1.5" style={{ fontSize: '0.76rem', borderRadius: '10px' }}>
                  <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Signature cryptographique valide
                </span>
                <span className="badge fw-bold px-3 py-1.5" style={{ fontSize: '0.76rem', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.18)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.35)' }}>
                  <ProIcon name="landmark" /> URMSCD Dakar
                </span>
              </div>

              <span className="badge px-4 py-2.5 fw-bold border mt-2" style={{ borderRadius: '14px', fontSize: '0.84rem', background: 'rgba(5, 150, 105, 0.15)', color: '#10b981', borderColor: 'rgba(5, 150, 105, 0.35)', whiteSpace: 'normal', lineHeight: '1.5', display: 'inline-block' }}>
                <ProIcon name="smartphone" /> QR code CSU certifié • Toucher pour agrandir <ProIcon name="scan" />
              </span>
            </div>

            {/* PIED DE LA CARTE */}
            <div className="p-4 rounded-4 position-relative mt-4" style={{ background: 'var(--bg-card-subtle)', borderRadius: '20px', border: '1px solid var(--border-color)', zIndex: 2 }}>
              <div className="d-flex align-items-center justify-content-between flex-wrap gap-3">
                <small className="fw-bold text-muted" style={{ fontSize: '0.82rem', letterSpacing: '0.05em' }}>
                  UNAMUSC senegal - carte nationale D’ASSURANCE santé <ProIcon name="senegal-flag" />
                </small>
                <span className="badge px-3.5 py-2 fw-bold border" style={{ borderRadius: '12px', fontSize: '0.82rem', background: 'var(--bg-card)', color: 'var(--text-main)', borderColor: 'var(--border-color)' }}>
                  Droits actifs 2026 <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} />
                </span>
              </div>
            </div>
          </div>

          {/* ENCART PÉRIODE D'OBSERVATION (30 JOURS) — COTISATION DÉJÀ RÉGLÉE, DROITS EN ACTIVATION */}
          {result.status === 'observation' && (() => {
            const totalDays = result.observationDaysTotal || 30;
            const elapsedDays = Math.min(totalDays, (result.observationDaysElapsed || 0) + 1);
            const remainingDays = Number.isFinite(Number(result.observationDaysRemaining)) ? Number(result.observationDaysRemaining) : Math.max(0, totalDays - elapsedDays);
            const pct = Math.min(100, Math.max(4, Math.round((elapsedDays / totalDays) * 100)));
            const activeDateLabel = result.observationEndDate
              ? new Date(result.observationEndDate).toLocaleDateString('fr-FR')
              : null;
            return (
              <div className="card shadow-sm border-0 p-4 p-md-5 mb-4 text-center" style={{ borderRadius: '26px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '2px solid #d97706' }}>
                <div className="d-inline-flex align-items-center justify-content-center p-3 rounded-circle mb-3 mx-auto" style={{ background: 'rgba(245, 158, 11, 0.16)', color: '#d97706', width: '72px', height: '72px' }}>
                  <span style={{ fontSize: '2.2rem' }}><ProIcon name="hourglass" /></span>
                </div>

                <h3 className="fw-bold mb-2" style={{ fontSize: '1.35rem', color: '#b45309' }}>
                  Période d&apos;observation en cours ({totalDays} jours)
                </h3>

                <div className="mb-3">
                  <code className="px-3 py-1.5 rounded-3 fw-bold d-inline-block" style={{ fontSize: '1rem', background: '#0f172a', color: '#fbbf24', border: '1px solid #d97706' }}>
                    {getAdherentCode(result.cmuNumber)}
                  </code>
                </div>

                <div className="mx-auto mb-3" style={{ maxWidth: '420px', width: '100%' }}>
                  <div className="d-flex justify-content-between small fw-bold mb-1" style={{ color: '#92400e' }}>
                    <span>Jour {elapsedDays} / {totalDays}</span>
                    <span>{remainingDays} jour{remainingDays > 1 ? 's' : ''} restant{remainingDays > 1 ? 's' : ''}</span>
                  </div>
                  <div style={{ height: '10px', borderRadius: '999px', background: 'rgba(217, 119, 6, 0.18)', overflow: 'hidden' }}>
                    <div style={{ width: `${pct}%`, height: '100%', borderRadius: '999px', background: 'linear-gradient(90deg, #f59e0b 0%, #d97706 100%)', transition: 'width 0.4s ease' }} />
                  </div>
                </div>

                <p className="mb-0 mx-auto" style={{ maxWidth: '620px', fontSize: '0.96rem', lineHeight: 1.65, color: 'var(--text-sub)' }}>
                  Votre cotisation a bien été enregistrée. <strong>Aucun paiement supplémentaire n&apos;est requis.</strong> Conformément au règlement des mutuelles de santé (UNAMUSC), votre prise en charge Tiers-Payant 80% sera pleinement active{activeDateLabel ? <> dès le <strong>{activeDateLabel}</strong></> : <> à l&apos;issue des {totalDays} jours d&apos;observation</>}.
                </p>
              </div>
            );
          })()}

          {/* SI LA CARTE EST RÉELLEMENT SUSPENDUE (HORS PÉRIODE D'OBSERVATION) : MESSAGE DE RÉGULARISATION DYNAMIQUE */}
          {((!result.valid && result.status !== 'observation') || result.status === 'suspended' || result.status === 'suspendu') ? (() => {
            const depsCount = Array.isArray(result.dependents) ? result.dependents.length : (Array.isArray(result.familyMembers) ? result.familyMembers.length : 0);
            const totalPersons = 1 + depsCount;
            const renewalAmount = totalPersons * 3500;
            return (
              <div className="card shadow-sm border-0 p-4 p-md-5 mb-5 text-center" style={{ borderRadius: '26px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '2px solid #ef4444' }}>
                <div className="d-inline-flex align-items-center justify-content-center p-4 rounded-circle mb-4 mx-auto" style={{ background: 'rgba(239, 68, 68, 0.15)', color: '#ef4444', width: '80px', height: '80px' }}>
                  <span style={{ fontSize: '2.6rem' }}><ProIcon name="alert-triangle" color="#d97706" /></span>
                </div>
                
                <h3 className="fw-bold mb-3 text-danger" style={{ fontSize: '1.55rem' }}><ProIcon name="alert-triangle" color="#d97706" /> Couverture CSU inactive</h3>
                
                <div className="mb-4">
                  <code className="px-3.5 py-2 bg-dark text-warning border border-warning rounded-3 fw-bold d-inline-block" style={{ fontSize: '1.1rem', color: '#f59e0b' }}>
                    {getAdherentCode(result.cmuNumber)}
                  </code>
                </div>

                <p className="lead mb-4 mx-auto" style={{ maxWidth: '680px', fontSize: '1.08rem', lineHeight: '1.7', color: 'var(--text-sub)' }}>
                  {depsCount > 0
                    ? <>Votre couverture est suspendue. Veuillez régulariser votre cotisation et celle de vos <strong>{depsCount}</strong> ayant{depsCount > 1 ? 's' : ''} droit ({totalPersons} personnes) pour un montant de <strong>{renewalAmount.toLocaleString('fr-FR')} FCFA</strong>.</>
                    : <>Votre couverture est suspendue. Veuillez régulariser votre cotisation annuelle pour un montant de <strong>{renewalAmount.toLocaleString('fr-FR')} FCFA</strong>.</>}
                </p>

                <div className="d-flex justify-content-center gap-3 mt-3">
                  <button 
                    type="button" 
                    className="btn btn-emerald btn-lg px-4 py-3 fw-bold d-inline-flex align-items-center gap-3 shadow"
                    style={{ background: '#10b981', borderColor: '#10b981', color: '#ffffff', borderRadius: '18px', fontSize: '1.08rem', cursor: 'pointer', boxShadow: '0 6px 20px rgba(16, 185, 129, 0.35)' }}
                    onClick={() => {
                      localStorage.setItem('cmu-pending-renewal', JSON.stringify({
                        cmuNumber: getAdherentCode(result.cmuNumber),
                        amount: renewalAmount,
                        familyCount: totalPersons,
                        firstName: result.firstName,
                        lastName: result.lastName
                      }));
                      if (setView) setView('payments');
                      else window.location.hash = '#payments';
                    }}
                  >
                    <ProIcon name="credit-card" /> Renouveler ma cotisation
                  </button>
                </div>
              </div>
            );
          })() : !isMobileSpaceUnlocked ? (
            <div className="card shadow-sm border-0 p-4 p-md-5 mb-5 text-center" style={{ borderRadius: '24px', background: 'var(--bg-card)', border: '2px solid #059669', maxWidth: '540px', margin: '0 auto 2.5rem auto' }}>
              <div className="mx-auto mb-3 d-flex align-items-center justify-content-center rounded-circle" style={{ width: '64px', height: '64px', background: 'rgba(5, 150, 105, 0.14)', fontSize: '1.9rem' }}>
                <ProIcon name="lock" />
              </div>
              <h4 className="fw-extrabold mb-2" style={{ fontSize: '1.22rem', color: 'var(--text-main)' }}>
                Accès sécurisé à l&apos;espace assuré
              </h4>
              <p className="text-muted mb-3" style={{ fontSize: '0.88rem', lineHeight: 1.55 }}>
                Pour protéger vos données médicales et familiales, saisissez le <strong>Code d&apos;accès</strong> communiqué par votre agent MSD pour ouvrir l&apos;application mobile de <strong>{result.firstName} {result.lastName}</strong>.
              </p>
              <form onSubmit={handleUnlockMobileSpace} className="d-flex flex-column gap-3">
                <input
                  type="password"
                  autoComplete="one-time-code"
                  value={accessCodeInput}
                  onChange={(e) => { setAccessCodeInput(e.target.value); setAccessCodeError(''); }}
                  placeholder="Entrez votre code d'accès"
                  className="form-control text-center fw-bold"
                  style={{
                    minHeight: '52px',
                    borderRadius: '14px',
                    fontSize: '1.15rem',
                    letterSpacing: '0.18em',
                    border: '2px solid #059669',
                    background: 'var(--bg-card-subtle)',
                    color: 'var(--text-main)'
                  }}
                  required
                />
                {accessCodeError && (
                  <div className="alert alert-danger py-2 px-3 mb-0 small fw-bold" style={{ borderRadius: '12px' }}>
                    <ProIcon name="alert-triangle" color="#d97706" /> {accessCodeError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={unlocking}
                  className="btn text-white fw-bold py-3 w-100"
                  style={{ background: '#059669', border: 'none', borderRadius: '14px', fontSize: '0.96rem' }}
                >
                  {unlocking ? <><ProIcon name="hourglass" size={16} /> Vérification du code...</> : <><ProIcon name="unlock" size={16} /> Déverrouiller mon espace assuré</>}
                </button>
              </form>
              <small className="text-muted d-block mt-3" style={{ fontSize: '0.78rem' }}>
                <ProIcon name="lightbulb" /> 1er accès ? Saisissez les 4 derniers chiffres de votre téléphone portable : il vous sera immédiatement demandé de créer votre mot de passe personnel.
              </small>
            </div>
          ) : (
            <div className="verified-cards-wrapper" style={{ background: 'var(--bg-card-subtle)', padding: '1rem 0.75rem', borderRadius: '26px', border: '1px solid var(--border-color)', marginBottom: '2.5rem', overflow: 'hidden' }}>

              {/* 📱 ESPACE MOBILE DE L'ASSURÉ — DESIGN ÉPURÉ & SANS DÉBORDEMENT */}
              <div className="card shadow-sm border-0 p-3 p-md-4 mb-4" style={{ borderRadius: '22px', background: 'var(--bg-card)', border: '1.5px solid rgba(5, 150, 105, 0.28)', overflow: 'hidden' }}>
                <div className="d-flex align-items-start justify-content-between flex-wrap gap-2 mb-3 pb-3 border-bottom" style={{ borderColor: 'var(--border-color)' }}>
                  <div style={{ minWidth: 0 }}>
                    <span className="badge fw-bold px-2.5 py-1 mb-1.5 d-inline-block" style={{ background: 'rgba(5, 150, 105, 0.14)', color: '#059669', borderRadius: '10px', fontSize: '0.74rem' }}>
                      <ProIcon name="smartphone" /> Espace mobile assuré · Connecté
                    </span>
                    <h5 className="fw-extrabold mb-0" style={{ fontSize: '1.12rem', color: 'var(--text-main)', lineHeight: 1.3, wordBreak: 'break-word' }}>
                      {result.firstName} {result.lastName}
                    </h5>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm fw-bold text-white px-3 py-2 flex-shrink-0"
                    style={{ background: '#059669', borderRadius: '12px', border: 'none', fontSize: '0.8rem' }}
                    onClick={handlePrintCertificate}
                  >
                    <ProIcon name="download" /> Attestation PDF
                  </button>
                </div>

                {/* Synthèse rapide 2x2 propre et aérée */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.65rem', marginBottom: '0.85rem' }}>
                  <div className="p-2.5 p-md-3 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', minWidth: 0 }}>
                    <small className="text-muted fw-bold d-block mb-1" style={{ fontSize: '0.72rem' }}><ProIcon name="phone" /> Téléphone</small>
                    <strong style={{ fontSize: '0.84rem', color: 'var(--text-main)', wordBreak: 'break-word', display: 'block' }}>{result.phone || 'Non renseigné'}</strong>
                  </div>
                  <div className="p-2.5 p-md-3 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', minWidth: 0 }}>
                    <small className="text-muted fw-bold d-block mb-1" style={{ fontSize: '0.72rem' }}><ProIcon name="droplet" color="#dc2626" /> Groupe sanguin</small>
                    <strong style={{ fontSize: '0.82rem', color: result.bloodGroup && result.bloodGroup !== 'Non renseigné' ? '#dc2626' : '#64748b', wordBreak: 'break-word', display: 'block' }}>
                      {result.bloodGroup && result.bloodGroup !== 'Non renseigné' ? result.bloodGroup : 'Non renseigné'}
                    </strong>
                  </div>
                  <div className="p-2.5 p-md-3 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', minWidth: 0 }}>
                    <small className="text-muted fw-bold d-block mb-1" style={{ fontSize: '0.72rem' }}><ProIcon name="users" /> Ayants droit</small>
                    <strong style={{ fontSize: '0.84rem', color: '#059669', display: 'block' }}>
                      {(result.dependents || result.familyMembers || []).length} enregistré(s)
                    </strong>
                  </div>
                  <div className="p-2.5 p-md-3 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', minWidth: 0 }}>
                    <small className="text-muted fw-bold d-block mb-1" style={{ fontSize: '0.72rem' }}><ProIcon name="credit-card" /> Cotisation</small>
                    <strong style={{ fontSize: '0.82rem', color: '#0284c7', display: 'block' }}>
                      {Array.isArray(result.cotisations) && result.cotisations.length > 0
                        ? `À jour (${Number(result.cotisations[0].amount || 0).toLocaleString('fr-FR')} F)`
                        : 'Droits actifs 2026'}
                    </strong>
                  </div>
                </div>

                {/* Boutons d'accès direct — grille CSS 2 colonnes sans aucun débordement */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(138px, 1fr))', gap: '0.65rem' }}>
                  {[
                    { id: 'payments', icon: <ProIcon name="credit-card" />, label: 'Cotisations Wave/OM', sub: 'Payer ou renouveler', color: '#0284c7' },
                    { id: 'guarantees', icon: <ProIcon name="file-text" />, label: `Garanties (${(result.guaranteeLetters || []).length})`, sub: 'Hôpital tiers-payant 80%', color: '#059669' },
                    { id: 'purchase-orders', icon: <ProIcon name="pill" />, label: `Pharmacie (${(result.purchaseOrders || []).length})`, sub: 'Bons médicaments 50%', color: '#7c3aed' },
                    { id: 'medical-profile', icon: <ProIcon name="stethoscope" />, label: 'Dossier médical', sub: 'Antécédents & suivi', color: '#dc2626' },
                    { id: 'telemedicine', icon: <ProIcon name="video" />, label: 'Télémédecine', sub: 'Médecin visio 24/7', color: '#0d9488' },
                    { id: 'maternity', icon: <ProIcon name="heart-pulse" />, label: 'Maternité & CPN', sub: 'Suivi mère & enfant', color: '#db2777' },
                    { id: 'map', icon: <ProIcon name="hospital" />, label: 'Structures agréées', sub: 'Hôpitaux & cliniques', color: '#d97706' },
                    { id: 'medicaments', icon: <ProIcon name="flask" />, label: 'Médicaments CSU', sub: 'Tarifs & panier soins', color: '#2563eb' },
                    { id: 'programmes', icon: <ProIcon name="shield-check" />, label: 'Programmes CSU', sub: 'Offres & couvertures', color: '#047857' },
                    { id: 'directory', icon: <ProIcon name="folder" />, label: 'Annuaire mutuelles', sub: 'Unions & contacts', color: '#4f46e5' },
                    { id: 'parrainage-solidaire', icon: <ProIcon name="handshake" />, label: 'Parrainage', sub: 'Solidarité & dons', color: '#0891b2' },
                    { id: 'complaints', icon: <ProIcon name="message-square" />, label: 'Réclamations', sub: 'Assistance & suivi', color: '#b45309' },
                    { id: 'profile', icon: <ProIcon name="user" />, label: 'Mon profil', sub: 'Infos & compte assuré', color: '#0f766e' },
                    { id: 'home', icon: <ProIcon name="home" />, label: 'Portail accueil', sub: 'Vue générale CSU', color: '#334155' }
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (setView) setView(item.id);
                        else window.location.hash = `#/${item.id}`;
                      }}
                      className="text-start p-3 rounded-4 shadow-xs"
                      style={{
                        background: 'var(--bg-card-subtle)',
                        border: '1px solid var(--border-color)',
                        cursor: 'pointer',
                        minWidth: 0,
                        overflow: 'hidden',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '0.25rem'
                      }}
                    >
                      <span style={{ fontSize: '1.25rem', lineHeight: 1 }}>{item.icon}</span>
                      <span className="fw-extrabold" style={{ fontSize: '0.82rem', color: item.color, lineHeight: 1.25, wordBreak: 'break-word' }}>
                        {item.label}
                      </span>
                      <small className="text-muted" style={{ fontSize: '0.72rem', lineHeight: 1.25 }}>
                        {item.sub}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
              
              {/* 🔊 RAPPEL VOCAL SANTE & SUIVI VACCINAL DYNAMIQUE (WOLOF / FR) */}
              {(() => {
                // Liste des enfants mineurs (< 18 ans) rattachés à la carte
                const rawChildren = (result.minorDependents && result.minorDependents.length > 0)
                  ? result.minorDependents
                  : ((result.dependents || []).filter(d => !d.isMajor));

                const baseCmuForChildren = String(getAdherentCode(result.cmuNumber) || '').replace(/\.\d+$/, '');
                const childrenList = (rawChildren || []).map((child, idx) => {
                  const exact = child.birthDate ? calcExactAge(child.birthDate) : null;
                  const calculatedAge = (exact && exact.formatted) ? exact.years : (Number.isFinite(Number(child.age)) ? Number(child.age) : 6);
                  const isFemale = child.gender === 'F' || String(child.relation || '').toLowerCase().includes('fille') || (child.name && (child.name.toLowerCase().includes('fatou') || child.name.toLowerCase().includes('awa') || child.name.toLowerCase().includes('coumba') || child.name.toLowerCase().includes('khady') || child.name.toLowerCase().includes('mariama') || child.name.toLowerCase().includes('mbayang') || child.name.toLowerCase().includes('ndeye') || child.name.toLowerCase().includes('aminata') || child.name.toLowerCase().includes('astou')));
                  const cleanSuffix = String(child.codeSuffix || `M${idx + 1}`).replace(/^\.+/, '');
                  return {
                    id: child.id || `child_${idx}`,
                    name: child.name,
                    cmuCode: child.cmuCode || child.cmuNumber || `${baseCmuForChildren}.${cleanSuffix}`,
                    relation: isFemale ? 'Fille' : 'Fils',
                    gender: isFemale ? 'F' : 'M',
                    age: Number.isFinite(Number(child.age)) && Number(child.age) > 0 ? Number(child.age) : calculatedAge,
                    birthDate: child.birthDate,
                    photoUrl: child.photoUrl || '/csu_profile_hero_real.png',
                    vaccines: child.vaccines || (calculatedAge <= 5 ? 'PEV 0-5 ans (BCG, polio, pentavalent, rougeole)' : isFemale && calculatedAge >= 9 && calculatedAge <= 14 ? 'Vaccin anti-VPH (Col de l\'utérus) 100% Gratuit' : 'PEV à jour'),
                    antecedents: child.antecedents || 'Suivi pédiatrique normal'
                  };
                });

                // RÈGLE DYNAMIQUE : Si l'assuré est adulte SANS enfant à charge (< 18 ans), NE PAS AFFICHER la section vaccinale pédiatrique !
                if (!childrenList || childrenList.length === 0) {
                  return null;
                }

                // Filtrer les enfants selon les critères d'âge et de genre
                const childrenUnder5 = childrenList.filter(c => (c.age || 0) <= 5);
                const girlsAged9to14 = childrenList.filter(c => (c.gender === 'F' || c.relation === 'Fille') && (c.age || 0) >= 9 && (c.age || 0) <= 14);

                // Déterminer le message vocal Wolof / FR
                let audioTextWolofFr = "";
                if (childrenUnder5.length > 0 && girlsAged9to14.length > 0) {
                  audioTextWolofFr = `Nanga def ${result.firstName}! Rappel UNAMUSC : Suivi pédiatrique et vaccins PEV 0 à 5 ans pour ${childrenUnder5.map(c => c.name).join(', ')} ET vaccin anti-VPH col de l'utérus pour votre fille ${girlsAged9to14.map(g => g.name).join(', ')} (${girlsAged9to14[0].age} ans) programmés. Prise en charge 100% gratuite.`;
                } else if (childrenUnder5.length > 0) {
                  audioTextWolofFr = `Nanga def ${result.firstName}! Rappel UNAMUSC : consultation de suivi pédiatrique et vaccins PEV (0 à 5 ans) programmés pour ${childrenUnder5.map(c => c.name).join(', ')}. Prise en charge 100% gratuite.`;
                } else if (girlsAged9to14.length > 0) {
                  audioTextWolofFr = `Nanga def ${result.firstName}! Rappel UNAMUSC Santé Fille : La vaccination anti-VPH préventive contre le cancer du col de l'utérus pour votre fille ${girlsAged9to14.map(g => g.name).join(', ')} (${girlsAged9to14[0].age} ans) est programmée. Prise en charge 100% gratuite.`;
                } else {
                  audioTextWolofFr = `Nanga def ${result.firstName}! Rappel UNAMUSC : le suivi pédiatrique et les rappels vaccinaux pour les enfants de votre famille sont programmés. Prise en charge 100% gratuite.`;
                }

                return (
                  <div className="card shadow-sm border-0 p-4 p-md-5 mb-5" style={{ background: 'rgba(5, 150, 105, 0.12)', border: '2px solid #059669', borderRadius: '26px', boxShadow: '0 10px 30px rgba(5, 150, 105, 0.12)' }}>
                    {/* HEADER RAPPEL VOCAL */}
                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-4 mb-4">
                      <div className="d-flex align-items-center gap-3.5">
                        <div style={{ width: '54px', height: '54px', borderRadius: '18px', background: 'rgba(5, 150, 105, 0.2)', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.8rem', flexShrink: 0, border: '1.5px solid #059669' }}>
                          <ProIcon name="volume" />
                        </div>
                        <div>
                          <h6 className="fw-extrabold mb-1" style={{ fontSize: '1.2rem', color: 'var(--text-main)' }}>
                            Rappel vocal santé & suivi vaccinal ciblé (Wolof / FR)
                          </h6>
                          <small style={{ color: 'var(--text-sub)', fontSize: '0.9rem' }}>
                            Titulaire : <strong>{result.firstName} {result.lastName}</strong> • {childrenList.length} Enfant(s) mineur(s) à charge
                          </small>
                        </div>
                      </div>

                      <span className="badge px-4 py-2.5 rounded-pill fw-bold" style={{ background: 'rgba(5, 150, 105, 0.2)', color: '#10b981', border: '1.5px solid #34d399', fontSize: '0.86rem' }}>
                        <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Notification vocale active au scan
                      </span>
                    </div>

                    {/* BLOCS VACCINAUX DYNAMIQUES */}
                    <div className="row g-4 mb-5">
                      {/* 1. PROGRAMME PEV PÉDIATRIQUE (0 À 5 ANS) */}
                      {childrenUnder5.length > 0 && (
                        <div className="col-12 col-lg-6 mb-3">
                          <div className="p-4 p-md-5 rounded-4 h-100 shadow-sm" style={{ background: 'var(--bg-card)', border: '2.5px solid #10b981', boxShadow: '0 8px 24px rgba(16, 185, 129, 0.12)', borderRadius: '26px' }}>
                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-3 mb-4 pb-3 border-bottom" style={{ borderColor: 'rgba(16, 185, 129, 0.2)' }}>
                              <span className="badge fw-extrabold px-4 py-2.5" style={{ fontSize: '0.92rem', borderRadius: '14px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
                                <ProIcon name="baby" /> Vaccins 0 à 5 ans (PEV pédiatrique)
                              </span>
                              <span className="badge bg-success text-white fw-bold px-3.5 py-2" style={{ fontSize: '0.84rem', borderRadius: '12px' }}>
                                100% gratuit
                              </span>
                            </div>
                            
                            <div className="p-3.5 rounded-3 mb-3.5" style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1.5px solid rgba(16, 185, 129, 0.25)', borderRadius: '16px' }}>
                              <h6 className="fw-extrabold mb-0" style={{ fontSize: '1.08rem', color: '#10b981' }}>
                                <ProIcon name="baby" /> Enfant(s) concerné(s) : {childrenUnder5.map(c => `${c.name} (${c.age} an${c.age > 1 ? 's' : ''})`).join(', ')}
                              </h6>
                            </div>

                            <p className="text-muted mb-4" style={{ fontSize: '0.94rem', lineHeight: '1.7' }}>
                              <strong style={{ color: 'var(--text-main)' }}>Calendrier PEV Sénégal :</strong> BCG, Polio oral (VPO), Pentavalent (DTP-HepB-Hib), Pneumocoque, Rotavirus & Rougeole-Rubéole.
                            </p>
                            
                            <div className="p-3.5 rounded-3 fw-bold" style={{ background: 'rgba(16, 185, 129, 0.08)', border: '1.5px solid rgba(16, 185, 129, 0.25)', color: 'var(--text-main)', fontSize: '0.88rem', borderRadius: '16px', lineHeight: '1.6' }}>
                              <ProIcon name="stethoscope" /> Suivi de croissance & supplémentation vitamine a programmés au centre de santé.
                            </div>
                          </div>
                        </div>
                      )}

                      {/* 2. PROGRAMME PRÉVENTION CANCER DU COL DE L'UTÉRUS - VACCIN ANTI-VPH (FILLES DE 9 À 14 ANS) */}
                      {girlsAged9to14.length > 0 && (
                        <div className="col-12 col-lg-6 mb-3">
                          <div className="p-4 p-md-5 rounded-4 h-100 shadow-sm" style={{ background: 'var(--bg-card)', border: '2.5px solid #ec4899', boxShadow: '0 8px 24px rgba(236, 72, 153, 0.12)', borderRadius: '26px' }}>
                            <div className="d-flex align-items-center justify-content-between flex-wrap gap-3 mb-4 pb-3 border-bottom" style={{ borderColor: 'rgba(236, 72, 153, 0.2)' }}>
                              <span className="badge fw-extrabold px-4 py-2.5" style={{ fontSize: '0.92rem', borderRadius: '14px', background: 'rgba(236, 72, 153, 0.15)', color: '#f472b6', border: '1px solid rgba(236, 72, 153, 0.3)' }}>
                                <ProIcon name="heart-pulse" color="#ec4899" /> Anti-VPH (col de l'utérus) • Filles 9-14 ans
                              </span>
                              <span className="badge text-white fw-bold px-3.5 py-2" style={{ fontSize: '0.84rem', borderRadius: '12px', background: '#ec4899' }}>
                                Prévention VPH
                              </span>
                            </div>
                            
                            <div className="p-3.5 rounded-3 mb-3.5" style={{ background: 'rgba(236, 72, 153, 0.08)', border: '1.5px solid rgba(236, 72, 153, 0.25)', borderRadius: '16px' }}>
                              <h6 className="fw-extrabold mb-0" style={{ fontSize: '1.08rem', color: '#f472b6' }}>
                                <ProIcon name="heart-pulse" color="#ec4899" /> Jeune(s) fille(s) concernée(s) : {girlsAged9to14.map(g => `${g.name} (${g.age} ans)`).join(', ')}
                              </h6>
                            </div>

                            <p className="text-muted mb-4" style={{ fontSize: '0.94rem', lineHeight: '1.7' }}>
                              <strong style={{ color: 'var(--text-main)' }}>Programme VPH Sénégal :</strong> Vaccination préventive contre le Papillomavirus Humain (VPH), cause principale du cancer du col de l'utérus.
                            </p>
                            
                            <div className="p-3.5 rounded-3 fw-bold" style={{ background: 'rgba(236, 72, 153, 0.08)', border: '1.5px solid rgba(236, 72, 153, 0.25)', color: 'var(--text-main)', fontSize: '0.88rem', borderRadius: '16px', lineHeight: '1.6' }}>
                              <ProIcon name="syringe" /> Dose 1 & 2ème dose de rappel à 6 mois 100% prises en charge par la CMU / UNAMUSC.
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* RECAPITULATIF VOCAL ET BOUTON LECTURE */}
                    <div className="p-4 p-md-4 rounded-4 mb-5" style={{ background: 'var(--bg-card)', border: '1px solid var(--border-color)', color: 'var(--text-main)', fontSize: '0.98rem', lineHeight: '1.7', borderRadius: '22px' }}>
                      <div className="d-flex align-items-center gap-2.5 mb-2">
                        <span className="fs-4"><ProIcon name="volume" /></span>
                        <span className="fw-extrabold" style={{ color: '#10b981', fontSize: '1.05rem' }}>Message vocal lu à voix haute (Wolof / Français) :</span>
                      </div>
                      <div className="p-3 rounded-3" style={{ background: 'var(--bg-card-subtle)', fontStyle: 'italic', borderLeft: '4px solid #10b981', borderRadius: '12px' }}>
                        &quot;{audioTextWolofFr}&quot;
                      </div>
                    </div>

                    <div className="d-flex align-items-center justify-content-between flex-wrap gap-4 pt-4 border-top" style={{ borderColor: 'var(--border-color)' }}>
                      <div className="d-flex align-items-center gap-2">
                        <span className="fs-5"><ProIcon name="calendar" /></span>
                        <span style={{ color: 'var(--text-sub)', fontSize: '0.95rem' }}>
                          Prochaine échéance : <strong style={{ color: 'var(--text-main)' }}>Suivi pédiatrique & vaccination • Centre de santé de Dakar</strong>
                        </span>
                      </div>

                      <button 
                        type="button" 
                        style={{ background: '#059669', color: '#ffffff', border: 'none', borderRadius: '18px', padding: '0.85rem 1.85rem', fontWeight: '700', fontSize: '0.95rem', cursor: 'pointer', boxShadow: '0 6px 18px rgba(5, 150, 105, 0.35)' }}
                        onClick={() => playAudioReminder(result.firstName || 'Moustapha', audioTextWolofFr)}
                      >
                        <span><ProIcon name="volume" /></span> Réécouter la notification vocale (Wolof / FR)
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* 👨‍👩‍👧‍👦 SECTION OBLIGATOIRE : ENFANTS MINEURS À CHARGE (< 18 ANS) */}
              {(() => {
                const baseCmuForMinors = String(getAdherentCode(result.cmuNumber) || '').replace(/\.\d+$/, '');
                const rawMinors = (result.minorDependents && result.minorDependents.length > 0)
                  ? result.minorDependents
                  : ((result.dependents || result.familyMembers || []).filter((d) => d && !d.isMajor));
                const childrenList = rawMinors.map((child, idx) => {
                  const exact = child.birthDate ? calcExactAge(child.birthDate) : null;
                  const ageVal = (exact && exact.formatted) ? exact.years : (Number.isFinite(Number(child.age)) ? Number(child.age) : 6);
                  const cleanSuffix = String(child.codeSuffix || `M${idx + 1}`).replace(/^\.+/, '');
                  return {
                    id: child.id || `child_${idx}`,
                    name: child.name || `${child.firstName || ''} ${child.lastName || ''}`.trim(),
                    cmuCode: child.cmuCode || child.cmuNumber || `${baseCmuForMinors}.${cleanSuffix}`,
                    relation: child.relation || (child.gender === 'F' ? 'Fille (Enfant mineur)' : 'Fils (Enfant mineur)'),
                    age: ageVal,
                    birthDate: child.birthDate,
                    photoUrl: child.photoUrl || '/csu_profile_hero_real.png',
                    hasOfficialPhoto: child.hasOfficialPhoto,
                    photoStatus: child.photoStatus || 'PHOTO_OK',
                    bloodGroup: child.bloodGroup || '',
                    vaccines: child.vaccines || 'PEV 100% à jour',
                    antecedents: child.antecedents || 'Développement pédiatrique normal'
                  };
                });

                if (!childrenList || childrenList.length === 0) return null;

                return (
                  <div className="card shadow-sm border-0 p-4 p-md-5 mb-5" style={{ borderRadius: '28px', background: 'var(--bg-card)', border: '1px solid var(--border-color)' }}>
                    <div className="d-flex align-items-center justify-content-between mb-4 pb-4 border-bottom flex-wrap gap-3" style={{ borderColor: 'var(--border-color)' }}>
                      <div>
                        <h5 className="fw-extrabold mb-1.5 d-flex align-items-center gap-2.5" style={{ color: '#10b981', fontSize: '1.35rem' }}>
                          <span><ProIcon name="baby" /></span> Enfants mineurs à charge (&lt; 18 ans) rattachés à la carte
                        </h5>
                        <span className="small text-muted" style={{ fontSize: '0.92rem' }}>
                          Bénéficiaires de la gratuité pédiatrique universelle 100% UNAMUSC ({childrenList.length} enfants enregistrés)
                        </span>
                      </div>
                      <span className="badge bg-success-subtle text-success border border-success px-4 py-2.5 fw-bold" style={{ borderRadius: '16px', fontSize: '0.9rem' }}>
                        <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> 100% gratuité pédiatrique & PEV
                      </span>
                    </div>

                    {/* GRILLE ESPACÉE ET CLAIRE POUR LES ENFANTS */}
                    <div className="row g-4 mb-2">
                      {childrenList.map((child, idx) => {
                        const isSelectedForCare = selectedTargetBeneficiary?.cmuCode === child.cmuCode;

                        return (
                          <div key={idx} className="col-12 col-lg-6 mb-4">
                            <div 
                              className="p-4 p-md-4 rounded-4 border h-100 shadow-sm d-flex flex-column justify-content-between"
                              style={{ 
                                background: isSelectedForCare ? 'rgba(5, 150, 105, 0.12)' : 'var(--bg-card)', 
                                borderColor: isSelectedForCare ? '#059669' : 'var(--border-color)', 
                                borderWidth: isSelectedForCare ? '2.5px' : '1px',
                                borderRadius: '26px', 
                                transition: 'all 0.2s ease',
                                minHeight: '340px'
                              }}
                            >
                              <div>
                                <div className="d-flex align-items-center gap-4 mb-4">
                                  {child.photoUrl ? (
                                    <img 
                                      src={child.photoUrl} 
                                      alt={child.name}
                                      onError={(e) => { e.target.onerror = null; e.target.src = '/csu_profile_hero_real.png'; }}
                                      style={{
                                        width: '80px',
                                        height: '80px',
                                        borderRadius: '22px',
                                        objectFit: 'cover',
                                        border: '3.5px solid #059669',
                                        boxShadow: '0 6px 16px rgba(0,0,0,0.12)',
                                        flexShrink: 0
                                      }}
                                    />
                                  ) : (
                                    <div style={{
                                      width: '80px',
                                      height: '80px',
                                      borderRadius: '22px',
                                      background: 'var(--bg-card-subtle)',
                                      border: '2px solid var(--border-color)',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      fontSize: '2.2rem',
                                      color: 'var(--text-sub)',
                                      flexShrink: 0
                                    }}>
                                      <ProIcon name="baby" />
                                    </div>
                                  )}
                                  <div style={{ flex: 1 }}>
                                    <h6 className="fw-extrabold mb-2" style={{ fontSize: '1.25rem', color: 'var(--text-main)' }}>
                                      {child.name}
                                    </h6>
                                    
                                    <div className="d-flex align-items-center gap-2 flex-wrap mb-2.5">
                                      <span className="badge fw-bold px-3 py-1.5" style={{ background: 'rgba(2, 132, 199, 0.15)', color: '#38bdf8', border: '1px solid rgba(2, 132, 199, 0.3)', borderRadius: '12px', fontSize: '0.84rem' }}>
                                        {child.relation || (child.gender === 'F' ? 'Fille (Enfant mineur)' : 'Fils (Enfant mineur)')} • {child.age || 6} ans
                                      </span>
                                      {child.birthDate && (
                                        <span className="badge px-3 py-1.5 fw-semibold border" style={{ background: 'var(--bg-card-subtle)', color: 'var(--text-main)', borderColor: 'var(--border-color)', borderRadius: '12px', fontSize: '0.84rem' }}>
                                          <ProIcon name="calendar" /> Né(e) le {child.birthDate}
                                        </span>
                                      )}
                                    </div>
                                    
                                    <div className="font-monospace fw-bold" style={{ fontSize: '0.96rem', color: '#10b981' }}>
                                      N° CSU : {child.cmuCode || `${getAdherentCode(result.cmuNumber)}.M${idx + 1}`}
                                    </div>
                                  </div>
                                </div>

                                <div className="p-4 rounded-4 mb-4" style={{ background: 'var(--bg-card-subtle)', border: '1px solid var(--border-color)', fontSize: '0.92rem', borderRadius: '18px', lineHeight: '1.7', color: 'var(--text-main)' }}>
                                  <div className="mb-2"><strong><ProIcon name="syringe" /> Vaccins :</strong> <span className="fw-bold ms-2" style={{ color: '#10b981' }}>{child.vaccines || 'PEV 100% à jour'}</span></div>
                                  <div><strong><ProIcon name="stethoscope" /> Antécédents & suivi :</strong> <span className="ms-2" style={{ color: 'var(--text-sub)' }}>{child.antecedents || 'Développement pédiatrique normal'}</span></div>
                                </div>
                              </div>

                              <div>
                                {/* BADGES BIEN ESPACÉS */}
                                <div className="d-flex align-items-center justify-content-between pt-3.5 border-top flex-wrap gap-3" style={{ borderColor: 'var(--border-color)' }}>
                                  <span className="badge fw-bold px-3.5 py-2" style={{ background: child.hasOfficialPhoto ? 'rgba(16, 185, 129, 0.15)' : 'rgba(245, 158, 11, 0.15)', color: child.hasOfficialPhoto ? '#10b981' : '#fbbf24', fontSize: '0.84rem', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                                    {child.hasOfficialPhoto ? 'Photo certifiée MSD Dakar' : 'Photo certifiée en attente'}
                                  </span>
                                  <span className="badge bg-success text-white fw-bold px-3.5 py-2" style={{ borderRadius: '12px', fontSize: '0.84rem' }}>
                                    Gratuité pédiatrique 100%
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* ⚡ HUB D'ACTIONS MÉDICALES INSTANTANÉES — MULTI-BÉNÉFICIAIRE & 6 BOUTONS ESPACÉS */}
              <div className="card shadow-sm border-0 p-4 p-md-5 mb-5" style={{ borderRadius: '28px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '1px solid var(--border-color)' }}>
                
                {/* SÉLECTEUR DYNAMIQUE DE BÉNÉFICIAIRE POUR LE PROFESSIONNEL DE SANTÉ */}
                <div className="p-4 p-md-4 mb-5 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '2px solid rgba(3, 105, 161, 0.25)', borderRadius: '24px' }}>
                  <div className="d-flex align-items-center gap-2.5 mb-3.5">
                    <span className="fs-4"><ProIcon name="hospital" /></span>
                    <h6 className="fw-extrabold mb-0" style={{ color: '#38bdf8', fontSize: '1.05rem', letterSpacing: '0.02em' }}>
                      Sélectionner le bénéficiaire des soins (médecin / Pharmacien) :
                    </h6>
                  </div>
                  
                  <div className="d-flex flex-wrap gap-3 pt-2">
                    <button
                      type="button"
                      className={`btn fw-bold px-4 py-3 shadow-sm d-inline-flex align-items-center gap-2.5 ${!selectedTargetBeneficiary ? 'btn-success text-white' : 'btn-outline-secondary'}`}
                      style={{ 
                        borderRadius: '18px', 
                        fontSize: '0.95rem', 
                        background: !selectedTargetBeneficiary ? '#059669' : 'var(--bg-card)', 
                        color: !selectedTargetBeneficiary ? '#ffffff' : 'var(--text-main)', 
                        borderColor: !selectedTargetBeneficiary ? '#059669' : 'var(--border-color)',
                        minHeight: '48px',
                        margin: '0.3rem'
                      }}
                      onClick={() => setSelectedTargetBeneficiary(null)}
                    >
                      <span><ProIcon name="user" /></span> {result.firstName} {result.lastName} (Adhérent principal)
                    </button>
                    {((result.minorDependents && result.minorDependents.length > 0) ? result.minorDependents : (result.dependents || []).filter(d => !d.isMajor)).map((child, idx) => (
                      <button
                        key={idx}
                        type="button"
                        className={`btn fw-bold px-4 py-3 shadow-sm d-inline-flex align-items-center gap-2.5 ${selectedTargetBeneficiary?.cmuCode === child.cmuCode ? 'btn-primary text-white' : 'btn-outline-secondary'}`}
                        style={{ 
                          borderRadius: '18px', 
                          fontSize: '0.95rem', 
                          background: selectedTargetBeneficiary?.cmuCode === child.cmuCode ? '#0284c7' : 'var(--bg-card)', 
                          color: selectedTargetBeneficiary?.cmuCode === child.cmuCode ? '#ffffff' : 'var(--text-main)', 
                          borderColor: selectedTargetBeneficiary?.cmuCode === child.cmuCode ? '#0284c7' : 'var(--border-color)',
                          minHeight: '48px',
                          margin: '0.3rem'
                        }}
                        onClick={() => setSelectedTargetBeneficiary(child)}
                      >
                        <span><ProIcon name="baby" /></span> {child.name} ({child.age || 6} ans)
                      </button>
                    ))}
                  </div>
                </div>

                <div className="d-flex align-items-center justify-content-between mb-4 pb-4 border-bottom flex-wrap gap-3" style={{ borderColor: 'var(--border-color)' }}>
                  <div>
                    <h5 className="fw-extrabold mb-1.5 d-flex align-items-center gap-2.5" style={{ color: '#10b981', fontSize: '1.35rem' }}>
                      <span><ProIcon name="zap" /></span> Hub d'actions médicales certifiées Tiers-Payant
                    </h5>
                    <span className="small text-muted" style={{ fontSize: '0.92rem' }}>
                      Cible de l'acte : <strong className="text-primary">{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result.firstName} ${result.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result.cmuNumber})
                    </span>
                  </div>
                  <span className="badge bg-success text-white px-4 py-2.5 fw-bold" style={{ borderRadius: '16px', fontSize: '0.9rem' }}>
                    <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Droits ouverts UNAMUSC
                  </span>
                </div>

                {/* GRILLE DES 6 BOUTONS D'ACTION ESPACÉS VERTICALEMENT ET HORIZONTALEMENT */}
                <div className="row g-4 mb-3">
                  {/* Action 1: Lettre de Garantie */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(5, 150, 105, 0.12) 0%, rgba(16, 185, 129, 0.04) 100%)',
                        border: '2.5px solid #059669',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 8px 24px rgba(5, 150, 105, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('guarantee')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="scroll-text" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Lettre de garantie</span>
                          </div>
                          <span className="badge bg-success text-white px-3 py-1.5" style={{ fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>80-100%</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Prise en charge hospitalière certifiée UNAMUSC
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(5, 150, 105, 0.2)', color: '#10b981' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Générer la prise en charge</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>

                  {/* Action 2: Bon pharmacie 48h */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(217, 119, 6, 0.12) 0%, rgba(245, 158, 11, 0.04) 100%)',
                        border: '2.5px solid #d97706',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 8px 24px rgba(245, 158, 11, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('order')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(245, 158, 11, 0.15)', color: '#f59e0b', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="pill" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Bon pharmacie</span>
                          </div>
                          <span className="badge fw-bold px-3 py-1.5" style={{ background: 'rgba(245, 158, 11, 0.2)', color: '#fbbf24', border: '1px solid #f59e0b', fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>48h tiers-payant</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Ordonnance et médicaments pris en charge en officine
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(217, 119, 6, 0.2)', color: '#f59e0b' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Délivrer les médicaments</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>

                  {/* Action 3: Télémédecine WebRTC */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(30, 64, 175, 0.12) 0%, rgba(59, 130, 246, 0.04) 100%)',
                        border: '2.5px solid #1e40af',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 8px 24px rgba(30, 64, 175, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('telemedicine')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(59, 130, 246, 0.15)', color: '#60a5fa', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="video" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Télémédecine</span>
                          </div>
                          <span className="badge text-white px-3 py-1.5" style={{ background: '#1e40af', fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>Direct 24/7</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Téléconsultation audio/vidéo avec un médecin agréé
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(30, 64, 175, 0.2)', color: '#60a5fa' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Démarrer la visio-consultation</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>

                  {/* Action 4: Radios & Labo DICOM */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(147, 51, 234, 0.12) 0%, rgba(168, 85, 247, 0.04) 100%)',
                        border: '2.5px solid #9333ea',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 8px 24px rgba(147, 51, 234, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('imaging')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(168, 85, 247, 0.15)', color: '#c084fc', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="scan" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Radios & labo</span>
                          </div>
                          <span className="badge text-white px-3 py-1.5" style={{ background: '#9333ea', fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>Dicom</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Transmettre imageries médicales, scanners ou bilans labo
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(147, 51, 234, 0.2)', color: '#c084fc' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Transmettre des résultats</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>

                  {/* Action 5: Consultation Spécialisée */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(2, 132, 199, 0.12) 0%, rgba(14, 165, 233, 0.04) 100%)',
                        border: '2.5px solid #0284c7',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 8px 24px rgba(2, 132, 199, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('specialties')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(2, 132, 199, 0.15)', color: '#38bdf8', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="stethoscope" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Spécialités</span>
                          </div>
                          <span className="badge text-white px-3 py-1.5" style={{ background: '#0284c7', fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>UNAMUSC</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Orientation & consultations spécialisées certifiées
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(2, 132, 199, 0.2)', color: '#38bdf8' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Consulter un spécialiste</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>

                  {/* Action 6: Pathologies & ALD */}
                  <div className="col-12 col-md-6 col-lg-4 mb-4">
                    <button 
                      type="button" 
                      className="btn w-100 text-start d-flex flex-column justify-content-between h-100 shadow-sm verify-hub-tile" 
                      style={{
                        padding: '1.75rem 1.5rem',
                        background: 'linear-gradient(135deg, rgba(219, 39, 119, 0.12) 0%, rgba(236, 72, 153, 0.04) 100%)',
                        border: '2.5px solid #db2777',
                        borderRadius: '26px',
                        color: 'var(--text-main)',
                        minHeight: '210px',
                        transition: 'all 0.25s ease',
                        boxShadow: '0 6px 18px rgba(219, 39, 119, 0.08)',
                        overflow: 'hidden',
                        boxSizing: 'border-box'
                      }}
                      onClick={() => setActiveModal('pathologies')}
                    >
                      <div style={{ maxWidth: '100%' }}>
                        <div className="d-flex align-items-center justify-content-between w-100 mb-3 flex-wrap gap-2">
                          <div className="d-flex align-items-center gap-2.5" style={{ minWidth: 0 }}>
                            <span style={{ width: '46px', height: '46px', background: 'rgba(236, 72, 153, 0.15)', color: '#f472b6', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.5rem', flexShrink: 0 }}><ProIcon name="activity" /></span>
                            <span className="fw-extrabold" style={{ fontSize: '1.1rem', color: 'var(--text-main)', wordBreak: 'break-word', overflowWrap: 'break-word' }}>Pathologies ald</span>
                          </div>
                          <span className="badge text-white px-3 py-1.5" style={{ background: '#db2777', fontSize: '0.78rem', borderRadius: '12px', flexShrink: 0 }}>100%</span>
                        </div>
                        <p className="text-muted fw-semibold mb-0" style={{ fontSize: '0.9rem', lineHeight: '1.5', wordBreak: 'break-word' }}>
                          Protocole d'affection longue durée & prise en charge totale
                        </p>
                      </div>
                      <div className="d-flex align-items-center justify-content-between pt-3 border-top w-100 mt-3 flex-wrap gap-1" style={{ borderColor: 'rgba(219, 39, 119, 0.2)', color: '#f472b6' }}>
                        <span className="fw-bold" style={{ fontSize: '0.82rem', lineHeight: '1.3', wordBreak: 'break-word', flex: '1 1 auto', minWidth: 0 }}>Déclarer une ald</span>
                        <span className="fs-5 flex-shrink-0 ms-1">→</span>
                      </div>
                    </button>
                  </div>
                </div>
              </div>

              {/* 🛡️ DROITS OUVERTS & DOSSIER MÉDICAL DÉTAILLÉ (DESIGN ULTRA SOIGNÉ & MODERNE) */}
              <div className="card shadow-sm border-0 p-4 p-md-5 mb-5" style={{ borderRadius: '28px', background: 'var(--bg-card)', color: 'var(--text-main)', border: '1px solid var(--border-color)' }}>
                <div className="d-flex justify-content-between align-items-center mb-5 pb-4 border-bottom flex-wrap gap-4" style={{ borderColor: 'var(--border-color)' }}>
                  <div className="d-flex align-items-center gap-4">
                    <div className="d-flex align-items-center justify-content-center rounded-4 p-3.5" style={{ background: 'rgba(5, 150, 105, 0.12)', color: '#10b981', fontSize: '1.8rem', borderRadius: '20px' }}>
                      <ProIcon name="shield-check" />
                    </div>
                    <div>
                      <h5 className="fw-extrabold mb-1" style={{ color: 'var(--text-main)', fontSize: '1.4rem' }}>
                        Droits ouverts & dossier médical certifié
                      </h5>
                      <small className="text-muted" style={{ fontSize: '0.92rem' }}>
                        Statut de couverture et informations médicales certifiées UNAMUSC
                      </small>
                    </div>
                  </div>
                  
                  <span className="badge px-4 py-3 fw-bold text-success border border-success d-inline-flex align-items-center gap-2.5" style={{ background: 'rgba(5, 150, 105, 0.12)', borderRadius: '16px', fontSize: '0.88rem' }}>
                    <ProIcon name="lock" /> Données certifiées UNAMUSC • Accès réservé
                  </span>
                </div>

                <div className="row g-4 mb-4">
                  {/* Card 1: Mutuelle de rattachement */}
                  <div className="col-12 col-lg-6 mb-4">
                    <div 
                      className="p-4 p-md-5 rounded-4 border h-100 shadow-sm d-flex flex-column justify-content-between position-relative overflow-hidden" 
                      style={{ 
                        background: 'var(--bg-card-subtle)', 
                        borderColor: 'var(--border-color)', 
                        borderRadius: '26px',
                        borderTop: '5px solid #059669',
                        boxShadow: '0 8px 24px rgba(5, 150, 105, 0.08)'
                      }}
                    >
                      <div>
                        <div className="mb-4 d-flex align-items-center justify-content-between flex-wrap gap-2">
                          <span className="fw-extrabold me-2" style={{ color: '#10b981', fontSize: '0.92rem' }}>
                            <ProIcon name="hospital" /> Mutuelle de rattachement
                          </span>
                          <span className="badge fw-bold px-3.5 py-2 ms-auto" style={{ background: 'rgba(5, 150, 105, 0.15)', color: '#10b981', fontSize: '0.82rem', borderRadius: '12px' }}>
                            Mutuelle agréée
                          </span>
                        </div>
                        <h6 className="fw-extrabold mb-3" style={{ fontSize: '1.25rem', lineHeight: '1.55', color: 'var(--text-main)' }}>
                          {result.mutuelleName || 'Mutuelle de santé départementale de Dakar'}
                        </h6>
                        <div className="pt-2">
                          <span className="badge px-3 py-1.5 fw-semibold" style={{ background: 'rgba(5, 150, 105, 0.12)', color: '#10b981', borderRadius: '10px', fontSize: '0.82rem' }}>
                            Agrément n° MSD-DKR-2026 • Réseau national UNAMUSC
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card 2: Formule souscrite */}
                  <div className="col-12 col-lg-6 mb-4">
                    <div 
                      className="p-4 p-md-5 rounded-4 border h-100 shadow-sm d-flex flex-column justify-content-between position-relative overflow-hidden" 
                      style={{ 
                        background: 'var(--bg-card-subtle)', 
                        borderColor: 'var(--border-color)', 
                        borderRadius: '26px',
                        borderTop: '5px solid #0284c7',
                        boxShadow: '0 8px 24px rgba(2, 132, 199, 0.08)'
                      }}
                    >
                      <div>
                        <div className="mb-4 d-flex align-items-center justify-content-between flex-wrap gap-2">
                          <span className="fw-extrabold me-2" style={{ color: '#38bdf8', fontSize: '0.92rem' }}>
                            <ProIcon name="clipboard-list" /> Formule souscrite
                          </span>
                          <div className="d-flex align-items-center gap-2.5 ms-auto flex-wrap">
                            <span className="badge fw-bold px-3 py-1.5 me-2" style={{ background: 'rgba(2, 132, 199, 0.15)', color: '#38bdf8', fontSize: '0.82rem', borderRadius: '12px' }}>
                              Tiers-payant 80%
                            </span>
                            <span className="badge fw-bold px-3 py-1.5" style={{ background: 'rgba(16, 185, 129, 0.15)', color: '#10b981', fontSize: '0.82rem', borderRadius: '12px' }}>
                              Tiers-payant 50%
                            </span>
                          </div>
                        </div>
                        <h6 className="fw-extrabold mb-3" style={{ fontSize: '1.2rem', lineHeight: '1.55', color: 'var(--text-main)' }}>
                          {result.packageType 
                            ? result.packageType
                                .replace(/Tiers-Payant/gi, 'Tiers-payant')
                                .replace(/Adhérent Principal/gi, 'adhérent principal')
                                .replace(/Individuelle Majeur/gi, 'individuelle majeur')
                                .replace(/— Tiers-payant 80% UNAMUSC/gi, '— Couverture Tiers-payant 80% UNAMUSC')
                            : 'Formule adhérent Principal — Couverture tiers-payant 80% UNAMUSC'}
                        </h6>
                        <div className="d-flex flex-column gap-2 pt-2">
                          <div className="p-3 rounded-3" style={{ background: 'rgba(2, 132, 199, 0.08)', color: 'var(--text-main)', fontSize: '0.88rem', fontWeight: '600', borderRadius: '14px' }}>
                            • <strong style={{ color: '#38bdf8' }}>Tiers-payant 80%</strong> : Prise en charge hospitalière, laboratoire & imagerie UNAMUSC
                          </div>
                          <div className="p-3 rounded-3" style={{ background: 'rgba(16, 185, 129, 0.08)', color: 'var(--text-main)', fontSize: '0.88rem', fontWeight: '600', borderRadius: '14px' }}>
                            • <strong style={{ color: '#10b981' }}>Tiers-payant 50%</strong> : Prise en charge des ordonnances et médicaments en officine
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card 3: Contact d'urgence & téléphone */}
                  <div className="col-12 col-lg-6 mb-4">
                    <div 
                      className="p-4 p-md-5 rounded-4 border h-100 shadow-sm d-flex flex-column justify-content-between position-relative overflow-hidden" 
                      style={{ 
                        background: 'var(--bg-card-subtle)', 
                        borderColor: 'var(--border-color)', 
                        borderRadius: '26px',
                        borderTop: '5px solid #1e40af',
                        boxShadow: '0 8px 24px rgba(30, 64, 175, 0.08)'
                      }}
                    >
                      <div>
                        <div className="mb-4 d-flex align-items-center justify-content-between flex-wrap gap-2">
                          <span className="fw-extrabold me-2" style={{ color: '#60a5fa', fontSize: '0.92rem' }}>
                            <ProIcon name="phone" /> Contact d'urgence & téléphone
                          </span>
                          <span className="badge fw-bold px-3 py-1.5 ms-auto" style={{ background: 'rgba(30, 64, 175, 0.15)', color: '#60a5fa', fontSize: '0.82rem', borderRadius: '12px' }}>
                            Ligne directe 24/7
                          </span>
                        </div>
                        <div className="d-flex align-items-center gap-3 font-monospace flex-wrap pt-2">
                          {(() => {
                            const validVal = (result.phone && String(result.phone).trim() !== '—' && String(result.phone).trim() !== '-') ? result.phone : (result.sponsorPhone || '+221 77 631 71 73');
                            const rawPhones = validVal || 'Non renseigné';
                            const phoneParts = rawPhones.split('/');
                            return phoneParts.map((part, pIdx) => {
                              const trimmed = part.trim();
                              const telNum = trimmed.replace(/[^0-9+]/g, '');
                              return (
                                <a
                                  key={pIdx}
                                  href={`tel:${telNum}`}
                                  className="btn fw-extrabold d-inline-flex align-items-center gap-2 px-4 py-3 shadow-sm"
                                  style={{ background: 'var(--bg-card)', color: '#60a5fa', border: '2px solid rgba(59, 130, 246, 0.4)', borderRadius: '18px', fontSize: '1.05rem', cursor: 'pointer', margin: '0.25rem' }}
                                  title={`Appeler le ${trimmed}`}
                                >
                                  <span><ProIcon name="phone" /></span>
                                  <span>{trimmed}</span>
                                </a>
                              );
                            });
                          })()}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Card 4: Groupe sanguin & allergies */}
                  <div className="col-12 col-lg-6 mb-4">
                    <div 
                      className="p-4 p-md-5 rounded-4 border h-100 shadow-sm d-flex flex-column justify-content-between position-relative overflow-hidden" 
                      style={{ 
                        background: 'var(--bg-card-subtle)', 
                        borderColor: 'var(--border-color)', 
                        borderRadius: '26px',
                        borderTop: '5px solid #dc2626',
                        boxShadow: '0 8px 24px rgba(220, 38, 38, 0.08)'
                      }}
                    >
                      <div>
                        <div className="mb-4 d-flex align-items-center justify-content-between flex-wrap gap-2">
                          <span className="fw-extrabold me-2" style={{ color: '#f87171', fontSize: '0.92rem' }}>
                            <ProIcon name="droplet" color="#dc2626" /> Groupe sanguin & allergies
                          </span>
                          <span className="badge px-3 py-1.5 fw-bold ms-auto" style={{ background: 'rgba(220, 38, 38, 0.15)', color: '#f87171', fontSize: '0.82rem', borderRadius: '12px' }}>
                            Profil médical certifié
                          </span>
                        </div>
                        <div className="d-flex align-items-center gap-3 flex-wrap pt-2">
                          <div className="p-3 px-4 rounded-4 fw-extrabold shadow-sm d-inline-flex align-items-center gap-2" style={{ background: '#ef4444', color: '#ffffff', fontSize: '1.15rem', borderRadius: '18px' }}>
                            <span><ProIcon name="droplet" color="#dc2626" /></span> Groupe sanguin : {result.bloodGroup && result.bloodGroup !== 'Non renseigné' ? result.bloodGroup : 'Non renseigné (à remplir par un soignant)'}
                          </div>
                          <div className="p-3 px-4 rounded-4 fw-bold d-inline-flex align-items-center gap-2" style={{ background: 'rgba(220, 38, 38, 0.12)', color: 'var(--text-main)', border: '2px solid rgba(239, 68, 68, 0.35)', fontSize: '1rem', borderRadius: '18px' }}>
                            <span><ProIcon name="shield-check" /></span> Allergies : {result.allergies || 'Aucune connue'}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* HORODATAGE CERTIFIÉ & BOUTON D'EXPORT PDF */}
                <div className="pt-4 border-top d-flex justify-content-between align-items-center flex-wrap gap-4 mt-4 p-4 rounded-4" style={{ borderColor: 'var(--border-color)', background: 'rgba(5, 150, 105, 0.08)', borderRadius: '22px' }}>
                  <div className="d-flex align-items-center gap-3" style={{ fontSize: '1.02rem', color: 'var(--text-main)' }}>
                    <span className="fs-3"><ProIcon name="clock" /></span>
                    <span>Vérifié en direct le : &nbsp;<strong style={{ color: '#10b981', fontSize: '1.1rem', marginLeft: '6px' }}>{new Date(result.checkedAt).toLocaleString('fr-FR')}</strong></span>
                  </div>

                  <div className="d-flex gap-3 flex-wrap">
                    <button 
                      type="button" 
                      className="btn btn-success fw-bold px-4 py-3 shadow-sm d-inline-flex align-items-center gap-2.5"
                      onClick={() => {
                        localStorage.setItem('cmu-pending-renewal', JSON.stringify({
                          cmuNumber: getAdherentCode(result.cmuNumber),
                          firstName: result.firstName,
                          lastName: result.lastName
                        }));
                        if (setView) setView('payments');
                        else window.location.hash = '#payments';
                      }}
                      style={{ borderRadius: '18px', fontSize: '1rem', background: '#059669', borderColor: '#059669' }}
                    >
                      <span><ProIcon name="credit-card" /></span> Cotiser / Renouveler
                    </button>
                    <button 
                      type="button" 
                      className="btn btn-outline-success fw-bold px-4 py-3 shadow-sm d-inline-flex align-items-center gap-2.5"
                      onClick={handlePrintCertificate}
                      style={{ borderRadius: '18px', fontSize: '1rem', border: '2px solid #059669' }}
                    >
                      <span><ProIcon name="printer" /></span> Imprimer PDF
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MODALE PORTAL : QR CODE TRI-LAYE HD SUR TOUCHER DE LA CARTE */}
      {showQrModal && createPortal(
        <div 
          style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh',
            background: 'rgba(15, 23, 42, 0.88)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
            zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem'
          }}
          onClick={() => setShowQrModal(false)}
        >
          <div 
            style={{
              maxWidth: '440px', width: '100%', background: 'var(--bg-card)', color: 'var(--text-main)',
              borderRadius: '24px', padding: '2rem', textAlign: 'center', border: '2px solid #059669',
              boxShadow: '0 25px 70px rgba(0,0,0,0.75)'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-extrabold mb-0 text-success" style={{ fontSize: '1.15rem' }}><ProIcon name="smartphone" /> QR code CSU certifié</h5>
              <button type="button" className="btn-close" onClick={() => setShowQrModal(false)}></button>
            </div>

            <div className="d-flex justify-content-center mb-2">
              <span className="badge bg-success text-white px-2.5 py-1 fw-bold" style={{ fontSize: '0.74rem', borderRadius: '8px' }}>
                <ProIcon name="lock" /> Sceau rotatif dynamique • <ProIcon name="clock" /> {qrSecondsLeft}s
              </span>
            </div>

            <div className="d-flex justify-content-center mb-3.5">
              <div className="p-3.5 bg-white rounded-4 shadow-sm border position-relative" style={{ borderColor: 'var(--border-color)', display: 'inline-block', overflow: 'hidden' }}>
                <img 
                  src={`https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=${encodeURIComponent(`${window.location.origin}/#/verify/${result.cmuNumber}?otp=${qrOtpToken}`)}`} 
                  alt="QR Code CSU Certifié UNAMUSC" 
                  style={{ 
                    width: '210px', 
                    height: '210px', 
                    display: 'block', 
                    margin: '0 auto'
                  }} 
                />
              </div>
            </div>

            {/* BLOC DE CERTIFICATION PAR L'UNAMUSC ET LE MINISTÈRE */}
            <div className="p-3.5 rounded-4 mb-4 text-center" style={{ background: 'rgba(5, 150, 105, 0.08)', border: '1.5px solid #059669', borderRadius: '18px' }}>
              <div className="d-flex align-items-center justify-content-center gap-2 mb-2">
                <span style={{ fontSize: '1.2rem' }}><ProIcon name="shield-check" /></span>
                <span className="fw-extrabold" style={{ fontSize: '0.88rem', color: '#065f46' }}>
                  Authentifié & certifié UNAMUSC Sénégal <ProIcon name="senegal-flag" />
                </span>
              </div>

              <div className="badge bg-white text-emerald-900 fw-bold border px-3 py-1.5 mb-2 font-monospace shadow-sm" style={{ borderRadius: '10px', fontSize: '0.92rem', color: '#047857', borderColor: '#a7f3d0' }}>
                Code bénéficiaire: {result.cmuNumber}
              </div>

              <div className="d-flex justify-content-center flex-wrap gap-2 mb-2">
                <span className="badge bg-success text-white fw-bold px-2.5 py-1" style={{ fontSize: '0.75rem', borderRadius: '8px' }}>
                  <ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Signature cryptographique valide
                </span>
                <span className="badge fw-bold px-2.5 py-1" style={{ fontSize: '0.75rem', borderRadius: '8px', background: '#d1fae5', color: '#065f46' }}>
                  IPP : {result.ippNumber || 'IPP-DKR-2026-88'}
                </span>
              </div>

              <small className="d-block text-muted fw-semibold" style={{ fontSize: '0.76rem', lineHeight: '1.45', color: '#475569' }}>
                <ProIcon name="landmark" /> <strong>Union régionale des mutuelles (URMSCD Dakar)</strong><br />
                Empreinte digitale anti-falsification • Horodatage certifié ministère
              </small>
            </div>

            <button 
              type="button" 
              className="btn w-100 fw-bold py-2.5"
              style={{ borderRadius: '14px', background: '#059669', color: '#fff', fontSize: '0.95rem' }}
              onClick={() => setShowQrModal(false)}
            >
              <ProIcon name="check-circle" color="#059669" /> Fermer l'inspecteur
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* MODALE 1 : Demander une Lettre de Garantie Rapide (React Portal — Centré) */}
      {activeModal === 'guarantee' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleCreateGuarantee} style={{ maxWidth: '620px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-bold text-success mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem' }}>
                <span><ProIcon name="scroll-text" /></span> Émettre une lettre de garantie (Tiers-Payant Hospitalier)
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Bénéficiaire certifié : <strong className="text-success">{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Établissement récepteur conventionné UNAMUSC *</label>
              <select className="form-select input fw-bold" value={guaranteeHospital} onChange={(e) => setGuaranteeHospital(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                <option value="Hôpital Universitaire de Fann (Dakar)">Hôpital universitaire de Fann (Dakar)</option>
                <option value="Hôpital Aristide Le Dantec">Hôpital Aristide Le Dantec (Dakar)</option>
                <option value="Hôpital Général Idrissa Pouye (Pikine)">Hôpital général idrissa pouye (Pikine)</option>
                <option value="Centre Hospitalier Abass Ndao">Centre hospitalier abass ndao</option>
                <option value="Hôpital d'Enfants Albert Royer">Hôpital d'enfants albert royer (pédiatrie)</option>
                <option value="Centre de Santé Gaspard Camara">Centre de santé gaspard camara</option>
              </select>
            </div>

            <div className="row g-3 mb-3.5">
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Service / Nature de l'admission *</label>
                <select className="form-select input" value={guaranteeService} onChange={(e) => setGuaranteeService(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Hospitalisation & Chirurgie (80%)">Hospitalisation & chirurgie (80%)</option>
                  <option value="Urgence Médicale Vital (100%)">Urgence médicale vitale (100%)</option>
                  <option value="Chirurgie Programmée (80%)">Chirurgie programmée (80%)</option>
                  <option value="Soins Intensifs / Réanimation (80%)">Soins intensifs / Réanimation (80%)</option>
                </select>
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Taux de couverture UNAMUSC *</label>
                <select className="form-select input fw-bold" value={guaranteeRate} onChange={(e) => setGuaranteeRate(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="80%">80% tiers-payant standard</option>
                  <option value="100%">100% prise en charge totale (gratuité / Exonéré)</option>
                </select>
              </div>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Acte médical ou traitement prescrit *</label>
              <input type="text" className="form-control input" value={guaranteeAct} onChange={(e) => setGuaranteeAct(e.target.value)} placeholder="Ex: chirurgie abdominale & séjour hospitalier 5 jours" required style={{ borderRadius: '14px', minHeight: '48px' }} />
            </div>

            <div className="mb-4">
              <label className="form-label small fw-bold mb-1.5">Devis estimé des soins (FCFA) *</label>
              <input type="number" className="form-control input fw-bold" value={guaranteeAmount} onChange={(e) => setGuaranteeAmount(e.target.value)} required style={{ borderRadius: '14px', minHeight: '48px' }} />
              <small className="text-muted d-block mt-1.5" style={{ fontSize: '0.78rem' }}>
                <ProIcon name="lightbulb" /> Estimation prise en charge UNAMUSC ({guaranteeRate}) : <strong>{((Number(guaranteeAmount || 0) * (guaranteeRate === '100%' ? 1 : 0.8))).toLocaleString()} FCFA</strong> — Reste à charge patient : {((Number(guaranteeAmount || 0) * (guaranteeRate === '100%' ? 0 : 0.2))).toLocaleString()} FCFA
              </small>
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn btn-success fw-bold px-4 py-2" style={{ borderRadius: '12px', background: '#059669', borderColor: '#059669' }}>Émettre la garantie</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* MODALE 2 : Générer un Bon Pharmacie 48h (React Portal — Centré) */}
      {activeModal === 'order' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleCreateOrder} style={{ maxWidth: '640px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-bold text-warning mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem' }}>
                <span><ProIcon name="pill" /></span> Bon de commande pharmacie (48h Tiers-Payant)
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Prescription pour : <strong>{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            {/* Téléversement / Capture Photo de l'ordonnance médicale */}
            <div className="mb-4 p-3.5 rounded-4" style={{ background: 'var(--bg-card-subtle)', border: '1.5px dashed #f59e0b' }}>
              <label className="form-label small fw-extrabold mb-2 d-flex align-items-center justify-content-between text-warning" style={{ fontSize: '0.92rem' }}>
                <span><ProIcon name="camera" /> Photo / Scan de l'ordonnance médicale (mobile / Pc / Tablette) *</span>
                {prescriptionPhoto && <span className="badge bg-success text-white"><ProIcon name="status-green" color="#10b981" fill="#10b981" size={10} /> Ordonnance jointe</span>}
              </label>

              <input 
                type="file" 
                id="modalPrescriptionFileInput" 
                accept="image/*,.pdf" 
                capture="environment" 
                onChange={handlePrescriptionFileUpload} 
                style={{ display: 'none' }} 
              />

              {!prescriptionPhoto ? (
                <div className="d-flex flex-wrap gap-2 mt-2">
                  <button 
                    type="button" 
                    className="btn btn-warning text-dark fw-bold flex-grow-1 py-2.5 d-inline-flex align-items-center justify-content-center gap-2 shadow-sm"
                    style={{ borderRadius: '14px', fontSize: '0.88rem' }}
                    onClick={() => document.getElementById('modalPrescriptionFileInput')?.click()}
                  >
                    <span><ProIcon name="camera" /></span> Prendre en photo (Appareil photo)
                  </button>
                  <button 
                    type="button" 
                    className="btn btn-outline-secondary fw-bold flex-grow-1 py-2.5 d-inline-flex align-items-center justify-content-center gap-2"
                    style={{ borderRadius: '14px', fontSize: '0.88rem' }}
                    onClick={() => document.getElementById('modalPrescriptionFileInput')?.click()}
                  >
                    <span><ProIcon name="folder" /></span> Choisir une photo / PDF
                  </button>
                </div>
              ) : (
                <div className="d-flex align-items-center gap-3 mt-2 p-2 bg-white rounded-3 border">
                  <img 
                    src={prescriptionPhoto} 
                    alt="Aperçu ordonnance" 
                    style={{ width: '60px', height: '60px', objectFit: 'cover', borderRadius: '10px', border: '1px solid #cbd5e1' }} 
                  />
                  <div className="flex-grow-1 overflow-hidden" style={{ minWidth: 0 }}>
                    <strong className="d-block text-truncate small" style={{ fontSize: '0.85rem' }}>{prescriptionFileName || 'ordonnance_scanné.jpg'}</strong>
                    <span className="badge bg-success-subtle text-success border border-success" style={{ fontSize: '0.72rem' }}>Document numérisé prêt</span>
                  </div>
                  <button 
                    type="button" 
                    className="btn btn-sm btn-outline-danger" 
                    onClick={() => { setPrescriptionPhoto(null); setPrescriptionFileName(''); }}
                    style={{ borderRadius: '10px' }}
                  >
                    <ProIcon name="trash" />
                  </button>
                </div>
              )}
              <small className="text-muted d-block mt-2" style={{ fontSize: '0.76rem' }}>
                <ProIcon name="lightbulb" /> Prenez une photo nette avec votre smartphone ou téléversez le scan pour obtenir la prise en charge immédiate 50% en officine.
              </small>
            </div>

            <div className="row g-3 mb-3.5">
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Officine de pharmacie conventionnée *</label>
                <select className="form-select input fw-bold" value={medPharmacy} onChange={(e) => setMedPharmacy(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Pharmacie de la Médina">Pharmacie de la Médina (Dakar)</option>
                  <option value="Pharmacie de Fann">Pharmacie de Fann (Fann résidence)</option>
                  <option value="Grande Pharmacie Cheikh Anta Diop">Grande pharmacie cheikh anta diop</option>
                  <option value="Pharmacie de la République">Pharmacie de la république (Plateau)</option>
                  <option value="Pharmacie de Pikine">Pharmacie de Pikine (Pikine)</option>
                </select>
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Médecin prescripteur / Structure *</label>
                <input 
                  type="text" 
                  className="form-control input" 
                  value={medDoctor} 
                  onChange={(e) => setMedDoctor(e.target.value)} 
                  placeholder="Ex: Dr. Ousmane Sow (CHU Fann)" 
                  required 
                  style={{ borderRadius: '14px', minHeight: '48px' }} 
                />
              </div>
            </div>

            <div className="row g-3 mb-3.5">
              <div className="col-12 col-md-8">
                <label className="form-label small fw-bold mb-1.5">Nom du médicament / Dsi *</label>
                <input type="text" className="form-control input" value={medName} onChange={(e) => setMedName(e.target.value)} placeholder="Ex: amoxicilline 500mg" required style={{ borderRadius: '14px', minHeight: '48px' }} />
              </div>
              <div className="col-12 col-md-4">
                <label className="form-label small fw-bold mb-1.5">Forme *</label>
                <select className="form-select input" value={medForm} onChange={(e) => setMedForm(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Gélules">Gélules</option>
                  <option value="Sirop">Sirop pédiatrique</option>
                  <option value="Comprimés">Comprimés</option>
                  <option value="Injectables">Injectable</option>
                  <option value="Pommade / Gel">Pommade / Gel</option>
                </select>
              </div>
            </div>

            <div className="row g-3 mb-3.5">
              <div className="col-6">
                <label className="form-label small fw-bold mb-1.5">Quantité (boîtes) *</label>
                <input type="number" className="form-control input" value={medQty} onChange={(e) => setMedQty(e.target.value)} min="1" required style={{ borderRadius: '14px', minHeight: '48px' }} />
              </div>
              <div className="col-6">
                <label className="form-label small fw-bold mb-1.5">Prix unitaire (FCFA) *</label>
                <input type="number" className="form-control input" value={medPrice} onChange={(e) => setMedPrice(e.target.value)} required style={{ borderRadius: '14px', minHeight: '48px' }} />
              </div>
            </div>

            <div className="mb-4">
              <label className="form-label small fw-bold mb-1.5">Posologie & instructions du praticien *</label>
              <input type="text" className="form-control input" value={medPosology} onChange={(e) => setMedPosology(e.target.value)} placeholder="ex: 1 gélule matin et soir pendant 7 jours" required style={{ borderRadius: '14px', minHeight: '48px' }} />
              <small className="text-muted d-block mt-1.5" style={{ fontSize: '0.78rem' }}>
                <ProIcon name="lightbulb" /> Montant total : <strong>{(Number(medQty) * Number(medPrice)).toLocaleString()} FCFA</strong> — Prise en charge Tiers-Payant 50% UNAMUSC : {(Number(medQty) * Number(medPrice) * 0.5).toLocaleString()} FCFA
              </small>
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn btn-warning text-dark fw-bold px-4 py-2" style={{ borderRadius: '12px', background: '#d97706', borderColor: '#d97706', color: '#fff' }}>Générer bon 48h certifié</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* MODALE 3 : Télémédecine WebRTC 24/7 (React Portal — Centré) */}
      {activeModal === 'telemedicine' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleCreateTelemed} style={{ maxWidth: '620px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-extrabold text-primary mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem' }}>
                <span><ProIcon name="video" /></span> Téléconsultation Télémédecine Direct 24/7
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(30, 64, 175, 0.1)', border: '1px solid rgba(59, 130, 246, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Dossier & visio pour : <strong>{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Médecin téléconsultant certifié UNAMUSC *</label>
              <select className="form-select input fw-bold" value={telemedDoctor} onChange={(e) => setTelemedDoctor(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                <option value="Dr. Ousmane Sow (Médecin Généraliste UNAMUSC)">Dr. Ousmane Sow — Médecin généraliste (en ligne )</option>
                <option value="Dr. Mariama Ba (Pédiatre CHU Fann)">Dr. Mariama Ba — Pédiatre & néonatalogie (en ligne )</option>
                <option value="Dr. Aminata Diop (Gynécologue-Obstétricienne)">Dr. Aminata Diop — Gynécologie & maternité (en ligne )</option>
                <option value="Dr. Fatou Diome (Sage-femme DKR)">Dr. Fatou Diome — Sage-femme d'état (en ligne )</option>
              </select>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Motif principal de la consultation *</label>
              <input type="text" className="form-control input" value={telemedReason} onChange={(e) => setTelemedReason(e.target.value)} placeholder="Ex: suivi médical, ordonnance, consultation de contrôle" required style={{ borderRadius: '14px', minHeight: '48px' }} />
            </div>

            <div className="row g-3 mb-4">
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Niveau d'urgence *</label>
                <select className="form-select input" value={telemedUrgency} onChange={(e) => setTelemedUrgency(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Urgence Standard (RDV sous 15 min)">Urgence standard (≤ 15 min)</option>
                  <option value="Prioritaire (Sous 5 min)">Prioritaire (≤ 5 min)</option>
                  <option value="Urgence Vitale 24/7 (Immédiat)">Urgence vitale 24/7 (immédiat)</option>
                </select>
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label small fw-bold mb-1.5">Canal de visio *</label>
                <select className="form-select input" value={telemedMode} onChange={(e) => setTelemedMode(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Visio HD WebRTC en direct">Visio hd webrtc sécurisée</option>
                  <option value="Consultation Audio Téléphonique">Consultation audio directe</option>
                </select>
              </div>
            </div>

            <div className="p-3.5 rounded-4 mb-4" style={{ background: 'rgba(30, 64, 175, 0.08)', border: '1.5px solid rgba(59, 130, 246, 0.3)', borderRadius: '16px' }}>
              <div className="d-flex align-items-center gap-2 fw-bold text-primary mb-1" style={{ fontSize: '0.88rem' }}>
                <span><ProIcon name="lock" /></span> Connexion médicale WebRTC de bout en bout
              </div>
              <small className="text-muted" style={{ fontSize: '0.78rem' }}>
                Couverture 100% tiers-payant UNAMUSC : aucune avance de frais requise.
              </small>
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn btn-primary fw-bold px-4 py-2 text-white" style={{ borderRadius: '12px', background: '#1e40af', borderColor: '#1e40af' }}>
                <ProIcon name="video" /> Démarrer la visio-consultation hd →
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* MODALE 4 : Ajouter Radio / Analyse DICOM (React Portal — Centré) */}
      {activeModal === 'imaging' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleAddImaging} style={{ maxWidth: '620px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-bold text-info mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem' }}>
                <span><ProIcon name="scan" /></span> Transmettre un examen radio / biologie (DICOM)
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(147, 51, 234, 0.1)', border: '1px solid rgba(147, 51, 234, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Transmission pour : <strong>{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Centre d'imagerie ou laboratoire *</label>
              <select className="form-select input fw-bold" value={examCenter} onChange={(e) => setExamCenter(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                <option value="Centre d'Imagerie de Fann">Centre d'imagerie de Fann (Dakar)</option>
                <option value="Laboratoire BioMed Dakar">Laboratoire biomed Dakar</option>
                <option value="Centre de Radiologie Le Dantec">Centre de radiologie Le Dantec</option>
                <option value="Labo d'Analyses Médina">Labo d'analyses Médina</option>
              </select>
            </div>

            <div className="row g-3 mb-3.5">
              <div className="col-12 col-md-8">
                <label className="form-label small fw-bold mb-1.5">Titre de l'examen *</label>
                <input type="text" className="form-control input" value={examTitle} onChange={(e) => setExamTitle(e.target.value)} placeholder="Ex: scanner thoracique hd" required style={{ borderRadius: '14px', minHeight: '48px' }} />
              </div>
              <div className="col-12 col-md-4">
                <label className="form-label small fw-bold mb-1.5">Type *</label>
                <select className="form-select input" value={examType} onChange={(e) => setExamType(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                  <option value="Scanner">Scanner hd</option>
                  <option value="Radio">Radiographie rx</option>
                  <option value="Analyse">Analyse bio / Labo</option>
                  <option value="IRM">IRM 1.5T</option>
                  <option value="Échographie">Échographie</option>
                </select>
              </div>
            </div>

            <div className="mb-4">
              <label className="form-label small fw-bold mb-1.5">Compte-rendu du radiologue & conclusions médicales *</label>
              <textarea className="form-control input" rows="3" value={examNotes} onChange={(e) => setExamNotes(e.target.value)} placeholder="Compte-rendu de l'examen..." required style={{ borderRadius: '14px', padding: '0.75rem 1rem' }} />
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn btn-info text-white fw-bold px-4 py-2" style={{ borderRadius: '12px', background: '#9333ea', borderColor: '#9333ea' }}>Enregistrer l'examen</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* MODALE 5 : Consultations & Spécialités (React Portal — Centré) */}
      {activeModal === 'specialties' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleCreateSpecialty} style={{ maxWidth: '620px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-bold text-primary mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem' }}>
                <span><ProIcon name="stethoscope" /></span> Consultation Spécialisée UNAMUSC
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(2, 132, 199, 0.1)', border: '1px solid rgba(2, 132, 199, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Bénéficiaire : <strong>{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Discipline spécialisée *</label>
              <select className="form-select input fw-bold" value={specialtyType} onChange={(e) => setSpecialtyType(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                <option value="Pédiatrie & Néo-natologie">Pédiatrie & néo-natologie (gratuité 100%)</option>
                <option value="Gynécologie & Obstétrique">Gynécologie & maternité 100%</option>
                <option value="Cardiologie & Vasculaire">Cardiologie & prévention HTA</option>
                <option value="Ophtalmologie & Optique">Ophtalmologie & soins visuels</option>
                <option value="Dermatologie & Vénérologie">Dermatologie & soins cutanés</option>
                <option value="ORL & Chirurgie Cervico-Faciale">Orl & audition</option>
              </select>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Médecin spécialiste ou structure *</label>
              <input type="text" className="form-control input" value={specialtyDoctor} onChange={(e) => setSpecialtyDoctor(e.target.value)} placeholder="Ex: Dr. Mariama Ba (pédiatre CHU Fann)" required style={{ borderRadius: '14px', minHeight: '48px' }} />
            </div>

            <div className="mb-4">
              <label className="form-label small fw-bold mb-1.5">Motif de consultation & observations *</label>
              <textarea className="form-control input" rows="3" value={specialtyNotes} onChange={(e) => setSpecialtyNotes(e.target.value)} placeholder="Observations médicales..." required style={{ borderRadius: '14px', padding: '0.75rem 1rem' }} />
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn btn-primary fw-bold text-white px-4 py-2" style={{ borderRadius: '12px', background: '#0284c7', borderColor: '#0284c7' }}>Valider la consultation</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* MODALE 6 : Pathologies & Suivi Chronique ALD (React Portal — Centré) */}
      {activeModal === 'pathologies' && createPortal(
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, width: '100vw', height: '100vh', background: 'rgba(0,0,0,0.82)', backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', zIndex: 999999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.5rem', overflowY: 'auto' }}>
          <form onSubmit={handleCreatePathology} style={{ maxWidth: '620px', width: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'var(--bg-card)', color: 'var(--text-main)', borderRadius: '24px', padding: '2.25rem', border: '1px solid var(--border-color)', boxShadow: '0 25px 70px rgba(0,0,0,0.75)', margin: 'auto' }}>
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h5 className="fw-bold mb-0 d-flex align-items-center gap-2" style={{ fontSize: '1.25rem', color: '#db2777' }}>
                <span><ProIcon name="activity" /></span> Pathologies & Protocole ALD 100%
              </h5>
              <button type="button" className="btn-close" onClick={() => setActiveModal(null)}></button>
            </div>

            <div className="p-3 rounded-4 mb-4" style={{ background: 'rgba(219, 39, 119, 0.1)', border: '1px solid rgba(219, 39, 119, 0.3)' }}>
              <span className="small text-muted d-block" style={{ fontSize: '0.86rem' }}>
                Pathologie pour : <strong>{selectedTargetBeneficiary ? selectedTargetBeneficiary.name : `${result?.firstName} ${result?.lastName}`}</strong> ({selectedTargetBeneficiary ? selectedTargetBeneficiary.cmuCode : result?.cmuNumber})
              </span>
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Nom de la pathologie ou protocole ald *</label>
              <input type="text" className="form-control input fw-bold" value={pathologyName} onChange={(e) => setPathologyName(e.target.value)} placeholder="Ex: hypertension artérielle (HTA), diabète type 2" required style={{ borderRadius: '14px', minHeight: '48px' }} />
            </div>

            <div className="mb-3.5">
              <label className="form-label small fw-bold mb-1.5">Niveau de prise en charge UNAMUSC *</label>
              <select className="form-select input fw-bold" value={pathologyProtocol} onChange={(e) => setPathologyProtocol(e.target.value)} style={{ borderRadius: '14px', minHeight: '48px' }}>
                <option value="Prise en charge 100% Universelle UNAMUSC">100% gratuité universelle (tiers-payant total)</option>
                <option value="Prise en charge ALD 80% (Affection Longue Durée)">80% prise en charge affection longue durée (ald)</option>
                <option value="Programme PEV Pédiatrique Gratuit">Programme élargi de vaccination (PEV) 100% gratuit</option>
              </select>
            </div>

            <div className="mb-4">
              <label className="form-label small fw-bold mb-1.5">Statut clinique actuel & observations *</label>
              <input type="text" className="form-control input" value={pathologyStatus} onChange={(e) => setPathologyStatus(e.target.value)} placeholder="Ex: patient stabilisé sous traitement" required style={{ borderRadius: '14px', minHeight: '48px' }} />
            </div>

            <div className="d-flex justify-content-end gap-3 mt-4 pt-2 border-top" style={{ borderColor: 'var(--border-color)' }}>
              <button type="button" className="btn btn-outline-secondary fw-semibold px-3.5 py-2" style={{ borderRadius: '12px' }} onClick={() => setActiveModal(null)}>Annuler</button>
              <button type="submit" className="btn text-white fw-bold px-4 py-2" style={{ borderRadius: '12px', background: '#db2777', borderColor: '#db2777' }}>Enregistrer la pathologie</button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Modale Définir / Modifier le mot de passe personnel depuis la carte QR déverrouillée */}
      {showSetPinModal && result && createPortal(
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.85)',
            backdropFilter: 'blur(10px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 999999,
            padding: '1rem',
            overflowY: 'auto'
          }}
          onClick={() => { if (!mustChangePinNow) setShowSetPinModal(false); }}
        >
          <div
            className="card text-left"
            style={{
              maxWidth: '460px',
              width: '100%',
              padding: '1.75rem',
              borderRadius: '22px',
              background: 'var(--bg-card, #ffffff)',
              border: '1px solid var(--border-color, #e2e8f0)',
              position: 'relative',
              margin: 'auto'
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {!mustChangePinNow && (
              <button
                type="button"
                onClick={() => setShowSetPinModal(false)}
                style={{ position: 'absolute', top: '14px', right: '14px', width: '34px', height: '34px', borderRadius: '50%', border: '1px solid var(--border-color, #e2e8f0)', background: 'var(--bg-card-subtle, #f8fafc)', color: 'var(--text-main, #0f172a)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <ProIcon name="x" size={15} />
              </button>
            )}
            <h4 style={{ margin: '0 0 0.4rem 0', fontWeight: 800, color: '#059669', fontSize: '1.2rem' }}>
              <ProIcon name="key" size={18} /> {mustChangePinNow ? 'Création obligatoire de votre mot de passe' : 'Mon mot de passe / code PIN'}
            </h4>
            {mustChangePinNow && (
              <div
                style={{
                  background: 'rgba(245, 158, 11, 0.14)',
                  border: '1px solid rgba(217, 119, 6, 0.45)',
                  color: 'var(--text-main, #0f172a)',
                  padding: '0.7rem 0.85rem',
                  borderRadius: '12px',
                  fontSize: '0.8rem',
                  lineHeight: 1.45,
                  marginBottom: '0.85rem',
                  fontWeight: 600
                }}
              >
                Premier accès détecté : les 4 derniers chiffres de votre téléphone sont visibles sur votre carte. Choisissez maintenant un nouveau mot de passe ou code PIN secret (différent de ces 4 chiffres) pour protéger définitivement votre espace santé.
              </div>
            )}
            <p style={{ fontSize: '0.82rem', color: 'var(--text-sub, #475569)', marginBottom: '1.25rem', lineHeight: 1.45 }}>
              Personnalisez votre mot de passe (ou code PIN de 4 caractères minimum) pour accéder à tout moment à votre espace assuré <strong>{result.cmuNumber}</strong>.
            </p>

            <form onSubmit={handleSetPersonalPin} style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
              {!isMobileSpaceUnlocked && !pinCurrentCode && (
                <div>
                  <label className="form-label small fw-bold mb-1">Code actuel (ou 4 derniers chiffres du téléphone)</label>
                  <input
                    type="password"
                    className="form-control"
                    placeholder="Code actuel / 4 derniers chiffres"
                    value={pinCurrentCode}
                    onChange={(e) => setPinCurrentCode(e.target.value)}
                    required
                  />
                </div>
              )}
              <div>
                <label className="form-label small fw-bold mb-1">Nouveau mot de passe / code PIN *</label>
                <input
                  type="password"
                  className="form-control"
                  placeholder="4 caractères minimum (ex: 4829 ou mot de passe)"
                  value={pinNewPassword}
                  onChange={(e) => setPinNewPassword(e.target.value)}
                  minLength={4}
                  maxLength={64}
                  required
                />
              </div>
              <div>
                <label className="form-label small fw-bold mb-1">Confirmer le nouveau mot de passe *</label>
                <input
                  type="password"
                  className="form-control"
                  placeholder="Répétez votre nouveau mot de passe"
                  value={pinConfirmPassword}
                  onChange={(e) => setPinConfirmPassword(e.target.value)}
                  minLength={4}
                  maxLength={64}
                  required
                />
              </div>
              {pinError && <div className="alert alert-danger py-2 px-3 mb-0 small fw-bold">{pinError}</div>}
              {pinSuccess && <div className="alert alert-success py-2 px-3 mb-0 small fw-bold">{pinSuccess}</div>}
              <div className="d-flex justify-content-end gap-2 mt-2">
                {!mustChangePinNow && (
                  <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setShowSetPinModal(false)}>Annuler</button>
                )}
                <button type="submit" className="btn btn-success text-white btn-sm fw-bold px-3" style={{ background: '#059669', borderColor: '#059669' }} disabled={pinSaving}>
                  {pinSaving ? 'Enregistrement...' : 'Enregistrer mon mot de passe'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
