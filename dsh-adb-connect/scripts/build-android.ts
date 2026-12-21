import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { homedir } from 'node:os';

const env = { ...process.env };
const jbr = '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
if (process.platform === 'darwin') {
  if (!env.JAVA_HOME && existsSync(jbr)) env.JAVA_HOME = jbr;
  env.ANDROID_HOME ??=
    env.ANDROID_SDK_ROOT ?? resolve(homedir(), 'Library/Android/sdk');
}
const command =
  process.platform === 'win32'
    ? ['cmd.exe', '/c', 'gradlew.bat']
    : ['./gradlew'];
const build = Bun.spawn([...command, 'testDebugUnitTest', 'packageHelper'], {
  cwd: resolve(import.meta.dir, '../android'),
  env,
  stdout: 'inherit',
  stderr: 'inherit',
});
if (
  (await build.exited) !== 0 ||
  !existsSync(resolve(import.meta.dir, '../dist/adb-connect.apk'))
)
  throw new Error('Android helper build failed');
