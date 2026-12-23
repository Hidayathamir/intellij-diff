import * as path from 'path';
import * as Mocha from 'mocha';
import { glob } from 'glob';
export function run(): Promise<void> {
  const mocha = new Mocha({ ui: 'tdd', timeout: 20000 });
  const testsRoot = path.resolve(__dirname, '..');
  return new Promise((c, e) => {
    glob('**/**.test.js', { cwd: testsRoot }).then((files: string[]) => {
      files.forEach((f: string) => mocha.addFile(path.resolve(testsRoot, f)));
      try { mocha.run((failures: number) => failures > 0 ? e(new Error(`${failures} failures`)) : c()); }
      catch (err) { e(err); }
    }).catch(e);
  });
}
