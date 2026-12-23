// 한정 상인 — 주마다 하루 오고, 12주 동안 같은 물건을 다시 팔지 않는다.
// 설계: docs/2026-12-23-hero-room-new-features.md (B-4)
import { HERO_LIMITED_GEAR, heroDateKey, seededRandom } from './hero.js';
import { heroEventOn } from './heroPlus.js';
import { LIMITED_FURNITURE } from './items.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MERCHANT_ROTATION = 12;

/** 1970-01-05(월)부터 센 주 번호. 해가 바뀌어도 끊기지 않아 12주 돌림이 어긋나지 않는다. */
export function weekIndex(date = new Date()) {
  const days = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS);
  return Math.floor((days - 4) / 7);
}

/** 이번 주에 상인이 오는 요일(1 월 ~ 5 금). 학급 id 와 주 번호로 정해져 반 전체가 같다. */
export function merchantWeekday(classId, date = new Date()) {
  return 1 + Math.floor(seededRandom(`${classId}:merchant:${weekIndex(date)}`)() * 5);
}

/** 오늘 상인이 왔는지: 정해진 요일이거나 선생님이 단추로 불렀거나. */
export function merchantOpen(klass, date = new Date()) {
  return heroEventOn(klass, 'merchant', heroDateKey(date)) || date.getDay() === merchantWeekday(klass?.id || '', date);
}

/** 그 주의 물건 3개: 가구 둘(노을빛 하나·바다빛 하나)과 장비 하나. */
export function merchantStock(date = new Date()) {
  const turn = ((weekIndex(date) % MERCHANT_ROTATION) + MERCHANT_ROTATION) % MERCHANT_ROTATION;
  const slot = turn % 6;
  const series = (Math.floor(turn / 6) + turn) % 2;
  return {
    furniture: [LIMITED_FURNITURE[turn], LIMITED_FURNITURE[12 + ((turn + 5) % 12)]],
    gear: HERO_LIMITED_GEAR[series * 6 + slot],
  };
}

/** 이미 산 한정 물건인지(한 사람이 물건마다 하나만). */
export const limitedBought = (student, itemId) => Boolean(student?.limitedGot?.[itemId]);

/** 한정 물건을 산 뒤의 limitedGot. */
export const withLimited = (student, itemId, today) => ({ ...(student?.limitedGot || {}), [itemId]: today });
