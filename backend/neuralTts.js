/**
 * ═══════════════════════════════════════════════════════════════════════════════
 *  SENMUTUELLES — MOTEUR TTS NEURONAL HAUTE FIDÉLITÉ & ULTRA-RAPIDE (FR / WO / EN)
 *  Équipe Ngone Cissé (Moussa Diagne `sene-voice-engineer` & Cheikh Ndiaye)
 * ═══════════════════════════════════════════════════════════════════════════════
 *
 *  Pipeline 4 niveaux — voix féminine neuronale quasi-humaine (< 400-800 ms, 0 ms sur cache) :
 *   0. Cache RAM LRU (0 ms) + Cache disque `data/tts_cache/` (2 ms)
 *   1. ElevenLabs Flash v2.5 (si ELEVENLABS_API_KEY est configurée)
 *   2. Microsoft Edge Neural TTS (`edge-tts` >= 7.3.1 installé dans Docker) :
 *        - FR : fr-FR-VivienneMultilingualNeural (repli fr-FR-DeniseNeural)
 *        - WO : fr-FR-VivienneMultilingualNeural + phonétique Wolof anti-nasalisation
 *        - EN : en-US-AvaMultilingualNeural
 *   3. Google TTS MP3 natif (0 dépendance, découpage phrases <= 180 car.) — garantit
 *      zéro silence en Français ET en Wolof même si Microsoft met à jour son DRM.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { normalizeWolofForTTS, convertWolofToAntiNasalPhonetics } = require('./phonetics.js');

// Cache RAM LRU (150 entrées -> ~15 Mo max, latence 0 ms)
const MAX_RAM_CACHE = 150;
const ramCache = new Map();

function getFromRamCache(key) {
  if (!ramCache.has(key)) return null;
  const val = ramCache.get(key);
  ramCache.delete(key);
  ramCache.set(key, val);
  return val;
}

function setInRamCache(key, entry) {
  if (ramCache.has(key)) ramCache.delete(key);
  ramCache.set(key, entry);
  if (ramCache.size > MAX_RAM_CACHE) {
    const oldestKey = ramCache.keys().next().value;
    ramCache.delete(oldestKey);
  }
}

/** Prépare le texte pour une prononciation naturelle humaine (FR / WO / EN). */
function prepareSpeechText(rawText, langKey) {
  let txt = String(rawText || '')
    .replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')
    .replace(/[\u2600-\u27BF]/g, '')
    .replace(/[*#_~`[\](){}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!txt) return '';

  if (langKey === 'wo') {
    if (typeof normalizeWolofForTTS === 'function') {
      txt = normalizeWolofForTTS(txt);
    }
    if (typeof convertWolofToAntiNasalPhonetics === 'function') {
      txt = convertWolofToAntiNasalPhonetics(txt);
    }
    txt = txt
      .replace(/\bFCFA\b/gi, 'francs C F A')
      .replace(/\bUNAMUSC\b/gi, 'Unamusk')
      .replace(/\bCSU\b/gi, 'C S U')
      .replace(/\bCHU\b/gi, 'C H U')
      .replace(/\bCPN\b/gi, 'C P N')
      .replace(/\bPEV\b/gi, 'P E V')
      .replace(/(\d+)\s*%/g, '$1 pour cent');
  } else if (langKey === 'fr') {
    txt = txt
      .replace(/\bFCFA\b/gi, 'francs CFA')
      .replace(/\bUNAMUSC\b/gi, 'Unamusk')
      .replace(/(\d+)\s*%/g, '$1 pour cent');
  }

  return txt.replace(/\s+/g, ' ').trim();
}

/** Découpe un texte en segments <= maxLen en respectant les phrases et virgules. */
function splitIntoChunks(text, maxLen = 175) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return [clean];
  const sentences = clean.split(/(?<=[.!?])\s+/);
  const chunks = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= maxLen) {
      cur = (cur + ' ' + s).trim();
    } else {
      if (cur) chunks.push(cur);
      if (s.length <= maxLen) {
        cur = s;
      } else {
        const words = s.split(/\s+/);
        let sub = '';
        for (const w of words) {
          if ((sub + ' ' + w).trim().length <= maxLen) {
            sub = (sub + ' ' + w).trim();
          } else {
            if (sub) chunks.push(sub);
            sub = w;
          }
        }
        cur = sub;
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks.filter(Boolean);
}

/** Niveau 1 : ElevenLabs Flash v2.5 (si clé configurée). */
async function synthesizeElevenLabs(text, langKey) {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return null;
  const voiceId = process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?optimize_streaming_latency=3`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      'Accept': 'audio/mpeg'
    },
    body: JSON.stringify({
      text,
      model_id: 'eleven_flash_v2_5',
      voice_settings: { stability: 0.5, similarity_boost: 0.78, style: 0.25 }
    }),
    signal: AbortSignal.timeout(6000)
  });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return buf.length > 500 ? { buffer: buf, contentType: 'audio/mpeg', source: `ELEVENLABS_${langKey.toUpperCase()}` } : null;
}

/** Niveau 2 : Microsoft Edge Neural TTS via CLI `edge-tts` >= 7.3.1 (quasi-humain, ~400 ms). */
function synthesizeEdgeCli(text, { voice = 'fr-FR-VivienneMultilingualNeural', rate = '+4%', timeoutMs = 6500 } = {}) {
  return new Promise((resolve, reject) => {
    const tmpFile = path.join(os.tmpdir(), `senmutuelles_tts_${crypto.randomBytes(8).toString('hex')}.mp3`);
    const args = ['--voice', voice, `--rate=${rate}`, '--text', text, '--write-media', tmpFile];
    execFile('edge-tts', args, { timeout: timeoutMs }, (err) => {
      if (err) {
        try { if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile); } catch { /* ignore */ }
        return reject(err);
      }
      try {
        const buf = fs.readFileSync(tmpFile);
        fs.unlinkSync(tmpFile);
        if (buf.length < 500) return reject(new Error('Audio edge-tts vide'));
        resolve(buf);
      } catch (readErr) {
        reject(readErr);
      }
    });
  });
}

/** Niveau 3 : Google TTS MP3 natif (0 dépendance, rapide, fiable en FR/WO/EN). */
async function synthesizeGoogleTts(text, langKey) {
  const tl = langKey === 'en' ? 'en' : 'fr';
  const chunks = splitIntoChunks(text, 175);
  const buffers = await Promise.all(
    chunks.map(async (chunk) => {
      const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${tl}&q=${encodeURIComponent(chunk)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(5500)
      });
      if (!res.ok) throw new Error(`Google TTS HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    })
  );
  const merged = Buffer.concat(buffers);
  if (merged.length < 400) throw new Error('Audio Google TTS vide');
  return merged;
}

