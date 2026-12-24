/* 홈서버 PostgreSQL 문서 API 를 Firestore 처럼 쓰는 어댑터.
 *
 * 서버는 저장할 때마다 바뀐 문서를 통째로 알려 준다(commit 응답과 WebSocket 둘 다).
 * 그래서 화면은 다시 조회하지 않고 그 문서로 캐시만 고친다.
 *  - WebSocket 은 학급(scope)마다 하나만 열어 모든 구독이 함께 쓴다.
 *  - 연결이 살아 있는 동안 캐시는 서버와 같으므로 getDoc·tx.get 은 캐시에서 바로 답한다.
 *    (틀렸다면 commit 이 409 로 거절되고, 그때는 서버에서 다시 읽어 재시도한다.)
 *  - 연결이 끊기면 캐시를 버리고, 다시 붙으면 구독 중인 것을 새로 받는다.
 *
 * 첫 화면의 「미리보기」(주소 /preview/…)에서는 서버 대신 브라우저 안 가짜 저장소로 간다(src/lib/demo.js).
 */
import { DEMO } from './demo.js';

const HTTP_BASE = location.hostname === 'localhost' || location.hostname === '127.0.0.1'
  ? 'http://127.0.0.1:3100' : 'https://api.moonsunezip.com';
const WS_BASE = HTTP_BASE.replace(/^http/, 'ws');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
// 옛 태블릿 브라우저에는 crypto.randomUUID 가 없다.
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''));

const clean = (parts) => parts.flatMap((x) => x?.path ? [x.path] : [x]).filter(Boolean).join('/').replace(/^\/+|\/+$/g, '');
const refPath = (args) => args[0]?.path ? clean(args) : clean(args.slice(1));
const lastPart = (path) => path.slice(path.lastIndexOf('/') + 1);
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const autoId = () => uuid().replace(/-/g, '').slice(0, 20);
const getField = (obj, field) => field.split('.').reduce((v, k) => v?.[k], obj);
/** 실시간 범위 = 경로 앞 두 마디(classes/학급). 한 마디짜리(classes)는 범위가 없다 —
 *  그 범위로 구독하면 서버가 전국 모든 학급의 변경을 보내기 때문에 쓰지 않는다. */
const scopeOf = (path) => { const p = path.split('/'); return p.length >= 2 ? `${p[0]}/${p[1]}` : null; };
const inScope = (path, scope) => path === scope || path.startsWith(`${scope}/`);

export const getFirestore = () => ({ type: 'postgres-firestore' });
export const collection = (...args) => { const path = refPath(args); return { type: 'collection', path, id: lastPart(path) }; };
export const doc = (...args) => {
  const base = refPath(args);
  const path = args.length === 1 && args[0]?.type === 'collection' ? `${base}/${autoId()}` : base;
  return { type: 'doc', path, id: lastPart(path) };
};
export const where = (field, op, value) => ({ kind: 'where', field, op, value });
export const orderBy = (field, direction = 'asc') => ({ kind: 'orderBy', field, direction });
export const limit = (value) => ({ kind: 'limit', value });
export const query = (ref, ...constraints) => ({ type: 'query', path: ref.path, constraints });

class DocSnapshot {
  constructor(ref, record) { this.ref = ref; this.id = ref.id; this._record = record || null; this.version = record ? record.version : null; }
  exists() { return !!this._record; }
  // 캐시를 여러 화면이 함께 보므로 늘 사본을 준다(받은 쪽이 고쳐도 캐시는 그대로).
  data() { return this._record ? clone(this._record.data) : undefined; }
}
class QuerySnapshot {
  constructor(docs) { this.docs = docs; this.size = docs.length; this.empty = !docs.length; }
  forEach(fn) { this.docs.forEach(fn); }
}

