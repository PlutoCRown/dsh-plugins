// Forked from @memef1f1y/dsh-plugin-tts 0.7.2
// https://github.com/1624318455/dsh-plugin-tts
import './cloud.js';
import './cosy.js';
import './edge.js';
import './gsv.js';
import './index-tts.js';
import './piper.js';
import './rvc.js';

export { apply } from './routes.js';

export const name = 'plutocrown-tts';
export const inject = ['webServer'];
