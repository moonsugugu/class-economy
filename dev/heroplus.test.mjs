// 용사 추가 규칙·기록 책 확인 — node dev/heroplus.test.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
// hero.js 는 그림 파일을 import 한다. node 에서는 빈 주소로 바꿔 읽는다. Node 22.15 이상.
registerHooks({
  load: (url, context, next) => (/\.(webp|png|jpe?g|svg)$/.test(url)
    ? { format: 'module', source: 'export default ""', shortCircuit: true }
    : next(url, context)),
});
const hero = await import('../src/lib/hero.js');
const plus = await import('../src/lib/heroPlus.js');
const rec = await import('../src/lib/records.js');
const { ITEM_MAP, ITEMS, isHiddenItem } = await import('../src/lib/items.js');

/* ===== 요일 규칙 ===== */
const day = (d) => new Date(2026, 11, d, 12); // 2026-12-21 이 월요일
assert.deepEqual([21, 22, 23, 24, 25, 26, 27].map((d) => plus.heroDayRule({}, day(d))?.id || null),
  ['weapon', 'armor', 'pet', 'retry', 'prize', null, null]);
assert.equal(plus.heroDayRule({ heroDayRules: false }, day(21)), null);

// 무기의 날: 무기 칸만 2배. 평소 계산은 그대로.
const weapon = hero.HERO_GEAR_BY_SLOT.weapon[4];
const armor = hero.HERO_GEAR_BY_SLOT.armor[4];
const rpg = { character: 'hero_male', owned: ['hero_male', weapon.id, armor.id], equipment: { weapon: weapon.id, armor: armor.id } };
const base = hero.heroPower(rpg);
assert.equal(base, 12 + weapon.power + armor.power);
assert.equal(hero.heroPower(rpg, plus.HERO_DAY_RULES[1].boost), base + weapon.power);
assert.equal(hero.heroPower(rpg, plus.HERO_DAY_RULES[2].boost), Math.floor(base + armor.power * 0.5));
assert.equal(hero.heroBattlePower(rpg), hero.heroBattlePower(rpg, null));

// 펫의 날: 펫이 있어야 승률 +10%p
assert.equal(plus.heroDayChanceBonus(plus.HERO_DAY_RULES[3], { pet: 'x' }), 10);
assert.equal(plus.heroDayChanceBonus(plus.HERO_DAY_RULES[3], {}), 0);
assert.equal(plus.heroDayChanceBonus(plus.HERO_DAY_RULES[1], { pet: 'x' }), 0);
console.log('모두 통과 (요일 규칙 8개)');

/* ===== 보상 배수 ===== */
const today = '2026-12-25';
const prize = plus.HERO_DAY_RULES[5];
assert.equal(plus.heroRewardMultiplier({ klass: {}, rule: null, today, level: 5 }), 1);
assert.equal(plus.heroRewardMultiplier({ klass: {}, rule: prize, today, level: 5 }), 1.5);
// 선생님 단추는 누른 날에만 2배이고, 금요일과 겹쳐도 곱하지 않는다
assert.equal(plus.heroRewardMultiplier({ klass: { heroEvents: { doubleReward: today } }, rule: prize, today, level: 5 }), 2);
assert.equal(plus.heroRewardMultiplier({ klass: { heroEvents: { doubleReward: '2026-12-24' } }, rule: null, today, level: 5 }), 1);
// 100단계 최종 보스 보상에는 붙이지 않는다. 다른 보스에는 붙는다.
assert.equal(plus.heroRewardMultiplier({ klass: { heroEvents: { doubleReward: today } }, rule: prize, today, level: 100, boss: true }), 1);
assert.equal(plus.heroRewardMultiplier({ klass: {}, rule: prize, today, level: 90, boss: true }), 1.5);
console.log('모두 통과 (보상 배수 6개)');

/* ===== 전투권 ===== */
assert.equal(plus.addHeroTickets({ tickets: 9 }, 5), 10); // 10장이 차면 더 받지 못한다
assert.equal(plus.addHeroTickets({}, 2), 2);
assert.equal(plus.heroTicketLimit({}), 5);
assert.equal(plus.heroTicketLimit({ heroTicketLimit: 0 }), 0);
assert.equal(plus.heroMissionTickets({}), 2);
const pay = (rpgValue, klass, battleCount) => plus.heroBattlePayment({ rpg: rpgValue, klass, today, battleCount, limit: 10 });
assert.deepEqual(pay({ tickets: 3 }, {}, 9), { kind: 'free', cost: 0 });
assert.deepEqual(pay({ tickets: 3 }, {}, 10), { kind: 'ticket', cost: 0 });
assert.deepEqual(pay({ tickets: 0 }, {}, 10), { kind: 'cash', cost: 15 });
assert.deepEqual(pay({ tickets: 0 }, {}, 12), { kind: 'cash', cost: 21 });
// 하루 5장을 다 썼거나 선생님이 0으로 두면 돈을 낸다. 어제 쓴 것은 세지 않는다.
assert.equal(pay({ tickets: 3, ticketUse: { date: today, used: 5 } }, {}, 10).kind, 'cash');
assert.equal(pay({ tickets: 3, ticketUse: { date: '2026-12-24', used: 5 } }, {}, 10).kind, 'ticket');
assert.equal(pay({ tickets: 3 }, { heroTicketLimit: 0 }, 10).kind, 'cash');

const after = (rpgValue, kind, won, rule, battleCount = 10) => plus.heroBattleAfter({
  rpg: rpgValue, payment: { kind }, won, rule, today, battleCount,
});
// 전투권 판은 하루 횟수에 세지 않는다
assert.deepEqual(after({ tickets: 3, ticketUse: { date: today, used: 1 } }, 'ticket', true, null),
  { battleCount: 10, tickets: 2, ticketUse: { date: today, used: 2 } });
assert.deepEqual(after({}, 'cash', true, null), { battleCount: 11 });
assert.deepEqual(after({}, 'free', false, null, 3), { battleCount: 4 });
// 목요일: 진 판만, 3번까지, 기본 횟수 안의 판만
const retry = plus.HERO_DAY_RULES[4];
assert.deepEqual(after({}, 'free', false, retry, 3), { battleCount: 3, freeRetry: { date: today, used: 1 } });
assert.deepEqual(after({ freeRetry: { date: today, used: 3 } }, 'free', false, retry, 3), { battleCount: 4 });
assert.deepEqual(after({}, 'free', true, retry, 3), { battleCount: 4 });
assert.deepEqual(after({}, 'cash', false, retry, 10), { battleCount: 11 });
console.log('모두 통과 (전투권·무료 재도전 19개)');

/* ===== 기록 책 ===== */
const student = { records: { wins: 49 }, rpg: { clearedLevel: 23, owned: [weapon.id] }, inventory: ['room_bed'], room: { '0-0': { id: 'room_bed', rot: 0 } } };
assert.deepEqual(rec.bumpRecord(student, 'wins'), { wins: 50 });
assert.deepEqual(rec.bumpRecord({}, 'duelWins', 2), { duelWins: 2 });
const list = Object.fromEntries(rec.recordList(student).map((r) => [r.id, r]));
assert.equal(list.win1.done, true);
assert.equal(list.win50.done, false);
assert.equal(list.boss1.done, true); // 기록 책 전에 잡은 보스는 깬 단계(23 → 2마리)로 센다
assert.equal(list.boss5.current, 2);
assert.equal(list.deco30.current, 1);
assert.equal(rec.claimableRecordCount(student), 2);

