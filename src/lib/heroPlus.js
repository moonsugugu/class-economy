// 용사키우기 추가 규칙 — 요일 규칙·선생님 단추·전투권.
// 설계: docs/2026-12-23-hero-room-new-features.md (묶음 A)
// 모두 용사 전투(HeroPage)에만 쓴다. 친구 대결·반 보스레이드 계산은 건드리지 않는다.
import { heroDateKey, heroExtraBattleCost } from './hero.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback);
const todayCount = (entry, today) => (entry?.date === today ? Math.max(0, intOr(entry.used, 0)) : 0);

/* ===== 요일 규칙 ===== */
// getDay(): 일 0 … 토 6. 주말에는 규칙이 없다.
export const HERO_DAY_RULES = {
  1: { id: 'weapon', name: '무기의 날', desc: '무기 전투력이 2배예요.', boost: { weapon: 2 } },
  2: {
    id: 'armor', name: '방패의 날', desc: '헬멧·갑옷·장갑·신발 전투력이 1.5배예요.',
    boost: { helmet: 1.5, armor: 1.5, gloves: 1.5, shoes: 1.5 },
  },
  3: { id: 'pet', name: '펫의 날', desc: '펫과 함께 싸우면 승률이 10%p 올라요.' },
  4: { id: 'retry', name: '다시 한 번의 날', desc: '진 판은 3번까지 횟수를 쓰지 않아요.' },
  5: { id: 'prize', name: '상금의 날', desc: '이기면 보상이 1.5배예요.' },
};
export const HERO_FREE_RETRY_LIMIT = 3;
export const HERO_PET_DAY_CHANCE = 10;

/** 오늘의 요일 규칙. 선생님이 껐거나(heroDayRules === false) 주말이면 null. */
export function heroDayRule(klass, date = new Date()) {
  if (klass?.heroDayRules === false) return null;
  return HERO_DAY_RULES[date.getDay()] || null;
}

/** 펫의 날에 펫을 데리고 있으면 더해지는 승률(%p). */
export function heroDayChanceBonus(rule, rpg) {
  return rule?.id === 'pet' && rpg?.pet ? HERO_PET_DAY_CHANCE : 0;
}

/* ===== 선생님 단추 ===== */
/** 선생님 단추(heroEvents)는 누른 날에만 켜진 것으로 본다. */
export function heroEventOn(klass, type, today = heroDateKey()) {
  return Boolean(today) && klass?.heroEvents?.[type] === today;
}

/** 승리 보상 배수. 선생님 단추 2배가 금요일 1.5배보다 먼저이고 둘을 곱하지 않는다. 100단계 최종 보스에는 붙이지 않는다. */
export function heroRewardMultiplier({ klass, rule, today = heroDateKey(), level, boss }) {
  if (boss && Number(level) === 100) return 1;
  if (heroEventOn(klass, 'doubleReward', today)) return 2;
  return rule?.id === 'prize' ? 1.5 : 1;
}

/* ===== 전투권 ===== */
export const HERO_TICKET_MAX = 10;
export const heroTickets = (rpg) => clamp(intOr(rpg?.tickets, 0), 0, HERO_TICKET_MAX);
/** 전투권을 더한 뒤의 장수. 10장이 차면 더 받지 못한다. */
export const addHeroTickets = (rpg, count) => clamp(heroTickets(rpg) + Math.max(0, intOr(count, 0)), 0, HERO_TICKET_MAX);
/** 하루에 쓸 수 있는 전투권(학급 설정, 기본 5). 0이면 전투권을 쓸 수 없다. */
export const heroTicketLimit = (klass) => clamp(intOr(klass?.heroTicketLimit, 5), 0, HERO_TICKET_MAX);
/** 미션 하나를 승인받을 때 주는 전투권(학급 설정, 기본 2). */
export const heroMissionTickets = (klass) => clamp(intOr(klass?.heroMissionTickets, 2), 0, 5);
export const heroTicketsUsed = (rpg, today) => todayCount(rpg?.ticketUse, today);
export const heroFreeRetryUsed = (rpg, today) => todayCount(rpg?.freeRetry, today);

/**
 * 이번 판을 무엇으로 치르는지. 기본 횟수 안이면 그냥(free), 다 썼으면 전투권 먼저(ticket), 없으면 돈(cash).
 * battleCount 는 오늘 쓴 횟수(날짜가 바뀌었으면 0).
 */
export function heroBattlePayment({ rpg, klass, today, battleCount, limit }) {
  if (battleCount < limit) return { kind: 'free', cost: 0 };
  if (heroTickets(rpg) > 0 && heroTicketsUsed(rpg, today) < heroTicketLimit(klass)) return { kind: 'ticket', cost: 0 };
  return { kind: 'cash', cost: heroExtraBattleCost(battleCount, limit) };
}

/**
 * 한 판이 끝난 뒤 rpg 에 덮어쓸 횟수·전투권·무료 재도전 칸.
 * 전투권으로 한 판과 목요일의 진 판(3번까지)은 하루 횟수에 세지 않는다.
 */
export function heroBattleAfter({ rpg, payment, won, rule, today, battleCount }) {
  if (payment.kind === 'ticket') {
    return {
      battleCount,
      tickets: heroTickets(rpg) - 1,
      ticketUse: { date: today, used: heroTicketsUsed(rpg, today) + 1 },
    };
  }
  const retried = heroFreeRetryUsed(rpg, today);
  if (payment.kind === 'free' && !won && rule?.id === 'retry' && retried < HERO_FREE_RETRY_LIMIT) {
    return { battleCount, freeRetry: { date: today, used: retried + 1 } };
  }
  return { battleCount: battleCount + 1 };
}
