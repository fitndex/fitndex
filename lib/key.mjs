// key.mjs - where `fitndex login` keeps the API key: a file only you can read. FITNDEX_API_KEY wins when it is set.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const KEY_FORM = /^fx_(live|test)_[A-Za-z0-9]{16,64}$/;

/** ~/.config/fitndex/key (or $XDG_CONFIG_HOME/fitndex/key); %APPDATA%\fitndex\key on Windows. */
export function keyFile(env = process.env) {
  if (process.platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'fitndex', 'key');
  return join(env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config'), 'fitndex', 'key');
}

/** The key to use: FITNDEX_API_KEY, else the saved one, else ''. */
export function readKey(env = process.env) {
  if (env.FITNDEX_API_KEY) return env.FITNDEX_API_KEY.trim();
  try { return readFileSync(keyFile(env), 'utf8').trim(); } catch { return ''; }
}

/** Saves the key: the folder for you alone (700), the file for you alone (600), swapped in whole. */
export function saveKey(key, env = process.env) {
  const f = keyFile(env), dir = join(f, '..');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch {}
  writeFileSync(f + '.new', key + '\n', { mode: 0o600 });
  renameSync(f + '.new', f);
  try { chmodSync(f, 0o600); } catch {}
  return f;
}

export function forgetKey(env = process.env) {
  const f = keyFile(env);
  if (!existsSync(f)) return false;
  rmSync(f);
  return true;
}