// 칭호는 처음 받은 것을 바로 쓰고, 두 번 받지 못한다
const first = rec.claimRecord(student, 'win1', today);
assert.deepEqual(first.recordClaims, { win1: today });
assert.deepEqual([first.rpg.titles, first.rpg.title, first.rpg.clearedLevel], [['새내기'], '새내기', 23]);
const claimed = { ...student, ...first };
assert.equal(rec.claimRecord(claimed, 'win1', today), null);
assert.equal(rec.claimRecord(student, 'win50', today), null); // 아직 49승
assert.equal(rec.claimRecord(student, 'nope', today), null);
// 이미 고른 칭호가 있으면 바꾸지 않는다
const second = rec.claimRecord(claimed, 'boss1', today);
assert.deepEqual([second.rpg.titles, second.rpg.title], [['새내기', '보스 잡는'], '새내기']);
assert.equal(hero.heroDisplayName({ ...second.rpg, name: '하나' }), '새내기 하나');
assert.equal(hero.heroDisplayName({ clearedLevel: 23, name: '하나', title: '없는 칭호' }), '위대한 하나');
// 가구 보상은 보관함에 들어간다
const cup = rec.claimRecord({ records: { bossKills: 5 }, inventory: ['room_bed'] }, 'boss5', today);
assert.deepEqual(cup.inventory, ['room_bed', 'prize_cup_bronze']);
assert.equal(ITEM_MAP.prize_cup_bronze.hidden, true);
assert.equal(isHiddenItem('prize_cup_gold'), true);
assert.equal(ITEMS.some((item) => item.hidden), false); // 상점 목록(ITEMS)에는 비매품이 없다

// 샀다가 환불해도 수집 기록은 남는다
const bought = hero.normalizeHero({ owned: [weapon.id, armor.id] });
const refunded = hero.normalizeHero({ ...bought, owned: [weapon.id] });
assert.deepEqual(refunded.collected, [weapon.id, armor.id]);
assert.deepEqual(hero.normalizeHero({ owned: [weapon.id] }).collected, [weapon.id]); // 옛 자료는 가진 것으로 채운다
console.log('모두 통과 (기록 책 21개)');

/* ===== 시드 난수 ===== */
const a = hero.seededRandom('demo:2026-12-23');
const b = hero.seededRandom('demo:2026-12-23');
assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
assert.notEqual(hero.seededRandom('demo:2026-12-24')(), hero.seededRandom('demo:2026-12-23')());
console.log('모두 통과 (시드 난수 2개)');

/* ===== 고른 것 지키기·초기화 ===== */
// 「단계 칭호 쓰기」('')를 고른 학생은 새 칭호를 받아도 그대로다
const none = rec.claimRecord({ ...student, rpg: { ...student.rpg, titles: ['새내기'], title: '' }, recordClaims: { win1: today } }, 'boss1', today);
assert.deepEqual([none.rpg.titles, none.rpg.title], [['새내기', '보스 잡는'], '']);
// 선생님이 단계를 초기화해도 보스 수는 줄지 않는다
assert.deepEqual(rec.keepBossKills(student), { wins: 49, bossKills: 2 });
const reset = { ...student, records: rec.keepBossKills(student), rpg: { ...student.rpg, clearedLevel: 0 } };
assert.equal(rec.recordList(reset).find((r) => r.id === 'boss1').done, true);
console.log('모두 통과 (고른 것 지키기·초기화 3개)');

/* ================= 묶음 B ================= */
const fight = await import('../src/lib/heroFight.js');
const pet = await import('../src/lib/heroPet.js');
const merchant = await import('../src/lib/merchant.js');
const { LIMITED_FURNITURE } = await import('../src/lib/items.js');

/* ===== 자세 ===== */
// 공격 > 기습 > 방어 > 공격
assert.deepEqual(['ambush', 'attack', 'guard'].map((theirs) => fight.stanceOutcome('attack', theirs)), ['win', 'draw', 'lose']);
assert.deepEqual(['guard', 'ambush', 'attack'].map((theirs) => fight.stanceOutcome('ambush', theirs)), ['win', 'draw', 'lose']);
assert.deepEqual(['attack', 'guard', 'ambush'].map((theirs) => fight.stanceOutcome('guard', theirs)), ['win', 'draw', 'lose']);
// 버릇: 보통 60·20·20, 보스 50·25·25. 종마다 정해져 있고 20종이 세 자세에 고루 나뉜다.
const m1 = hero.monsterForLevel(1);
const boss10 = hero.monsterForLevel(10);
assert.equal(fight.monsterStanceWeights(m1)[fight.monsterHabit(m1)], 0.6);
assert.equal(fight.monsterStanceWeights(boss10)[fight.monsterHabit(boss10)], 0.5);
assert.equal(Object.values(fight.monsterStanceWeights(boss10)).reduce((a, b) => a + b, 0), 1);
assert.equal(fight.monsterHabit(hero.monsterForLevel(21)), fight.monsterHabit(m1)); // 같은 종(슬라임)은 같은 버릇
assert.equal(new Set(Array.from({ length: 20 }, (_, i) => fight.monsterHabit(hero.monsterForLevel(i + 1)))).size, 3);
// 주사위: 0 이면 첫 자세, 1 에 가까우면 마지막 자세. 늘 세 자세 가운데 하나.
assert.ok(fight.STANCE_MAP[fight.rollMonsterStance(m1, 0)]);
assert.ok(fight.STANCE_MAP[fight.rollMonsterStance(m1, 0.999999)]);
let habitHits = 0;
for (let i = 0; i < 1000; i += 1) if (fight.rollMonsterStance(m1, (i + 0.5) / 1000) === fight.monsterHabit(m1)) habitHits += 1;
assert.equal(habitHits, 600);
// 효과: 이기면 +15%p, 지면 −10%p, 0~1 을 넘지 않는다. 보스 피해는 이겼을 때만 +25%.
assert.equal(fight.stanceChance(0.5, 'win'), 0.65);
assert.equal(fight.stanceChance(0.5, 'draw'), 0.5);
assert.equal(fight.stanceChance(0.5, 'lose'), 0.4);
assert.equal(fight.stanceChance(0.95, 'win'), 1);
assert.equal(fight.stanceChance(0.05, 'lose'), 0);
assert.deepEqual([fight.stanceBossDamage(100, 'win'), fight.stanceBossDamage(100, 'draw')], [125, 100]);
// 한 판 싸워 보면 버릇이 보인다
let log = {};
for (let i = 0; i < fight.HABIT_REVEAL_AFTER; i += 1) { assert.equal(fight.habitKnown({ monsterLog: log }, m1), false); log = fight.bumpMonsterLog({ monsterLog: log }, m1); }
assert.equal(fight.HABIT_REVEAL_AFTER, 1);
assert.equal(fight.habitKnown({ monsterLog: log }, m1), true);
assert.equal(fight.habitKnown({ monsterLog: log }, hero.monsterForLevel(2)), false);
console.log('모두 통과 (자세 18개)');

