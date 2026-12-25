/**
 * Service de Synthèse Vocale Médicale UNAMUSC (Sénégal)
 *
 * Architecture hybride 3 niveaux (du plus naturel au repli robotique) :
 *   1. ElevenLabs (voix neuronale naturelle premium) via backend /api/tts
 *   2. Open-Source TTS (voix naturelle auto-hébergée) via backend /api/tts
 *   3. speechSynthesis navigateur (repli offline — voix robotique, dernier recours)
 *
 * Le texte est nettoyé phonétiquement avant envoi pour garantir une prononciation
 * fluide, débarrassée des émojis, symboles et caractères parasites.
 */

const TTS_BACKEND_URL = (() => {
  if (typeof window !== 'undefined' && typeof window.API_BASE_URL === 'string') {
    return window.API_BASE_URL + '/api/tts';
  }
  if (typeof window !== 'undefined' && window.location.port) {
    return 'http://' + window.location.hostname + ':5000/api/tts';
  }
  return '/api/tts';
})();

// Provider préféré, mémorisé. 'opensource' = Piper TTS (gratuit, illimité).
// Bascule sur 'elevenlabs' si une clé API est configurée plus tard.
const PREFERRED_PROVIDER = (() => {
  try {
    return localStorage.getItem('cmu-voice-provider') || 'opensource';
  } catch {
    return 'opensource';
  }
})();

// Audio en cours de lecture (pour pouvoir l'arrêter)
let currentAudio = null;
let currentSpeechSeq = 0;

// ── Élément audio PERSISTANT, déverrouillé au premier clic ──
// La politique autoplay de Chrome bloque audio.play() dès que le « user
// activation » (≈5 s) a expiré — typiquement quand la réponse du chatbot
// arrive après un délai d'API. Un élément joué une fois PENDANT un clic reste
// déverrouillé pour toutes les lectures futures : on en garde un seul.
let sharedAudioEl = null;
let audioUnlocked = false;
let currentBlobUrl = null;
let pendingBlockedBlobUrl = null;
let pendingBlockedCallbacks = { onStart: null, onEnd: null };

// Référence forte à l'utterance en cours : sans elle, le garbage collector
// peut la collecter en cours de lecture et couper le son (bug connu Chrome).
let activeUtterance = null;

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

function getSharedAudioEl() {
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = 'auto';
    sharedAudioEl.playsInline = true;
    try { sharedAudioEl.setAttribute('playsinline', 'true'); } catch {}
  }
  return sharedAudioEl;
}

export function replayPendingMobileAudio() {
  if (!pendingBlockedBlobUrl) return false;
  try {
    const el = getSharedAudioEl();
    const url = pendingBlockedBlobUrl;
    const { onStart, onEnd } = pendingBlockedCallbacks;
    pendingBlockedBlobUrl = null;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('zahara-audio-blocked', { detail: { blocked: false } }));
    }
    el.src = url;
    el.volume = 1;
    el.muted = false;
    currentAudio = el;
    el.onplay = () => { if (onStart) onStart(); };
    el.onended = () => { if (onEnd) onEnd(); };
    el.onerror = () => { if (onEnd) onEnd(); };
    el.play().catch(() => { if (onEnd) onEnd(); });
    return true;
  } catch {
    return false;
  }
}

/**
 * À appeler sur CHAQUE interaction utilisateur (clic micro, envoi, ouverture
 * du chat…) : lit un silence inaudible pendant le geste, ce qui déverrouille
 * définitivement l'élément audio pour les synthèses vocales futures.
 */
export function primeAudioPlayback() {
  if (audioUnlocked) return;
  try {
    const el = getSharedAudioEl();
    el.src = SILENT_WAV;
    el.volume = 0;
    const p = el.play();
    if (p && p.then) {
      p.then(() => { audioUnlocked = true; }).catch(() => {});
    } else {
      audioUnlocked = true;
    }
    // Pré-charge aussi la liste des voix du navigateur
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      // eslint-disable-next-line no-unused-vars -- getVoices() peut échouer : le pré-chargement des voix est optionnel.
      try { window.speechSynthesis.getVoices(); } catch (e) {}
    }
  // eslint-disable-next-line no-unused-vars -- déverrouillage audio best-effort : un échec ici n'empêche pas la synthèse vocale.
  } catch (e) {}
}

/**
 * Nettoyage phonétique strict : supprime émojis, symboles, crochets, tirets.
 * Le texte propre améliore drastiquement la prononciation des moteurs TTS.
 */
