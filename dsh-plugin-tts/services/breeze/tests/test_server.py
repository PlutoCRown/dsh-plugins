import asyncio
from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
import wave

from fastapi.testclient import TestClient
import numpy as np
from dsh_breeze_server.app import create_app, Profile, SpeechInput, Cancelled, load_profile


class FakeModel:
    def __init__(self):
        self.calls = []
        self.active = 0
        self.maximum = 0
        self.tokens = 3
        self.audio = np.array([0.1, -0.1] * 1200)

    def generate(self, **kwargs):
        self.active += 1
        self.maximum = max(self.maximum, self.active)
        self.calls.append(kwargs)
        try:
            time.sleep(0.01)
            yield SimpleNamespace(audio=self.audio, sample_rate=24000, token_count=self.tokens)
        finally:
            self.active -= 1


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        path = Path(self.directory.name)
        self.reference = path / 'reference.wav'
        self.reference.write_bytes(b'fixture-reference')
        self.profile = Profile(model=str(path), ref_audio=str(self.reference), ref_text='exact reference', cfg_scale=1, seed=42, max_tokens=300)
        self.model = FakeModel()
        self.loads = 0

    def app(self):
        def load(_):
            self.loads += 1
            return self.model
        return create_app(self.profile, load)

    def test_defaults_and_overrides_keep_the_profile_and_load_once(self):
        app = self.app()
        with TestClient(app) as client:
            status = client.get('/health').json()
            self.assertTrue(status['ready'])
            self.assertEqual(self.model.calls, [])
            response = client.post('/v1/audio/speech', json={'input': 'hello'})
            self.assertEqual(response.status_code, 200)
            with wave.open(io.BytesIO(response.content)) as audio:
                self.assertEqual(audio.getframerate(), 24000)
                self.assertGreater(audio.getnframes(), 0)
            call = self.model.calls[-1]
            self.assertEqual((call['cfg_scale'], call['seed'], call['max_tokens']), (1, 42, 300))
            self.assertEqual(call['ref_text'], 'exact reference')
            self.assertEqual(client.post('/v1/audio/speech', json={'input':'override', 'seed':7, 'cfg_scale':2, 'instruct':'warm'}).status_code, 200)
            self.assertEqual(self.model.calls[-1]['seed'], 7)
            self.assertEqual(self.profile.seed, 42)
            self.assertEqual(self.loads, 1)
        self.assertIsNone(app.state.engine.model)
        with self.assertRaises(RuntimeError):
            app.state.engine.executor.submit(lambda: None)

    def test_invalid_or_incomplete_audio_never_returns_success(self):
        with TestClient(self.app()) as client:
            for patch in ({'stream':True}, {'response_format':'mp3'}, {'input':' '}, {'max_tokens':0}, {'cfg_scale':'bad'}):
                response = client.post('/v1/audio/speech', json={'input':'hello', **patch})
                self.assertGreaterEqual(response.status_code, 400)
            self.assertEqual(self.model.calls, [])
            for audio, tokens in ((np.array([np.nan]), 1), (np.array([]), 1), (np.zeros(100), 1), (np.ones(100), 300)):
                self.model.audio, self.model.tokens = audio, tokens
                response = client.post('/v1/audio/speech', json={'input':'hello'})
                self.assertEqual(response.status_code, 400)
                self.assertNotIn('audio/wav', response.headers['content-type'])

    def test_concurrent_requests_serialize_and_cancelled_queue_items_do_not_generate(self):
        app = self.app()
        with TestClient(app) as client:
            with ThreadPoolExecutor(max_workers=3) as pool:
                responses = list(pool.map(lambda _:client.post('/v1/audio/speech',json={'input':'hello'}),range(3)))
            self.assertTrue(all(response.status_code==200 for response in responses))
            self.assertEqual(self.model.maximum, 1)
            cancelled = threading.Event();cancelled.set()
            with self.assertRaises(Cancelled):
                app.state.engine.render(SpeechInput(input='cancelled'), cancelled)
            self.assertEqual(len(self.model.calls), 3)

    def test_profile_paths_are_resolved_against_home(self):
        home = Path(self.directory.name)
        (home / "config.json").write_text(json.dumps({
            "model": ".", "ref_audio": "reference.wav", "ref_text": "exact reference",
        }))
        profile = load_profile(home)
        self.assertEqual(Path(profile.model), home.resolve())
        self.assertEqual(Path(profile.ref_audio), self.reference.resolve())
        self.assertEqual(profile.ref_text, "exact reference")
        profile.validate_files()

    def test_missing_assets_fail_before_model_loading(self):
        self.reference.unlink()
        with self.assertRaises(ValueError):
            self.app()
        self.assertEqual(self.loads, 0)


if __name__ == '__main__':
    unittest.main()
