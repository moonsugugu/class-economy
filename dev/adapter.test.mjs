// 어댑터(src/lib/postgres-firestore.js) 동작 확인 — node dev/adapter.test.mjs
// 시험 전용 가짜 저장 서버를 3199 에 스스로 띄운다(파일 저장 없음).
// 미리보기가 쓰는 3100 서버와 자료·요청 수가 섞이지 않는다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const PORT = 3199;
const mock = spawn(process.execPath, [fileURLToPath(new URL('./mock-backend.mjs', import.meta.url)), '--port', String(PORT), '--memory'], { stdio: 'ignore' });
process.on('exit', () => mock.kill());
// 어댑터는 localhost 에서 3100 을 본다. 그 주소만 시험 서버로 돌린다.
const toMock = (url) => String(url).replace(':3100', `:${PORT}`);
const realFetch = fetch; globalThis.fetch = (url, options) => realFetch(toMock(url), options);
const RealWebSocket = WebSocket; globalThis.WebSocket = class extends RealWebSocket { constructor(url) { super(toMock(url)); } };
globalThis.location = { hostname: 'localhost' };
const fs = await import('../src/lib/postgres-firestore.js');
const { doc, collection, query, where, onSnapshot, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, runTransaction, increment, arrayUnion, writeBatch } = fs;
const B = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; ; i++) { try { await realFetch(`${B}/health`); break; } catch { if (i > 50) throw new Error('시험 서버가 뜨지 않았어요'); await sleep(100); } }
const stats = async () => (await (await fetch(`${B}/health`)).json());
const outside = (operations) => fetch(`${B}/v1/documents/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: crypto.randomUUID(), reads: [], operations }) });
const until = async (fn, label) => { for (let i = 0; i < 100; i++) { if (fn()) return; await sleep(20); } assert.fail(`시간 안에 안 됨: ${label}`); };
const used = async (fn) => { const a = (await stats()).stats; await fn(); const b = (await stats()).stats; return { get: b.get - a.get, query: b.query - a.query, commit: b.commit - a.commit }; };
let n = 0; const ok = (label) => console.log(`  통과 ${++n}. ${label}`);

await fetch(`${B}/__test/reset`);
const C = 'classes/T1';
await outside([
  { type: 'set', path: C, data: { name: '6-1', teacherUid: 'me', taxRate: 0 } },
  { type: 'set', path: 'classes/T2', data: { name: '남의 반', teacherUid: 'other' } },
  { type: 'set', path: `${C}/students/a`, data: { name: '가', cash: 100, avatar: { base: 'x', hat: 'h' } } },
  { type: 'set', path: `${C}/students/b`, data: { name: '나', cash: 50 } },
  { type: 'set', path: `${C}/accounts/k1`, data: { studentId: 'a', amount: 10 } },
  { type: 'set', path: `${C}/accounts/k2`, data: { studentId: 'b', amount: 20 } },
]);

// 1. 구독하면 첫 내용이 온다
const got = { a: [], students: [], mine: [], classes: [] };
const stop = [
  onSnapshot(doc({}, 'classes', 'T1', 'students', 'a'), (s) => got.a.push(s.exists() ? s.data() : null)),
  onSnapshot(collection({}, 'classes', 'T1', 'students'), (s) => got.students.push(s.docs.map((d) => d.data().cash))),
  onSnapshot(query(collection({}, 'classes', 'T1', 'accounts'), where('studentId', '==', 'a')), (s) => got.mine.push(s.docs.map((d) => d.data().amount))),
  onSnapshot(query(collection({}, 'classes'), where('teacherUid', '==', 'me')), (s) => got.classes.push(s.docs.map((d) => d.data().name))),
];
await until(() => got.a.length && got.students.length && got.mine.length && got.classes.length, '첫 내용');
assert.equal(got.a.at(-1).cash, 100); assert.deepEqual(got.mine.at(-1), [10]); assert.deepEqual(got.classes.at(-1), ['6-1']);
ok('구독 첫 내용 · 최상위 목록은 내 학급만');
await until(async () => true, ''); await sleep(300); // 연결이 붙고 새로 받을 때까지
const s0 = await stats();
assert.deepEqual(s0.sockets, ['classes/T1'], `열린 범위: ${s0.sockets}`);
ok(`연결은 학급 범위 하나뿐(전국 범위 classes 로는 붙지 않음): ${s0.sockets}`);

// 2. 남이 바꾸면 다시 조회하지 않고 알림만으로 반영
let u = await used(async () => { await outside([{ type: 'update', path: `${C}/students/a`, data: { cash: 120 } }]); await until(() => got.a.at(-1).cash === 120, '남의 변경'); });
assert.deepEqual(u, { get: 0, query: 0, commit: 1 }); assert.deepEqual(got.students.at(-1), [120, 50]);
ok('남이 바꾼 것: 조회 0번으로 반영');

// 3. 내용이 안 바뀐 구독은 다시 알리지 않는다
const before = { mine: got.mine.length, a: got.a.length };
await outside([{ type: 'update', path: `${C}/accounts/k2`, data: { amount: 21 } }, { type: 'update', path: `${C}/students/b`, data: { cash: 51 } }]);
await until(() => got.students.at(-1)[1] === 51, '다른 학생 변경');
await sleep(80);
assert.equal(got.mine.length, before.mine, '내 적금 구독은 조용해야 함'); assert.equal(got.a.length, before.a, '내 문서 구독은 조용해야 함');
ok('남의 문서가 바뀌어도 내 구독은 다시 알리지 않음');

// 4. 내가 쓴 것은 commit 이 끝난 순간 이미 화면에 있다
await updateDoc(doc({}, C, 'students', 'a'), { cash: increment(5) });
assert.equal(got.a.at(-1).cash, 125);
ok('내 쓰기: 응답과 동시에 반영');

// 5. 읽기와 트랜잭션의 문서 읽기는 캐시에서. 트랜잭션의 목록 읽기만 서버에서(새로 생긴 문서를 놓치지 않게) 1번, 쓰기 1번
u = await used(async () => {
  assert.equal((await getDoc(doc({}, C, 'students', 'a'))).data().cash, 125);
  assert.equal((await getDocs(collection({}, C, 'students'))).size, 2);
  const out = await runTransaction({}, async (tx) => {
    const s = (await tx.get(doc({}, C, 'students', 'a'))).data();
    const mine = await tx.get(query(collection({}, C, 'accounts'), where('studentId', '==', 'a')));
    tx.update(doc({}, C, 'students', 'a'), { cash: s.cash - 25 });
    tx.set(doc(collection({}, C, 'accounts')), { studentId: 'a', amount: 25 });
    return mine.size;
  });
  assert.equal(out, 1, 'handler 반환값');
});
assert.deepEqual(u, { get: 0, query: 1, commit: 1 }); assert.equal(got.a.at(-1).cash, 100); assert.deepEqual(got.mine.at(-1).sort(), [10, 25]);
ok('트랜잭션: 문서는 캐시에서, 목록만 서버에서 1번 + 쓰기 1번, 새 문서도 같이 생김');

// 6. 충돌(409)이면 서버에서 다시 읽어 처음부터 — handler 가 두 번 돈다
let runs = 0;
await runTransaction({}, async (tx) => {
  runs++;
  const s = (await tx.get(doc({}, C, 'students', 'a'))).data();
  if (runs === 1) { await outside([{ type: 'update', path: `${C}/students/a`, data: { cash: 500 } }]); }
  tx.update(doc({}, C, 'students', 'a'), { cash: s.cash + 1 });
});
assert.equal(runs, 2); assert.equal(got.a.at(-1).cash, 501);
ok('충돌하면 다시 읽어 재시도(남이 바꾼 500 위에 +1 = 501)');

// 7. 바꿀 것이 없는 트랜잭션·빈 묶음은 서버에 보내지 않는다
u = await used(async () => { await runTransaction({}, async (tx) => { await tx.get(doc({}, C, 'students', 'a')); }); await writeBatch().commit(); });
assert.deepEqual(u, { get: 0, query: 0, commit: 0 });
ok('빈 트랜잭션: 요청 0번');

// 8. 객체 값은 Firestore 처럼 통째로 바뀐다(서버는 합치기만 해서 지운 칸이 남았었다)
await updateDoc(doc({}, C, 'students', 'a'), { avatar: { hat: 'h2' }, 'room.k1': { id: 1 } });
assert.deepEqual(got.a.at(-1).avatar, { hat: 'h2' }, '지운 base 가 남으면 안 됨');
await updateDoc(doc({}, C, 'students', 'a'), { room: {} });
assert.deepEqual(got.a.at(-1).room, {});
ok('update 의 객체 값은 통째 교체(지운 칸이 사라짐)');

// 8-2. 트랜잭션 안에서도 통째로, 깊은 곳까지 — 환불한 아이템의 강화 기록이 남던 경우
await updateDoc(doc({}, C, 'students', 'a'), { rpg: { owned: ['i1', 'i2'], enhancements: { i1: { level: 3, invested: 90 }, i2: { level: 1 } }, bossProgress: { 1: 50 } } });
u = await used(async () => {
  await runTransaction({}, async (tx) => {
    const s = (await tx.get(doc({}, C, 'students', 'a'))).data();
    const enhancements = { ...s.rpg.enhancements }; delete enhancements.i1;
    tx.update(doc({}, C, 'students', 'a'), { rpg: { ...s.rpg, owned: ['i2'], enhancements, bossProgress: {} }, cash: increment(45) });
  });
});
assert.deepEqual(u, { get: 0, query: 0, commit: 1 });
assert.deepEqual(got.a.at(-1).rpg, { owned: ['i2'], enhancements: { i2: { level: 1 } }, bossProgress: {} });
assert.equal(got.a.at(-1).cash, 546);
assert.ok(!JSON.stringify(got.a.at(-1)).includes('__op'), '지우기 표시가 글자로 저장되면 안 됨');
ok('트랜잭션 안의 객체도 통째 교체(깊은 곳의 지운 키까지)');

// 8-3. 한 트랜잭션에서 같은 문서를 여러 번 바꿔도 모두 반영된다(서버는 읽은 문서의 마지막 연산만 받았다)
await runTransaction({}, async (tx) => {
  const a = doc({}, C, 'students', 'a'), b = doc({}, C, 'students', 'b');
  await tx.get(a);
  tx.update(a, { cash: increment(10), inventory: arrayUnion('x') });
  tx.update(a, { cash: increment(5), inventory: arrayUnion('y'), note: 'hi' });
  tx.update(b, { cash: increment(1) }); tx.update(b, { cash: increment(1) }); // 읽지 않은 문서
});
assert.equal(got.a.at(-1).cash, 561); assert.deepEqual(got.a.at(-1).inventory, ['x', 'y']); assert.equal(got.a.at(-1).note, 'hi');
assert.equal(got.students.at(-1)[1], 53);
ok('같은 문서를 두 번 바꾼 트랜잭션: 둘 다 반영(+10 +5, 목록 x·y)');

// 9. 지우기·새로 만들기
const added = await addDoc(collection({}, C, 'students'), { name: '다', cash: 1 });
assert.equal(got.students.at(-1).length, 3);
await deleteDoc(added); assert.equal(got.students.at(-1).length, 2);
await outside([{ type: 'delete', path: `${C}/students/b` }]);
await until(() => got.students.at(-1).length === 1, '남이 지움');
ok('만들기·지우기 반영');

// 10. 최상위 목록: 내 학급 문서가 바뀌면 오고, 남의 학급은 안 온다. 내가 만든 학급은 바로 보인다
const cn = got.classes.length;
await outside([{ type: 'update', path: 'classes/T2', data: { name: '남의 반2' } }, { type: 'update', path: `${C}`, data: { name: '6-1반' } }]);
await until(() => got.classes.at(-1)[0] === '6-1반', '학급 이름');
await setDoc(doc({}, 'classes', 'T3'), { name: '새 반', teacherUid: 'me' });
assert.deepEqual(got.classes.at(-1).sort(), ['6-1반', '새 반']);
await sleep(300);
assert.ok(!(await stats()).sockets.includes('classes'));
ok(`내 학급 목록: 남의 반 변경은 안 옴, 새 학급은 바로 보임 (알림 ${got.classes.length - cn}번)`);

// 11. 연결이 끊겼다 붙으면 그사이 바뀐 것을 받는다
await fetch(`${B}/__test/drop-sockets`);
await sleep(100);
await outside([{ type: 'update', path: `${C}/students/a`, data: { cash: 777 } }]);
await until(() => got.a.at(-1).cash === 777, '재연결 뒤 새로 받기');
ok('재연결 뒤 놓친 변경을 받아 옴');

// 12. 구독을 끊으면 더 오지 않고, 다시 구독하면 기다리지 않고 바로 온다
stop.forEach((f) => f());
const len = got.a.length;
await outside([{ type: 'update', path: `${C}/students/a`, data: { cash: 1 } }]);
await sleep(150); assert.equal(got.a.length, len);
let instant = null; const t0 = Date.now();
const again = onSnapshot(doc({}, C, 'students', 'a'), (s) => { instant ??= { ms: Date.now() - t0, cash: s.data().cash }; });
await until(() => instant, '다시 구독');
assert.equal(instant.cash, 1); assert.ok(instant.ms < 30, `다시 구독에 ${instant.ms}ms`);
again();
ok(`구독 해제 뒤 조용함 · 다시 구독하면 캐시에서 바로(${instant.ms}ms)`);

// 13. 연결이 붙기 전에 보낸 조회는 '최신'으로 믿지 않는다
//     서버가 목록을 읽음 → 남이 새 문서를 씀(아직 연결 전이라 알림 없음) → 연결이 붙음 → 옛 목록이 도착
const L = `classes/T9${Date.now()}`; // 돌릴 때마다 새 학급(다른 시험·미리보기와 섞이지 않게)
await outside([{ type: 'set', path: `${L}/items/a`, data: { v: 1 } }]);
await fetch(`${B}/__test/slow?query=400&socket=250`);
const seenLate = [];
const stopLate = onSnapshot(collection({}, L, 'items'), (s) => seenLate.push(s.docs.map((d) => d.id).sort().join(',')));
await sleep(100);
await outside([{ type: 'set', path: `${L}/items/b`, data: { v: 1 } }]);
await until(() => seenLate.at(-1) === 'a,b', `늦게 온 옛 목록에 머묾: ${seenLate}`);
assert.equal((await getDocs(collection({}, L, 'items'))).size, 2);
stopLate();
ok(`연결 전에 보낸 조회는 다시 받아 빠진 문서를 채움 (${seenLate.join(' → ')})`);

console.log(`\n모두 통과 (${n}개)`);
process.exit(0);