function matches(value, op, expected) {
  if (op === '==') return value === expected;
  if (op === '!=') return value !== expected;
  if (op === '<') return value < expected;
  if (op === '<=') return value <= expected;
  if (op === '>') return value > expected;
  if (op === '>=') return value >= expected;
  if (op === 'in') return expected.includes(value);
  if (op === 'array-contains') return Array.isArray(value) && value.includes(expected);
  return false;
}
function querySnapshot(records, constraints = []) {
  let list = records.slice();
  for (const c of constraints) {
    if (c.kind === 'where') list = list.filter((r) => matches(getField(r.data, c.field), c.op, c.value));
    if (c.kind === 'orderBy') list.sort((a, b) => {
      const av = getField(a.data, c.field), bv = getField(b.data, c.field);
      return (av === bv ? 0 : av == null ? 1 : bv == null ? -1 : av < bv ? -1 : 1) * (c.direction === 'desc' ? -1 : 1);
    });
    if (c.kind === 'limit') list = list.slice(0, c.value);
  }
  return new QuerySnapshot(list.map((r) => new DocSnapshot({ type: 'doc', path: r.path, id: r.id }, r)));
}

/* ---------------------------------------------------------------- 서버 요청 */
/** 서버가 바쁘거나(429·503) 통신이 끊기면 같은 본문으로 1·2·4초 뒤 다시 보낸다.
 *  쓰기는 본문의 requestId 가 같아 서버가 한 번만 처리한다. */
async function request(path, options) {
  if (DEMO) return (await import('../demo/backend.js')).demoRequest(path, options); // 미리보기: 서버로 보내지 않는다
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let retryAfter = 0;
    try {
      const response = await fetch(`${HTTP_BASE}${path}`, { ...options, signal: controller.signal });
      // 본문을 받다 끊기면 여기서 오류가 나고, 아래 catch 가 같은 본문으로 다시 보낸다(빈 문서로 저장하지 않는다)
      if (response.ok) return response.status === 204 ? null : await response.json();
      const busy = response.status === 429 || response.status === 503;
      if (!busy || attempt >= 3) {
        const data = await response.json().catch(() => ({}));
        const message = busy ? '사용자가 많아 순서대로 처리 중입니다. 잠시 후 다시 시도해 주세요.' : (data?.error || `HTTP ${response.status}`);
        throw Object.assign(new Error(message), { status: response.status });
      }
      retryAfter = Number(response.headers.get('Retry-After')) * 1000 || 0;
    } catch (e) {
      if (e.status || attempt >= 3) throw e.status ? e : new Error('서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.');
    } finally { clearTimeout(timeout); }
    await sleep(Math.min(5000, Math.max(retryAfter, 1000 * 2 ** attempt)) + Math.random() * 300);
  }
}
const fetchDoc = (path) => request(`/v1/documents/doc?path=${encodeURIComponent(path)}`)
  .catch((e) => { if (e.status === 404) return null; throw e; });
const fetchCollection = (path, constraints) => request(`/v1/documents/query?collection=${encodeURIComponent(path)}${narrow(constraints)}`);

/** 서버가 대신 골라 줄 조건을 주소에 붙인다: match(같은 값) · sort(-는 큰 것부터) · limit(개수).
 *  이 조건을 모르는 서버는 무시하고 전부 보낸다. 어느 쪽이든 querySnapshot 이 한 번 더 거르므로 화면 결과는 같다.
 *  주소는 접속 기록에 남을 수 있어 학생 이름 같은 값은 붙이지 않는다. */
const SENDABLE = new Set(['studentId', 'status', 'code', 'teacherUid']);
function narrow(constraints = []) {
  const wheres = constraints.filter((c) => c.kind === 'where');
  // 못 보내는 조건이 하나라도 섞이면 아무것도 붙이지 않는다(일부만 거르면 무엇을 다 받았는지 알 수 없다)
  if (wheres.some((c) => c.op !== '==' || !SENDABLE.has(c.field) || typeof c.value !== 'string')) return '';
  const orders = constraints.filter((c) => c.kind === 'orderBy');
  const max = constraints.find((c) => c.kind === 'limit');
  let out = '';
  if (wheres.length) out += `&match=${encodeURIComponent(JSON.stringify(Object.fromEntries(wheres.map((c) => [c.field, c.value]))))}`;
  if (max && orders.length === 1) out += `&sort=${orders[0].direction === 'desc' ? '-' : ''}${orders[0].field}&limit=${max.value}`;
  return out;
}

