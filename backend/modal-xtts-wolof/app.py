"""
Zahara Wolof Dakarois — Serverless GPU TTS on Modal.com
Model : muhamadul/xtts-v2-wolof (Coqui XTTS-v2 fine-tuned on Wolof)
Voice : Authentic Dakarois female speaker (reference_dakaroise.wav)
Output: 32 kbps mono MP3 (~25-45 KB, ideal for mobile data in Senegal)
Cost  : Scales to 0 when idle ($30/mo free Modal credit covers thousands of replies)
"""

import io
import os
import subprocess
import tempfile
from pathlib import Path

import modal

APP_NAME = "zahara-xtts-wolof"
MODEL_REPO = "muhamadul/xtts-v2-wolof"
MODELS_VOL_NAME = "zahara-xtts-wolof-models"
MODELS_MOUNT = "/models"
LOCAL_REF_AUDIO = Path(__file__).parent / "reference_dakaroise.wav.mp4"

app = modal.App(APP_NAME)
models_vol = modal.Volume.from_name(MODELS_VOL_NAME, create_if_missing=True)

image = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "libsndfile1", "git")
    .pip_install(
        "coqui-tts",
        "huggingface_hub",
        "soundfile",
        "fastapi[standard]",
    )
    .add_local_file(str(LOCAL_REF_AUDIO), "/app/reference_dakaroise.raw", copy=True)
    .run_commands(
        "ffmpeg -y -i /app/reference_dakaroise.raw -ac 1 -ar 24000 "
        "-af highpass=f=80,loudnorm /app/reference_dakaroise.wav "
        "&& rm -f /app/reference_dakaroise.raw"
    )
)


@app.cls(
    image=image,
    gpu="T4",
    volumes={MODELS_MOUNT: models_vol},
    secrets=[modal.Secret.from_name("zahara-tts-secret")],
    scaledown_window=120,
    timeout=180,
)
class ZaharaWolofTTS:
    @modal.enter()
    def load_model(self):
        import torch
        from huggingface_hub import snapshot_download
        from TTS.tts.configs.xtts_config import XttsConfig
        from TTS.tts.models.xtts import Xtts

        xtts_dir = Path(MODELS_MOUNT) / "muhamadul_xtts_v2_wolof"
        if not (xtts_dir / "config.json").exists():
            hf_token = os.environ.get("HF_TOKEN") or None
            snapshot_download(
                repo_id=MODEL_REPO,
                local_dir=str(xtts_dir),
                token=hf_token,
            )
            models_vol.commit()

        config = XttsConfig()
        config.load_json(str(xtts_dir / "config.json"))
        self.xtts = Xtts.init_from_config(config)
        self.xtts.load_checkpoint(config, checkpoint_dir=str(xtts_dir), eval=True)
        if torch.cuda.is_available():
            self.xtts.cuda()

        # Pre-compute Dakarois speaker conditioning latents once at container startup
        self.gpt_cond_latent, self.speaker_embedding = self.xtts.get_conditioning_latents(
            audio_path=["/app/reference_dakaroise.wav"]
        )
        print("[zahara-modal] XTTS-v2 Wolof Dakarois ready on GPU")

    def _synthesize_mp3(self, text: str) -> bytes:
        import soundfile as sf

        clean = " ".join((text or "").strip().split())
        if not clean:
            raise ValueError("Empty text")
        if len(clean) > 650:
            clean = clean[:650]

        out = self.xtts.inference(
            text=clean,
            language="fr",
            gpt_cond_latent=self.gpt_cond_latent,
            speaker_embedding=self.speaker_embedding,
            temperature=0.65,
            repetition_penalty=2.5,
        )

        wav_io = io.BytesIO()
        sf.write(wav_io, out["wav"], 24000, format="WAV")
        wav_bytes = wav_io.getvalue()

        with tempfile.TemporaryDirectory() as tmp:
            in_wav = os.path.join(tmp, "in.wav")
            out_mp3 = os.path.join(tmp, "out.mp3")
            with open(in_wav, "wb") as f:
                f.write(wav_bytes)
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-i",
                    in_wav,
                    "-ac",
                    "1",
                    "-ar",
                    "22050",
                    "-b:a",
                    "32k",
                    "-f",
                    "mp3",
                    out_mp3,
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            with open(out_mp3, "rb") as f:
                return f.read()

    @modal.fastapi_endpoint(method="POST", docs=False)
    def tts(self, payload: dict):
        from fastapi import HTTPException, Response

        expected = os.environ.get("ZAHARA_MODAL_TOKEN", "").strip()
        if expected:
            provided = str(payload.get("token") or "").strip()
            if provided != expected:
                raise HTTPException(status_code=401, detail="Unauthorized")

        text = str(payload.get("text") or "").strip()
        if not text:
            raise HTTPException(status_code=400, detail="Missing text")

        mp3_bytes = self._synthesize_mp3(text)
        return Response(
            content=mp3_bytes,
            media_type="audio/mpeg",
            headers={
                "X-TTS-Engine": "ZAHARA_XTTS_V2_DAKAR_GPU",
                "Cache-Control": "public, max-age=604800",
            },
        )
