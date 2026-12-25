// 오늘의 문제 확인 — node --test dev/quiz.test.mjs
// 뽑기·답 저장·상금 계산과, 두 창에서 한꺼번에 답해도 돈이 한 번만 들어가는지 본다(미리보기의 가짜 저장소 사용).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
// hero.js 는 그림 파일을 import 한다. node 에서는 빈 주소로 바꿔 읽는다. Node 22.15 이상.
registerHooks({
  load: (url, context, next) => (/\.(webp|png|jpe?g|svg)$/.test(url)
    ? { format: 'module', source: 'export default ""', shortCircuit: true }
    : next(url, context)),
});
globalThis.location = { hostname: 'economy.moonsunezip.com', pathname: '/preview/student' };
globalThis.fetch = () => { throw new Error('시험이 바깥으로 요청을 보냈어요'); };
globalThis.WebSocket = class { constructor() { throw new Error('시험이 실시간 연결을 열었어요'); } };
const { answerQuiz, defaultQuizReward, quizBundles, quizDayOf, quizDone, quizSettings, todayQuiz } = await import('../src/lib/quizDay.js');
const { doc, getDoc, onSnapshot, runTransaction, updateDoc } = await import('../src/lib/postgres-firestore.js');

const asked = [];
const load = async (name) => { asked.push(name); return JSON.parse(await readFile(new URL(`../public/quizbank/${name}.json`, import.meta.url), 'utf8')); };
const index = await load('index');
const quiz = { on: true, grade: 5, semester: 1, subjects: ['korean', 'math'], units: [], count: 3, reward: 2, tickets: 1 };
const klass = { id: 'c1', salary: 100, quiz };
const today = '2026-12-25', ids = ['a-1', 'a-2', 'a-3'];
/** 답을 차례로 넣은 학생. marks 는 문제마다 맞았는지. */
const solve = (student, marks, options = {}) => marks.reduce((s, correct, at) => {
  const patch = answerQuiz({ student: s, klass, today, ids, at, correct, ...options });
  assert.equal(typeof patch, 'object', patch);
  return { ...s, ...patch };
}, student);

test('기본은 꺼짐이고, 상금 기본값은 월급의 1%', () => {
  assert.equal(quizSettings({}).on, false);
  assert.equal(quizSettings({ quiz: { on: 'yes' } }).on, false);
  assert.deepEqual([0, 100, 140, 5000, 300000].map((salary) => defaultQuizReward({ salary })), [1, 1, 1, 50, 3000]);
  assert.equal(quizSettings({ salary: 5000 }).reward, 50);
  assert.equal(quizSettings({ quiz: { reward: -3, tickets: 9, count: 7 } }).reward, 0);
  assert.deepEqual([quizSettings({ quiz: { tickets: 9 } }).tickets, quizSettings({ quiz: { count: 7 } }).count], [3, 5]);
  assert.equal(quizSettings({ name: '6학년 1반' }).grade, 6);
  assert.deepEqual([4, 11, 1].map((month) => quizSettings({}, new Date(2026, month - 1, 10)).semester), [1, 2, 2]);
});

test('묶음은 학년·과목·학기로 고르고, 두 학년이 섞인 묶음은 그 학년 단원만 낸다', () => {
  assert.deepEqual(quizBundles(index, { grade: 5, semester: 1, subjects: ['math', 'art'] }).map((b) => b.id), ['math-5-1', 'art-56']);
  assert.deepEqual(quizBundles(index, { grade: 5, semester: 0, subjects: ['math'] }).map((b) => b.id), ['math-5-1', 'math-5-2']);
  const [ethics] = quizBundles(index, { grade: 6, semester: 1, subjects: ['ethics'] });
  assert.ok(ethics.units.length && ethics.units.every((unit) => unit.startsWith('6학년 ')));
});

