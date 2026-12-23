import * as path from 'path';
import { runTests } from '@vscode/test-electron';
async function main() {
  try {
    const extensionDevelopmentPath = path.resolve(__dirname, '..');
    const extensionTestsPath = path.resolve(__dirname, './test/suite/index.js');
    await runTests({ extensionDevelopmentPath, extensionTestsPath, launchArgs: ['/tmp/opencode/sample-ws', '--disable-gpu'] });
  } catch (err) { console.error('Failed', err); process.exit(1); }
}
main();
