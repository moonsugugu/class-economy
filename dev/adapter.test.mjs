// 어댑터(src/lib/postgres-firestore.js) 동작 확인 — node dev/adapter.test.mjs
//   --old 를 붙이면 조회 조건을 모르는 옛 서버를 상대로 같은 시험을 한다(앱이 서버보다 먼저 배포돼도 되는지)
// 시험 전용 가짜 저장 서버를 3199 에 스스로 띄운다(파일 저장 없음).
// 미리보기가 쓰는 3100 서버와 자료·요청 수가 섞이지 않는다.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const OLD = process.argv.includes('--old');
const PORT = OLD ? 3198 : 3199;
const mock = spawn(process.execPath, [fileURLToPath(new URL('./mock-backend.mjs', import.meta.url)), '--port', String(PORT), '--memory', ...(OLD ? ['--old'] : [])], { stdio: 'ignore' });
process.on('exit', () => mock.kill());
// 어댑터는 localhost 에서 3100 을 본다. 그 주소만 시험 서버로 돌린다.
const toMock = (url) => String(url).replace(':3100', `:${PORT}`);
const urls = [];
const realFetch = fetch; globalThis.fetch = (url, options) => { urls.push(decodeURIComponent(String(url))); return realFetch(toMock(url), options); };
const RealWebSocket = WebSocket; globalThis.WebSocket = class extends RealWebSocket { constructor(url) { super(toMock(url)); } };
globalThis.location = { hostname: 'localhost' };
const fs = await import('../src/lib/postgres-firestore.js');
const { doc, collection, query, where, orderBy, limit, onSnapshot, getDoc, getDocs, setDoc, updateDoc, deleteDoc, addDoc, runTransaction, increment, arrayUnion, writeBatch } = fs;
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

// 14. 내 것만 받는다: 반 전체 기록이 60건이어도 내 3건만 온다. 그 뒤 변경은 알림만으로 맞는다
const M = `classes/M${Date.now()}`;
await outside(Array.from({ length: 60 }, (_, i) => ({ type: 'set', path: `${M}/accounts/k${i}`, data: { studentId: i < 5 ? 'a' : `s${i}`, status: i < 3 ? 'active' : 'paid', at: i } })));
const sentBy = async (fn) => { const a = (await stats()).stats.sent; await fn(); return (await stats()).stats.sent - a; };
const mineQ = query(collection({}, M, 'accounts'), where('studentId', '==', 'a'), where('status', '==', 'active'));
const seenMine = []; let stopMine;
const ids = (s) => s.docs.map((d) => d.id).sort().join(',');
let sent = await sentBy(async () => { stopMine = onSnapshot(mineQ, (s) => seenMine.push(ids(s))); await until(() => seenMine.length, '내 적금'); await sleep(300); });
assert.equal(seenMine.at(-1), 'k0,k1,k2');
assert.ok(OLD ? sent >= 60 : sent <= 6, `받은 문서 ${sent}개`); // 연결 전후로 두 번 받는다
u = await used(async () => {
  await outside([{ type: 'set', path: `${M}/accounts/new`, data: { studentId: 'a', status: 'active' } }, { type: 'update', path: `${M}/accounts/k0`, data: { status: 'paid' } },
    { type: 'update', path: `${M}/accounts/k3`, data: { status: 'active' } }, { type: 'delete', path: `${M}/accounts/k1` }, { type: 'update', path: `${M}/accounts/k9`, data: { status: 'active' } }]);
  await until(() => seenMine.at(-1) === 'k2,k3,new', `조건에 들고 나는 문서: ${seenMine.at(-1)}`);
  await sleep(60); assert.equal(seenMine.at(-1), 'k2,k3,new');
});
assert.deepEqual(u, { get: 0, query: 0, commit: 1 });
ok(`내 것만 받기: 60건 가운데 ${sent}건 받음(연결 전후 두 번) · 조건에 들고 나는 문서도 알림만으로 맞음`);