/* ------------------------------------------------------------------- 캐시 */
const cache = new Map();     // 경로 → 문서 기록, 없는 문서로 확인된 것은 null
const children = new Map();  // 컬렉션 경로 → 캐시에 있는 문서 경로들
const complete = new Set();  // 다 받아 둔 컬렉션 경로, 또는 경로+조건(이후로는 알림만으로 최신)
const stamp = new Map();     // 경로 → 마지막으로 바뀐 순번
let tick = 0;
const sockets = new Map();   // 범위 → { ws, open, session, refs, retry, timer, idle }
let sessionSeq = 0;          // 연결이 붙을 때마다 새 번호
const targets = new Map();   // 구독 대상 키 → 대상
const dirty = new Set();
let flushTimer = null;

const isOpen = (scope) => !!scope && sockets.get(scope)?.open === true;
/** 지금 붙어 있는 연결의 번호(안 붙어 있으면 0). 조회를 보낼 때와 받을 때 번호가 같아야
 *  그 사이 변경을 알림으로 빠짐없이 받은 것이므로, 그때만 조회 결과를 '최신'으로 캐시에 넣는다. */
const sessionOf = (scope) => (isOpen(scope) ? sockets.get(scope).session : 0);
const markDirty = (path) => {
  const parent = parentOf(path);
  for (const t of targets.values()) if (!t.root && (t.path === path || t.path === parent)) dirty.add(t);
};
const liveRecords = (coll) => [...(children.get(coll) || [])].map((p) => cache.get(p)).filter(Boolean);
/** 이 조건에 맞는 문서를 빠짐없이 갖고 있는가 */
const hasAll = (path, constraints) => complete.has(path) || complete.has(path + narrow(constraints));

function store(path, record) {
  cache.set(path, record);
  stamp.set(path, ++tick);
  const coll = parentOf(path);
  if (!children.has(coll)) children.set(coll, new Set());
  children.get(coll).add(path);
}
/** 조회 응답을 캐시에 넣는다. 조회를 보낸 뒤에 알림으로 먼저 바뀐 문서는 건드리지 않는다. */
const storeLoaded = (path, record, since) => {
  const current = cache.get(path);
  const newer = record && current && record.version > current.version; // 밀린 옛 알림보다 조회가 더 새것일 수 있다
  if (!((stamp.get(path) || 0) > since) || newer) { store(path, record); if (!record && current !== null) refill(parentOf(path)); }
};

/** 목록 응답을 캐시에 넣는다. 연결이 살아 있을 때만 부른다. */
function storeList(path, constraints, records, since) {
  records.forEach((r) => storeLoaded(r.path, r, since));
  const extra = narrow(constraints);
  const wheres = constraints.filter((c) => c.kind === 'where'), cut = extra.includes('&limit=');
  // 조건에 안 맞는 문서가 섞여 왔거나 개수가 넘치면 서버가 조건을 모르고 전부 보낸 것이다. 헷갈리면 '일부'로 본다
  const partial = extra !== '' && (wheres.length ? querySnapshot(records, wheres).size === records.length : records.length <= constraints.find((c) => c.kind === 'limit').value);
  const got = new Set(records.map((r) => r.path));
  const gone = (p) => !got.has(p) && !((stamp.get(p) || 0) > since); // 조회 뒤에 새로 생긴 것은 그대로 둔다
  if (!partial) {
    // 서버 목록에 없는데 캐시에 남은 문서는 지워진 것
    for (const p of [...(children.get(path) || [])]) if (gone(p)) store(p, null);
  } else if (!cut) {
    // 조건에 맞던 문서가 빠졌으면 지워졌거나 내용이 바뀐 것이다. 어느 쪽인지 모르니 잊는다(곧 알림이 온다)
    for (const d of querySnapshot(liveRecords(path), wheres).docs) if (gone(d.ref.path)) { cache.delete(d.ref.path); children.get(path).delete(d.ref.path); }
  }
  // 개수를 끊어 받은 응답에 그사이 지워진 문서가 들어 있으면 한 줄 모자라니 다 받은 것으로 치지 않는다(refill 이 다시 받는다)
  if (!(partial && cut && records.some((r) => cache.get(r.path) === null))) complete.add(partial ? path + extra : path);
}
/** 개수를 끊어 받은 목록에서 문서가 지워지면 빈자리를 채우러 그 목록만 다시 받는다.
 *  ponytail: 내용이 바뀌어 where 조건에서 벗어난 빈자리는 채우지 않는다. 지금 그런 목록은 없다(거래 기록의 studentId 는 안 바뀐다). */
