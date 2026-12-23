// 돈 계산 확인 — node dev/money.test.mjs
import assert from 'node:assert/strict';
import { depositInterest, settleDeposit, depositClockAfterAdding } from '../src/lib/loans.js';
import { cashOf, roundCash, studentData } from '../src/lib/studentState.js';
import { registerHooks } from 'node:module';
import { allocateBossRaidRewards, carriedRaidParticipants } from '../src/lib/bossRaid.js';
// hero.js 는 그림 파일을 import 한다(Vite 가 주소로 바꿔 줌). node 에서는 빈 주소로 바꿔 읽는다. Node 22.15 이상.
registerHooks({
  load: (url, context, next) => (/\.(webp|png|jpe?g|svg)$/.test(url)
    ? { format: 'module', source: 'export default ""', shortCircuit: true }
    : next(url, context)),
});
const { heroBattleWinReward } = await import('../src/lib/hero.js');
const WEEK = 7 * 24 * 3600 * 1000, DAY = WEEK / 7, now = 1_800_000_000_000;

// 2주 반이 지난 1000 예금, 주 2%: 다 찬 2주만 정산하고 남은 반 주는 그대로 이어진다
let s = settleDeposit(1000, now - 2.5 * WEEK, 2, now);
assert.deepEqual(s, { interest: 40, deposit: 1040, startedAt: now - 0.5 * WEEK });

// 이율 0%(은행 점검 이벤트): 정산할 이자가 없으면 쌓인 기간을 건드리지 않는다 → 이율이 돌아오면 그대로 받는다
s = settleDeposit(1000, now - 2.5 * WEEK, 0, now);
assert.deepEqual(s, { interest: 0, deposit: 1000, startedAt: now - 2.5 * WEEK });
assert.equal(depositInterest(1000, s.startedAt, 2, now).interest, 40);

// 6일 된 1000 에 1000 을 더 넣는다: 있던 돈의 6일은 지키고(2000 × 3일 = 1000 × 6일) 새 돈은 지금부터
let start = depositClockAfterAdding(1000, now - 6 * DAY, 1000, now);
assert.equal(start, now - 3 * DAY);
// 받기 직전에 큰돈을 넣어도 이자가 불어나지 않는다(6일 23시간 된 100 에 100000)
start = depositClockAfterAdding(100, now - (7 * DAY - 3600_000), 100000, now);
assert.equal(depositInterest(100100, start, 2, now + 3600_000).interest, 0);
// 빈 통장·시작 시각이 없던 옛 자료는 지금부터
assert.equal(depositClockAfterAdding(0, now - 3 * WEEK, 500, now), now);
assert.equal(depositClockAfterAdding(500, 0, 500, now), now);
// 기기 시계가 뒤로 가 있어도 시작 시각이 미래로 가지 않는다
assert.equal(depositClockAfterAdding(500, now + DAY, 500, now), now);
console.log('모두 통과 (예금 정산 8개)');

// 구매·환불 거래가 쓰는 현금 읽기: 비어 있거나 숫자가 아닌 값은 0, 저장은 소수 둘째 자리까지
assert.equal(cashOf({}), 0);
assert.equal(cashOf({ cash: '12.5' }), 12.5);
assert.equal(cashOf(undefined) < 10, true); // 현금 칸이 없는 문서가 "부족" 검사를 그냥 지나가면 안 된다
assert.equal(roundCash(0.1 + 0.2), 0.3);
assert.equal(roundCash(cashOf({ cash: 1130.1 }) - 302), 828.1);
// 그사이 지워진 학생이면 알아볼 수 있는 안내로 멈춘다
assert.throws(() => studentData({ exists: () => false, data: () => undefined }), /학생 정보를 찾을 수 없어요/);
assert.deepEqual(studentData({ exists: () => true, data: () => ({ cash: 5 }) }), { cash: 5 });
console.log('모두 통과 (현금 읽기 7개)');

// 용사 전투 승리 보상: 기본 보상 × 구간 번호. 91~100단계도 10배이고, 100단계 최종 보스만 그 10배
assert.deepEqual([1, 10, 11, 81, 90, 91, 99].map((level) => heroBattleWinReward(level, level % 10 === 0, 10)), [10, 10, 20, 90, 90, 100, 100]);
assert.equal(heroBattleWinReward(100, true, 10), 1000);
assert.equal(heroBattleWinReward(100, false, 10), 100);
assert.equal(heroBattleWinReward(95, false, 0), 0);

// 보스레이드: 어제 기여도를 오늘로 옮기면 '오늘 공격했는지'만 풀리고 피해량은 남는다
const yesterday = [
  { id: 'a', studentId: 'a', studentName: '가', damage: 500, attacks: 1, attacked: true, lastDamage: 500 },
  { id: 'b', studentName: '나', damage: 300, attacks: 1, attacked: true },
  { id: 'c', studentId: 'c', damage: 0, attacked: false },
];
const carried = carriedRaidParticipants(yesterday, '2026-12-22', 1);
assert.deepEqual(carried.map((p) => [p.studentId, p.damage, p.attacked, p.carriedFrom]), [['a', 500, false, '2026-12-22'], ['b', 300, false, '2026-12-22']]);
// 오늘 다 한 명(c)이 200 을 더해 잡으면, 상금 500 은 세 사람의 모든 날 기여도(500:300:200)대로 나뉜다
const paid = allocateBossRaidRewards([...carried, { studentId: 'c', studentName: '다', damage: 200 }], 500);
assert.deepEqual(paid.map((p) => [p.studentId, p.reward]), [['a', 250], ['b', 150], ['c', 100]]);
assert.equal(paid.reduce((sum, p) => sum + p.reward, 0), 500);
console.log('모두 통과 (용사 보상 4개·보스레이드 기여도 3개)');
