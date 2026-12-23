/* 미리보기의 가짜 저장소 — 어댑터(src/lib/postgres-firestore.js)의 서버 요청 자리에 들어간다.
 * 서버로는 아무것도 나가지 않는다. 자료는 이 탭의 메모리에만 있고, 새로 고치면 처음 학급으로 돌아간다.
 */
import { createStore } from './docstore.js';
import { seed } from './seed.js';

const store = createStore(new Map(Object.entries(seed()).map(([path, data]) => [path, { data, version: 1 }])));
const copy = (value) => JSON.parse(JSON.stringify(value)); // 받은 쪽이 고쳐도 저장소는 그대로
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function demoRequest(path, options = {}) {
  const url = new URL(path, 'http://demo');
  if (url.pathname === '/v1/documents/doc') {
    const record = store.record(url.searchParams.get('path'));
    if (!record) throw fail(404, 'not_found');
    return copy(record);
  }
  if (url.pathname === '/v1/documents/query') return copy(store.list(url.searchParams.get('collection')));
  if (url.pathname === '/v1/documents/commit') {
    const { reads, operations } = JSON.parse(options.body);
    const results = store.commit(reads, operations);
    if (!results) throw fail(409, 'conflict');
    return copy({ results, waitMs: 0, recommendedDelayMs: 0 });
  }
  throw fail(404, 'not_found');
}