function refill(coll) {
  if (complete.has(coll)) return;
  for (const t of targets.values()) {
    if (t.path !== coll || !narrow(t.constraints).includes('&limit=')) continue;
    if (hasAll(t.path, t.constraints)) t.temp = liveRecords(coll); // 아직 다 못 받은 목록은 보이던 것을 그대로 둔다
    if (t.loading) t.again = true; else load(t);
  }
  for (const k of [...complete]) if (k.startsWith(`${coll}&`) && k.includes('&limit=')) complete.delete(k);
}

/** 서버가 알려 준 변경 한 건(commit 응답·WebSocket)을 반영한다. */
function applyChange(path, record) {
  const parent = parentOf(path);
  for (const t of targets.values()) {
    if (t.root && t.path === parent) { // 최상위 목록(내 학급들)은 대상이 직접 들고 있다
      if (record) t.records.set(path, record); else t.records.delete(path);
      t.touched.set(path, ++tick);
      dirty.add(t);
    }
  }
  if (isOpen(scopeOf(path))) {
    const current = cache.get(path);
    // 내 commit 응답이 남의 변경 알림보다 먼저 올 수 있다. 더 옛 판이 나중에 와도 되돌리지 않는다.
    if (record && current && record.version < current.version) return;
    store(path, record);
    markDirty(path);
    if (!record && current !== null) refill(parent); // 같은 지우기가 응답과 알림으로 두 번 와도 한 번만
  }
  if (!flushTimer) flushTimer = setTimeout(flush, 30);
}
function flush() {
  clearTimeout(flushTimer); flushTimer = null;
  const list = [...dirty]; dirty.clear();
  list.forEach(emit);
}

function snapshotOf(t) {
  if (t.root) return t.loaded ? querySnapshot([...t.records.values()], t.constraints) : null;
  const fresh = isOpen(t.scope) && (t.isDoc ? cache.has(t.path) : hasAll(t.path, t.constraints));
  if (t.isDoc) {
    if (fresh) return new DocSnapshot(t.ref, cache.get(t.path));
    return t.temp === undefined ? null : new DocSnapshot(t.ref, t.temp);
  }
  if (fresh) return querySnapshot(liveRecords(t.path), t.constraints);
  return t.temp === undefined ? null : querySnapshot(t.temp, t.constraints);
}
/** 내용이 그대로면 다시 알리지 않는다(남의 문서가 바뀔 때 내 화면까지 다시 그리지 않게). */
function emit(t) {
  const snap = snapshotOf(t);
  if (!snap) return;
  const sig = snap.docs ? snap.docs.map((d) => `${d.ref.path}:${d.version}`).join(',') : `${snap.version}`;
  for (const sub of [...t.subs]) {
    if (sub.sig === sig) continue;
    sub.sig = sig;
    try { sub.next(snap); } catch (e) { console.error(e); }
  }
}

async function load(t) {
  if (t.loading) return t.loading;
  clearTimeout(t.retryTimer);
  const since = tick, session = sessionOf(t.scope);
  const live = () => session !== 0 && sessionOf(t.scope) === session;
  t.loading = (async () => {
    try {
      if (t.isDoc) {
        const record = await fetchDoc(t.path);
        if (live()) { storeLoaded(t.path, record, since); t.temp = undefined; } else t.temp = record;
      } else {
        const records = await fetchCollection(t.path, t.constraints);
        if (t.root) {
          const next = new Map(querySnapshot(records, t.constraints.filter((c) => c.kind === 'where')).docs.map((d) => [d.ref.path, d._record]));
          // 조회를 보낸 뒤에 바뀐 학급(방금 만든 학급, 방금 저장한 설정)은 늦게 온 옛 목록으로 덮지 않는다
          for (const [path, at] of t.touched) {
            if (at <= since) { t.touched.delete(path); continue; }
            const current = t.records.get(path);
            if (current) next.set(path, current); else next.delete(path);
          }
          t.records = next;
          t.loaded = true;
          if (targets.get(t.key) === t) holdRootScopes(t); // 구독을 푼 뒤에 온 응답으로 연결을 붙잡지 않는다
        } else if (live()) {
          storeList(t.path, t.constraints, records, since);
          t.temp = undefined;
        } else t.temp = records;
      }
      t.failures = 0;
      if (targets.get(t.key) === t) emit(t);
    } catch (e) {
      if (targets.get(t.key) !== t) return;
      t.subs.forEach((sub) => sub.error?.(e));
      t.retryTimer = setTimeout(() => load(t), Math.min(15000, 2000 * 2 ** t.failures++));
    } finally {
      t.loading = null;
      // 받는 도중에 연결이 새로 붙었으면, 붙은 뒤 기준으로 한 번 더 받는다
      if (t.again) { t.again = false; if (targets.get(t.key) === t) load(t); }
    }
  })();
  return t.loading;
}