// 15. 일부만 받아 둔 목록을 전체로 착각하지 않는다
assert.equal((await getDocs(collection({}, M, 'accounts'))).size, 60);
assert.equal((await getDocs(query(collection({}, M, 'accounts'), where('status', '==', 'paid')))).size, 56);
u = await used(async () => assert.equal((await getDocs(query(collection({}, M, 'accounts'), where('studentId', '==', 'a')))).size, 5));
assert.equal(u.query, 0, '전체를 받아 둔 뒤에는 조건 조회도 캐시에서');
stopMine();
ok('일부 → 전체 → 다른 조건: 빠지는 문서 없음, 전체를 받은 뒤에는 다시 묻지 않음');

// 16. 최근 몇 개만: 새 것이 생기면 밀려나고, 다시 묻지 않는다
const G = `classes/G${Date.now()}`;
await outside(Array.from({ length: 40 }, (_, i) => ({ type: 'set', path: `${G}/trades/t${String(i).padStart(2, '0')}`, data: { studentId: i % 2 ? 'a' : 'b', at: i } })));
const seenTop = [], seenOwn = [];
const lastIds = (s) => s.docs.map((d) => d.id).join(',');
let stopTop, stopOwn;
sent = await sentBy(async () => {
  stopTop = onSnapshot(query(collection({}, G, 'trades'), orderBy('at', 'desc'), limit(3)), (s) => seenTop.push(lastIds(s)));
  stopOwn = onSnapshot(query(collection({}, G, 'trades'), where('studentId', '==', 'a'), orderBy('at', 'desc'), limit(3)), (s) => seenOwn.push(lastIds(s)));
  await until(() => seenTop.length && seenOwn.length, '최근 거래'); await sleep(300);
});
assert.equal(seenTop.at(-1), 't39,t38,t37'); assert.equal(seenOwn.at(-1), 't39,t37,t35');
assert.ok(OLD ? sent >= 40 : sent <= 12, `받은 문서 ${sent}개`);
u = await used(async () => { await outside([{ type: 'set', path: `${G}/trades/t99`, data: { studentId: 'a', at: 99 } }]); await until(() => seenTop.at(-1) === 't99,t39,t38' && seenOwn.at(-1) === 't99,t39,t37', '새 거래'); });
assert.deepEqual(u, { get: 0, query: 0, commit: 1 });
await fetch(`${B}/__test/drop-sockets`); await sleep(100);
await outside([{ type: 'delete', path: `${G}/trades/t99` }]);
await until(() => seenTop.at(-1) === 't39,t38,t37', '재연결 뒤 최근 거래');
stopTop(); stopOwn();
ok(`최근 3개만 받기: 40건 두 목록에 ${sent}건 받음(연결 전후 두 번) · 새 거래·재연결도 맞음`);

// 17. 트랜잭션 안의 목록 읽기: 방금 지워졌거나 조건에서 벗어난 문서를 붙들고 있지 않는다
const keep = onSnapshot(mineQ, () => {}); await sleep(200);
await outside([{ type: 'update', path: `${M}/accounts/k2`, data: { status: 'paid' } }, { type: 'delete', path: `${M}/accounts/k3` }]);
assert.equal(await runTransaction({}, async (tx) => { const s = await tx.get(mineQ); tx.set(doc({}, M, 'accounts', 'made'), { studentId: 'a', status: 'active' }); return ids(s); }), 'new');
assert.equal((await getDoc(doc({}, M, 'accounts', 'k2'))).data().status, 'paid', '조건에서 벗어났을 뿐 지워진 것이 아님');
keep();
ok('트랜잭션의 조건 목록: 지워진 것·벗어난 것은 빠지고, 벗어난 문서는 그대로 읽힘');

