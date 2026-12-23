// 용사 전투 한 판의 계산을 한 곳에 모은다 — 요일 규칙·속성·세트·자세·물약.
// 설계: docs/2026-12-23-hero-room-new-features.md (B-1, B-2)
// 용사 전투(HeroPage)에만 쓴다. 화면 표시와 거래가 같은 함수를 불러야 숫자가 어긋나지 않는다.
import { HERO_ITEM_MAP, HERO_SLOTS, battleChance, heroBattlePower, heroSpecialValue, normalizeHero } from './hero.js';
import { heroDayChanceBonus } from './heroPlus.js';

const clamp01 = (value) => Math.max(0, Math.min(1, value));
const kindIndexOf = (monster) => (Number.isInteger(monster?.kindIndex) ? monster.kindIndex : 0);

/* ===== 자세 ===== */
// 공격은 기습을, 기습은 방어를, 방어는 공격을 이긴다.
export const STANCES = [
  { id: 'attack', name: '공격', desc: '힘껏 쳐요. 기습을 이겨요.', beats: 'ambush' },
  { id: 'guard', name: '방어', desc: '막고 받아쳐요. 공격을 이겨요.', beats: 'attack' },
  { id: 'ambush', name: '기습', desc: '빈틈을 노려요. 방어를 이겨요.', beats: 'guard' },
];
export const STANCE_MAP = Object.fromEntries(STANCES.map((stance) => [stance.id, stance]));
export const STANCE_CHANCE = { win: 15, draw: 0, lose: -10 }; // 승률에 더하는 %p
export const STANCE_BOSS_DAMAGE = 25; // 자세로 이긴 보스전의 피해 +25%
// 같은 종과 한 판 싸워 보면 버릇이 보인다. 종마다 20단계에 한 번 나와서, 3판으로 두면 지지 않는 아이는 61단계까지 못 본다.
export const HABIT_REVEAL_AFTER = 1;

export function stanceOutcome(mine, theirs) {
  if (mine === theirs) return 'draw';
  return STANCE_MAP[mine]?.beats === theirs ? 'win' : 'lose';
}

/** 그 몬스터가 자주 쓰는 자세. */
export const monsterHabit = (monster) => STANCES[kindIndexOf(monster) % 3].id;

/** 자주 쓰는 자세 60%(보스는 50%), 나머지는 똑같이 나눈다. */
export function monsterStanceWeights(monster) {
  const habit = monsterHabit(monster);
  const main = monster?.boss ? 0.5 : 0.6;
  return Object.fromEntries(STANCES.map((stance) => [stance.id, stance.id === habit ? main : (1 - main) / 2]));
}

/** 이번 판에 몬스터가 쓸 자세. 승패 주사위처럼 거래 밖에서 한 번만 굴린다. */
export function rollMonsterStance(monster, roll = Math.random()) {
  const weights = monsterStanceWeights(monster);
  let rest = roll;
  for (const stance of STANCES) {
    rest -= weights[stance.id];
    if (rest < 0) return stance.id;
  }
  return STANCES[STANCES.length - 1].id;
}

const monsterKind = (monster) => monster?.visual?.kind || '';
export const monsterFights = (rpg, monster) => Math.max(0, Math.floor(Number(rpg?.monsterLog?.[monsterKind(monster)]) || 0));
export const habitKnown = (rpg, monster) => monsterFights(rpg, monster) >= HABIT_REVEAL_AFTER;

/** 그 종과 싸운 횟수를 하나 올린 새 monsterLog. */
export function bumpMonsterLog(rpg, monster) {
  const kind = monsterKind(monster);
  const log = rpg?.monsterLog && typeof rpg.monsterLog === 'object' ? rpg.monsterLog : {};
  return kind ? { ...log, [kind]: monsterFights(rpg, monster) + 1 } : log;
}

export const stanceChance = (chance, outcome) => clamp01(chance + (STANCE_CHANCE[outcome] || 0) / 100);
export const stanceBossDamage = (damage, outcome) => (
  outcome === 'win' ? Math.floor((damage * (100 + STANCE_BOSS_DAMAGE)) / 100) : damage
);

/* ===== 속성과 세트 ===== */
// 불은 풀을, 풀은 물을, 물은 불을 이긴다.
export const ELEMENTS = [
  { id: 'fire', name: '불', beats: 'grass' },
  { id: 'water', name: '물', beats: 'fire' },
  { id: 'grass', name: '풀', beats: 'water' },
];
export const ELEMENT_MAP = Object.fromEntries(ELEMENTS.map((element) => [element.id, element]));
export const ELEMENT_GOOD = 3; // 유리한 속성 하나마다 전투력 +3%
export const ELEMENT_BAD = 2; // 불리한 속성 하나마다 −2%
export const ELEMENT_SET = [[7, 15], [5, 10], [3, 5]]; // 같은 속성 개수 → 전투력 %

