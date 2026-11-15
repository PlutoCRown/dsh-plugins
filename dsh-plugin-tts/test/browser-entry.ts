// Bundle the actual client modules into an isolated browser-free test realm.
export { shared } from '../src/client/state.js';
export { speakText, stopSpeaking, togglePause, cycleSpeed, downloadText } from '../src/client/audio.js';
export { syncArchivedSessions } from '../src/client/archive.js';
export { bind } from '../src/client/runtime.js';
export { mount } from '../src/client/playback.js';