// 18. 학생 이름은 주소에 붙이지 않는다(주소는 접속 기록에 남는다)
assert.equal((await getDocs(query(collection({}, C, 'students'), where('name', '==', '가')))).size, 1);
assert.ok(!urls.some((x) => x.includes('가')), '이름이 주소에 들어감');
assert.ok(urls.some((x) => x.includes('match={"studentId":"a","status":"active"}')), '조건이 주소에 붙어야 함');
ok('이름으로 찾기는 주소에 이름을 남기지 않음');

// 19. 알림이 응답보다 늦어도 트랜잭션은 서버에 있는 그대로 읽는다
const R = `classes/R${Date.now()}`, lend = (id, status = 'active', studentId = 'a') => ({ type: 'set', path: `${R}/loans/${id}`, data: { studentId, status } });
await outside([lend('l1'), lend('l2'), lend('l3'), lend('z', 'active', 'b')]);
const openLoans = query(collection({}, R, 'loans'), where('studentId', '==', 'a'), where('status', '==', 'active'));
const held = [onSnapshot(openLoans, () => {}), onSnapshot(collection({}, R, 'loans'), () => {})]; await sleep(300);
await fetch(`${B}/__test/slow?notify=700`);
await outside([{ type: 'update', path: `${R}/loans/l1`, data: { status: 'paid' } }, { type: 'delete', path: `${R}/loans/l2` }]);
const late = await runTransaction({}, async (tx) => ids(await tx.get(openLoans)));
assert.equal(late, 'l3', `갚은 것·지워진 것이 남음: ${late}`);
const l1 = await getDoc(doc({}, R, 'loans', 'l1'));
assert.ok(l1.exists() && l1.data().status === 'paid', '갚은 대출이 지워진 것으로 보임');
assert.equal(await runTransaction({}, async (tx) => ids(await tx.get(collection({}, R, 'loans')))), 'l1,l3,z', '전체 목록에 지워진 문서가 남음');
await sleep(750); await fetch(`${B}/__test/slow`);
ok('알림이 0.7초 늦어도 트랜잭션은 갚은 대출·지워진 대출을 빼고 읽음');

// 20. 조회가 오가는 사이에 생긴 문서를 늦게 온 응답이 지우지 않는다
for (const [label, from] of [['조건', openLoans], ['전체', collection({}, R, 'loans')]]) {
  await fetch(`${B}/__test/slow?query=300`);
  const reading = runTransaction({}, async (tx) => { await tx.get(from); });
  await sleep(120);
  await outside([lend(`new-${label === '조건' ? 1 : 2}`)]);
  await reading;
  assert.equal(ids(await getDocs(openLoans)), label === '조건' ? 'l3,new-1' : 'l3,new-1,new-2', `${label} 조회 중에 생긴 대출이 사라짐`);
}
held.forEach((f) => f());
ok('조회 중에 생긴 대출이 늦게 온 옛 응답에 지워지지 않음');

// 21. 최근 몇 개 목록에서 지우면 그다음 것이 올라와 빈자리를 채운다. 나갔다 와도 맞다
const P = `classes/P${Date.now()}`, topQ = query(collection({}, P, 'polls'), orderBy('at', 'desc'), limit(3));
await outside(Array.from({ length: 8 }, (_, i) => ({ type: 'set', path: `${P}/polls/p${i}`, data: { at: i } })));
const seenP = []; const stopP = onSnapshot(topQ, (s) => seenP.push(lastIds(s)));
await until(() => seenP.at(-1) === 'p7,p6,p5', '최근 투표'); await sleep(200);
await deleteDoc(doc({}, P, 'polls', 'p7'));
await until(() => seenP.at(-1) === 'p6,p5,p4', `내가 지운 뒤 빈자리: ${seenP.at(-1)}`);
u = await used(async () => {
  await outside(['p6', 'p5', 'p4'].map((id) => ({ type: 'delete', path: `${P}/polls/${id}` })));
  await until(() => seenP.at(-1) === 'p3,p2,p1', `한꺼번에 지운 뒤 빈자리: ${seenP.at(-1)}`); await sleep(100);
});
assert.ok(u.query <= 2, `세 개를 지웠는데 조회 ${u.query}번`);
stopP();
await outside([{ type: 'delete', path: `${P}/polls/p3` }]); await sleep(100);
assert.equal(lastIds(await getDocs(topQ)), 'p2,p1,p0');
ok(`최근 3개 목록: 지운 만큼 다음 것이 올라옴(세 개 지우고 조회 ${u.query}번)`);

