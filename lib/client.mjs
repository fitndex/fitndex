// client.mjs - the FITNDEX API from Node 20+: send a video, start the set, wait for it, answer which lift it was.
// Nothing is measured here. The key goes to api.fitndex.com only; the upload link gets the video and nothing else.

import { openAsBlob } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { extname, isAbsolute, join, resolve } from 'node:path';

export const LIFTS = ['squat', 'bench', 'deadlift'];
export const LIFT_NAME = { squat: 'Squat', bench: 'Bench press', deadlift: 'Deadlift' };

/** A problem to tell the person in these words. `code` is the API's error code, when it gave one. */
export class Said extends Error {
  constructor(message, code = null, set = null) { super(message); this.code = code; this.set = set; }
}

/** Where calls go. Only a test on this machine may point it elsewhere. */
export function apiBase(env = process.env) {
  return /^http:\/\/127\.0\.0\.1:\d+$/.test(env.FITNDEX_API_URL ?? '') ? env.FITNDEX_API_URL : 'https://api.fitndex.com';
}

const mb = (bytes) => (Math.ceil(bytes / 1024 / 1024 * 10) / 10).toString();        // rounded up: 200.01 is over 200
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function client({ key, env = process.env } = {}) {
  const base = apiBase(env);
  const pollMs = Number(env.FITNDEX_POLL_MS) || 2000;
  const waitMs = Number(env.FITNDEX_WAIT_MS) || 8 * 60_000;
  const retryMs = Number(env.FITNDEX_RETRY_MS) || 2000;          // waits 2, 4, 8 and 16 s between the five tries of an upload

  async function call(method, path, body) {
    if (!key) throw new Said('There is no API key. Run `fitndex login`, or set FITNDEX_API_KEY.', 'no_key');
    let r;
    try {
      r = await fetch(base + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(60_000),
        headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'fitndex-node', ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new Said('api.fitndex.com did not answer. Try again in a minute.', 'no_answer'); }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new Said(j?.error?.message ?? `api.fitndex.com answered with an error (${r.status}).`, j?.error?.code ?? null);
    return j;
  }

  /** The file, once: a real mp4 or mov on this computer, or a Said. Nothing leaves the computer before this passes. */
  async function videoFile(given) {
    if (typeof given !== 'string' || !given) throw new Said('Give the path of a video file on this computer.');
    if (/^[a-z]+:\/\//i.test(given)) throw new Said('The video must be a file on this computer, not a web address.');
    const p = given.startsWith('~/') ? join(homedir(), given.slice(2)) : isAbsolute(given) ? given : resolve(given);
    const type = { '.mp4': 'mp4', '.m4v': 'mp4', '.mov': 'mov' }[extname(p).toLowerCase()];
    if (!type) throw new Said('The video must be an mp4 or mov file.');
    const s = await stat(p).catch(() => null);
    if (!s?.isFile()) throw new Said(`There is no file at ${p}`);
    const f = await open(p), head = Buffer.alloc(12);
    try { await f.read(head, 0, 12, 0); } finally { await f.close(); }
    if (head.toString('latin1', 4, 8) !== 'ftyp') throw new Said('This file could not be read as an mp4 or mov video.');
    return { p, type, size: s.size };
  }

  /** PUT the file to the upload link. A broken connection or a 5xx is tried again, five tries in all; "already exists"
   *  on a later try means an earlier one arrived. */
  async function put(upload, p, size, maxBytes) {
    for (let n = 1; ; n++) {
      let r = null;
      try {
        const body = await openAsBlob(p, { type: upload.headers['Content-Type'] });
        r = await fetch(upload.url, { method: upload.method, headers: upload.headers, body, redirect: 'error', signal: AbortSignal.timeout(10 * 60_000) });
      } catch { r = null; }
      if (r?.ok) return;
      const why = r ? await r.text().catch(() => '') : '';
      if (r && n > 1 && /"statusCode"\s*:\s*"?409|already exists/i.test(why)) return;
      if (r?.status === 413 || /"statusCode"\s*:\s*"?413|maximum allowed size/i.test(why)) {
        throw new Said(`The video is too big: ${mb(size)} MB. Send up to ${mb(maxBytes)} MB.`, 'too_big');
      }
      if (r && r.status < 500) throw new Said(`The video could not be sent (${r.status}). Try again.`, 'not_sent');
      if (n === 5) throw new Said('The video could not be sent. Check your connection and try again.', 'not_sent');
      await sleep(retryMs * 2 ** (n - 1));
    }
  }

  /** Waits while the set is queued or running. tell(words) says where it is. */
  async function follow(set, tell = () => {}) {
    const end = Date.now() + waitMs;
    while (set.status === 'queued' || set.status === 'running') {
      if (Date.now() > end) throw new Said(`Set ${set.id} is still waiting its turn. See it later with: fitndex show ${set.id}`, 'still_waiting', set);
      tell(set.status === 'queued' ? 'Waiting in line' : 'Measuring');
      await sleep(pollMs);
      set = await call('GET', `/v1/sets/${set.id}`);
    }
    return set;
  }

  return {
    call, videoFile, follow,
    /** One set: upload, start, wait. Returns the set as the API gives it (done, failed, or asking which lift it was). */
    async measure({ video, lift, plate_mm }, tell = () => {}) {
      if (!LIFTS.includes(lift)) throw new Said('The lift must be squat, bench or deadlift.', 'bad_lift');
      if (plate_mm != null && (typeof plate_mm !== 'number' || !Number.isFinite(plate_mm) || plate_mm <= 0)) {
        throw new Said('plate_mm must be the height of the biggest plate on the bar, measured in millimetres. Leave it out for full-size plates.', 'bad_plate');
      }
      const { p, type, size } = await videoFile(video);
      tell('Sending the video');
      const up = await call('POST', '/v1/uploads', { type });
      if (size > up.max_bytes) throw new Said(`The video is too big: ${mb(size)} MB. Send up to ${mb(up.max_bytes)} MB.`, 'too_big');
      await put(up.upload, p, size, up.max_bytes);
      const set = await call('POST', '/v1/sets', { video: up.video, lift, ...(plate_mm == null ? {} : { plate_mm }) });
      return follow(set, tell);
    },
    /** The set as it is now. */
    show: (id) => call('GET', `/v1/sets/${encodeURIComponent(String(id))}`),
    /** The answer to a set's question about its lift. */
    answer: (id, lift) => call('POST', `/v1/sets/${encodeURIComponent(String(id))}/lift`, { lift }),
  };
}
