/* 문서 저장소의 계산 부분 — 운영 문서 API(api.moonsunezip.com)가 하는 대로 흉내 낸다.
 * 로컬 가짜 서버(dev/mock-backend.mjs)와 첫 화면의 「미리보기」(src/demo/backend.js)가 함께 쓴다.
 * 동작은 2026-12-23 운영 서버에서 확인한 것과 같게 맞췄다:
 *   update 는 없는 문서도 만든다 · 객체 값은 통째로 바꾸지 않고 깊게 합친다 · 점 표기는 중첩 필드
 *   set(merge 없음)은 통째 교체 · reads 버전이 다르면 거절(409)
 *   합쳐지는 객체 안의 {__op:'delete'} 는 그 키를 지운다 · 없던 칸에 넣는 객체 안의 연산은 글자 그대로 저장된다
 *   reads 로 버전을 확인한 문서에 연산이 여러 개면 저마다 처음 내용 위에 계산되어 마지막 것만 남는다
 */
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v);
const copy = (v) => JSON.parse(JSON.stringify(v)); // 옛 태블릿 브라우저에는 structuredClone 이 없다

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

/** docs: 경로 → { data, version } 인 Map. 넘긴 Map 을 그대로 고친다. */
export function createStore(docs = new Map()) {
  const record = (path) => { const d = docs.get(path); return d ? { id: path.split('/').pop(), path, data: d.data, version: d.version } : null; };
  /** 그 컬렉션 바로 아래 문서들(더 깊은 하위 문서는 빼고). */
  const list = (collection) => {
    const prefix = `${collection}/`;
    return [...docs.keys()].filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes('/')).map(record);
  };
  function apply(op, pinned) {
    if (op.type === 'delete') { docs.delete(op.path); return { type: 'document', action: 'delete', path: op.path }; }
    const old = pinned.has(op.path) ? pinned.get(op.path) : docs.get(op.path);
    const box = { data: op.type === 'set' && !op.merge ? {} : copy(old?.data || {}) };
    for (const [field, value] of Object.entries(op.data || {})) {
      const parts = op.type === 'update' ? field.split('.') : [field];
      const last = parts[parts.length - 1];
      let parent = box.data;
      for (const part of parts.slice(0, -1)) { if (!isPlain(parent[part])) parent[part] = {}; parent = parent[part]; }
      merge(parent[last], value, parent, last);
    }
    docs.set(op.path, { data: box.data, version: (old?.version || 0) + 1 });
    return { type: 'document', action: 'upsert', path: op.path, record: record(op.path) };
  }
  /** 읽은 문서(reads)가 그사이 바뀌었으면 null 을 돌려준다 — 부르는 쪽이 409 로 답한다. */
  const commit = (reads = [], operations = []) => {
    if (reads.some((r) => (docs.get(r.path)?.version ?? null) !== (r.version ?? null))) return null;
    const pinned = new Map(reads.map((r) => [r.path, docs.get(r.path)]));
    return operations.map((op) => apply(op, pinned));
  };
  return { record, list, commit };
}