export function sanitizeSpeechText(text, lang = 'fr') {
  if (!text) return '';
  let str = String(text);
  if (lang === 'fr') {
    str = str
      .replace(/100%/g, 'cent pour cent')
      .replace(/80%/g, 'quatre-vingts pour cent')
      .replace(/50%/g, 'cinquante pour cent')
      .replace(/20%/g, 'vingt pour cent')
      .replace(/%/g, ' pour cent');
  } else if (lang === 'en' || lang === 'english') {
    str = str.replace(/%/g, ' percent');
  }
  return str
    .replace(/[\(\)\[\]\{\}]/g, ' ')
    .replace(/[\—•*#_~]/g, ' ')
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')
    .replace(/[^\w\s\.,!\?%\'’àâäáéèêëíîïóôöúùûüçñŋɛɔÀÂÄÁÉÈÊËÍÎÏÓÔÖÚÙÛÜÇÑŊ-]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Carillon Médical Sonore d'Attention (Signal 587Hz -> 880Hz)
 */
export function playMedicalChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    }
  } catch (e) {
    console.warn('Chime error:', e);
  }
}

/**
 * Arrêter toute lecture vocale en cours.
 */
export function stopAllVoicePlayback() {
  currentSpeechSeq++; // Invalide tout callback en attente
  activeUtterance = null; // Libère la référence anti-GC
  pendingBlockedBlobUrl = null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('zahara-audio-blocked', { detail: { blocked: false } }));
  }
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.onended = null;
      currentAudio.onerror = null;
      currentAudio.onplay = null;
      // NE PAS appeler currentAudio.load() avec un src vide : sur iOS/Android
      // cela révoque le déverrouillage autoplay de l'élément audio partagé !
    } catch {}
    currentAudio = null;
  }
  if (currentBlobUrl) {
    try { URL.revokeObjectURL(currentBlobUrl); } catch {}
    currentBlobUrl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

import { convertWolofToFrenchPhonetics, convertWolofToAntiNasalPhonetics } from '../utils/phonetics';

/**
 * Synthèse vocale via le backend TTS (ElevenLabs ou Open-Source).
 * Retourne true si l'audio a pu être généré et lu, false sinon (repli requis).
 *
 * ⚠️ Le watchdog n'annule QUE le démarrage : si l'audio n'a pas commencé à
 * jouer dans le délai imparti, on nettoie réellement le flux (pause + src='')
 * avant de rendre la main. Une fois la lecture lancée, plus aucun timeout ne
 * peut l'interrompre — c'est ce qui provoquait auparavant des voix superposées.
 */
async function speakViaBackendTTS(text, provider, lang, seqId, onStart, onEnd) {
  try {
    if (seqId !== currentSpeechSeq) return false;
    const url = `${TTS_BACKEND_URL}?text=${encodeURIComponent(text)}&provider=${encodeURIComponent(provider)}&lang=${encodeURIComponent(lang || 'fr')}`;

    // Téléchargement résilient via fetch() + Blob + 1 tentative de réessai automatique
    // (fiable sur données mobiles 3G/4G instables au Sénégal, sans requêtes Range cassées).
    const isWolof = (lang === 'wo' || lang === 'wolof');
    const fetchTimeoutMs = isWolof ? 28000 : 14000;
    let audioBlob = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
      if (seqId !== currentSpeechSeq) return false;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), fetchTimeoutMs) : null;
      try {
        const res = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
        if (timer) clearTimeout(timer);
        if (res.ok) {
          const blob = await res.blob();
          if (blob && blob.size > 400) {
            audioBlob = blob;
            break;
          }
        }
      } catch (fetchErr) {
        if (timer) clearTimeout(timer);
        console.warn(`[TTS Mobile Fetch] Tentative ${attempt}/2 échouée :`, fetchErr && fetchErr.message ? fetchErr.message : fetchErr);
      }
      if (attempt === 1 && seqId === currentSpeechSeq) {
        await new Promise((r) => setTimeout(r, 450));
      }
    }

    if (!audioBlob || seqId !== currentSpeechSeq) return false;

    const blobUrl = URL.createObjectURL(audioBlob);
    if (currentBlobUrl) {
      try { URL.revokeObjectURL(currentBlobUrl); } catch {}
    }
    currentBlobUrl = blobUrl;

    const audio = getSharedAudioEl();
    audio.volume = 1;
    audio.muted = false;
    audio.src = blobUrl;
    currentAudio = audio;

    return new Promise((resolve) => {
      let resolved = false;
      let started = false;
      let startWatchdog = null;

      const finish = (ok) => {
        if (resolved) return;
        resolved = true;
        if (startWatchdog) clearTimeout(startWatchdog);
        if (currentAudio === audio) {
          if (!ok) {
            try { audio.pause(); } catch {}
          }
          currentAudio = null;
        }
        if (seqId === currentSpeechSeq && ok && onEnd) onEnd();
        resolve(ok);
      };

      startWatchdog = setTimeout(() => {
        if (!started) finish(false);
      }, 10000);

      audio.onplay = () => {
        started = true;
        if (startWatchdog) clearTimeout(startWatchdog);
        if (seqId === currentSpeechSeq && onStart) onStart();
      };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);

      audio.play().catch((err) => {
        const errName = err && err.name ? err.name : String(err);
        console.warn(`[TTS] Lecture bloquée sur mobile (${provider}):`, errName);
        if (errName === 'NotAllowedError' && seqId === currentSpeechSeq) {
          // Audio déjà téléchargé en mémoire : on propose un clic instantané « Écouter »
          pendingBlockedBlobUrl = blobUrl;
          pendingBlockedCallbacks = { onStart, onEnd };
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('zahara-audio-blocked', { detail: { blocked: true } }));
          }
          finish(true);
          return;
        }
        finish(false);
      });
    });
  } catch {
    return false;
  }
}

