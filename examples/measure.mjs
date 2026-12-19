// measure.mjs - one set from Node 20+, no packages: make an upload, send the video, start the set, wait.
//
//   FITNDEX_API_KEY=fx_live_... node measure.mjs squat.mov squat
//
// Prints each rep's mean velocity. When the set asks which lift it was (lift_check), it prints the question and the
// call that answers it.
import { openAsBlob } from 'node:fs';

const API = process.env.FITNDEX_API_URL ?? 'https://api.fitndex.com', KEY = process.env.FITNDEX_API_KEY;
const [file, lift] = process.argv.slice(2);
if (!KEY || !file || !lift) throw new Error('Like this: FITNDEX_API_KEY=fx_live_... node measure.mjs squat.mov squat');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${j.error.code}: ${j.error.message}`);
  return j;
}

// 1. make an upload
const up = await call('POST', '/v1/uploads', { type: /\.mov$/i.test(file) ? 'mov' : 'mp4' });

// 2. send the video, up to five tries: a broken connection or a 5xx is tried again, and "already exists" on a
//    later try means an earlier one arrived
for (let n = 1; ; n++) {
  const r = await fetch(up.upload.url, { method: up.upload.method, headers: up.upload.headers, body: await openAsBlob(file) }).catch(() => null);
  if (r?.ok || (r && n > 1 && /already exists/i.test(await r.text()))) break;
  if ((r && r.status < 500) || n === 5) throw new Error(`The video could not be sent (${r?.status ?? 'no connection'}).`);
  await sleep(Number(process.env.FITNDEX_RETRY_MS ?? 2000) * 2 ** (n - 1));
}

// 3. start the set, then 4. read it every two seconds until it is done or failed
let set = await call('POST', '/v1/sets', { video: up.video, lift });
while (set.status === 'queued' || set.status === 'running') {
  await sleep(Number(process.env.FITNDEX_POLL_MS ?? 2000));
  set = await call('GET', `/v1/sets/${set.id}`);
}

if (set.status === 'done') set.reps.forEach((r, i) => console.log(`rep ${i + 1}: ${r.mean_m_s ?? '–'} m/s`));
else if (!set.lift_check) console.log(set.error.message);
if (set.lift_check) {
  console.log(set.lift_check.message, `(${set.lift_check.choices.join(' or ')})`);
  console.log(`Answer: POST ${API}/v1/sets/${set.id}/lift {"lift": "${set.lift_check.choices[0]}"}`);
}