/* ===== 속성과 세트 ===== */
const gearOf = (slot, level) => hero.HERO_GEAR_BY_SLOT[slot][level - 1];
// 장비는 (부위 순서 + 단계) % 3 — 불·물·풀 순서
assert.deepEqual([1, 2, 3].map((level) => fight.itemElement(gearOf('helmet', level))), ['water', 'grass', 'fire']);
assert.equal(fight.itemElement(gearOf('weapon', 2)), 'fire');
assert.equal(fight.itemElement(hero.HERO_PETS[2]), 'fire'); // 펫 3단계 → 3 % 3 = 0
assert.equal(fight.itemElement(hero.HERO_ITEM_MAP.hero_male), null);
// 불 장비만 여섯 칸: 단계 = (3 − 부위 순서) % 3 → 3,2,1,3,2,1
const fireLevels = [3, 2, 1, 3, 2, 1];
const fireGear = hero.HERO_SLOTS.map(([slot], i) => gearOf(slot, fireLevels[i]));
const fireHero = {
  character: 'hero_male', owned: ['hero_male', ...fireGear.map((item) => item.id)],
  equipment: Object.fromEntries(fireGear.map((item) => [item.slot, item.id])),
};
assert.deepEqual(fight.equippedElements(fireHero), Array(6).fill('fire'));
assert.deepEqual(fight.elementSet(fireHero), { element: 'fire', count: 6, percent: 10 });
assert.equal(fight.elementSet({ ...fireHero, equipment: { helmet: fireGear[0].id, weapon: fireGear[1].id } }).percent, 0);
assert.equal(fight.elementSet({ ...fireHero, equipment: { helmet: fireGear[0].id, weapon: fireGear[1].id, armor: fireGear[2].id } }).percent, 5);
// 상성: 불은 풀에 유리(+3%씩), 물에 불리(−2%씩), 불끼리는 0
const grassMonster = hero.monsterForLevel(2); // 박쥐 = 풀
const waterMonster = hero.monsterForLevel(1); // 슬라임 = 물
const fireMonster = hero.monsterForLevel(6); // 임프 = 불
assert.deepEqual([grassMonster, waterMonster, fireMonster].map(fight.monsterElement), ['grass', 'water', 'fire']);
assert.equal(fight.elementMatchup(fireHero, grassMonster).percent, 18);
assert.equal(fight.elementMatchup(fireHero, waterMonster).percent, -12);
assert.equal(fight.elementMatchup(fireHero, fireMonster).percent, 0);
// 보스 속성은 단계마다 돌아간다
assert.equal(new Set([10, 20, 30].map((level) => fight.monsterElement(hero.monsterForLevel(level)))).size, 3);
// 한 판 계산: 전투력에 상성+세트 %, 물약 +10%p, 몬스터가 세지면 승률이 내려간다
const basePower = hero.heroBattlePower(fireHero);
const f = fight.heroFight({ rpg: fireHero, monster: grassMonster });
assert.equal(f.power, Math.floor((basePower * 128) / 100));
assert.equal(f.chance, hero.battleChance(f.power, grassMonster.power));
const potion = fight.heroFight({ rpg: fireHero, monster: grassMonster, potion: true });
assert.ok(Math.abs(potion.chance - Math.min(1, f.chance + 0.1)) < 1e-9);
assert.ok(fight.heroFight({ rpg: fireHero, monster: grassMonster, monsterPowerPercent: 40 }).chance < f.chance);
assert.equal(fight.heroFight({ rpg: fireHero, monster: grassMonster, monsterPowerPercent: 40 }).monsterPower, Math.floor(grassMonster.power * 1.4));
// 장비가 없어도 죽지 않는다
assert.equal(fight.heroFight({ rpg: {}, monster: m1 }).chance, 0);
console.log('모두 통과 (속성·세트 17개)');

/* ===== 펫 ===== */
assert.deepEqual([0, 19, 20, 69, 70, 500].map((xp) => pet.petStage(xp).name), ['아기', '아기', '자람', '자람', '다 자람', '다 자람']);
const petId = hero.HERO_PETS[0].id;
let petRpg = { character: 'hero_male', owned: ['hero_male', petId], pet: petId };
const powerBaby = hero.heroPower(petRpg);
// 하루: 쓰다듬기 1번(+1), 먹이 3번(+2씩) → 7
const careDay = (rpgValue, date) => {
  let next = { ...rpgValue, petCare: pet.patPet(rpgValue, petId, date) };
  assert.equal(pet.patPet(next, petId, date), null); // 하루 한 번
  for (let i = 0; i < 3; i += 1) next = { ...next, petCare: pet.feedPet(next, petId, date) };
  assert.equal(pet.feedPet(next, petId, date), null); // 하루 세 번
  return next;
};
petRpg = careDay(petRpg, '2026-12-21');
assert.equal(pet.petCareOf(petRpg).xp, 7);
petRpg = careDay(careDay(petRpg, '2026-12-22'), '2026-12-23');
assert.equal(pet.petStage(pet.petCareOf(petRpg).xp).name, '자람'); // 사흘째에 자란다
assert.equal(hero.heroPower(petRpg), powerBaby + 6);
for (let d = 24; d <= 30; d += 1) petRpg = careDay(petRpg, `2026-12-${d}`);
assert.equal(pet.petStage(pet.petCareOf(petRpg).xp).name, '다 자람'); // 열흘째에 다 자란다
assert.equal(hero.heroPower(petRpg), powerBaby + 15);
assert.equal(pet.petNextStage(pet.petCareOf(petRpg).xp), null);
// 다른 펫으로 바꾸면 그 펫의 성장으로 계산한다. 펫이 없으면 0.
assert.equal(pet.petGrowthPower({ ...petRpg, pet: hero.HERO_PETS[1].id }), 0);
assert.equal(pet.petGrowthPower({ ...petRpg, pet: null }), 0);
// normalizeHero 를 거쳐도 성장 기록이 남는다
assert.equal(pet.petCareOf(hero.normalizeHero(petRpg)).xp, 70);
console.log('모두 통과 (펫 키우기 13개)');