// 21-2. 목록을 받는 중에 지우기가 와도 빈 목록이 비치지 않고, 그때 나갔다 와도 한 줄 모자라지 않는다
const W = `classes/W${Date.now()}`, winQ = query(collection({}, W, 'polls'), orderBy('at', 'desc'), limit(3));
await outside(Array.from({ length: 8 }, (_, i) => ({ type: 'set', path: `${W}/polls/p${i}`, data: { at: i } })));
const seenW = []; let stopW = onSnapshot(winQ, (s) => seenW.push(lastIds(s)));
await until(() => seenW.at(-1) === 'p7,p6,p5', '최근 투표'); await sleep(200);
await fetch(`${B}/__test/slow?query=400`); await fetch(`${B}/__test/drop-sockets`);
for (let i = 0; i < 100 && !(await stats()).sockets.includes(W); i++) await sleep(20); // 다시 붙어 목록을 받는 중
await sleep(60); await outside([{ type: 'delete', path: `${W}/polls/p6` }]);
await until(() => seenW.at(-1) === 'p7,p5,p4', `받는 중에 지움: ${seenW.join(' → ')}`);
assert.ok(!seenW.includes(''), `빈 목록이 비침: ${seenW.join(' → ')}`);
const keepW = onSnapshot(doc({}, W, 'students', 'x'), () => {}); // 연결은 그대로 둔다
stopW(); await outside([{ type: 'delete', path: `${W}/polls/p7` }]); await sleep(100);
await fetch(`${B}/__test/slow?query=300`);
stopW = onSnapshot(winQ, () => {}); await sleep(80);
await outside([{ type: 'delete', path: `${W}/polls/p5` }]); await sleep(80); stopW(); await sleep(400);
seenW.length = 0; stopW = onSnapshot(winQ, (s) => seenW.push(lastIds(s)));
await until(() => seenW.at(-1) === 'p4,p3,p2', `나갔다 온 뒤: ${seenW.at(-1)}`);
stopW(); keepW();
ok('목록을 받는 중에 지워도 빈 목록이 비치지 않고, 나갔다 와도 세 개가 다 보임');

// 22. 서버가 조건을 일부만 알아도(개수 제한은 모름) 내 것만 받은 목록을 반 전체로 착각하지 않는다
const H = `classes/H${Date.now()}`;
await outside(Array.from({ length: 20 }, (_, i) => ({ type: 'set', path: `${H}/trades/h${i}`, data: { studentId: i % 2 ? 'a' : 'b', at: i } })));
await fetch(`${B}/__test/slow?nolimit=1`);
const hold = onSnapshot(doc({}, H, 'students', 'x'), () => {}); await sleep(200);
assert.equal((await getDocs(query(collection({}, H, 'trades'), where('studentId', '==', 'a'), orderBy('at', 'desc'), limit(3)))).size, 3);
assert.equal(lastIds(await getDocs(query(collection({}, H, 'trades'), orderBy('at', 'desc'), limit(4)))), 'h19,h18,h17,h16');
assert.equal((await getDocs(collection({}, H, 'trades'))).size, 20);
hold(); await fetch(`${B}/__test/slow`);
ok('조건을 일부만 아는 서버: 내 거래만 받고 반 전체로 착각하지 않음');

console.log(`\n모두 통과 (${n}개${OLD ? ', 옛 서버' : ''})`);
process.exit(0);
