// mcp.mjs - `fitndex mcp`: FITNDEX for Claude Code, a local MCP server over stdin and stdout (one JSON message a line).
//
//   claude mcp add fitndex -- npx -y fitndex mcp
//
// Two tools: measure_bar_speed(video, lift, plate_mm?) gives each rep's velocity, travel and time; choose_lift(set, lift)
// answers a set's question when the video looks like another lift than the one picked. The key is the one from
// `fitndex login` (or FITNDEX_API_KEY), read when a tool is called.

import { createInterface } from 'node:readline';
import { client, LIFTS, Said } from './client.mjs';
import { readKey } from './key.mjs';
import { plateWords } from './format.mjs';

const MEASURE = {
  name: 'measure_bar_speed',
  title: 'Measure bar velocity',
  description: 'Measures the bar velocity of every rep in a video of a barbell squat, bench press or deadlift. '
    + 'Give one set per video: mp4 or mov, one unedited clip, up to 60 seconds and 200 MB, filmed with the plates in view. '
    + 'Returns, for each rep, the mean velocity of the lift in m/s, the bar travel in metres and the time in seconds. '
    + 'The video is sent to FITNDEX, measured there and deleted after 24 hours. The processing time is about 15 to 60 seconds, longer when there is a line. '
    + 'THE PLATES: the bar needs at least one full-size plate on each side, standing straight. With bumper plates that is usually 95 lb or more. '
    + '10 lb bumpers count too (65 lb on the bar), but they tend to sit loose and lean, so heavier plates work better. '
    + 'Full-size plates are the default: leave plate_mm out. If the biggest plate on the bar is not full size, ask the user to measure its height and send it as plate_mm, in millimetres: never guess it. '
    + 'When the video looks like another lift than the one picked, the answer says so and asks which lift it was: ask the user, then call choose_lift with their answer.',
  inputSchema: {
    type: 'object', additionalProperties: false, required: ['video', 'lift'],
    properties: {
      video: { type: 'string', description: 'Path to the video file on this computer.' },
      lift: { type: 'string', enum: LIFTS },
      plate_mm: { type: 'number', exclusiveMinimum: 0, description: 'Only when the biggest plate on the bar is not full size: its height, measured, in millimetres. Leave it out for full-size plates, the default.' },
    },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
};

const CHOOSE = {
  name: 'choose_lift',
  title: 'Say which lift it was',
  description: 'The answer to a set\'s question about its lift: FITNDEX measured the video as the lift picked and as the lift it looks like, '
    + 'and asks which it was. set is the set id from measure_bar_speed; lift is the lift the user says it was. That lift\'s velocity comes at once, '
    + 'and the set is charged at most once. Only with the user\'s own answer.',
  inputSchema: { type: 'object', additionalProperties: false, required: ['set', 'lift'], properties: { set: { type: 'string', pattern: '^set_[A-Za-z0-9]{20}$' }, lift: { type: 'string', enum: LIFTS } } },
  annotations: { readOnlyHint: false, idempotentHint: false, openWorldHint: true },
};

const n = (x, unit) => (typeof x === 'number' ? `${x.toFixed(3)} ${unit}` : 'not measured');

/** What Claude reads: the set, each rep, a rough view's warning, and the question if the set asks one. */
export function words(s) {
  const ask = s.lift_check ? [`${s.lift_check.message} (choices: ${s.lift_check.choices.join(', ')}; set ${s.id})`] : [];
  if (s.status !== 'done') return ask.length ? ask.join('\n') : [s.error?.message ?? 'The set could not be measured.', ...(s.tips ?? [])].join(' ');
  const k = s.reps.length;
  return [`${s.lift}, ${k} rep${k === 1 ? '' : 's'}, ${plateWords(s.plate_mm)} (${s.id})`,
    ...s.reps.map((r, i) => `Rep ${i + 1}: velocity ${n(r.mean_m_s, 'm/s')}, travel ${n(r.travel_m, 'm')}, time ${n(r.time_s, 's')}`),
    ...(s.warning ? [[s.warning.message, ...(s.tips ?? [])].join(' ')] : []), ...ask].join('\n');
}

export function serve({ input = process.stdin, output = process.stdout, env = process.env, version = '0.0.0' } = {}) {
  const send = (m) => output.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  const fail = (id, e) => send({ id, result: { isError: true, content: [{ type: 'text', text: e instanceof Said ? e.message : 'FITNDEX hit a problem. Try again.' }] } });
  let open = 0, closed = false;
  const done = () => { if (closed && open === 0) input === process.stdin && process.exit(0); };

  async function on(m) {
    const { id, method, params } = m;
    if (id === undefined || method === undefined) return;          // notifications need no answer
    if (method === 'initialize') {
      return send({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fitndex', title: 'FITNDEX', version } } });
    }
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools: [MEASURE, CHOOSE] } });
    if (method === 'tools/call' && (params?.name === MEASURE.name || params?.name === CHOOSE.name)) {
      const api = client({ key: readKey(env), env }), a = params.arguments ?? {};
      const token = params._meta?.progressToken; let step = 0;
      const tell = (message) => { if (token !== undefined) send({ method: 'notifications/progress', params: { progressToken: token, progress: ++step, message } }); };
      try {
        const s = params.name === MEASURE.name ? await api.measure(a, tell) : await api.answer(a.set, a.lift);
        const refused = s.status !== 'done' && !s.lift_check;
        return send({ id, result: { ...(refused ? { isError: true } : {}), content: [{ type: 'text', text: words(s) }] } });
      } catch (e) { return fail(id, e); }
    }
    send({ id, error: { code: -32601, message: `${method} is not supported` } });
  }

  createInterface({ input }).on('line', (line) => {
    let m; try { m = JSON.parse(line); } catch { return; }
    open++; on(m).finally(() => { open--; done(); });
  }).on('close', () => { closed = true; done(); });
}
