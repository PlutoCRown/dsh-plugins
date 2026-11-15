"""Breeze-only HTTP adapter around MLX Audio's native generation API."""
from __future__ import annotations

import argparse
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
import hashlib
import io
import json
import os
from pathlib import Path
import threading
from typing import Callable
import wave

from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, FiniteFloat


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    model: str
    ref_audio: str = ""
    ref_text: str = ""
    instruct: str = ""
    cfg_scale: FiniteFloat = 1
    seed: int = 42
    max_tokens: int = Field(default=300, gt=0)

    def validate_files(self) -> None:
        if not Path(self.model).expanduser().is_dir():
            raise ValueError("Breeze model directory does not exist")
        if self.ref_audio and not Path(self.ref_audio).expanduser().is_file():
            raise ValueError("Breeze reference audio does not exist")
        if bool(self.ref_audio) != bool(self.ref_text.strip()):
            raise ValueError("Reference audio and its transcript must be configured together")


class SpeechInput(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    input: str = Field(min_length=1, max_length=20_000)
    response_format: str = "wav"
    stream: bool = False
    ref_audio: str | None = None
    ref_text: str | None = None
    instruct: str | None = None
    cfg_scale: FiniteFloat | None = None
    seed: int | None = None
    max_tokens: int | None = Field(default=None, gt=0)


class Cancelled(Exception):
    pass


class Engine:
    """Load and generate on one worker thread; concurrent requests never share inference."""
    def __init__(self, profile: Profile, loader: Callable | None = None):
        self.profile = profile
        self.loader = loader
        self.native = loader is None
        self.model = None
        self.busy = False
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="breeze")
        identity = profile.model_dump()
        model_path = Path(profile.model).expanduser()
        identity["model_files"] = [(str(path.relative_to(model_path)), path.stat().st_size, path.stat().st_mtime_ns)
                                   for path in sorted(model_path.rglob("*.safetensors"))]
        if profile.ref_audio:
            identity["reference_sha256"] = hashlib.sha256(Path(profile.ref_audio).expanduser().read_bytes()).hexdigest()
        self.profile_id = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()

    def load(self) -> None:
        if self.loader is None:
            from mlx_audio.tts import load
            self.loader = load
        self.model = self.loader(str(Path(self.profile.model).expanduser()))

    def render(self, payload: SpeechInput, cancelled: threading.Event) -> bytes:
        if cancelled.is_set():
            raise Cancelled()
        values = self.profile.model_dump()
        values.update(payload.model_dump(exclude_none=True, exclude={"input", "stream", "response_format"}))
        reference = values["ref_audio"]
        if bool(reference) != bool(values["ref_text"].strip()):
            raise ValueError("Reference audio and its transcript must be supplied together")
        if reference and not Path(reference).expanduser().is_file():
            raise ValueError("Reference audio does not exist on the Breeze server")
        import numpy as np
        self.busy = True
        try:
            chunks, sample_rate = [], None
            for result in self.model.generate(
                text=payload.input.strip(),
                ref_audio=str(Path(reference).expanduser()) if reference else None,
                ref_text=values["ref_text"] or None,
                instruct=values["instruct"] or None,
                cfg_scale=values["cfg_scale"], seed=values["seed"],
                max_tokens=values["max_tokens"], stream=False,
            ):
                if cancelled.is_set():
                    raise Cancelled()
                if result.token_count >= values["max_tokens"]:
                    raise ValueError("Breeze reached the generation limit; incomplete audio was discarded")
                audio = np.asarray(result.audio).reshape(-1)
                if not np.isfinite(audio).all():
                    raise ValueError("Breeze produced invalid audio samples")
                if sample_rate is not None and sample_rate != result.sample_rate:
                    raise ValueError("Breeze changed sample rate within a response")
                sample_rate = result.sample_rate
                chunks.append(audio)
            if not chunks or not any(len(chunk) for chunk in chunks):
                raise ValueError("Breeze returned no audio")
            audio = np.concatenate(chunks)
            if not np.any(audio):
                raise ValueError("Breeze returned silent audio")
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(sample_rate)
                wav.writeframes((np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes())
            return output.getvalue()
        finally:
            self.busy = False
            # Tests inject a fake model and never import a real MLX runtime.
            if self.native:
                import mlx.core as mx
                mx.clear_cache()

    async def close(self) -> None:
        await asyncio.to_thread(self.executor.shutdown, wait=True, cancel_futures=True)
        self.model = None


def create_app(profile: Profile, loader: Callable | None = None) -> FastAPI:
    profile.validate_files()
    engine = Engine(profile, loader)

    @asynccontextmanager
    async def lifespan(app):
        try:
            await asyncio.get_running_loop().run_in_executor(engine.executor, engine.load)
            yield
        finally:
            await engine.close()

    app = FastAPI(title="DSH Breeze TTS", lifespan=lifespan)
    app.state.engine = engine

    @app.get("/health")
    async def health():
        return {"ready": engine.model is not None, "busy": engine.busy, "engine": "breeze-mlx",
                "model": Path(profile.model).name, "profile_id": engine.profile_id,
                "defaults": {"has_reference": bool(profile.ref_audio), "cfg_scale": profile.cfg_scale,
                             "seed": profile.seed, "max_tokens": profile.max_tokens}}

    @app.post("/v1/audio/speech")
    async def speech(payload: SpeechInput, request: Request):
        if not payload.input.strip():
            raise HTTPException(400, "Speech input is empty")
        if payload.response_format != "wav" or payload.stream:
            raise HTTPException(400, "This endpoint returns one complete WAV; use stream=false and response_format=wav")
        cancelled = threading.Event()
        future = asyncio.get_running_loop().run_in_executor(engine.executor, engine.render, payload, cancelled)
        try:
            while not future.done():
                if await request.is_disconnected():
                    cancelled.set()
                    # Consume eventual worker exceptions after a disconnected response.
                    future.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)
                    return Response(status_code=499)
                await asyncio.wait([future], timeout=0.1)
            return Response(await future, media_type="audio/wav", headers={"Cache-Control": "no-store"})
        except ValueError as error:
            raise HTTPException(400, str(error)) from error
        except Cancelled:
            return Response(status_code=499)
        except asyncio.CancelledError:
            cancelled.set()
            raise
        except Exception as error:
            raise HTTPException(500, "Breeze inference failed; inspect the local service log") from error
        finally:
            if not future.done():
                cancelled.set()

    return app


def load_profile(home: Path) -> Profile:
    home = home.expanduser().resolve()
    values = json.loads((home / "config.json").read_text())
    for key in ("model", "ref_audio"):
        if values.get(key):
            path = Path(values[key]).expanduser()
            values[key] = str((home / path).resolve())
    return Profile.model_validate(values)


def main() -> None:
    parser = argparse.ArgumentParser(description="Standalone Breeze TTS HTTP service")
    parser.add_argument("--home", type=Path, default=Path(os.environ.get("BREEZE_HOME", ".")).expanduser())
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=7891)
    args = parser.parse_args()
    args.home = args.home.expanduser().resolve()
    os.environ.setdefault("HF_HOME", str(args.home / "cache"))
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
    profile = load_profile(args.home)
    import uvicorn
    uvicorn.run(create_app(profile), host=args.host, port=args.port, access_log=False)


if __name__ == "__main__":
    main()
