"""
SenMutuelles — Micro-service TTS Wolof Natif (Accent Sénégalais de Dakar)
Modèle : abdazizsall/wolof-pocket-tts (Kyutai Pocket-TTS 0.1B entraîné sur galsenai/wolof_tts + google/WaxalNLP)
Voix   : Voice 1 (galsenai, female) — 100 % voix féminine sénégalaise native, 6x temps réel sur CPU.
"""
import asyncio
import hashlib
import io
import os
import re
import sys
import threading
import time
from collections import OrderedDict

import numpy as np
import soundfile as sf
import torch
from aiohttp import web
from huggingface_hub import snapshot_download

REPO = os.environ.get("WOLOF_TTS_REPO", "abdazizsall/wolof-pocket-tts")
REVISION = os.environ.get("WOLOF_TTS_REVISION", "ad1de52ff6321c119d9160c738c41ddc32c1aac2")
VOICE_FILE = os.environ.get("WOLOF_VOICE_FILE", "voices/galsenai_female.wav")
MODEL_DIR = os.environ.get("WOLOF_MODEL_DIR", "/app/model")
PORT = int(os.environ.get("PORT", "5005"))
MAX_CHARS = 480
MAX_RAM_CACHE = 200

_lock = threading.Lock()
_speak_mod = None
_model = None
_voice_state = None
_ready = False
_load_error = None
_ram_cache: OrderedDict[str, bytes] = OrderedDict()