/* ===== 한정 상인 ===== */
assert.equal(LIMITED_FURNITURE.length, 24);
assert.equal(hero.HERO_LIMITED_GEAR.length, 12);
assert.ok(LIMITED_FURNITURE.every((item) => ITEM_MAP[item.id] && item.hidden && item.limited));
assert.equal(ITEM_MAP.ltd_sunset_room_bed.price, ITEM_MAP.room_bed.price * 2);
assert.ok(hero.HERO_LIMITED_GEAR.every((item) => hero.HERO_ITEM_MAP[item.id] && !hero.HERO_ITEMS.includes(item)));
assert.ok(hero.HERO_LIMITED_GEAR.every((item) => !hero.HERO_GEAR_BY_SLOT[item.slot].includes(item))); // 오늘 상점에는 안 나온다
// 값은 같은 등급 평균의 1.3배, 속성은 같은 단계 보통 장비와 다르다
const ltd = hero.HERO_ITEM_MAP.hero_ltd_star_weapon;
const rareWeapons = hero.HERO_GEAR_BY_SLOT.weapon.filter((item) => item.rarity === ltd.rarity);
assert.equal(ltd.price, Math.round((rareWeapons.reduce((sum, item) => sum + item.price, 0) / rareWeapons.length) * 1.3));
assert.notEqual(fight.itemElement(ltd), fight.itemElement(gearOf('weapon', ltd.level)));
// 12주 동안 같은 물건이 다시 나오지 않고, 36개가 한 번씩 나온다
const monday = new Date(2026, 11, 21, 12);
const seen = [];
for (let w = 0; w < 12; w += 1) {
  const stock = merchant.merchantStock(new Date(monday.getTime() + w * 7 * 86400000));
  seen.push(stock.furniture[0].id, stock.furniture[1].id, stock.gear.id);
  assert.notEqual(stock.furniture[0].model, stock.furniture[1].model);
}
assert.equal(new Set(seen).size, 36);
// 같은 주 안에서는 물건이 같고, 월요일에 바뀐다(해가 바뀌는 주도)
const stockIds = (date) => JSON.stringify(merchant.merchantStock(date).furniture.map((item) => item.id));
assert.equal(stockIds(new Date(2026, 11, 28, 9)), stockIds(new Date(2027, 0, 3, 23)));
assert.notEqual(stockIds(new Date(2027, 0, 3, 23)), stockIds(new Date(2027, 0, 4, 0)));
// 오는 날은 월~금 가운데 하루이고 반 전체가 같다. 선생님이 부르면 그날도 온다.
const klassA = { id: 'classA' };
const openDays = [21, 22, 23, 24, 25, 26, 27].filter((d) => merchant.merchantOpen(klassA, day(d)));
assert.equal(openDays.length, 1);
assert.ok(openDays[0] <= 25);
const closedDay = [21, 22, 23, 24, 25].find((d) => !merchant.merchantOpen(klassA, day(d)));
assert.equal(merchant.merchantOpen({ ...klassA, heroEvents: { merchant: `2026-12-${closedDay}` } }, day(closedDay)), true);
// 한 사람이 물건마다 하나만
assert.equal(merchant.limitedBought({}, ltd.id), false);
assert.equal(merchant.limitedBought({ limitedGot: merchant.withLimited({}, ltd.id, today) }, ltd.id), true);
console.log('모두 통과 (한정 상인 16개)');

// 펫 모습: 성장 단계에 따라 크기가 달라지고, 펫이 없으면 null
assert.equal(hero.heroPetLook({ character: 'hero_male' }), null);
assert.deepEqual([hero.heroPetLook(petRpg).stage, hero.heroPetLook(petRpg).scale], [2, 1.15]);
assert.equal(hero.heroPetLook({ character: 'hero_male', owned: [petId], pet: petId }).scale, 0.85);
console.log('모두 통과 (펫 모습 3개)');

/* ================= 묶음 C ================= */
const sp = await import('../src/lib/spacePlus.js');
const garden = await import('../src/lib/garden.js');

/* ===== 공간 점수와 등급 ===== */
assert.equal(sp.spaceScore({}), 0);
assert.equal(sp.spaceScore(undefined), 0);
// 침대 2 + 소파 1 = 3개, 2종 → 3 + 4 = 7. 조명이 있으면 +5(조명도 물건 1개·1종으로 센다).
const roomA = { '0-0': { id: 'room_bed', rot: 0 }, '0-3': { id: 'room_bed', rot: 0 }, '3-0': 'room_sofa' };
assert.equal(sp.spaceScore(roomA), 7);
const lightId = ITEMS.find((item) => item.slot === 'light').id;
assert.equal(sp.spaceScore({ ...roomA, '5-5': { id: lightId, rot: 0 } }), 7 + 1 + 2 + 5);
assert.equal(sp.spaceScore({ '0-0': { id: '없는물건', rot: 0 } }), 0);
// 전체 = 공간 합 + 세트 × 10 + 벽지·바닥 3씩
const { SETS } = await import('../src/lib/items.js');
const decorator = { room: roomA, garden: roomA, inventory: [...SETS[0].items], roomSkin: { wall: 'wall_sky', floor: 'floor_wood' } };
assert.equal(sp.totalSpaceScore(decorator), 7 + 7 + 10 + 3 + 3);
assert.equal(sp.totalSpaceScore({}), 0);
assert.deepEqual([0, 39, 40, 100, 200, 349, 350, 9999].map((score) => sp.spaceGrade(score).name),
  ['새싹', '새싹', '아늑', '근사', '멋짐', '멋짐', '으뜸', '으뜸']);
assert.equal(sp.spaceNextGrade(30).from, 40);
assert.equal(sp.spaceNextGrade(350), null);
// 등급 기록: 30점이면 아직, 40점이면 벽지. 으뜸은 바닥과 칭호를 함께.
const gradeList = Object.fromEntries(rec.recordList(decorator).map((r) => [r.id, r]));
assert.equal(gradeList.space1.done, false);
const rich = { ...decorator, room: Object.fromEntries(ITEMS.filter((item) => item.slot === 'room').slice(0, 40).map((item, i) => [`${Math.floor(i / 8)}-${i % 8}`, { id: item.id, rot: 0 }])) };
assert.ok(sp.totalSpaceScore(rich) >= 100);
assert.deepEqual(rec.claimRecord(rich, 'space1', today).inventory.slice(-1), ['wall_grade_cozy']);
const topStudent = { records: {}, inventory: ['x'], rpg: { titles: ['새내기'], title: '새내기' } };
const top = rec.RECORDS.find((r) => r.id === 'space4');
const topPatch = rec.claimRecord({ ...topStudent, room: rich.room, largeRoom: rich.room, cafe: rich.room, garden: rich.room }, 'space4', today);
assert.equal(top.target, 350);
assert.deepEqual(topPatch.inventory, ['x', 'floor_grade_star']);
assert.deepEqual([topPatch.rpg.titles, topPatch.rpg.title], [['새내기', '공간 으뜸'], '새내기']);
assert.equal(rec.recordRewards(top).length, 2);
assert.ok(['wall_grade_cozy', 'floor_grade_star', 'contest_cup_gold', 'garden_starflower'].every((id) => ITEM_MAP[id].hidden));
console.log('모두 통과 (공간 점수·등급 18개)');

/* ===== 꾸미기 대회 ===== */
const week = '2026-W52';
const entries = [
  { sid: 'a', weekKey: week, name: '가', at: 300 },
  { sid: 'b', weekKey: week, name: '나', at: 100 },
  { sid: 'c', weekKey: week, name: '다', at: 200 },
  { sid: 'old', weekKey: '2026-W51', name: '지난주', at: 1 },
];
const votes = [
  { sid: 'a', weekKey: week, picks: ['a', 'b', 'c'] }, // 자기 표는 버린다
  { sid: 'b', weekKey: week, picks: ['a', 'a', 'c', 'old', 'zzz'] }, // 겹친 표·출품 안 한 사람은 버린다
  { sid: 'd', weekKey: week, picks: ['a', 'b', 'c', 'b'] },
  { sid: 'e', weekKey: '2026-W51', picks: ['b', 'b'] }, // 지난주 표
];
assert.deepEqual(sp.contestRanking(entries, votes, week).map((e) => [e.sid, e.votes]), [['c', 3], ['b', 2], ['a', 2]]); // 2표 동점은 먼저 낸 b
assert.deepEqual(sp.contestWinners(entries, votes, week), [
  { sid: 'c', name: '다', votes: 3, rank: 1 }, { sid: 'b', name: '나', votes: 2, rank: 2 }, { sid: 'a', name: '가', votes: 2, rank: 3 },
]);
assert.deepEqual(sp.contestWinners([], votes, week), []);
assert.deepEqual(sp.validPicks(['x', 'me', 'y', 'z', 'w'], 'me', ['x', 'y', 'z', 'w', 'me']), ['x', 'y', 'z']);
assert.deepEqual(sp.contestPrizes({}), [0, 0, 0]);
assert.deepEqual(sp.contestPrizes({ decoPrize: 50 }), [50, 25, 12]);
assert.equal(sp.CONTEST_THEMES.length, 12);
console.log('모두 통과 (꾸미기 대회 7개)');

