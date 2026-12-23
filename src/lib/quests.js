// 오늘의 의뢰 — 아홉 가지 가운데 날마다 3개(용사 의뢰 1개 + 누구나 하는 의뢰 2개). 반 전체가 같은 의뢰를 받는다.
// 설계: docs/2026-12-23-hero-room-new-features.md (D-1)
import { seededRandom } from './hero.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback);

export const QUESTS = [
  { id: 'win', label: '용사 전투에서 3번 이기기', target: 3, to: '/student/hero', hero: true },
  { id: 'boss', label: '보스 1번 공격하기', target: 1, to: '/student/hero/raid', hero: true },
  { id: 'duel', label: '친구와 2번 대결하기', target: 2, to: '/student/hero/duel', hero: true },
  { id: 'guest', label: '친구 공간에 방명록 2번 남기기', target: 2, to: '/student/visit' },
  { id: 'water', label: '친구 정원에 물 주기', target: 1, to: '/student/visit' },
  { id: 'treasure', label: '보물 1개 찾기', target: 1, to: '/student/visit' },
  { id: 'deposit', label: '예금 1번 넣기', target: 1, to: '/student/bank' },
  { id: 'pet', label: '펫 2번 돌보기', target: 2, to: '/student/hero', hero: true },
  { id: 'place', label: '내 공간에 가구 1개 놓기', target: 1, to: '/student/room' },
];
export const QUEST_MAP = Object.fromEntries(QUESTS.map((quest) => [quest.id, quest]));
export const QUEST_COUNT = 3;
export const QUEST_BONUS_AFTER = 2; // 의뢰를 2개 넘게 끝내면 보너스

/** 2개 이상 끝냈을 때 하루 한 번 주는 돈(학급 설정, 기본 3). */
export const questBonus = (klass) => clamp(intOr(klass?.questBonus, 3), 0, 50);

/**
 * 오늘의 의뢰 3개: 용사가 있어야 하는 의뢰(hero) 1개 + 누구나 할 수 있는 의뢰 2개.
 * 용사가 없거나 100단계를 끝낸 학생도 2개를 끝내 보너스를 받을 수 있어야 한다.
 */
export function dailyQuests(classId, date) {
  const pool = [...QUESTS];
  const random = seededRandom(`${classId}:quests:${date}`);
  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const heroQuest = pool.find((quest) => quest.hero);
  const open = pool.filter((quest) => !quest.hero).slice(0, QUEST_COUNT - 1);
  return pool.filter((quest) => quest === heroQuest || open.includes(quest));
}

/** 오늘 한 일. 날짜가 바뀌었으면 처음부터. */
export function dailyOf(student, today) {
  const daily = student?.daily?.date === today ? student.daily : {};
  return {
    date: today,
    c: daily.c && typeof daily.c === 'object' ? daily.c : {},
    claimed: Array.isArray(daily.claimed) ? daily.claimed : [],
    bonus: Boolean(daily.bonus),
  };
}

/** 행동 하나를 센 뒤의 daily. 각 행동의 거래에서 학생 문서의 `daily` 칸에 그대로 쓴다. */
export function bumpQuest(student, key, today, n = 1) {
  const daily = dailyOf(student, today);
  return { ...daily, c: { ...daily.c, [key]: (Number(daily.c[key]) || 0) + n } };
}

/** 오늘의 의뢰와 진행 상황. */
export function questList(student, classId, today) {
  const daily = dailyOf(student, today);
  return dailyQuests(classId, today).map((quest) => {
    const count = Math.min(quest.target, Math.max(0, Math.floor(Number(daily.c[quest.id]) || 0)));
    return { ...quest, count, done: count >= quest.target, claimed: daily.claimed.includes(quest.id) };
  });
}

/** 받을 수 있는 의뢰 보상 수(알림 숫자). */
export const claimableQuestCount = (student, classId, today) => (
  questList(student, classId, today).filter((quest) => quest.done && !quest.claimed).length
);

/**
 * 의뢰 보상 받기. 실패하면 까닭(문자열), 성공하면 { daily, tickets(전투권 수), cash(보너스 돈) }.
 * 전투권은 부르는 쪽에서 rpg.tickets = addHeroTickets(rpg, tickets) 로 넣는다.
 */
export function claimQuest({ student, classId, questId, today, klass }) {
  const quest = questList(student, classId, today).find((entry) => entry.id === questId);
  if (!quest) return '오늘의 의뢰가 아니에요.';
  if (!quest.done) return '아직 의뢰를 끝내지 못했어요.';
  if (quest.claimed) return '이미 받은 보상이에요.';
  const daily = dailyOf(student, today);
  const claimed = [...daily.claimed, questId];
  const bonusNow = !daily.bonus && claimed.length >= QUEST_BONUS_AFTER;
  return { daily: { ...daily, claimed, bonus: daily.bonus || bonusNow }, tickets: 1, cash: bonusNow ? questBonus(klass) : 0 };
}