/**
 * Synthétise une réponse en audio MP3 quasi-humain avec cache 2 niveaux (RAM + Disque).
 */
async function synthesizeSpeech({ text, langKey = 'fr', cacheDir }) {
  const prepared = prepareSpeechText(text, langKey);
  if (!prepared) {
    throw new Error('Texte vide après nettoyage TTS.');
  }

  const cacheKey = `neural_v3_${langKey}_${prepared.toLowerCase()}`;
  const hash = crypto.createHash('md5').update(cacheKey).digest('hex');

  // 0a. Cache RAM instantané (0 ms)
  const ramHit = getFromRamCache(hash);
  if (ramHit) {
    return { ...ramHit, source: 'HIT_RAM_0MS' };
  }

  // 0b. Cache disque persistant (2 ms)
  if (cacheDir) {
    const mp3File = path.join(cacheDir, `${hash}.mp3`);
    if (fs.existsSync(mp3File) && fs.statSync(mp3File).size > 500) {
      const buffer = fs.readFileSync(mp3File);
      const entry = { buffer, contentType: 'audio/mpeg' };
      setInRamCache(hash, entry);
      return { ...entry, source: 'HIT_DISK_MP3' };
    }
  }

  const persist = (buffer) => {
    const entry = { buffer, contentType: 'audio/mpeg' };
    setInRamCache(hash, entry);
    if (cacheDir) {
      try { fs.writeFileSync(path.join(cacheDir, `${hash}.mp3`), buffer); } catch { /* ignore */ }
    }
    return entry;
  };

  // 1. ElevenLabs Flash v2.5 (si clé configurée)
  if (process.env.ELEVENLABS_API_KEY) {
    try {
      const el = await synthesizeElevenLabs(prepared, langKey);
      if (el) {
        persist(el.buffer);
        return el;
      }
    } catch (elErr) {
      console.warn('[NeuralTTS] ElevenLabs ignoré :', elErr.message);
    }
  }

  // 2. Microsoft Edge Neural TTS (`edge-tts` v7.3+ — voix quasi-humaine Vivienne/Denise)
  const voicesByLang = {
    fr: ['fr-FR-VivienneMultilingualNeural', 'fr-FR-DeniseNeural'],
    wo: ['fr-FR-VivienneMultilingualNeural', 'fr-FR-DeniseNeural'],
    en: ['en-US-AvaMultilingualNeural', 'en-US-JennyNeural']
  };
  const rateByLang = { fr: '+4%', wo: '-1%', en: '+3%' };
  const voices = voicesByLang[langKey] || voicesByLang.fr;

  for (const voice of voices) {
    try {
      const buffer = await synthesizeEdgeCli(prepared, {
        voice,
        rate: rateByLang[langKey] || '+3%',
        timeoutMs: 6500
      });
      const entry = persist(buffer);
      return { ...entry, source: `EDGE_NEURAL_${voice}` };
    } catch (err) {
      // Si edge-tts n'est pas installé en local Windows, sortir vite vers Google TTS
      if (err && err.code === 'ENOENT') break;
      console.warn(`[NeuralTTS] Edge ${voice} indisponible :`, err.message);
    }
  }

  // 3. Repli Google TTS MP3 natif (0 dépendance, toujours disponible en FR/WO/EN)
  const gBuf = await synthesizeGoogleTts(prepared, langKey);
  const entry = persist(gBuf);
  return { ...entry, source: `GOOGLE_TTS_${langKey.toUpperCase()}` };
}

/** Pré-chauffe les phrases d'accueil / canoniques en arrière-plan pour un temps de réponse 0 ms. */
async function warmupCommonPhrases(phrases, cacheDir) {
  for (const item of (phrases || [])) {
    try {
      await synthesizeSpeech({ text: item.text, langKey: item.langKey, cacheDir });
    } catch { /* non bloquant */ }
  }
}

module.exports = {
  synthesizeSpeech,
  prepareSpeechText,
  warmupCommonPhrases
};
