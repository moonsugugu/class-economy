// 로컬 시험용 가짜 저장 서버 — 운영 api.moonsunezip.com 의 문서 API 를 흉내 낸다.
// 화면 코드는 localhost 에서 열면 http://127.0.0.1:3100 을 본다(src/lib/postgres-firestore.js).
//   node dev/mock-backend.mjs            지연 없이
//   node dev/mock-backend.mjs --delay 400   운영처럼 응답을 0.4초 늦게
//   node dev/mock-backend.mjs --memory      파일에 저장하지 않음(자동 시험용)
//   node dev/mock-backend.mjs --old         조회 조건(match·sort·limit)을 모르는 옛 서버처럼
// 저장 계산(합치기·버전 확인)은 src/demo/docstore.js 에 있다 — 첫 화면 「미리보기」도 같은 것을 쓴다.
// 여기서 더하는 것: 같은 requestId 는 한 번만 처리 · 바뀐 문서를 WebSocket 으로 알림
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStore } from '../src/demo/docstore.js';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const PORT = Number(arg('--port', 3100));
const DELAY = Number(arg('--delay', 0));
const FILE = fileURLToPath(new URL('./.mock-data.json', import.meta.url));
const MEMORY = process.argv.includes('--memory');
const OLD = process.argv.includes('--old');

let docs = new Map(); // 경로 → { data, version }
if (!MEMORY) try { docs = new Map(Object.entries(JSON.parse(readFileSync(FILE, 'utf8')))); } catch { /* 처음 실행 */ }
let saveTimer = null;
const save = () => { if (MEMORY) return; clearTimeout(saveTimer); saveTimer = setTimeout(() => writeFileSync(FILE, JSON.stringify(Object.fromEntries(docs))), 300); };

const sockets = new Set(); // { socket, scope }
const done = new Map();    // requestId → 응답(같은 요청은 한 번만 처리)
const stats = { get: 0, query: 0, commit: 0, sent: 0 }; // sent: 조회로 내보낸 문서 수
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const store = createStore(docs);
// 시험용: query·socket 은 다음 조회 응답·다음 연결을 한 번만, notify 는 다시 부를 때까지 모든 알림을 늦춘다. nolimit 은 match 만 아는 서버처럼
const slow = { query: 0, socket: 0, notify: 0, nolimit: 0 };

/** 조회 조건: match={"칸":값} 이 모두 같은 문서만 · sort=칸(-칸은 큰 것부터) · limit=개수 */
function pick(list, params) {
  if (OLD) return list;
  const match = Object.entries(JSON.parse(params.get('match') || '{}')), sort = params.get('sort'), max = Number(params.get('limit'));
  let out = list.filter((r) => match.every(([k, v]) => r.data[k] === v));
  if (slow.nolimit) return out;
  // 칸이 빈 문서는 작은 것부터일 때 맨 뒤, 큰 것부터일 때 맨 앞(PostgreSQL 기본값, 어댑터와 같다)
  const order = (a, b) => (a === b ? 0 : a == null ? 1 : b == null ? -1 : a < b ? -1 : 1);
  if (sort) { const key = sort.replace(/^-/, ''), way = sort[0] === '-' ? -1 : 1; out = [...out].sort((a, b) => order(a.data[key], b.data[key]) * way); }
  return max ? out.slice(0, max) : out;
}

function frame(text) {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x81, payload.length])
    : payload.length < 65536 ? Buffer.from([0x81, 126, payload.length >> 8, payload.length & 255])
    : Buffer.concat([Buffer.from([0x81, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(payload.length)); return b; })()]);
  return Buffer.concat([head, payload]);
}
const broadcast = (result) => {
  const data = frame(JSON.stringify(result));
  for (const s of sockets) if (result.path === s.scope || result.path.startsWith(`${s.scope}/`)) setTimeout(() => s.socket.write(data), DELAY / 2 + slow.notify);
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = async (status, body) => {
    await sleep(DELAY);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type,Authorization', 'Cache-Control': 'no-store' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };
  if (req.method === 'OPTIONS') return send(204);
  if (url.pathname === '/health') return send(200, { ok: true, mock: true, stats, sockets: [...sockets].map((s) => s.scope), docs: docs.size });
  if (url.pathname === '/__test/drop-sockets') { for (const s of sockets) s.socket.destroy(); return send(200, { ok: true }); }
  if (url.pathname === '/__test/slow') { for (const k of Object.keys(slow)) slow[k] = Number(url.searchParams.get(k)) || 0; return send(200, { ok: true }); }
  if (url.pathname === '/__test/reset') { docs.clear(); done.clear(); save(); return send(200, { ok: true }); }
  if (url.pathname === '/v1/documents/doc') { stats.get++; const r = store.record(url.searchParams.get('path')); return r ? send(200, r) : send(404, { error: 'not_found' }); }
  if (url.pathname === '/v1/documents/query') {
    stats.query++;
    const found = pick(store.list(url.searchParams.get('collection')), url.searchParams); // 읽은 시점의 내용
    stats.sent += found.length;
    const wait = slow.query; slow.query = 0;
    await sleep(wait);
    return send(200, found);
  }
  if (url.pathname === '/v1/documents/commit' && req.method === 'POST') {
    stats.commit++;
    let raw = ''; for await (const chunk of req) raw += chunk;
    const { requestId, reads = [], operations = [] } = JSON.parse(raw);
    if (done.has(requestId)) return send(200, done.get(requestId));
    const results = store.commit(reads, operations);
    if (!results) return send(409, { error: 'bad_request' });
    const out = { results, waitMs: 0, recommendedDelayMs: 0 };
    done.set(requestId, out);
    save();
    out.results.forEach(broadcast);
    return send(200, out);
  }
  send(404, { error: 'not_found' });
});
server.on('upgrade', (req, socket) => {
  const wait = slow.socket; slow.socket = 0;
  setTimeout(() => {
  const url = new URL(req.url, 'http://x');
  const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const entry = { socket, scope: url.searchParams.get('scope') };
  sockets.add(entry);
  socket.write(frame(JSON.stringify({ type: 'connected', scope: entry.scope })));
  socket.on('data', (buf) => { if ((buf[0] & 0x0f) === 8) { socket.write(Buffer.from([0x88, 0])); socket.end(); } });
  socket.on('close', () => sockets.delete(entry));
  socket.on('error', () => sockets.delete(entry));
  }, wait);
});
server.listen(PORT, '127.0.0.1', () => console.log(`가짜 저장 서버 http://127.0.0.1:${PORT} (지연 ${DELAY}ms, 문서 ${docs.size}개)`));