test('같은 학생·같은 날은 문제와 보기 순서가 같고, 다른 학생·다른 날은 다르다', async () => {
  const get = (studentId, date, more = {}) => todayQuiz({ klass, studentId, today: date, load, ...more });
  const first = await get('s1', today);
  assert.equal(first.length, 3);
  assert.deepEqual(await get('s1', today), first);
  assert.notDeepEqual((await get('s2', today)).map((q) => q.id), first.map((q) => q.id));
  assert.notDeepEqual((await get('s1', '2026-12-26')).map((q) => q.id), first.map((q) => q.id));
  // 보기를 섞어도 정답은 원래 정답 그대로다
  for (const q of first) {
    const origin = (await load(`choice4/${q.id.slice(0, q.id.lastIndexOf('-'))}`)).questions.find((o) => o.id === q.id);
    assert.equal(q.choices[q.answer], origin.choices[origin.answer]);
    assert.deepEqual([...q.choices].sort(), [...origin.choices].sort());
  }
  // 푸는 도중 선생님이 설정을 바꿔도 적어 둔 번호로 같은 문제를 읽고, 그 문제가 든 묶음만 받는다
  asked.length = 0;
  const changed = { ...klass, quiz: { ...quiz, grade: 2, count: 10 } };
  assert.deepEqual(await get('s1', today, { klass: changed, ids: first.map((q) => q.id) }), first);
  assert.ok(asked.length <= 2 && asked.every((name) => /^choice4\/(korean|math)-5-1$/.test(name)), asked.join());
});

test('고른 단원에서만 나오고, 문제가 모자라면 있는 만큼만 나온다', async () => {
  const unit = '5학년 지구의 내일과 인공지능 로봇'; // 7문제뿐인 단원
  const few = { ...klass, quiz: { ...quiz, subjects: ['ethics', 'math'], units: [unit], count: 10 } };
  const list = await todayQuiz({ klass: few, studentId: 's1', today, load });
  assert.equal(list.length, 7);
  assert.ok(list.every((q) => q.unit === unit));
  // 일곱 문제로 끝나고 그만큼만 받는다
  const seven = list.map((q) => q.id);
  const student = solve({ cash: 0 }, seven.map(() => true), { klass: few, ids: seven });
  assert.deepEqual([student.cash, student.quizDay.paid, quizDone(student.quizDay)], [14, 14, true]);
  await assert.rejects(todayQuiz({ klass: { ...klass, quiz: { ...quiz, subjects: [] } }, studentId: 's1', today, load }), /문제를 찾지 못했어요/);
  // 과목을 많이 골라도 문제 수보다 많은 묶음을 받지 않는다
  asked.length = 0;
  await todayQuiz({ klass: { ...klass, quiz: { ...quiz, semester: 0, subjects: ['korean', 'math', 'social', 'science', 'english'] } }, studentId: 's1', today, load });
  assert.equal(asked.filter((name) => name !== 'index').length, 3);
});

test('다 풀었을 때 한 번만, 맞힌 만큼 준다', () => {
  const start = { cash: 10.5, rpg: { tickets: 2, name: '하나' } };
  const two = solve(start, [true, false]);
  assert.deepEqual([two.cash, two.rpg.tickets, two.quizDay.paid], [10.5, 2, undefined]);
  const end = solve(start, [true, false, true]);
  assert.deepEqual(end.quizDay, { date: today, ids, done: 3, ok: 2, paid: 4, tickets: 0 });
  assert.deepEqual([end.cash, end.rpg.tickets], [14.5, 2]);
  const all = solve(start, [true, true, true]);
  assert.deepEqual([all.cash, all.quizDay.tickets, all.rpg], [16.5, 1, { tickets: 3, name: '하나' }]);
  // 다 틀리면 돈과 전투권 칸을 건드리지 않는다
  const none = answerQuiz({ student: solve(start, [false, false]), klass, today, ids, at: 2, correct: false });
  assert.deepEqual(Object.keys(none), ['quizDay']);
  // 용사가 없는 학생도 미션 승인과 같이 전투권을 받는다
  assert.deepEqual(solve({ cash: 0 }, [true, true, true]).rpg, { tickets: 1 });
});

