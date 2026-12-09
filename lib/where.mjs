// where — THE ONE PLACE A RUNTIME'S LOG LIVES. A program asks; it does not build the path itself.
// In order: the folder the program was told to use (dir), else PHAROS, else ~/.pharos/<name>.
// PHAROS_HOME is NOT this: it names the pharos library checkout.
import os from 'node:os';
import path from 'node:path';

export function where(name = 'default', dir) {
  return path.resolve(dir || process.env.PHAROS || path.join(os.homedir(), '.pharos', name));
}