/* ===== 보물찾기 ===== */
const ids8 = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'];
const hosts = sp.treasureHosts('demo', today, ids8);
assert.equal(new Set(hosts).size, 3);
assert.deepEqual(sp.treasureHosts('demo', today, [...ids8].reverse()), hosts); // 순서가 달라도 반 전체가 같다
assert.notDeepEqual(sp.treasureHosts('demo', '2026-12-26', ids8).concat(sp.treasureHosts('demo', '2026-12-27', ids8)), hosts.concat(hosts));
assert.equal(sp.treasureHosts('demo', today, ['s1', 's2']).length, 2);
// 보물은 가구가 없는 칸에 놓인다
const { occupancyOf, normalizeRoom } = await import('../src/lib/items.js');
const cell = sp.treasureCell('demo', today, hosts[0], roomA);
assert.equal(occupancyOf(normalizeRoom(roomA))[cell], undefined);
assert.equal(sp.treasureCell('demo', today, hosts[0], roomA), cell);
assert.match(sp.treasureCell('demo', today, hosts[0], undefined), /^[0-5]-[0-7]$/);
// 내 방 보물은 못 찾고, 같은 보물을 두 번 못 찾고, 다 찾으면 complete
const me = hosts[0];
assert.equal(sp.claimTreasure({ student: {}, myId: me, hostId: me, hosts, today }), null);
assert.equal(sp.claimTreasure({ student: {}, myId: me, hostId: 'nobody', hosts, today }), null);
const t1 = sp.claimTreasure({ student: {}, myId: me, hostId: hosts[1], hosts, today });
assert.deepEqual([t1.treasure.found, t1.complete], [[hosts[1]], false]);
assert.equal(sp.claimTreasure({ student: t1, myId: me, hostId: hosts[1], hosts, today }), null);
assert.equal(sp.claimTreasure({ student: t1, myId: me, hostId: hosts[2], hosts, today }).complete, true); // 내 방 것을 빼면 2개
const outsider = ids8.find((id) => !hosts.includes(id));
assert.equal(sp.claimTreasure({ student: t1, myId: outsider, hostId: hosts[2], hosts, today }).complete, false); // 3개를 다 찾아야
// 어제 찾은 것은 세지 않는다
assert.deepEqual(sp.treasureFound({ treasure: { date: '2026-12-24', found: ['s1'] } }, today), []);
assert.deepEqual([sp.treasureReward({}), sp.treasureReward({ treasureReward: 0 }), sp.treasureReward({ treasureReward: 999 })], [2, 0, 20]);
console.log('모두 통과 (보물찾기 15개)');

/* ===== 정원 가꾸기 ===== */
const plot = (cell) => ({ [cell]: { id: 'garden_veg', rot: 0 } });
let farmer = { garden: { ...plot('0-0'), ...plot('1-0'), ...plot('2-0'), ...plot('3-0'), ...plot('4-0') }, room: plot('0-0'), rpg: {} };
assert.equal(garden.gardenPlots(farmer).length, 5); // 내 방에 놓은 텃밭은 세지 않는다
assert.equal(typeof garden.plantCrop(farmer, 'room:0-0', 'tomato'), 'string');
assert.equal(typeof garden.plantCrop(farmer, 'garden:0-0', '없는씨앗'), 'string');
farmer = { ...farmer, ...garden.plantCrop(farmer, 'garden:0-0', 'tomato', 1) };
assert.equal(typeof garden.plantCrop(farmer, 'garden:0-0', 'carrot'), 'string'); // 이미 심음
for (const c of ['1-0', '2-0', '3-0']) farmer = { ...farmer, ...garden.plantCrop(farmer, `garden:${c}`, 'pumpkin', 2) };
assert.equal(typeof garden.plantCrop(farmer, 'garden:4-0', 'carrot'), 'string'); // 4개까지
// 물은 하루 한 번, 하루치 자란다. 토마토는 이틀이면 다 자란다.
assert.equal(garden.canWaterOwn(farmer, '2026-12-21'), true);
farmer = { ...farmer, ...garden.waterOwn(farmer, '2026-12-21') };
assert.equal(typeof garden.waterOwn(farmer, '2026-12-21'), 'string');
assert.equal(garden.cropReady(farmer.crops['garden:0-0']), false);
// 친구가 도와주면 하루치 더. 정원마다 하루 한 명, 돕는 쪽은 하루 3곳, 같은 정원은 한 번.
const help = garden.waterFriend({ host: farmer, hostId: 'h', helper: {}, helperId: 'f', today: '2026-12-21' });
assert.deepEqual(help.helper, { waterHelp: { date: '2026-12-21', hosts: ['h'] } });
assert.deepEqual(help.host.gardenWater, { date: '2026-12-21', self: true, helper: 'f' });
farmer = { ...farmer, ...help.host };
assert.equal(garden.cropReady(farmer.crops['garden:0-0']), true);
assert.equal(farmer.crops['garden:1-0'].growth, 2);
assert.equal(typeof garden.waterFriend({ host: farmer, hostId: 'h', helper: {}, helperId: 'g', today: '2026-12-21' }), 'string');
assert.equal(typeof garden.waterFriend({ host: farmer, hostId: 'h', helper: {}, helperId: 'h', today: '2026-12-22' }), 'string');
assert.equal(typeof garden.waterFriend({ host: farmer, hostId: 'h', helper: { waterHelp: { date: '2026-12-22', hosts: ['a', 'b', 'c'] } }, helperId: 'f', today: '2026-12-22' }), 'string');
assert.equal(garden.waterHelpLeft({ waterHelp: { date: '2026-12-22', hosts: ['a'] } }, '2026-12-22'), 2);
assert.equal(garden.waterHelpLeft({ waterHelp: { date: '2026-12-21', hosts: ['a'] } }, '2026-12-22'), 3);
assert.deepEqual([garden.cropStage({ seed: 'pumpkin', growth: 0 }), garden.cropStage({ seed: 'pumpkin', growth: 3 }), garden.cropStage({ seed: 'pumpkin', growth: 5 })], [0, 1, 2]);
// 수확: 팔기 12미소 / 물약 1개. 덜 자란 것은 안 된다. 선생님이 팔기를 끄면 물약만.
assert.equal(typeof garden.harvestCrop({ student: farmer, key: 'garden:1-0', mode: 'sell', klass: {} }), 'string');
const sold = garden.harvestCrop({ student: farmer, key: 'garden:0-0', mode: 'sell', klass: {} });
assert.deepEqual([sold.cash, sold.potions, sold.item, Object.keys(sold.crops).length], [12, null, null, 3]);
assert.equal(typeof garden.harvestCrop({ student: farmer, key: 'garden:0-0', mode: 'sell', klass: { harvestSell: false } }), 'string');
assert.equal(garden.harvestCrop({ student: farmer, key: 'garden:0-0', mode: 'potion', klass: { harvestSell: false } }).potions, 1);
assert.equal(typeof garden.harvestCrop({ student: { ...farmer, rpg: { potions: 10 } }, key: 'garden:0-0', mode: 'potion', klass: {} }), 'string');
assert.equal(garden.harvestCrop({ student: { ...farmer, rpg: { potions: 9 } }, key: 'garden:0-0', mode: 'potion', klass: {} }).potions, 10);
// 별꽃은 가구로만
const star = { garden: plot('0-0'), crops: { 'garden:0-0': { seed: 'starflower', growth: 7, at: 1 } } };
assert.equal(typeof garden.harvestCrop({ student: star, key: 'garden:0-0', mode: 'sell', klass: {} }), 'string');
assert.equal(garden.harvestCrop({ student: star, key: 'garden:0-0', mode: 'item', klass: {} }).item, 'garden_starflower');
// 텃밭을 치우면 작물도 없어진 것으로 본다
assert.equal(garden.growingCrops({ ...farmer, garden: plot('1-0') }).length, 1);
assert.deepEqual(Object.keys(garden.cropsWithout(farmer, 'garden', '0-0')), ['garden:1-0', 'garden:2-0', 'garden:3-0']);
assert.equal(garden.cropsWithout(farmer, 'garden', '4-0'), null);
// 수익: 씨앗 값의 20~25% 남는다
assert.ok(garden.SEEDS.filter((seed) => seed.sell).every((seed) => (seed.sell - seed.cost) / seed.cost >= 0.2 && (seed.sell - seed.cost) / seed.cost <= 0.25));
console.log('모두 통과 (정원 가꾸기 29개)');
assert.deepEqual(garden.sceneCrops(farmer, 'garden')['0-0'], { seed: 'tomato', stage: 2, color: '#e5484d' });
assert.deepEqual(garden.sceneCrops(farmer, 'largeGarden'), {});
// 학생이 한 명 빠져도 나머지 가운데 뽑힌 순서는 그대로다
{
  const all = sp.treasureHosts('demo', today, ids8);
  const gone = ids8.find((id) => !all.includes(id));
  assert.deepEqual(sp.treasureHosts('demo', today, ids8.filter((id) => id !== gone)), all);
}

