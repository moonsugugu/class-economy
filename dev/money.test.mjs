// 돈 계산 확인 — node dev/money.test.mjs
import assert from 'node:assert/strict';
import { depositInterest, settleDeposit, depositClockAfterAdding } from '../src/lib/loans.js';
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
