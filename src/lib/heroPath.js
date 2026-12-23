// 갈림길 지도 — 100단계 위에 길 고르기를 얹는다. 단계(clearedLevel)는 그대로 둔다.
// 설계: docs/2026-12-23-hero-room-new-features.md (묶음 E)
import { seededRandom } from './hero.js';
import { addHeroTickets } from './heroPlus.js';
import { petCareOf } from './heroPet.js';
import { POTION_MAX, heroPotions } from './garden.js';

export const PATHS = {
  main: { id: 'main', name: '큰길', desc: '평소대로 싸워요.' },
  treasure: { id: 'treasure', name: '보물방 길', desc: '몬스터가 40% 더 세요. 이기면 보상이 30% 늘어요.', monsterPowerPercent: 40, rewardPercent: 30 },
  trap: { id: 'trap', name: '함정 길', desc: '몬스터의 버릇이 보이지 않아요. 이기면 펫이 자라거나 전투권을 얻어요.', hideHabit: true },
  rest: { id: 'rest', name: '쉼터', desc: '싸우지 않고 한 판을 써서 물약 1개를 얻어요.' },
};
export const TRAP_PET_XP = 3;
export const REST_STOPS = 2; // 10단계 한 구간의 쉼터 수

const isBoss = (level) => level % 10 === 0;
/** 그 단계가 든 구간의 첫 단계(1, 11, 21 …). */
export const segmentStart = (level) => Math.floor((Math.max(1, level) - 1) / 10) * 10 + 1;

/** 구간의 쉼터 두 곳(보스 단계 제외). 반 전체가 같다. */
export function restLevels(classId, level) {
  const start = segmentStart(level);
  const levels = Array.from({ length: 9 }, (_, index) => start + index);
  const random = seededRandom(`${classId}:rest:${start}`);
  for (let i = levels.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [levels[i], levels[j]] = [levels[j], levels[i]];
  }
  return levels.slice(0, REST_STOPS).sort((a, b) => a - b);
}

/** 그 단계에서 고를 수 있는 길 id 들. 보스(10번째)는 갈림이 없다. */
export function pathChoices(classId, level) {
  if (isBoss(level)) return ['main'];
  const side = seededRandom(`${classId}:path:${level}`)() < 0.5 ? 'treasure' : 'trap';
  return restLevels(classId, level).includes(level) ? ['main', side, 'rest'] : ['main', side];
}

/** 고른 길이 그 단계에 없으면 큰길로 본다. */
export const pathFor = (classId, level, pathId) => PATHS[pathChoices(classId, level).includes(pathId) ? pathId : 'main'];

const pathLog = (rpg) => (rpg?.path && typeof rpg.path === 'object' ? rpg.path : {});
/** 이 단계의 쉼터를 이미 썼는지. */
export const restUsed = (rpg, level) => pathLog(rpg)[level] === 'rest';

/** 보물방 길의 보상(내림). 다른 길은 그대로. */
export const pathReward = (reward, path) => Math.floor(reward * (1 + (path?.rewardPercent || 0) / 100));

/**
 * 길을 지나 이겼을 때 rpg 에 더할 것. → { path(새 기록), petCare?, tickets?, bonus: 'pet' | 'ticket' | null }
 * 함정 길: 데리고 있는 펫이 있으면 성장 +3, 없으면 전투권 1장.
 */
export function pathWin(rpg, level, path) {
  const result = { path: { ...pathLog(rpg), [level]: path.id }, bonus: null };
  if (path.id !== 'trap') return result;
  if (rpg?.pet) {
    const care = petCareOf(rpg);
    return { ...result, bonus: 'pet', petCare: { ...(rpg.petCare || {}), [rpg.pet]: { ...care, xp: care.xp + TRAP_PET_XP } } };
  }
  return { ...result, bonus: 'ticket', tickets: addHeroTickets(rpg, 1) };
}

/**
 * 쉼터에서 쉰다(단계는 오르지 않는다). 실패하면 까닭(문자열), 성공하면 { path, potions }.
 * 오늘의 한 판을 쓰는 것은 부르는 쪽에서 처리한다.
 */
export function restAt(rpg, classId, level) {
  if (!pathChoices(classId, level).includes('rest')) return '이 단계에는 쉼터가 없어요.';
  if (restUsed(rpg, level)) return '이 쉼터에서는 이미 쉬었어요.';
  if (heroPotions(rpg) >= POTION_MAX) return `물약은 ${POTION_MAX}개까지만 가질 수 있어요.`;
  return { path: { ...pathLog(rpg), [level]: 'rest' }, potions: heroPotions(rpg) + 1 };
}

/** 지금 구간의 지도: [{level, boss, choices, taken(지나온 길 id), state: 'done' | 'now' | 'ahead'}] */
export function segmentMap(classId, clearedLevel, rpg) {
  const now = Math.min(100, Math.max(0, Math.floor(Number(clearedLevel) || 0)) + 1);
  const start = segmentStart(now);
  const log = pathLog(rpg);
  return Array.from({ length: 10 }, (_, index) => {
    const level = start + index;
    return {
      level,
      boss: isBoss(level),
      choices: pathChoices(classId, level),
      taken: level < now ? (log[level] && log[level] !== 'rest' ? log[level] : 'main') : null,
      state: level < now ? 'done' : level === now ? 'now' : 'ahead',
    };
  });
}