/* ================= 묶음 D ================= */
const quests = await import('../src/lib/quests.js');
const teamRaid = await import('../src/lib/teamRaid.js');
const classSpace = await import('../src/lib/classSpace.js');

/* ===== 오늘의 의뢰 ===== */
const todays = quests.dailyQuests('demo', today);
assert.equal(new Set(todays.map((q) => q.id)).size, 3);
assert.deepEqual(quests.dailyQuests('demo', today), todays);
assert.equal(new Set(Array.from({ length: 30 }, (_, i) => quests.dailyQuests('demo', `2026-11-${String(i + 1).padStart(2, '0')}`).map((q) => q.id).join())).size > 10, true);
assert.equal(quests.QUESTS.length, 9);
const [q1, q2, q3] = todays;
let quester = {};
assert.deepEqual(quests.questList(quester, 'demo', today).map((q) => [q.count, q.done, q.claimed]), [[0, false, false], [0, false, false], [0, false, false]]);
assert.equal(typeof quests.claimQuest({ student: quester, classId: 'demo', questId: q1.id, today, klass: {} }), 'string');
quester = { daily: quests.bumpQuest(quester, q1.id, today, q1.target) };
quester = { daily: quests.bumpQuest(quester, q2.id, today, q2.target + 5) }; // 넘치게 해도 목표까지만 보인다
assert.deepEqual(quests.questList(quester, 'demo', today).map((q) => [q.count, q.done]), [[q1.target, true], [q2.target, true], [0, false]]);
assert.equal(quests.claimableQuestCount(quester, 'demo', today), 2);
// 첫 보상: 전투권 1장, 돈 없음. 두 번째 보상: 전투권 1장 + 보너스 3미소(하루 한 번).
const c1 = quests.claimQuest({ student: quester, classId: 'demo', questId: q1.id, today, klass: {} });
assert.deepEqual([c1.tickets, c1.cash, c1.daily.claimed, c1.daily.bonus], [1, 0, [q1.id], false]);
quester = { daily: c1.daily };
assert.equal(typeof quests.claimQuest({ student: quester, classId: 'demo', questId: q1.id, today, klass: {} }), 'string'); // 두 번 받기
const c2 = quests.claimQuest({ student: quester, classId: 'demo', questId: q2.id, today, klass: {} });
assert.deepEqual([c2.tickets, c2.cash, c2.daily.bonus], [1, 3, true]);
quester = { daily: quests.bumpQuest({ daily: c2.daily }, q3.id, today, q3.target) };
const c3 = quests.claimQuest({ student: quester, classId: 'demo', questId: q3.id, today, klass: { questBonus: 7 } });
assert.deepEqual([c3.tickets, c3.cash], [1, 0]); // 보너스는 한 번만
assert.equal(quests.claimQuest({ student: { daily: quests.bumpQuest({}, q1.id, today, 9) }, classId: 'demo', questId: q1.id, today, klass: { questBonus: 0 } }).cash, 0);
// 오늘의 의뢰가 아닌 것은 못 받고, 어제 한 일은 세지 않는다
const other = quests.QUESTS.find((q) => !todays.includes(q));
assert.equal(typeof quests.claimQuest({ student: { daily: quests.bumpQuest({}, other.id, today, 9) }, classId: 'demo', questId: other.id, today, klass: {} }), 'string');
assert.equal(quests.questList({ daily: { ...quester.daily, date: '2026-12-24' } }, 'demo', today).every((q) => q.count === 0 && !q.claimed), true);
assert.deepEqual([quests.questBonus({}), quests.questBonus({ questBonus: 999 })], [3, 50]);
console.log('모두 통과 (오늘의 의뢰 17개)');