def _clean_for_wolof(text: str) -> str:
    txt = str(text or "")
    # Retirer emojis, markdown et parenthèses qui perturbent Pocket-TTS
    txt = re.sub(r"[\U00010000-\U0010ffff]", "", txt)
    txt = re.sub(r"[*_#`~|()\[\]]", " ", txt)
    # Normaliser les montants et expressions sénégalaises pour Pocket-TTS Wolof
    txt = re.sub(r"\b15\s*000\s*FCFA\b", "ñetti junniy dërëm", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b10\s*500\s*FCFA\b", "ñaari junni ak téeméer ci dërëm", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b4\s*500\s*FCFA\b", "juróom-ñeenti téeméer", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b3\s*500\s*FCFA\b", "juróom-ñaari téeméer", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b1\s*000\s*FCFA\b", "ñaari téeméer", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b0\s*FCFA\b", "dara", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b100\s*%", "téeméer ci téeméer", txt)
    txt = re.sub(r"\b80\s*%", "juroom-ñett fukk ci téeméer", txt)
    txt = re.sub(r"\b50\s*%", "genn-wàll bi", txt)
    txt = re.sub(r"\b48\s*h\b", "ñeent fukk ak juroom-ñett waxtu", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b24\s*h\b", "ñaar fukk ak ñeent waxtu", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\b18\s*(?:at|ans)\b", "fukk ak juroom-ñett at", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bFCFA\b", "faràn seefa", txt, flags=re.IGNORECASE)
    # Termes plateforme & santé adaptés phonétiquement pour voix Wolof
    txt = re.sub(r"\bOrange\s+Money\b", "Oraas Moni", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bWave\b", "Weew", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bZahara\b", "Saara", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bUNAMUSC\b", "Ounamousk", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bSenMutuelles\b", "Sèn Mutuwèl", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\blettres?\s+de\s+garantie\b", "kayitu fajukaay", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bbons?\s+de\s+commande(?:\s+pharmacie)?\b", "kayitu garab", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\btélémédecine\b", "waxtaan ak doktoor ci wideo", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bordonnances?\b", "kayitu garab", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bpharmacies?\b", "farmasi", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bhôpitaux\b|\bhôpital\b", "opitaal", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bconsultations?(?:\s+prénatales?)?\b", "seetlu doktoor", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\baccouchements?\b", "wësin", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bgrossesses?\b", "ëmb", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bmaternités?\b", "jiggéen ju ëmb ak wësin", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bmédicaments?\b", "garab", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bmutuelles?(?:\s+de\s+santé)?\b", "mituwèl", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bcotisations?\b", "fay gi", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\badhésions?\b", "bindu", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bgratuits?\b|\bgratuites?\b|\bgratuité\b", "dara", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bvidéo\b", "wideo", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bsimili\b", "simili", txt, flags=re.IGNORECASE)
    txt = re.sub(r"\bCSU\b", "sé ès u", txt)
    txt = re.sub(r"\bCMU\b", "sé èm u", txt)
    txt = re.sub(r"\bIPM\b", "i pé èm", txt)
    txt = re.sub(r"\bCPN\b", "sé pé èn", txt)
    txt = re.sub(r"\bPEV\b", "ñakk liir yi", txt)
    txt = re.sub(r"\bMSD\b", "èm ès dé", txt)
    txt = re.sub(r"\bQR\b", "ku èr", txt)
    txt = re.sub(r"\bHD\b", "ash dé", txt)
    txt = re.sub(r"/", " walla ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    if len(txt) > MAX_CHARS:
        cut = max(txt[:MAX_CHARS].rfind(". "), txt[:MAX_CHARS].rfind("! "), txt[:MAX_CHARS].rfind("? "))
        txt = txt[: cut + 1] if cut > 120 else txt[:MAX_CHARS]
    return txt


def _load_model():
    global _speak_mod, _model, _voice_state, _ready, _load_error
    try:
        t0 = time.perf_counter()
        torch.set_num_threads(min(4, os.cpu_count() or 4))
        hf_token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGINGFACE_API_KEY") or None
        print(f"[wolof-tts] Téléchargement/vérification {REPO} ({REVISION[:8]})...", flush=True)
        os.makedirs(MODEL_DIR, exist_ok=True)
        model_dir = snapshot_download(
            REPO,
            revision=REVISION,
            token=hf_token,
            local_dir=MODEL_DIR,
        )
        if model_dir not in sys.path:
            sys.path.insert(0, model_dir)
        import speak  # type: ignore

        mdl = speak.load()
        voice_path = VOICE_FILE if (os.path.isabs(VOICE_FILE) and os.path.exists(VOICE_FILE)) else os.path.join(model_dir, VOICE_FILE)
        state = mdl.get_state_for_audio_prompt(voice_path)

        _speak_mod = speak
        _model = mdl
        _voice_state = state
        _ready = True
        _load_error = None
        print(f"[wolof-tts] Prêt en {time.perf_counter() - t0:.1f}s (voix={VOICE_FILE}, sr={mdl.sample_rate})", flush=True)
    except Exception as exc:
        _load_error = str(exc)
        print(f"[wolof-tts] ERREUR chargement modèle : {exc}", flush=True)


def _synthesize_sync(raw_text: str) -> tuple[bytes, float, str]:
    clean = _clean_for_wolof(raw_text)
    if not clean:
        raise ValueError("Texte vide")

    key = hashlib.md5(clean.lower().encode("utf-8")).hexdigest()
    cached = _ram_cache.get(key)
    if cached is not None:
        _ram_cache.move_to_end(key)
        return cached, 0.0, "HIT_WOLOF_RAM_0MS"

    with _lock:
        prepared = _speak_mod.prepare(clean)
        t0 = time.perf_counter()
        audio = _model.generate_audio(_voice_state, prepared).squeeze(0).float().numpy()
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        audio = np.clip(audio, -1.0, 1.0)
        buf = io.BytesIO()
        sf.write(buf, audio, _model.sample_rate, format="WAV", subtype="PCM_16")
        wav_bytes = buf.getvalue()

    _ram_cache[key] = wav_bytes
    if len(_ram_cache) > MAX_RAM_CACHE:
        _ram_cache.popitem(last=False)

    return wav_bytes, elapsed_ms, "WOLOF_POCKET_TTS_GALSENAI"


async def handle_health(request):
    if _ready:
        return web.json_response({"ok": True, "ready": True, "repo": REPO, "voice": VOICE_FILE})
    return web.json_response({"ok": False, "ready": False, "error": _load_error or "loading"}, status=503)


async def handle_tts(request):
    if not _ready:
        return web.json_response({"error": _load_error or "Modèle Wolof en cours de chargement"}, status=503)

    text = request.query.get("text", "")
    if not text and request.can_read_body:
        try:
            body = await request.json()
            text = body.get("text", "")
        except Exception:
            text = ""

    if not text or not str(text).strip():
        return web.json_response({"error": "Paramètre text requis"}, status=400)

    try:
        wav_bytes, ms, cache_hdr = await asyncio.to_thread(_synthesize_sync, text)
        print(f"[wolof-tts] {cache_hdr} {ms:.0f}ms ({len(wav_bytes)} B) -> {text[:60]!r}", flush=True)
        return web.Response(
            body=wav_bytes,
            content_type="audio/wav",
            headers={
                "X-TTS-Cache": cache_hdr,
                "Cache-Control": "public, max-age=86400",
            },
        )
    except Exception as exc:
        print(f"[wolof-tts] Erreur synthèse : {exc}", flush=True)
        return web.json_response({"error": str(exc)}, status=500)


def main():
    threading.Thread(target=_load_model, daemon=True).start()
    app = web.Application()
    app.router.add_get("/health", handle_health)
    app.router.add_get("/tts", handle_tts)
    app.router.add_post("/tts", handle_tts)
    print(f"[wolof-tts] Serveur démarré sur 0.0.0.0:{PORT}", flush=True)
    web.run_app(app, host="0.0.0.0", port=PORT, print=None)


if __name__ == "__main__":
    main()
