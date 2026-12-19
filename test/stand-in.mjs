// stand-in.mjs - a pretend api.fitndex.com and upload link on 127.0.0.1, for the tests. Nothing leaves this machine.
// It answers in the API's own shapes (compact JSON, as the server writes it) and keeps every request it got.

import { createServer } from 'node:http';

export const KEY = 'fx_live_' + 'T'.repeat(32);
export const SET = 'set_' + 'b'.repeat(20), UPL = 'upl_' + 'a'.repeat(20);
export const REPS = [{ mean_m_s: 0.23, travel_m: 0.546, time_s: 2.369 }, { mean_m_s: 0.208, travel_m: 0.549, time_s: 2.636 }, { mean_m_s: null, travel_m: null, time_s: null }];
export const DL_REPS = [{ mean_m_s: 0.41, travel_m: 0.52, time_s: 1.27 }];
export const QUESTION = { message: 'You picked squat. The bar starts on the floor, like a deadlift. Which lift was it?', picked: 'squat', we_think: 'deadlift', choices: ['deadlift', 'squat'] };
export const TIPS = ['Film what a coach or judge would see.', 'Clip: the whole set in one unedited shot, no cuts or joined clips.'];

export async function standIn() {
  const st = { set: 'ok', puts: [], seen: [], polls: 0, answered: null, maxBytes: 209715200 };
  const srv = createServer((q, r) => {
    const parts = [];
    let broke = false;
    q.on('data', (c) => {
      parts.push(c);
      if (q.url.startsWith('/bucket/') && st.puts[0] === 'break' && !broke) { broke = true; st.puts.shift(); st.seen.push({ m: q.method, u: q.url, h: q.headers, n: -1 }); q.socket.destroy(); }
    }).on('end', () => {
      if (broke) return;
      const body = Buffer.concat(parts);
      st.seen.push({ m: q.method, u: q.url, h: q.headers, n: body.length, body: body.toString('utf8', 0, 400) });
      const out = (code, j) => { r.writeHead(code, { 'Content-Type': 'application/json', Connection: 'close' }); r.end(JSON.stringify(j)); };
      const err = (code, c, message) => out(code, { error: { code: c, message } });

      if (q.url.startsWith('/bucket/')) {                                     // the upload link: no key here
        const what = st.puts.shift() ?? 'ok';
        if (what === 'lost') return q.socket.destroy();
        const [code, text] = { ok: [200, '{"Key":"videos/x"}'], 503: [503, 'busy'], 413: [413, 'too big'], 400: [400, '{"statusCode":"403","error":"Unauthorized"}'],
          dup: [400, '{"statusCode":"409","error":"Duplicate","message":"The resource already exists"}'] }[what];
        r.writeHead(code, { Connection: 'close' }); return r.end(text);
      }
      if (q.headers.authorization !== `Bearer ${KEY}`) return err(401, 'bad_key', 'This key is not valid. Send it as "Authorization: Bearer fx_live_...".');
      const base = `http://127.0.0.1:${srv.address().port}`;
      if (q.method === 'POST' && q.url === '/v1/uploads') {
        const t = JSON.parse(body.toString() || '{}').type ?? 'mp4';
        return out(201, { video: UPL, upload: { method: 'PUT', url: `${base}/bucket/${UPL}.${t}?token=signed`, headers: { 'Content-Type': t === 'mov' ? 'video/quicktime' : 'video/mp4' } }, expires_in: 7200, max_bytes: st.maxBytes });
      }
      if (q.method === 'POST' && q.url === '/v1/sets') {
        const a = JSON.parse(body.toString());
        if (a.video !== UPL) return err(404, 'no_upload', 'There is no video with this id. Videos are deleted after 24 hours.');
        st.polls = 0; st.answered = null;
        return out(202, { id: SET, status: 'queued', lift: a.lift, plate_mm: a.plate_mm ?? null });
      }
      if (q.method === 'POST' && q.url === `/v1/sets/${SET}/lift`) {
        const a = JSON.parse(body.toString());
        if (st.answered || !st.set.startsWith('asks')) return err(409, 'not_asked', 'This set has no open question about its lift.');
        if (!QUESTION.choices.includes(a.lift)) return err(409, 'not_measured_as', 'This set was not measured as that lift. Send the video again as a new set with that lift.');
        st.answered = a.lift;
        return out(200, { id: SET, status: 'done', lift: a.lift, plate_mm: null, reps: a.lift === 'deadlift' ? DL_REPS : REPS });
      }
      if (q.method === 'GET' && q.url === `/v1/sets/${SET}`) {
        const s = { id: SET, lift: 'squat', plate_mm: null };
        if (st.set === 'stuck' || ++st.polls < 3) return out(200, { ...s, status: st.polls < 2 ? 'queued' : 'running' });
        if (st.answered) return out(200, { ...s, status: 'done', lift: st.answered, reps: st.answered === 'deadlift' ? DL_REPS : REPS });
        if (st.set === 'asks') return out(200, { ...s, status: 'failed', error: { code: 'which_lift', message: QUESTION.message }, lift_check: QUESTION });
        if (st.set === 'asks2') return out(200, { ...s, status: 'done', reps: REPS, lift_check: QUESTION });
        if (st.set === 'nobar') return out(200, { ...s, status: 'failed', error: { code: 'no_bar', group: 'view', message: 'No barbell was found in the video. Film from a front corner, at 45 degrees, with the plates in view. No credits have been consumed.' }, tips: TIPS });
        if (st.set === 'rough') return out(200, { ...s, status: 'done', reps: REPS, warning: { codes: ['too_close'], message: 'We measured this set, but the view wasn\'t clear. Treat these numbers as rough.' }, tips: TIPS });
        return out(200, { ...s, status: 'done', reps: REPS });
      }
      if (q.method === 'GET' && /^\/v1\/sets\/set_[A-Za-z0-9]{20}$/.test(q.url)) return err(404, 'no_set', 'There is no set with this id.');
      return err(404, 'not_found', 'There is nothing at this address.');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  st.url = `http://127.0.0.1:${srv.address().port}`;
  st.close = () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); });
  st.reset = (set = 'ok', puts = []) => { st.set = set; st.puts = [...puts]; st.seen.length = 0; st.polls = 0; st.answered = null; };
  st.calls = () => st.seen.filter((x) => !x.u.startsWith('/bucket/'));
  st.uploads = () => st.seen.filter((x) => x.u.startsWith('/bucket/'));
  return st;
}