/* ===== 모둠 보스·소환 보스 ===== */
const split = teamRaid.autoTeams(['a', 'b', 'c', 'd', 'e', 'f', 'g'], 3);
assert.deepEqual(split.teams.map((t) => t.name), ['1모둠', '2모둠', '3모둠']);
assert.deepEqual([split.assign.a, split.assign.b, split.assign.c, split.assign.d, split.assign.g], ['t1', 't2', 't3', 't1', 't1']);
assert.equal(teamRaid.autoTeams(['a'], 99).teams.length, 10);
assert.equal(teamRaid.newTeamRaid([], week), null); // 용사가 없는 모둠
let boss = teamRaid.newTeamRaid([100, 60, 40], week);
assert.deepEqual([boss.maxHp, boss.hp, boss.weekKey], [700, 700, week]);
assert.equal(teamRaid.currentTeamRaid(boss, '2026-W53'), null); // 주가 바뀌면 새로
const hit1 = teamRaid.attackRaid({ raid: boss, studentId: 'a', power: 100, today, now: 5 });
assert.deepEqual([hit1.damage, hit1.defeated, hit1.raid.hp, hit1.raid.attacked.a], [100, false, 600, today]);
boss = hit1.raid;
assert.equal(typeof teamRaid.attackRaid({ raid: boss, studentId: 'a', power: 100, today }), 'string'); // 하루 한 번
assert.equal(teamRaid.attackRaid({ raid: boss, studentId: 'a', power: 100, today: '2026-12-26' }).raid.damage.a, 200); // 다음 날은 다시
boss = teamRaid.attackRaid({ raid: boss, studentId: 'b', power: 0, today }).raid; // 전투력이 0이어도 1은 깎는다
assert.equal(boss.hp, 599);
const kill = teamRaid.attackRaid({ raid: { ...boss, hp: 30 }, studentId: 'c', power: 500, today, now: 9 });
assert.deepEqual([kill.damage, kill.defeated, kill.raid.hp, kill.raid.defeatedAt], [30, true, 0, 9]);
assert.equal(typeof teamRaid.attackRaid({ raid: kill.raid, studentId: 'd', power: 10, today }), 'string'); // 쓰러진 보스
assert.equal(typeof teamRaid.attackRaid({ raid: null, studentId: 'd', power: 10, today }), 'string');
// 보상: 공격한 모둠원만 전투권 2장(+상금)
assert.deepEqual(teamRaid.teamRaidRewards(kill.raid, {}).map((r) => [r.studentId, r.tickets, r.cash]), [['a', 2, 0], ['b', 2, 0], ['c', 2, 0]]);
assert.equal(teamRaid.teamRaidRewards(kill.raid, { teamRaidPrize: 20 })[0].cash, 20);
// 소환 보스: 상금이 없으면 전투권 1장씩, 있으면 피해 비율대로 돈만(합계가 상금과 같다)
const summon = teamRaid.newSummonRaid([100, 100, 100], 0, today);
assert.deepEqual([summon.maxHp, summon.date, summon.reward], [180, today, 0]);
assert.equal(teamRaid.currentSummonRaid(summon, '2026-12-26'), null); // 자정이 지나면 사라진다
const s1 = teamRaid.attackRaid({ raid: summon, studentId: 'a', power: 120, today }).raid;
const s2 = teamRaid.attackRaid({ raid: s1, studentId: 'b', power: 120, today });
assert.equal(s2.defeated, true);
assert.deepEqual(teamRaid.summonRaidRewards(s2.raid).map((r) => [r.studentId, r.tickets, r.cash]), [['a', 1, 0], ['b', 1, 0]]);
const paid = teamRaid.summonRaidRewards({ ...s2.raid, reward: 100 });
assert.deepEqual(paid.map((r) => [r.studentId, r.tickets, r.cash]), [['a', 0, 67], ['b', 0, 33]]);
assert.equal(paid.reduce((total, r) => total + r.cash, 0), 100);
// 순위: 먼저 잡은 모둠 → 많이 깎은 모둠 → 보스가 없는 모둠
const teams3 = [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't4' }];
const rank = teamRaid.teamRaidRanking(teams3, {
  t1: { weekKey: week, maxHp: 100, hp: 40 }, t2: { weekKey: week, maxHp: 100, hp: 0, defeatedAt: 50 },
  t3: { weekKey: week, maxHp: 100, hp: 0, defeatedAt: 20 }, t4: { weekKey: '2026-W51', maxHp: 100, hp: 0, defeatedAt: 1 },
}, week);
assert.deepEqual(rank.map((r) => r.team.id), ['t3', 't2', 't1', 't4']);
assert.equal(teamRaid.teamMembers([{ id: 'a', teamId: 't1' }, { id: 'b' }], 't1').length, 1);
console.log('모두 통과 (모둠 보스·소환 보스 23개)');

/* ===== 학급 공간 ===== */
const giver = { inventory: ['room_bed', 'room_bed', 'room_sofa', 'wall_sky'], room: { '0-0': { id: 'room_bed', rot: 0 } } };
assert.equal(classSpace.spareCount(giver, 'room_bed'), 1);
assert.deepEqual(classSpace.donatableItems(giver).map((d) => [d.item.id, d.spare]), [['room_bed', 1], ['room_sofa', 1]]); // 벽지는 낼 수 없다
let shared = [];
const put = classSpace.placeInClassSpace({ entries: shared, cell: '2-3', itemId: 'room_bed', student: giver, myId: 'a', myName: '가', now: 1 });
const bedCells = put.writes.map((w) => w.cell);
assert.ok(bedCells.length > 1 && bedCells[0] === '2-3'); // 침대는 여러 칸을 덮는다
assert.deepEqual(put.writes[0].data, { id: 'room_bed', rot: 0, by: 'a', byName: '가', at: 1 });
assert.deepEqual(put.writes[1].data, { part: '2-3' });
assert.deepEqual(put.inventory, ['room_bed', 'room_sofa', 'wall_sky']);
shared = put.writes.map((w) => ({ cell: w.cell, ...w.data }));
assert.deepEqual(classSpace.classSpaceMap(shared), { '2-3': { id: 'room_bed', rot: 0 } });
assert.equal(classSpace.classSpaceCount(shared), 1);
// 겹치는 자리·남는 것이 없는 물건·공간 밖은 안 된다
assert.equal(typeof classSpace.placeInClassSpace({ entries: shared, cell: bedCells[1], itemId: 'room_sofa', student: giver, myId: 'a' }), 'string');
assert.equal(typeof classSpace.placeInClassSpace({ entries: shared, cell: '5-5', itemId: 'room_bed', student: { ...giver, inventory: put.inventory }, myId: 'a' }), 'string');
assert.equal(typeof classSpace.placeInClassSpace({ entries: shared, cell: '11-15', itemId: 'room_bed', student: giver, myId: 'a' }), 'string');
assert.equal(typeof classSpace.placeInClassSpace({ entries: shared, cell: '5-5', itemId: 'wall_sky', student: giver, myId: 'a' }), 'string');
// 한 사람 5개까지
const five = Array.from({ length: 5 }, (_, i) => ({ cell: `8-${i}`, id: 'room_plant', rot: 0, by: 'a' }));
assert.equal(typeof classSpace.placeInClassSpace({ entries: five, cell: '0-0', itemId: 'room_sofa', student: giver, myId: 'a' }), 'string');
assert.equal(typeof classSpace.placeInClassSpace({ entries: five, cell: '0-0', itemId: 'room_sofa', student: giver, myId: 'b' }), 'object');
// 내 것만 가져오고, 선생님은 무엇이든 치운다. 물건은 주인에게 돌아간다.
assert.equal(typeof classSpace.takeFromClassSpace({ entries: shared, cell: '2-3', myId: 'b' }), 'string');
assert.equal(typeof classSpace.takeFromClassSpace({ entries: shared, cell: bedCells[1], myId: 'a' }), 'string'); // 덮인 칸은 첫 칸이 아니다
assert.deepEqual(classSpace.takeFromClassSpace({ entries: shared, cell: '2-3', myId: 'a' }), { deletes: bedCells, owner: 'a', itemId: 'room_bed' });
assert.equal(classSpace.takeFromClassSpace({ entries: shared, cell: '2-3', myId: 'teacher', teacher: true }).owner, 'a');
assert.deepEqual([classSpace.classSpaceGoal({}), classSpace.classSpaceGoal({ classSpaceGoal: 30 }), classSpace.classSpaceGoal({ classSpaceGoal: 9999 })], [0, 30, 192]);
console.log('모두 통과 (학급 공간 19개)');