test('전투권은 10장까지만', () => {
  const full = solve({ cash: 0, rpg: { tickets: 10 } }, [true, true, true]);
  assert.deepEqual([full.rpg.tickets, full.quizDay.tickets, full.cash], [10, 0, 6]);
  const nine = solve({ cash: 0, rpg: { tickets: 9 } }, [true, true, true], { klass: { ...klass, quiz: { ...quiz, tickets: 3 } } });
  assert.deepEqual([nine.rpg.tickets, nine.quizDay.tickets], [10, 1]);
});

test('같은 답을 두 번 보내거나, 다 푼 뒤에 또 보내거나, 꺼진 뒤에 보내면 저장하지 않는다', () => {
  const one = solve({ cash: 0 }, [true]);
  const send = (student, at, more = {}) => answerQuiz({ student, klass, today, ids, at, correct: true, ...more });
  assert.match(send(one, 0), /이미 답한 문제/);
  assert.match(send(one, 2), /이미 답한 문제/);
  assert.match(send(one, 1, { ids: ['b-1', 'b-2', 'b-3'] }), /이미 답한 문제/); // 다른 창이 다른 문제로 시작했을 때
  const end = solve({ cash: 0 }, [true, true, true]);
  assert.match(send(end, 2), /이미 다 풀었어요/);
  assert.match(send(end, 3), /이미 다 풀었어요/);
  assert.match(send(one, 1, { klass: { ...klass, quiz: { ...quiz, on: false } } }), /껐어요/);
});

test('푸는 도중 설정이 바뀌면 문제는 그대로, 상금은 다 푼 때의 설정으로', () => {
  const one = solve({ cash: 0 }, [true]);
  const changed = { ...klass, quiz: { ...quiz, count: 10, reward: 7, tickets: 2 } };
  const two = { ...one, ...answerQuiz({ student: one, klass: changed, today, ids, at: 1, correct: true }) };
  const end = answerQuiz({ student: two, klass: changed, today, ids, at: 2, correct: true });
  assert.deepEqual([end.quizDay.ids, end.quizDay.paid, end.quizDay.tickets, end.cash], [ids, 21, 2, 21]);
});

test('날짜가 바뀌면 처음부터', () => {
  const end = solve({ cash: 0 }, [true, true, true]);
  assert.equal(quizDayOf(end, '2026-12-26'), null);
  const next = answerQuiz({ student: end, klass, today: '2026-12-26', ids: ['z-1', 'z-2'], at: 0, correct: false });
  assert.deepEqual(next, { quizDay: { date: '2026-12-26', ids: ['z-1', 'z-2'], done: 1, ok: 0 } });
  assert.equal(quizDayOf({ quizDay: { date: '2026-12-26' } }, '2026-12-26'), null, '망가진 기록은 없는 것으로 본다');
});

test('저장소까지 붙여서: 두 창이 한꺼번에 마지막 답을 보내도 돈은 한 번, 다음 날에는 지난 지급 기록이 남지 않는다', async () => {
  const classRef = doc({}, 'classes', 'demo'), ref = doc({}, 'classes', 'demo', 'students', 's1');
  const stop = onSnapshot(ref, () => {});
  await updateDoc(classRef, { quiz });
  const read = async () => (await getDoc(ref)).data();
  const send = (at, date = today) => runTransaction({}, async (tx) => {
    const student = (await tx.get(ref)).data();
    const patch = answerQuiz({ student, klass: (await getDoc(classRef)).data(), today: date, ids, at, correct: true });
    if (typeof patch === 'string') throw new Error(patch);
    tx.update(ref, patch);
  });
  const before = await read();
  await send(0); await send(1);
  assert.equal((await read()).cash, before.cash);
  const results = await Promise.allSettled([send(2), send(2), send(2)]);
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected', 'rejected']);
  const after = await read();
  assert.equal(after.cash, before.cash + 6);
  assert.equal(after.rpg.tickets, before.rpg.tickets + 1);
  assert.equal(after.rpg.name, before.rpg.name);
  assert.equal(after.quizDay.paid, 6);
  await send(0, '2026-12-26');
  assert.deepEqual((await read()).quizDay, { date: '2026-12-26', ids, done: 1, ok: 1 });
  assert.equal((await read()).cash, after.cash);
  stop();
});
