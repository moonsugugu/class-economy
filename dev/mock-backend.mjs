// 로컬 시험용 가짜 저장 서버 — 운영 api.moonsunezip.com 의 문서 API 를 흉내 낸다.
// 화면 코드는 localhost 에서 열면 http://127.0.0.1:3100 을 본다(src/lib/postgres-firestore.js).
//   node dev/mock-backend.mjs            지연 없이
//   node dev/mock-backend.mjs --delay 400   운영처럼 응답을 0.4초 늦게
//   node dev/mock-backend.mjs --memory      파일에 저장하지 않음(자동 시험용)
// 동작은 2026-12-23 운영 서버에서 확인한 것과 같게 맞췄다:
//   update 는 없는 문서도 만든다 · 객체 값은 통째로 바꾸지 않고 깊게 합친다 · 점 표기는 중첩 필드
//   set(merge 없음)은 통째 교체 · 같은 requestId 는 한 번만 처리 · reads 버전이 다르면 409
//   합쳐지는 객체 안의 {__op:'delete'} 는 그 키를 지운다 · 없던 칸에 넣는 객체 안의 연산은 글자 그대로 저장된다
//   reads 로 버전을 확인한 문서에 연산이 여러 개면 저마다 처음 내용 위에 계산되어 마지막 것만 남는다
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const PORT = Number(arg('--port', 3100));
const DELAY = Number(arg('--delay', 0));
const FILE = fileURLToPath(new URL('./.mock-data.json', import.meta.url));
const MEMORY = process.argv.includes('--memory');

let docs = new Map(); // 경로 → { data, version }
if (!MEMORY) try { docs = new Map(Object.entries(JSON.parse(readFileSync(FILE, 'utf8')))); } catch { /* 처음 실행 */ }
let saveTimer = null;
const save = () => { if (MEMORY) return; clearTimeout(saveTimer); saveTimer = setTimeout(() => writeFileSync(FILE, JSON.stringify(Object.fromEntries(docs))), 300); };

const sockets = new Set(); // { socket, scope }
const done = new Map();    // requestId → 응답(같은 요청은 한 번만 처리)
const stats = { get: 0, query: 0, commit: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const record = (path) => { const d = docs.get(path); return d ? { id: path.split('/').pop(), path, data: d.data, version: d.version } : null; };

function merge(current, value, parent, key) {
  if (isPlain(value) && value.__op) {
    if (value.__op === 'delete') return void delete parent[key];
    if (value.__op === 'increment') parent[key] = (Number(current) || 0) + Number(value.value);
    if (value.__op === 'serverTimestamp') parent[key] = Date.now();
    if (value.__op === 'arrayUnion') parent[key] = [...(Array.isArray(current) ? current : []), ...value.values.filter((v) => !(current || []).includes(v))];
    if (value.__op === 'arrayRemove') parent[key] = (Array.isArray(current) ? current : []).filter((v) => !value.values.includes(v));
    return;
  }
  if (!isPlain(value) || !isPlain(current)) return void (parent[key] = value);
  for (const [k, v] of Object.entries(value)) merge(parent[key][k], v, parent[key], k);
}
function applyOperation(op, pinned) {
  if (op.type === 'delete') { docs.delete(op.path); return { type: 'document', action: 'delete', path: op.path }; }
  const old = pinned.has(op.path) ? pinned.get(op.path) : docs.get(op.path);
  const box = { data: op.type === 'set' && !op.merge ? {} : structuredClone(old?.data || {}) };
  for (const [field, value] of Object.entries(op.data || {})) {
    const parts = op.type === 'update' ? field.split('.') : [field];
    let parent = box.data;
    for (const part of parts.slice(0, -1)) { if (!isPlain(parent[part])) parent[part] = {}; parent = parent[part]; }
    merge(parent[parts.at(-1)], value, parent, parts.at(-1));
  }
  docs.set(op.path, { data: box.data, version: (old?.version || 0) + 1 });
  return { type: 'document', action: 'upsert', path: op.path, record: record(op.path) };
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
  for (const s of sockets) if (result.path === s.scope || result.path.startsWith(`${s.scope}/`)) setTimeout(() => s.socket.write(data), DELAY / 2);
};

const slow = { query: 0, socket: 0 }; // 시험용: 다음 조회 응답·다음 연결을 한 번만 늦춘다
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
  if (url.pathname === '/__test/slow') { slow.query = Number(url.searchParams.get('query')) || 0; slow.socket = Number(url.searchParams.get('socket')) || 0; return send(200, { ok: true }); }
  if (url.pathname === '/__test/reset') { docs.clear(); done.clear(); save(); return send(200, { ok: true }); }
  if (url.pathname === '/v1/documents/doc') { stats.get++; const r = record(url.searchParams.get('path')); return r ? send(200, r) : send(404, { error: 'not_found' }); }
  if (url.pathname === '/v1/documents/query') {
    stats.query++;
    const prefix = `${url.searchParams.get('collection')}/`;
    const found = [...docs.keys()].filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')).map(record); // 읽은 시점의 내용
    const wait = slow.query; slow.query = 0;
    await sleep(wait);
    return send(200, found);
  }
  if (url.pathname === '/v1/documents/commit' && req.method === 'POST') {
    stats.commit++;
    let raw = ''; for await (const chunk of req) raw += chunk;
    const { requestId, reads = [], operations = [] } = JSON.parse(raw);
    if (done.has(requestId)) return send(200, done.get(requestId));
    if (reads.some((r) => (docs.get(r.path)?.version ?? null) !== (r.version ?? null))) return send(409, { error: 'bad_request' });
    const pinned = new Map(reads.map((r) => [r.path, docs.get(r.path)]));
    const out = { results: operations.map((op) => applyOperation(op, pinned)), waitMs: 0, recommendedDelayMs: 0 };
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