/* ================= 묶음 E ================= */
const paths = await import('../src/lib/heroPath.js');
assert.deepEqual(paths.pathChoices('demo', 10), ['main']); // 보스는 갈림이 없다
assert.deepEqual(paths.pathChoices('demo', 100), ['main']);
for (let level = 1; level <= 100; level += 1) {
  const choices = paths.pathChoices('demo', level);
  if (level % 10 === 0) continue;
  assert.equal(choices[0], 'main');
  assert.ok(['treasure', 'trap'].includes(choices[1]));
  assert.deepEqual(paths.pathChoices('demo', level), choices);
}
// 구간마다 쉼터 두 곳, 보스 단계는 아니다
for (const start of [1, 11, 91]) {
  const rests = paths.restLevels('demo', start + 4);
  assert.equal(rests.length, 2);
  assert.ok(rests.every((level) => level >= start && level < start + 9 && paths.pathChoices('demo', level).includes('rest')));
  assert.equal(Array.from({ length: 10 }, (_, i) => start + i).filter((level) => paths.pathChoices('demo', level).includes('rest')).length, 2);
}
assert.deepEqual([paths.segmentStart(1), paths.segmentStart(10), paths.segmentStart(11), paths.segmentStart(100)], [1, 1, 11, 91]);
// 그 단계에 없는 길을 고르면 큰길
const trapLevel = Array.from({ length: 9 }, (_, i) => i + 1).find((level) => paths.pathChoices('demo', level)[1] === 'trap');
const treasureLevel = Array.from({ length: 9 }, (_, i) => i + 1).find((level) => paths.pathChoices('demo', level)[1] === 'treasure');
assert.equal(paths.pathFor('demo', trapLevel, 'treasure').id, 'main');
assert.equal(paths.pathFor('demo', treasureLevel, 'treasure').id, 'treasure');
assert.equal(paths.pathFor('demo', 10, 'trap').id, 'main');
// 보물방 길: 몬스터 +40%, 보상 +30%(내림)
assert.deepEqual([paths.PATHS.treasure.monsterPowerPercent, paths.pathReward(20, paths.PATHS.treasure), paths.pathReward(15, paths.PATHS.treasure), paths.pathReward(20, paths.PATHS.main)], [40, 26, 19, 20]);
assert.equal(fight.heroFight({ rpg: fireHero, monster: grassMonster, monsterPowerPercent: paths.PATHS.treasure.monsterPowerPercent }).monsterPower, Math.floor(grassMonster.power * 1.4));
// 함정 길: 펫이 있으면 성장 +3, 없으면 전투권 1장
const petHero = { pet: 'hero_pet_2', petCare: { hero_pet_2: { xp: 10, date: today, fed: 1, petted: true } }, path: { 1: 'main' } };
const trapWin = paths.pathWin(petHero, 2, paths.PATHS.trap);
assert.deepEqual([trapWin.bonus, trapWin.petCare.hero_pet_2, trapWin.path], ['pet', { xp: 13, date: today, fed: 1, petted: true }, { 1: 'main', 2: 'trap' }]);
const noPet = paths.pathWin({ tickets: 4 }, 2, paths.PATHS.trap);
assert.deepEqual([noPet.bonus, noPet.tickets, noPet.petCare], ['ticket', 5, undefined]);
assert.deepEqual(paths.pathWin({}, 3, paths.PATHS.treasure), { path: { 3: 'treasure' }, bonus: null });
// 쉼터: 한 단계에 한 번, 물약 1개, 10개가 넘으면 안 된다
const restLevel = paths.restLevels('demo', 1)[0];
const rested = paths.restAt({ potions: 2 }, 'demo', restLevel);
assert.deepEqual([rested.potions, rested.path[restLevel]], [3, 'rest']);
assert.equal(typeof paths.restAt({ ...rested }, 'demo', restLevel), 'string');
assert.equal(typeof paths.restAt({ potions: 10 }, 'demo', restLevel), 'string');
assert.equal(typeof paths.restAt({}, 'demo', 10), 'string');
// 지도: 지나온 길·지금·앞으로
const map = paths.segmentMap('demo', 12, { path: { 11: 'trap', 12: 'rest' } });
assert.deepEqual(map.map((node) => node.level), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
assert.deepEqual(map.slice(0, 4).map((node) => [node.state, node.taken]), [['done', 'trap'], ['done', 'main'], ['now', null], ['ahead', null]]);
assert.equal(map[9].boss, true);
assert.equal(paths.segmentMap('demo', 100, {})[9].state, 'now'); // 100단계를 끝낸 뒤에도 죽지 않는다
console.log('모두 통과 (갈림길 지도 26개)');

/* ===== 보물: 다 찾은 뒤 명단이 바뀌어도 또 주지 않는다 (묶음 C 검토) ===== */
{
  const hostsA = ['h1', 'h2', 'h3'];
  let finder = {};
  for (const hostId of hostsA) {
    const got = sp.claimTreasure({ student: finder, myId: 'me', hostId, hosts: hostsA, today });
    finder = { treasure: got.treasure };
    assert.equal(got.complete, hostId === 'h3');
  }
  assert.equal(finder.treasure.done, true);
  assert.equal(sp.treasureDone(finder, today), true);
  // 주인 하나가 h4 로 바뀌어도 더 받지 못한다
  assert.equal(sp.claimTreasure({ student: finder, myId: 'me', hostId: 'h4', hosts: ['h1', 'h2', 'h4'], today }), null);
  // 다음 날은 다시 찾을 수 있다
  assert.equal(sp.claimTreasure({ student: finder, myId: 'me', hostId: 'h4', hosts: ['h1', 'h2', 'h4'], today: '2026-12-26' }).complete, false);
  // 덜 찾은 채 주인이 바뀌어도 하루 세 개를 넘지 못한다
  const two = { treasure: { date: today, found: ['h1', 'h2'] } };
  const third = sp.claimTreasure({ student: two, myId: 'me', hostId: 'h5', hosts: ['h5', 'h6', 'h7'], today });
  assert.deepEqual([third.treasure.found.length, third.complete], [3, false]);
  assert.equal(sp.claimTreasure({ student: { treasure: third.treasure }, myId: 'me', hostId: 'h6', hosts: ['h5', 'h6', 'h7'], today }), null);
}
console.log('모두 통과 (보물 중복 막기 8개)');

/* ===== 학급 공간: 가구·장식만 낼 수 있다 (묶음 D 화면 담당 보고) ===== */
{
  const petId = Object.keys(ITEM_MAP).find((id) => ITEM_MAP[id].slot === 'pet' && ITEM_MAP[id].model);
  const owner = { inventory: [petId, 'room_sofa'] };
  assert.ok(petId, '모델이 있는 펫 아이템이 있어야 이 시험이 뜻이 있다');
  assert.deepEqual(classSpace.donatableItems(owner).map((d) => d.item.id), ['room_sofa']);
  assert.equal(typeof classSpace.placeInClassSpace({ entries: [], cell: '1-1', itemId: petId, student: owner, myId: 'a', myName: '가' }), 'string');
}
console.log('모두 통과 (학급 공간 가구 판정 3개)');

/* ===== 의뢰: 날마다 용사 의뢰는 1개뿐 (묶음 D 검토) ===== */
for (let day = 1; day <= 400; day += 1) {
  const picked = quests.dailyQuests('demo', `d${day}`);
  assert.equal(picked.length, 3);
  assert.equal(new Set(picked.map((q) => q.id)).size, 3);
  assert.equal(picked.filter((q) => q.hero).length, 1); // 용사가 없어도 나머지 2개로 보너스를 받을 수 있다
}
console.log('모두 통과 (의뢰 고르기 400일)');