/* -------------------------------------------------------------- 실시간 연결 */
function acquire(scope) {
  let s = sockets.get(scope);
  if (!s) { s = { scope, ws: null, open: false, session: 0, refs: 0, retry: 1000, timer: null, idle: null }; sockets.set(scope, s); }
  s.refs++;
  clearTimeout(s.idle);
  if (!s.ws && !s.timer) connect(s);
}
function release(scope) {
  const s = sockets.get(scope);
  if (!s || --s.refs > 0) return;
  // 화면을 옮길 때 구독이 잠깐 0이 된다. 바로 끊지 않고 10초 기다린다.
  s.idle = setTimeout(() => {
    if (s.refs > 0) return;
    clearTimeout(s.timer);
    sockets.delete(scope);
    const ws = s.ws; s.ws = null; s.open = false;
    ws?.close();
    dropScope(scope);
  }, 10000);
}
function dropScope(scope) {
  for (const t of targets.values()) { // 끊긴 동안에도 마지막으로 본 내용은 보여 준다
    if (t.root || t.scope !== scope) continue;
    if (t.isDoc ? cache.has(t.path) : hasAll(t.path, t.constraints)) t.temp = t.isDoc ? cache.get(t.path) : liveRecords(t.path);
  }
  for (const p of [...cache.keys()]) if (inScope(p, scope)) { cache.delete(p); stamp.delete(p); }
  for (const c of [...children.keys()]) if (inScope(c, scope)) children.delete(c);
  for (const c of [...complete]) if (inScope(c, scope)) complete.delete(c);
}
function connect(s) {
  clearTimeout(s.timer); s.timer = null;
  const opened = () => {
    s.open = true; s.retry = 1000; s.session = ++sessionSeq;
    // 붙기 전에 받은 내용과 붙은 뒤 알림 사이에 빈틈이 없도록 이 범위의 구독을 새로 받는다.
    // 이미 받는 중인 조회는 붙기 전에 보낸 것이라 믿을 수 없으니, 끝난 뒤 한 번 더 받게 표시한다.
    for (const t of targets.values()) {
      if (!(t.root ? t.held.has(s.scope) : t.scope === s.scope)) continue;
      if (t.loading) t.again = true; else load(t);
    }
  };
  // 미리보기: 연결 없이 늘 붙어 있는 것으로 본다(가짜 저장소는 이 탭만 고치므로 알림이 따로 필요 없다)
  if (DEMO) { s.ws = { close() {} }; opened(); return; }
  const ws = s.ws = new WebSocket(`${WS_BASE}/v1/documents/realtime?scope=${encodeURIComponent(s.scope)}`);
  ws.onopen = () => { if (s.ws === ws) opened(); };
  ws.onmessage = (event) => {
    if (s.ws !== ws) return;
    let msg; try { msg = JSON.parse(event.data); } catch { return; }
    if (msg.type === 'document' && msg.path) applyChange(msg.path, msg.action === 'delete' ? null : msg.record);
  };
  ws.onclose = () => {
    if (s.ws !== ws) return;
    s.ws = null; s.open = false;
    dropScope(s.scope);
    if (!sockets.has(s.scope)) return;
    s.timer = setTimeout(() => connect(s), s.retry + Math.random() * 300);
    s.retry = Math.min(s.retry * 2, 15000);
  };
  ws.onerror = () => ws.close();
}
// 태블릿이 잠들었다 깨거나 와이파이가 바뀌면 연결이 살아 보여도 죽어 있을 수 있다. 그때는 새로 붙는다.
let hiddenAt = 0;
function reconnectAll(force) {
  for (const s of sockets.values()) {
    if (s.ws && !force) continue;
    s.retry = 1000;
    const old = s.ws;
    // 닫혔다는 신호를 기다리지 않고 바로 버린다(기다리는 동안 낡은 캐시로 답하지 않게)
    if (old) { s.ws = null; s.open = false; dropScope(s.scope); old.close(); }
    connect(s);
  }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    reconnectAll(hiddenAt && Date.now() - hiddenAt > 60000);
  });
  window.addEventListener('online', () => reconnectAll(true));
}

