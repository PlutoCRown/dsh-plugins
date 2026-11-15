// @ts-nocheck Upstream JavaScript port. New modules in this package stay strictly checked.
// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts

// ---------------------------------------------------------------------------
// TTS provider abstraction (M1, foundation).
// Each provider implements synthesizeShort(text, voice, prosody, custom) -> absPath
// (a single audio file). The /speak handler dispatches the "short, single-URL"
// path through the registry. Long RVC reads keep their dedicated chunked job path
// (provider-'rvc'); future providers (e.g. a local Piper backend) just register.
// ---------------------------------------------------------------------------
export const providers = Object.create(null);

export function registerProvider(name, impl) {
  providers[name] = impl;
}

export function getProvider(name) {
  return providers[name] || providers['edge-tts'];
}