/**
 * Repli final : speechSynthesis navigateur (voix claire, naturelle et instantanée).
 *
 * Trois pièges connus de Chrome sont contournés ici :
 * 1. cancel() immédiatement suivi de speak() → silence total : on attend 120 ms.
 * 2. L'utterance doit rester référencée (sinon le GC la collecte → voix coupée).
 * 3. La synthèse peut rester « en pause » après un cancel : on force resume().
 */
function speakViaBrowserFallback(text, lang, seqId, onStart, onEnd) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (onEnd) onEnd();
    return;
  }
  if (seqId !== currentSpeechSeq) return;

  try {
    // Le texte Wolof est converti en phonétique française si nécessaire pour une prononciation fluide
    const isWolof = (lang === 'wolof' || lang === 'wo');
    const isEnglish = (lang === 'en' || lang === 'english');
    const phoneticText = isWolof ? (convertWolofToAntiNasalPhonetics ? convertWolofToAntiNasalPhonetics(text) : text) : text;
    const utterance = new SpeechSynthesisUtterance(phoneticText);
    utterance.lang = isEnglish ? 'en-US' : 'fr-FR';

    if (lang === 'wolof') {
      utterance.rate = 0.88;
      utterance.pitch = 1.0;
    } else if (lang === 'pulaar') {
      utterance.rate = 0.86;
      utterance.pitch = 1.04;
    } else {
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
    }

    let utterStarted = false;
    let utterDone = false;

    const finishUtterance = () => {
      if (utterDone) return;
      utterDone = true;
      if (activeUtterance === utterance) activeUtterance = null;
      if (seqId === currentSpeechSeq && onEnd) onEnd();
    };

    utterance.onstart = () => {
      utterStarted = true;
      activeUtterance = utterance; // Référence forte pendant toute la lecture
      if (seqId === currentSpeechSeq && onStart) onStart();
    };
    utterance.onend = finishUtterance;
    utterance.onerror = finishUtterance;

    const startSpeaking = () => {
      if (seqId !== currentSpeechSeq) return;
            const voices = window.speechSynthesis.getVoices();
      if (voices && voices.length > 0) {
        const isKnownFemale = (v) => {
          const n = (v.name || "").toLowerCase();
          const femaleNames = ["hortense", "julie", "denise", "henriette", "amélie", "amelie", "céline", "celine", "audrey", "aurélie", "aurelie", "virginie", "siwis", "female", "femme", "zahara", "natural", "clair", "zira"];
          return femaleNames.some(fn => n.includes(fn));
        };
        const isKnownMale = (v) => {
          const n = (v.name || "").toLowerCase();
          const maleNames = ["paul", "claude", "alain", "guillaume", "georges", "david", "male", "homme"];
          return maleNames.some(mn => n.includes(mn));
        };

        const frenchVoices = voices.filter(v => (isEnglish ? v.lang.startsWith("en") : (v.lang.startsWith("fr") || v.lang.startsWith("wo"))));
        const bestVoice = frenchVoices.find(v => isKnownFemale(v) && (v.name.includes("Online") || v.name.includes("Natural") || v.name.includes("Google")))
          || frenchVoices.find(v => isKnownFemale(v))
          || frenchVoices.find(v => !isKnownMale(v))
          || frenchVoices[0];

        if (bestVoice) utterance.voice = bestVoice;
      }
      try {
        window.speechSynthesis.speak(utterance);
        // Sort l'éventuel état « paused » hérité d'un cancel précédent
        // eslint-disable-next-line no-unused-vars -- resume() peut échouer si rien n'est en pause.
        try { window.speechSynthesis.resume(); } catch (e) {}
      } catch (err) {
        console.warn('SpeechSynthesis speak error:', err);
        finishUtterance();
        return;
      }
      // Filet de sécurité : si la synthèse ne démarre jamais (voix absente),
      // on libère le flux conversationnel au bout de 2,5 s.
      setTimeout(() => {
        if (!utterStarted && !utterDone && seqId === currentSpeechSeq) {
          console.warn('[TTS] speechSynthesis n\'a pas démarré (aucune voix disponible ?)');
          finishUtterance();
        }
      }, 2500);
    };

    activeUtterance = utterance; // Anti-GC dès maintenant
    window.speechSynthesis.cancel();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
    // Chrome : un speak() immédiat après cancel() est avalé en silence → 120 ms
    setTimeout(startSpeaking, 120);
  // eslint-disable-next-line no-unused-vars -- repli navigateur indisponible : on relâche le flux conversationnel.
  } catch (e) {
    if (onEnd) onEnd();
  }
}