/** 최상위 목록(내 학급들)은 목록에 든 문서마다 그 학급 범위에 붙어 변경을 받는다. */
function holdRootScopes(t) {
  const want = new Set([...t.records.keys()].map(scopeOf).filter(Boolean));
  for (const scope of want) if (!t.held.has(scope)) { t.held.add(scope); acquire(scope); }
  for (const scope of [...t.held]) if (!want.has(scope)) { t.held.delete(scope); release(scope); }
}

export function onSnapshot(target, next, error) {
  const isDoc = target.type === 'doc';
  const constraints = target.constraints || [];
  const key = `${isDoc ? 'd' : 'q'}|${target.path}|${isDoc ? '' : JSON.stringify(constraints)}`;
  let t = targets.get(key);
  if (!t) {
    const scope = scopeOf(target.path);
    t = { key, isDoc, ref: target, path: target.path, constraints, scope, root: !scope, subs: new Set(),
      temp: undefined, loading: null, again: false, retryTimer: null, failures: 0, records: new Map(), touched: new Map(), loaded: false, held: new Set() };
    targets.set(key, t);
    if (scope) acquire(scope);
  }
  const sub = { next, error, sig: undefined };
  t.subs.add(sub);
  // 이미 받아 둔 내용이 있으면 기다리지 않고 바로 보여 준다(화면을 옮길 때 '불러오는 중'이 없어진다).
  if (snapshotOf(t)) Promise.resolve().then(() => { if (t.subs.has(sub)) emit(t); });
  if (t.root ? !t.loaded : !(isOpen(t.scope) && (isDoc ? cache.has(t.path) : hasAll(t.path, constraints)))) load(t);
  return () => {
    if (!t.subs.delete(sub) || t.subs.size) return; // 두 번 풀어도 한 번만 센다
    targets.delete(key);
    clearTimeout(t.retryTimer);
    if (t.scope) release(t.scope);
    for (const scope of t.held) release(scope);
  };
}

/* ------------------------------------------------------------------- 읽기 */
async function readDoc(ref, force) {
  const scope = scopeOf(ref.path);
  if (!force && isOpen(scope) && cache.has(ref.path)) return new DocSnapshot(ref, cache.get(ref.path));
  const since = tick, session = sessionOf(scope);
  const record = await fetchDoc(ref.path);
  if (!session || sessionOf(scope) !== session) return new DocSnapshot(ref, record);
  storeLoaded(ref.path, record, since);
  markDirty(ref.path);
  flush();
  return new DocSnapshot(ref, cache.get(ref.path));
}
async function readDocs(target, force) {
  const scope = scopeOf(target.path);
  if (!force && isOpen(scope) && hasAll(target.path, target.constraints)) return querySnapshot(liveRecords(target.path), target.constraints);
  const since = tick, session = sessionOf(scope);
  const records = await fetchCollection(target.path, target.constraints);
  if (!session || sessionOf(scope) !== session) return querySnapshot(records, target.constraints);
  storeList(target.path, target.constraints || [], records, since);
  for (const t of targets.values()) if (!t.root && (t.path === target.path || parentOf(t.path) === target.path)) dirty.add(t);
  flush();
  return querySnapshot(liveRecords(target.path), target.constraints);
}
export const getDoc = (ref) => readDoc(ref, false);
export const getDocs = (target) => readDocs(target, false);

