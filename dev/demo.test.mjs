// 첫 화면 「미리보기」 확인 — node dev/demo.test.mjs
// 주소가 /preview/… 일 때 어댑터가 서버 대신 브라우저 안 가짜 저장소로 가는지,
// 가짜 학급이 화면에 필요한 모양으로 들어 있는지 본다.
import assert from 'node:assert/strict';
globalThis.location = { hostname: 'economy.moonsunezip.com', pathname: '/preview/teacher' };
globalThis.fetch = () => { throw new Error('미리보기가 서버로 요청을 보냈어요'); };
globalThis.WebSocket = class { constructor() { throw new Error('미리보기가 실시간 연결을 열었어요'); } };
const { DEMO, DEMO_CLASS_ID, DEMO_STUDENT_ID, DEMO_TEACHER } = await import('../src/lib/demo.js');
const fs = await import('../src/lib/postgres-firestore.js');
const { doc, collection, query, where, onSnapshot, getDocs, updateDoc, runTransaction, increment, writeBatch } = fs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, label) => { for (let i = 0; i < 100; i++) { if (fn()) return; await sleep(10); } assert.fail(`시간 안에 안 됨: ${label}`); };
let n = 0; const ok = (label) => console.log(`  통과 ${++n}. ${label}`);

assert.equal(DEMO, true);
const C = ['classes', DEMO_CLASS_ID];

// 1. 선생님 화면이 처음 하는 일: 내 학급 목록
let classes = null;
const stopClasses = onSnapshot(query(collection({}, 'classes'), where('teacherUid', '==', DEMO_TEACHER.uid)), (s) => { classes = s.docs.map((d) => d.data()); });
await until(() => classes, '학급 목록');
assert.equal(classes.length, 1);
assert.equal(classes[0].code.length, 6);
ok(`가짜 학급 하나가 보임 (${classes[0].name})`);

// 2. 학생·시장·알림이 화면에 필요한 모양으로 있다
const students = (await getDocs(collection({}, ...C, 'students'))).docs.map((d) => ({ id: d.id, ...d.data() }));
assert.equal(students.length, 8);
for (const s of students) assert.ok(Number.isInteger(s.cash) && s.avatar && Array.isArray(s.inventory) && s.holdings, `학생 모양: ${s.name}`);
const market = (await fs.getDoc(doc({}, ...C, 'market', 'main'))).data();
assert.ok(market.stocks.length > 10 && market.stocks.every((s) => s.history.length > 1), '주식 그래프용 기록');
for (const s of students) for (const symbol of Object.keys(s.holdings)) assert.ok(market.stocks.some((k) => k.symbol === symbol), `없는 종목을 가진 학생: ${s.name} ${symbol}`);
const jobs = (await getDocs(collection({}, ...C, 'jobs'))).docs.map((d) => ({ id: d.id, ...d.data() }));
for (const s of students.filter((x) => x.jobId)) assert.ok(jobs.find((j) => j.id === s.jobId).holders.includes(s.id), `직업 명단과 학생이 어긋남: ${s.name}`);
assert.equal((await getDocs(query(collection({}, ...C, 'purchases'), where('status', '==', 'pending')))).size, 2);
const mission = (await getDocs(collection({}, ...C, 'missions'))).docs[0].data();
assert.ok(mission.deadlineAt > Date.now(), '미션이 아직 진행 중');
ok('학생 8명·주식·직업·알림·미션이 맞물려 있음');

// 3. 저장도 가짜 저장소에서 돈다: 빠른 지급(묶음) → 구독 중인 화면에 바로 반영
const me = doc({}, ...C, 'students', DEMO_STUDENT_ID);
let cash = null;
const stopMe = onSnapshot(me, (s) => { cash = s.data().cash; });
await until(() => cash !== null, '학생 구독');
const before = cash;
const batch = writeBatch({});
batch.update(me, { cash: increment(50) });
await batch.commit();
await until(() => cash === before + 50, '빠른 지급 반영');
await runTransaction({}, async (tx) => { const s = await tx.get(me); tx.update(me, { cash: s.data().cash - 20 }); });
await until(() => cash === before + 30, '거래 반영');
await updateDoc(me, { 'holdings.CDEMO1.qty': 5 });
assert.equal((await fs.getDoc(me)).data().holdings.CDEMO1.qty, 5);
ok(`지급·거래가 화면에 반영됨 (${before} → ${cash})`);

stopClasses(); stopMe();
console.log(`\n모두 통과 (${n}개) — 서버 요청 0건`);
process.exit(0);