/** 장비는 (부위 순서 + 단계) % 3, 펫은 단계 % 3. 한정 장비는 정해 둔 속성. 캐릭터는 없다. */
export function itemElement(item) {
  if (!item) return null;
  if (item.element) return item.element;
  if (item.slot === 'pet') return ELEMENTS[item.level % 3].id;
  const slotIndex = HERO_SLOTS.findIndex(([slot]) => slot === item.slot);
  return slotIndex < 0 ? null : ELEMENTS[(slotIndex + item.level) % 3].id;
}

// 몬스터 속성은 종의 생김새에 맞춰 손으로 정했다(자세 버릇과는 따로). 보스는 두 종뿐이라 단계마다 돌아가며 바뀐다.
const MONSTER_ELEMENTS = {
  slime: 'water', bat: 'grass', goblin: 'grass', boar: 'grass', spider: 'grass',
  imp: 'fire', orc: 'grass', swamp: 'water', wolf: 'water', bull: 'fire',
  plant: 'grass', mushroom: 'grass', crab: 'fire', jellyfish: 'water', dragon: 'fire',
  sphinx: 'fire', robot: 'fire', ghost: 'water', kraken: 'water', phoenix: 'fire',
};
export function monsterElement(monster) {
  if (monster?.boss) return ELEMENTS[Math.floor((Number(monster.level) || 0) / 10) % 3].id;
  return MONSTER_ELEMENTS[monster?.visual?.kind] || ELEMENTS[kindIndexOf(monster) % 3].id;
}

/** 장착한 장비 6칸과 펫의 속성들. */
export function equippedElements(raw) {
  const hero = normalizeHero(raw);
  const gear = HERO_SLOTS.map(([slot]) => {
    const item = HERO_ITEM_MAP[hero.equipment[slot]];
    return item?.slot === slot ? item : null;
  });
  const pet = HERO_ITEM_MAP[hero.pet];
  return [...gear, pet?.slot === 'pet' ? pet : null].map(itemElement).filter(Boolean);
}

/** 몬스터와의 상성: 유리한 것·불리한 것의 개수와 전투력 %. */
export function elementMatchup(raw, monster) {
  const target = monsterElement(monster);
  const mine = equippedElements(raw);
  const good = mine.filter((id) => ELEMENT_MAP[id].beats === target).length;
  const bad = mine.filter((id) => ELEMENT_MAP[target].beats === id).length;
  return { target, good, bad, percent: good * ELEMENT_GOOD - bad * ELEMENT_BAD };
}

/** 가장 많이 낀 속성과 세트 효과. */
export function elementSet(raw) {
  const mine = equippedElements(raw);
  const best = ELEMENTS.map((element) => ({ element: element.id, count: mine.filter((id) => id === element.id).length }))
    .reduce((top, entry) => (entry.count > top.count ? entry : top), { element: null, count: 0 });
  const step = ELEMENT_SET.find(([need]) => best.count >= need);
  return { ...best, percent: step ? step[1] : 0 };
}

/* ===== 한 판의 계산 ===== */
export const HERO_POTION_CHANCE = 10; // 물약 한 개: 그 판 승률 +10%p

/**
 * 내 전투력과 (자세를 고르기 전) 승률.
 * rule: 오늘의 요일 규칙, potion: 물약을 쓰는지, monsterPowerPercent: 갈림길처럼 몬스터가 세지는 %.
 */
export function heroFight({ rpg, monster, rule = null, potion = false, monsterPowerPercent = 0 }) {
  const hero = normalizeHero(rpg);
  const matchup = elementMatchup(hero, monster);
  const set = elementSet(hero);
  const percent = matchup.percent + set.percent;
  const power = Math.max(0, Math.floor((heroBattlePower(hero, rule?.boost) * (100 + percent)) / 100));
  const monsterPower = Math.max(0, Math.floor((monster.power * (100 + monsterPowerPercent)) / 100));
  const bonus = Math.max(0, heroSpecialValue(hero, 'battleChance')) + heroDayChanceBonus(rule, hero)
    + (potion ? HERO_POTION_CHANCE : 0);
  return {
    power, monsterPower, matchup, set, percent,
    chance: clamp01(battleChance(power, monsterPower) + bonus / 100),
  };
}