/**
 * Moteur de Parole Vocale — voix NATURELLE prioritaire (ElevenLabs/Open-Source),
 * avec repli automatique sur speechSynthesis si le backend est indisponible.
 */
export async function speakCleanText(textToSpeak, lang = 'fr', onStart = null, onEnd = null) {
  stopAllVoicePlayback();
  const thisSeq = currentSpeechSeq;

  const cleanedText = sanitizeSpeechText(textToSpeak, lang);
  if (!cleanedText) {
    if (onEnd) onEnd();
    return;
  }

  // Chaîne de providers à essayer dans l'ordre (du plus naturel au repli)
  const isWolof = (lang === 'wo' || lang === 'wolof');
  const isEnglish = (lang === 'en' || lang === 'english');
  const providers = (isWolof || isEnglish)
    ? ['opensource']
    : (PREFERRED_PROVIDER === 'opensource' ? ['opensource', 'elevenlabs'] : ['elevenlabs', 'opensource']);

  for (const provider of providers) {
    if (thisSeq !== currentSpeechSeq) return;
    const ok = await speakViaBackendTTS(cleanedText, provider, lang, thisSeq, onStart, onEnd);
    if (ok && thisSeq === currentSpeechSeq) return;
  }

  // Repli navigateur STRICTEMENT réservé au Français/Anglais :
  // INTERDIT en Wolof (la voix française robotique de Windows/Chrome massacre le Wolof !)
  if (thisSeq === currentSpeechSeq) {
    if (isWolof) {
      console.warn('[TTS Wolof] Service wolof-tts indisponible : pas de repli robotique français.');
      if (onEnd) onEnd();
      return;
    }
    speakViaBrowserFallback(cleanedText, lang, thisSeq, onStart, onEnd);
  }
}

/**
 * Relances Vocales Maternité Trilingues (Wolof, Pulaar, Français)
 */
export function playHybridVoiceReminder({
  lang = 'fr',
  motherName = 'Fatou Diallo',
  babyName = 'Moussa Ndiaye',
  // eslint-disable-next-line no-unused-vars -- option publique du service (transmise par MaternalHealth.jsx) ; le texte synthesise reste le message d'origine.
  prestation = 'Consultation prénatale et vaccination PEV',
  customMessage = null,
  onStart = null,
  onEnd = null
}) {
  playMedicalChime();

  let textToSpeak = customMessage;
  if (!textToSpeak) {
    if (lang === 'wolof') {
      textToSpeak = `Nanga def ${motherName} ! Rappel UNAMUSC : consultation ak vaccins bu bébé ${babyName} am na ci centre de santé. Fajj gi gratuit cent pour cent la.`;
    } else if (lang === 'pulaar') {
      textToSpeak = `Jam waali ${motherName} ! Degindagol UNAMUSC : cellal mamin e bimbintagol fayɓe ${babyName} am na e nokkuur cellal. Prise en charge gratuit cent pour cent.`;
    } else {
      textToSpeak = `Bonjour ${motherName} ! Rappel officiel UNAMUSC : La consultation de suivi et la vaccination de votre bébé ${babyName} sont programmées au centre de santé. Prise en charge cent pour cent gratuite.`;
    }
  }

  speakCleanText(textToSpeak, lang, onStart, onEnd);
}

/**
 * Consignes d'Urgence Obstétricale Vocale (Wolof / Pulaar / FR)
 */
export function playEmergencyVoiceInstruction(dangerSign, lang = 'wolof', onEnd = null) {
  playMedicalChime();

  let msg = '';
  if (lang === 'wolof') {
    msg = `Alerte urgence maternité ! Signe constaté : ${dangerSign}. Demal légui légui ci maternité bu hôpital Abass Ndao walla CHU de Fann. Numéro SAMU moy 15 15.`;
  } else if (lang === 'pulaar') {
    msg = `Alerte urgence maternité ! Signe constaté : ${dangerSign}. Yaaw no feewi e hospital Abass Ndao walla CHU Fann. Numéro SAMU ko 15 15.`;
  } else {
    msg = `Alerte urgence maternité ! Signe constaté : ${dangerSign}. Veuillez vous rendre immédiatement à la maternité de l'hôpital Abass Ndao ou du CHU de Fann. Téléphone SAMU 15 15.`;
  }

  speakCleanText(msg, lang, null, onEnd);
}