/* ------------------------------------------------- 서버에 보내기 전 다듬기 */
// 2026-12-23 운영 서버에서 확인한 두 가지 때문에 필요하다.
//  ① update 로 넘긴 객체는 통째로 바뀌지 않고 원래 값에 합쳐진다. 그래서 키를 뺀 객체를 저장해도
//     뺀 키가 남는다(환불한 물건이 방에 남고, 지운 강화 기록이 돌아오던 원인).
//  ② 버전을 확인한(트랜잭션에서 읽은) 문서에 연산이 여러 개면 마지막 것만 반영된다.
const DEL = { __op: 'delete' };
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !v.__op;

/** base 에는 있는데 next 에는 없는 키에 '지우기' 표시를 넣는다(깊은 곳까지). 합쳐지는 객체 안에서만 통한다. */
function replacing(next, base) {
  if (!isPlain(next) || !isPlain(base)) return next;
  const out = {};
  Object.keys(next).forEach((k) => { out[k] = replacing(next[k], base[k]); });
  Object.keys(base).forEach((k) => { if (next[k] === undefined) out[k] = DEL; });
  return out;
}

/** 같은 문서에 대한 update 둘을 하나로 합친다: 더하기는 더하고, 목록 넣기·빼기는 잇고, 나머지는 뒤의 값을 쓴다. */
function joinUpdates(a, b) {
  const out = { ...a };
  Object.keys(b).forEach((key) => {
    const prev = out[key], next = b[key];
    if (next && next.__op === 'increment' && prev && prev.__op === 'increment') out[key] = { __op: 'increment', value: prev.value + next.value };
    else if (next && next.__op === 'increment' && typeof prev === 'number') out[key] = prev + next.value;
    else if (next && next.values && prev && prev.__op === next.__op) out[key] = { __op: next.__op, values: prev.values.concat(next.values) };
    else out[key] = next;
  });
  return out;
}

/** seen: 트랜잭션이 읽은 문서들(경로 → 내용). 읽지 않은 문서와 트랜잭션 밖의 쓰기는 서버가 차례대로 반영한다. */
function prepare(operations, seen = new Map()) {
  const out = [];
  const slot = new Map(); // 읽은 문서 경로 → out 안의 자리
  operations.forEach((op) => {
    if (!seen.has(op.path)) {
      // 차례대로 반영되므로, 객체 칸은 먼저 지우고 다시 쓰면 통째로 바뀐다.
      const wipe = {};
      if (op.type === 'update') Object.keys(op.data).forEach((k) => { if (isPlain(op.data[k])) wipe[k] = DEL; });
      if (Object.keys(wipe).length) out.push({ type: 'update', path: op.path, data: wipe });
      out.push(op);
      return;
    }
    const at = slot.get(op.path);
    if (at === undefined) { slot.set(op.path, out.length); out.push(op); return; }
    const prev = out[at];
    // ponytail: set·delete 가 섞이면 서버가 하던 대로 마지막 것만 남긴다. 지금 코드에는 그런 곳이 없다(2026-12-23 전수 확인).
    out[at] = prev.type === 'update' && op.type === 'update' ? { type: 'update', path: op.path, data: joinUpdates(prev.data, op.data) } : op;
  });
  // 읽은 문서는 내용을 알고 있으니, 없어져야 할 키를 짚어서 지운다.
  slot.forEach((at, path) => {
    const op = out[at], base = seen.get(path);
    if (op.type !== 'update' || !base) return;
    const data = {};
    Object.keys(op.data).forEach((k) => { data[k] = replacing(op.data[k], getField(base, k)); });
    out[at] = { type: 'update', path, data };
  });
  return out;
}

/* ------------------------------------------------------------------- 쓰기 */
let slowUntil = 0; // 서버가 천천히 보내 달라고 한 시각까지 다음 쓰기를 미룬다
async function commit(operations, reads = []) {
  if (slowUntil > Date.now()) await sleep(slowUntil - Date.now());
  const out = await request('/v1/documents/commit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestId: uuid(), reads, operations }),
  });
  if (out?.recommendedDelayMs > 0) slowUntil = Date.now() + Math.min(5000, out.recommendedDelayMs);
  // 내가 바꾼 것은 알림을 기다리지 않고 응답에 든 문서로 바로 화면에 반영한다.
  for (const r of out?.results || []) {
    if (r.type !== 'document' || !r.path) continue;
    applyChange(r.path, r.action === 'delete' ? null : r.record);
    if (isOpen(scopeOf(r.path))) continue;
    const parent = parentOf(r.path); // 연결이 끊긴 범위는 알림이 없으니 그 구독만 다시 받는다
    for (const t of targets.values()) if (!t.root && (t.path === r.path || t.path === parent)) load(t);
  }
  flush();
  return out;
}
const setOp = (ref, data, options = {}) => ({ type: 'set', path: ref.path, data, merge: !!options.merge });
const updateOp = (ref, data) => ({ type: 'update', path: ref.path, data });
export const setDoc = (ref, data, options) => commit(prepare([setOp(ref, data, options)]));
export const updateDoc = (ref, data) => commit(prepare([updateOp(ref, data)]));
export const deleteDoc = (ref) => commit([{ type: 'delete', path: ref.path }]);
export async function addDoc(ref, data) { const out = doc(ref); await setDoc(out, data); return out; }
export const serverTimestamp = () => ({ __op: 'serverTimestamp' });
export const increment = (value) => ({ __op: 'increment', value });
export const arrayUnion = (...values) => ({ __op: 'arrayUnion', values });
export const arrayRemove = (...values) => ({ __op: 'arrayRemove', values });
export const deleteField = () => ({ __op: 'delete' });

export function writeBatch() {
  const operations = [];
  return {
    set(ref, data, options) { operations.push(setOp(ref, data, options)); return this; },
    update(ref, data) { operations.push(updateOp(ref, data)); return this; },
    delete(ref) { operations.push({ type: 'delete', path: ref.path }); return this; },
    commit: () => (operations.length ? commit(prepare(operations)) : Promise.resolve()),
  };
}

/** 읽은 문서가 그사이 바뀌었으면 서버가 409 로 거절한다. 그러면 서버에서 다시 읽어 처음부터 한다. */
export async function runTransaction(_db, handler) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const reads = [], operations = [];
    const seen = new Map(); // 이 트랜잭션이 읽은 문서(경로 → 내용, 없는 문서는 null)
    const force = attempt > 0;
    const tx = {
      async get(ref) {
        // 문서 하나뿐 아니라 목록(컬렉션·쿼리)도 읽을 수 있다. 읽힌 문서가 모두 버전 검사 대상이다.
        if (ref?.type === 'collection' || ref?.type === 'query') {
          // 한 번의 저장도 알림은 문서마다 따로 온다. 캐시의 목록은 방금 읽은 문서보다 뒤처질 수 있어 늘 서버에서 읽는다.
          const snap = await readDocs(ref, true);
          reads.push(...snap.docs.map((item) => ({ path: item.ref.path, version: item.version })));
          snap.docs.forEach((item) => seen.set(item.ref.path, item.data()));
          return snap;
        }
        const snap = await readDoc(ref, force);
        reads.push({ path: ref.path, version: snap.version });
        seen.set(ref.path, snap.exists() ? snap.data() : null);
        return snap;
      },
      set(ref, data, options) { operations.push(setOp(ref, data, options)); return tx; },
      update(ref, data) { operations.push(updateOp(ref, data)); return tx; },
      delete(ref) { operations.push({ type: 'delete', path: ref.path }); return tx; },
    };
    const result = await handler(tx);
    if (!operations.length) return result; // 바꿀 것이 없으면 서버에 보내지 않는다
    try { await commit(prepare(operations, seen), reads); return result; }
    catch (e) {
      if (e.status !== 409) throw e;
      if (attempt === 19) throw Object.assign(new Error('여러 명이 한꺼번에 저장하고 있어요. 잠시 뒤 다시 눌러 주세요.'), { status: 409 });
      // 여럿이 한 문서를 동시에 고치면(반 전체가 보스를 한꺼번에 공격) 다 같이 다시 읽고 다시 부딪친다.
      // 기다리는 시간을 넓게 흩어 한 명씩 지나가게 한다(30명·왕복 285ms 모의 실험에서 실패 10명 → 0명).
      await sleep(Math.random() * Math.min(2000, 80 * 2 ** attempt));
    }
  }
}
