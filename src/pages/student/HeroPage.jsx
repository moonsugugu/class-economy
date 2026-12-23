import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import { itemPrice, refundBase } from '../../lib/pricing';
import { studentData, cashOf, roundCash, DAY_CHANGED } from '../../lib/studentState';
import {
  HERO_ITEM_MAP, HERO_SLOTS, normalizeHero, heroBattlePower, heroBattleProfile,
  monsterForLevel, battleConfig, heroDateKey, battleDamage, bossCriticalChance, heroBattleWinReward,
  criticalDamageBonus, bossCriticalMultiplier, heroDisplayName,
  HERO_ENHANCEMENT_MAX_LEVEL, heroEnhancementCost, heroEnhancementSuccessRate, heroEnhancementFor,
} from '../../lib/hero';
import {
  HERO_FREE_RETRY_LIMIT, HERO_TICKET_MAX, heroBattleAfter, heroBattlePayment, heroDayRule, heroEventOn,
  heroFreeRetryUsed, heroRewardMultiplier, heroTicketLimit, heroTickets, heroTicketsUsed,
} from '../../lib/heroPlus';
import {
  ELEMENTS, ELEMENT_MAP, ELEMENT_SET, HABIT_REVEAL_AFTER, HERO_POTION_CHANCE, STANCES, STANCE_CHANCE, STANCE_MAP,
  bumpMonsterLog, habitKnown, heroFight, itemElement, monsterFights, monsterHabit, rollMonsterStance,
  stanceBossDamage, stanceChance, stanceOutcome,
} from '../../lib/heroFight';
import {
  PET_FEED_COST, PET_FEED_LIMIT, PET_STAGES, feedPet, patPet, petCareOf, petNextStage, petStage, petToday,
} from '../../lib/heroPet';
import { heroPotions } from '../../lib/garden';
import { PATHS, TRAP_PET_XP, pathFor, pathReward, pathWin, restAt, restUsed, segmentMap } from '../../lib/heroPath';
import { bumpRecord } from '../../lib/records';
import { bumpQuest } from '../../lib/quests';
import ElementBadge from '../../components/ElementBadge.jsx';
import HeroCardVisual from '../../components/HeroCardVisual.jsx';
import { HeroItemVisual, HeroPetVisual } from '../../components/HeroItemVisual.jsx';
import HeroLoadoutList from '../../components/HeroLoadoutList.jsx';
import HeroBattleArena from '../../components/HeroBattleArena.jsx';
import HeroPathMap from '../../components/HeroPathMap.jsx';
import MonsterVisual from '../../components/MonsterVisual.jsx';
import VictoryFireworks from '../../components/VictoryFireworks.jsx';
import QuestCard from '../../components/QuestCard.jsx';
import RecordBookLink from '../../components/RecordBookLink.jsx';
import Icon from '../../components/Icon.jsx';

const REST_NEEDS_FREE = '쉼터는 오늘의 기본 도전이 남아 있을 때만 쉴 수 있어요.';
const signed = (value) => (value < 0 ? `−${-value}` : `+${value}`);
/** '방어가', '공격이' 처럼 받침에 맞는 조사를 붙인 자세 이름. */
const stanceIs = (id) => `${STANCE_MAP[id].name}${id === 'guard' ? '가' : '이'}`;

/** 자세끼리의 결과 한 줄. 전투의 승패와는 다르므로 승률이 얼마나 달라졌는지 함께 적는다. */
function stanceResultText({ stance, monsterStance, stanceOutcome: outcome }) {
  if (!STANCE_MAP[stance] || !STANCE_MAP[monsterStance]) return '';
  const theirs = STANCE_MAP[monsterStance].name;
  if (outcome === 'draw') return `몬스터도 ${theirs}! 자세는 비겼어요 (승률 그대로)`;
  return `몬스터는 ${theirs}! ${stanceIs(stance)} ${outcome === 'win' ? '통했어요' : '뚫렸어요'} (승률 ${signed(STANCE_CHANCE[outcome])}%p)`;
}

/** 옆길로 단계를 깼을 때 받은 것 한 줄. 큰길·진 판·예전 기록이면 빈 글. */
function pathResultText({ path, pathBonus, won }) {
  if (!won || !PATHS[path]) return '';
  if (path === 'treasure') return `${PATHS.treasure.name} · 보상 +${PATHS.treasure.rewardPercent}%`;
  if (path !== 'trap') return '';
  if (pathBonus === 'pet') return `${PATHS.trap.name} · 펫이 ${TRAP_PET_XP}만큼 자랐어요`;
  return `${PATHS.trap.name} · ${pathBonus === 'ticket' ? '전투권 1장을 얻었어요' : '전투권이 가득 차서 더 받지 못했어요'}`;
}

/** 세트 효과 한 줄: 지금 효과와 다음 단계. */
function elementSetText({ element, count, percent }) {
  if (!percent) return `같은 속성 ${ELEMENT_SET[ELEMENT_SET.length - 1][0]}개부터 세트 효과가 생겨요`;
  const next = [...ELEMENT_SET].reverse().find(([need]) => need > count);
  return `${ELEMENT_MAP[element].name} ${count}개 → 전투력 +${percent}%${next ? ` · ${next[0]}개면 +${next[1]}%` : ''}`;
}

export default function HeroPage() {
  const { klass, student } = useOutletContext();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [battlePhase, setBattlePhase] = useState('idle');
  const [battleFx, setBattleFx] = useState(null);
  const [fireworks, setFireworks] = useState(false);
  const [potionPicked, setPotionPicked] = useState(false);
  const [picked, setPicked] = useState({ level: 0, id: 'main' }); // 고른 길과 그때의 단계
  const [enhancementItemId, setEnhancementItemId] = useState(null);
  const [enhancementBusy, setEnhancementBusy] = useState(false);
  // 전투 연출을 되돌리는 타이머. 다음 전투를 시작하면 지워서, 앞 전투의 타이머가 새 연출을 끊지 않게 한다.
  const fxTimers = useRef([]);
  const clearFx = () => { fxTimers.current.forEach(clearTimeout); fxTimers.current = []; };
  useEffect(() => clearFx, []);
  const hero = normalizeHero(student.rpg);
  const battleProfile = heroBattleProfile(hero);
  const today = heroDateKey();
  const dayRule = heroDayRule(klass);
  const power = heroBattlePower(hero, dayRule?.boost);
  const config = battleConfig(klass);
  const usedToday = hero.battleDate === today ? hero.battleCount : 0;
  const extraAttempts = Math.max(0, usedToday - config.limit);
  const payment = heroBattlePayment({ rpg: hero, klass, today, battleCount: usedToday, limit: config.limit });
  const tickets = heroTickets(hero);
  const potions = heroPotions(hero);
  const potion = potionPicked && potions > 0; // 이번 판에 물약을 쓰는지
  const doubleReward = heroEventOn(klass, 'doubleReward', today);
  const nextMonster = hero.clearedLevel < 100 ? monsterForLevel(hero.clearedLevel + 1) : null;
  // 고른 길은 그 단계에서만 쓴다. 단계가 바뀌면 큰길로 돌아간다.
  const path = nextMonster
    ? pathFor(klass.id, nextMonster.level, picked.level === nextMonster.level ? picked.id : 'main')
    : PATHS.main;
  const nextWinReward = nextMonster
    ? pathReward(Math.floor(heroBattleWinReward(nextMonster.level, nextMonster.boss, config.winReward)
      * heroRewardMultiplier({ klass, rule: dayRule, today, level: nextMonster.level, boss: nextMonster.boss })), path)
    : 0;
  // 이번 몬스터를 상대로 한 전투력과 (자세를 고르기 전) 승률. 전투 거래도 같은 함수로 계산한다.
  const nextFight = nextMonster ? heroFight({
    rpg: hero, monster: nextMonster, rule: dayRule, potion, monsterPowerPercent: path.monsterPowerPercent || 0,
  }) : null;
  const nextChance = nextFight ? nextFight.chance : 0;
  const goodElement = nextFight && ELEMENTS.find((element) => element.beats === nextFight.matchup.target);
  const fighting = battlePhase === 'charge' || battlePhase === 'attack';
  const pet = HERO_ITEM_MAP[hero.pet];
  const ticketRoom = tickets - (payment.kind === 'ticket' ? 1 : 0) < HERO_TICKET_MAX;
  const trapGift = pet ? `펫 성장 +${TRAP_PET_XP}` : ticketRoom ? '전투권 1장' : '없음 (전투권이 가득 찼어요)';
  const petCare = petCareOf(hero);
  const petNow = petToday(petCare, today);
  const petGrowth = petStage(petCare.xp);
  const petNext = petNextStage(petCare.xp);
  const finalBossReward = heroBattleWinReward(100, true, config.winReward);
  const bossProgress = nextMonster?.boss ? Math.min(nextMonster.maxHp, hero.bossProgress[nextMonster.level] || 0) : 0;
  const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
  const classRef = doc(db, 'classes', klass.id);
  const enhancementItem = enhancementItemId ? HERO_ITEM_MAP[enhancementItemId] : null;
  const enhancement = enhancementItem ? heroEnhancementFor(hero, enhancementItem.id) : null;
  const enhancementTarget = enhancement ? enhancement.level + 1 : 0;
  const enhancementCost = enhancementTarget <= HERO_ENHANCEMENT_MAX_LEVEL
    ? heroEnhancementCost(enhancementTarget)
    : 0;
  const enhancementChance = enhancementTarget <= HERO_ENHANCEMENT_MAX_LEVEL
    ? heroEnhancementSuccessRate(enhancementTarget)
    : 0;

  // 쉼터에서 쉴 수 없는 까닭. 쉴 수 있으면 빈 글.
  const restNote = () => {
    if (restUsed(hero, nextMonster.level)) return '여기서는 이미 쉬었어요';
    const rested = restAt(hero, klass.id, nextMonster.level);
    if (typeof rested === 'string') return rested;
    return payment.kind === 'free' ? '' : REST_NEEDS_FREE;
  };

  const isEquipped = (itemId, current = hero) => (
    current.character === itemId || current.pet === itemId || Object.values(current.equipment || {}).includes(itemId)
  );

  const renameHero = async () => {
    if (busy || !hero.character) return;
    const proposed = window.prompt('용사의 새 이름을 입력해 주세요. (최대 20자)', hero.name || '용사');
    if (proposed === null) return;
    const name = proposed.trim();
    if (!name) {
      setMsg({ type: 'err', text: '이름을 한 글자 이상 입력해 주세요.' });
      return;
    }
    if (name.length > 20) {
      setMsg({ type: 'err', text: '용사 이름은 20자까지 입력할 수 있어요.' });
      return;
    }
    const previewCost = hero.nameChangeCount > 0 ? 1000 : 0;
    if (previewCost > 0 && !window.confirm(`이름을 바꾸려면 ${fmt(previewCost)}${klass.currency}가 필요해요. 바꿀까요?`)) return;
    setBusy(true);
    try {
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const current = normalizeHero(s.rpg);
        const cost = current.nameChangeCount > 0 ? 1000 : 0;
        if (cost > previewCost) throw new Error('이름 변경 상태가 바뀌었어요. 다시 시도해 주세요.');
        const cash = Number(s.cash) || 0;
        if (cash < cost) throw new Error(`이름 변경에는 ${fmt(cost)}${klass.currency}가 필요해요.`);
        const update = {
          rpg: { ...current, name, nameChangeCount: current.nameChangeCount + 1 },
        };
        if (cost > 0) update.cash = Math.round((cash - cost) * 100) / 100;
        tx.update(studentRef, update);
      });
      setMsg({ type: 'ok', text: previewCost > 0 ? `용사 이름을 바꿨어요. ${fmt(previewCost)}${klass.currency}를 사용했어요.` : '첫 용사 이름 변경은 무료예요!' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const enhanceItem = async () => {
    if (!enhancementItem || enhancementBusy || !enhancement) return;
    if (enhancementTarget > HERO_ENHANCEMENT_MAX_LEVEL) return;
    if (!window.confirm(
      `${enhancementItem.name} +${enhancementTarget}강에 도전할까요?\n` +
      `비용 ${fmt(enhancementCost)}${klass.currency} · 성공 확률 ${enhancementChance}%\n` +
      `실패해도 사용한 비용은 아이템 가치에 누적됩니다.`
    )) return;
    const roll = Math.random();
    setEnhancementBusy(true);
    try {
      let result;
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const current = normalizeHero(s.rpg);
        const item = HERO_ITEM_MAP[enhancementItem.id];
        const currentEnhancement = heroEnhancementFor(current, item.id);
        const targetLevel = currentEnhancement.level + 1;
        const cost = heroEnhancementCost(targetLevel);
        const successRate = heroEnhancementSuccessRate(targetLevel);
        if (!current.owned.includes(item.id) || !isEquipped(item.id, current)) {
          throw new Error('장착 중인 아이템만 강화할 수 있어요.');
        }
        if (targetLevel > HERO_ENHANCEMENT_MAX_LEVEL) throw new Error('이미 +10강이에요.');
        if ((Number(s.cash) || 0) < cost) throw new Error(`${fmt(cost)}${klass.currency}가 필요해요.`);
        const success = roll < successRate / 100;
        const nextLevel = success ? targetLevel : currentEnhancement.level;
        const specialAbility = nextLevel >= HERO_ENHANCEMENT_MAX_LEVEL
          ? currentEnhancement.specialAbility || {
            key: 'enhancementPower',
            label: '강화 특수능력',
            value: 10,
          }
          : currentEnhancement.specialAbility;
        const nextEnhancement = {
          ...currentEnhancement,
          level: nextLevel,
          invested: currentEnhancement.invested + cost,
          attempts: currentEnhancement.attempts + 1,
          specialAbility,
        };
        tx.update(studentRef, {
          cash: roundCash(cashOf(s) - cost),
          rpg: {
            ...current,
            enhancements: { ...current.enhancements, [item.id]: nextEnhancement },
          },
        });
        result = { success, targetLevel, cost, successRate, nextLevel, invested: nextEnhancement.invested };
      });
      setMsg({
        type: result.success ? 'ok' : 'err',
        text: result.success
          ? `${enhancementItem.name} +${result.targetLevel}강 성공! 현재 +${result.nextLevel}강 · 누적 가치 ${fmt(result.invested)}${klass.currency}`
          : `+${result.targetLevel}강 실패했어요. 사용한 ${fmt(result.cost)}${klass.currency}는 아이템 가치에 누적됐어요.`,
      });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setEnhancementBusy(false);
    }
  };

  const carePet = async (feed) => {
    if (busy) return;
    setBusy(true);
    const date = heroDateKey();
    try {
      let grown = null;
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const current = normalizeHero(s.rpg);
        if (!current.pet) throw new Error('데리고 있는 펫이 없어요.');
        const nextCare = (feed ? feedPet : patPet)(current, current.pet, date);
        if (!nextCare) throw new Error('오늘은 다 했어요. 내일 또 돌봐 주세요.');
        const update = { rpg: { ...current, petCare: nextCare }, daily: bumpQuest(s, 'pet', date) };
        if (feed) {
          if (cashOf(s) < PET_FEED_COST) throw new Error(`먹이를 주려면 ${PET_FEED_COST}${klass.currency}가 필요해요.`);
          update.cash = roundCash(cashOf(s) - PET_FEED_COST);
        }
        tx.update(studentRef, update);
        const stage = petStage(petCareOf(update.rpg).xp);
        grown = stage.id > petStage(petCareOf(current).xp).id ? stage : null;
      });
      const done = feed ? `먹이를 줬어요. ${PET_FEED_COST}${klass.currency}를 썼어요.` : '펫을 쓰다듬어 줬어요.';
      setMsg({ type: 'ok', text: grown ? `${done} 펫이 자랐어요! 이제 '${grown.name}' 단계라 전투력이 +${grown.power}예요.` : done });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const rest = async () => {
    if (busy || !nextMonster || !hero.character) return;
    const shownLevel = nextMonster.level;
    if (heroDateKey() !== today) {
      setMsg({ type: 'err', text: DAY_CHANGED });
      return;
    }
    if (!window.confirm('쉼터에서 쉬면 오늘 도전 1번을 쓰고 물약 1개를 얻어요. 단계는 오르지 않아요. 쉴까요?')) return;
    // 확인 창을 띄워 둔 사이에 날짜가 바뀌었으면 멈춘다.
    if (heroDateKey() !== today) {
      setMsg({ type: 'err', text: DAY_CHANGED });
      return;
    }
    setBusy(true);
    try {
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const classData = (await getDoc(classRef)).data() || klass;
        const current = normalizeHero(s.rpg);
        const level = current.clearedLevel + 1;
        if (level !== shownLevel) throw new Error('다른 기기에서 단계가 바뀌었어요. 지도를 보고 다시 골라 주세요.');
        const attempts = current.battleDate === today ? current.battleCount : 0;
        const currentPayment = heroBattlePayment({
          rpg: current, klass: classData, today, battleCount: attempts, limit: battleConfig(classData).limit,
        });
        if (currentPayment.kind !== 'free') throw new Error(REST_NEEDS_FREE);
        const rested = restAt(current, klass.id, level);
        if (typeof rested === 'string') throw new Error(rested);
        tx.update(studentRef, { rpg: { ...current, battleDate: today, battleCount: attempts + 1, ...rested } });
      });
      setMsg({ type: 'ok', text: '쉼터에서 쉬었어요. 물약 1개를 얻었어요.' });
    } catch (e) {
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const battle = async (stance) => {
    if (busy || !nextMonster) return;
    const shownLevel = hero.clearedLevel + 1;
    if (!hero.character) {
      setMsg({ type: 'err', text: '먼저 용사키우기 상점에서 남자 또는 여자 용사를 구매해 주세요.' });
      return;
    }
    // 화면을 켜 둔 채 날짜가 바뀌면 어제 횟수로 계산해 추가 비용을 잘못 낸다. 안내를 띄우면 오늘 날짜로 다시 그려진다.
    if (heroDateKey() !== today) {
      setMsg({ type: 'err', text: DAY_CHANGED });
      return;
    }
    if (payment.kind !== 'free' && !window.confirm(
      `오늘 기본 도전 ${config.limit}회를 모두 사용했어요.\n` +
      (payment.kind === 'ticket'
        ? `전투권 1장을 써서 한 판 더 할까요? (전투권 ${tickets}장 남음)`
        : `이번 추가 도전에는 ${payment.cost}${klass.currency}를 지불하고 도전할까요?`) +
      (potion ? `\n물약도 1개 써요. (물약 ${potions}개 남음)` : '')
    )) return;
    // 확인 창을 띄워 둔 사이에 날짜가 바뀌었으면 어제 횟수로 돈이나 전투권을 쓰지 않게 멈춘다.
    if (heroDateKey() !== today) {
      setMsg({ type: 'err', text: DAY_CHANGED });
      return;
    }
    setBusy(true);
    clearFx();
    setFireworks(false);
    setBattlePhase('charge');
    // 주사위와 요일은 거래 밖에서 정한다. 저장이 부딪쳐 거래가 다시 실행돼도 결과가 바뀌지 않는다.
    const roll = Math.random();
    const criticalRoll = Math.random();
    const stanceRoll = Math.random();
    const startedAt = new Date();
    try {
      await new Promise((resolve) => setTimeout(resolve, 280));
      setBattlePhase('attack');
      let battleResult;
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const classData = (await getDoc(classRef)).data() || klass;
        const settings = battleConfig(classData);
        const rule = heroDayRule(classData, startedAt);
        const current = normalizeHero(s.rpg);
        const level = current.clearedLevel + 1;
        if (level > 100) throw new Error('이미 100단계까지 모두 정복했어요!');
        // 다른 기기에서 단계가 올랐으면 화면에 보이던 몬스터가 아니다. 고른 자세를 다른 몬스터에 쓰지 않는다.
        if (level !== shownLevel) throw new Error('다른 기기에서 단계가 바뀌었어요. 새 몬스터를 보고 다시 골라 주세요.');
        const attempts = current.battleDate === today ? current.battleCount : 0;
        const currentPayment = heroBattlePayment({
          rpg: current, klass: classData, today, battleCount: attempts, limit: settings.limit,
        });
        // 확인 창에서 물은 것과 다른 것(전투권·돈)을 쓰게 됐으면 멈추고 다시 묻는다.
        if (currentPayment.kind !== 'free' && (currentPayment.kind !== payment.kind || currentPayment.cost > payment.cost)) {
          throw new Error('도전 횟수나 전투권이 방금 바뀌었어요. 도전 버튼을 다시 눌러 주세요.');
        }
        const extraCost = currentPayment.cost;
        const currentCash = Number(s.cash) || 0;
        if (extraCost > 0 && currentCash < extraCost) {
          throw new Error(`추가 도전에는 ${extraCost}${klass.currency}가 필요해요.`);
        }
        // 물약을 쓰기로 했는데 그사이 없어졌으면 물약 없이 싸우지 않고 멈춘다.
        const currentPotions = heroPotions(current);
        if (potion && currentPotions < 1) throw new Error('물약이 없어요. 승률을 보고 다시 골라 주세요.');
        const monster = monsterForLevel(level);
        const chosenPath = pathFor(klass.id, level, path.id);
        const fight = heroFight({
          rpg: current, monster, rule, potion, monsterPowerPercent: chosenPath.monsterPowerPercent || 0,
        });
        const currentPower = fight.power;
        const monsterStance = rollMonsterStance(monster, stanceRoll);
        const outcome = stanceOutcome(stance, monsterStance);
        const chance = stanceChance(fight.chance, outcome);
        const won = roll < chance;
        const damageResult = won
          ? battleDamage(currentPower, monster, current, criticalRoll)
          : { damage: 0, critical: false, criticalChance: bossCriticalChance(current), criticalDamage: criticalDamageBonus(current), bossDamage: 0 };
        const damage = monster.boss ? stanceBossDamage(damageResult.damage, outcome) : damageResult.damage;
        const previousBossDamage = current.bossProgress[monster.level] || 0;
        const nextBossDamage = monster.boss
          ? Math.min(monster.maxHp, previousBossDamage + damage)
          : previousBossDamage;
        const bossDefeated = !monster.boss || nextBossDamage >= monster.maxHp;
        // 보스는 데미지를 넣을 때마다 상금을 주지 않고, 마지막 처치 시도에만 승리 상금을 줍니다.
        const cleared = won && bossDefeated;
        const multiplier = cleared
          ? heroRewardMultiplier({ klass: classData, rule, today, level: monster.level, boss: monster.boss })
          : 1;
        const reward = cleared
          ? pathReward(Math.floor(heroBattleWinReward(monster.level, monster.boss, settings.winReward) * multiplier), chosenPath)
          : won
            ? 0
            : settings.loseReward;
        const after = heroBattleAfter({
          rpg: current, payment: currentPayment, won, rule, today, battleCount: attempts,
        });
        // 전투권을 쓴 뒤의 장수에 함정 길 전투권을 더하도록 after 를 먼저 합친다.
        const afterHero = { ...current, ...after };
        const wonPath = cleared ? pathWin(afterHero, level, chosenPath) : null;
        // 전투권이 이미 가득 차서 늘지 않았으면 받았다고 하지 않는다.
        const pathBonus = wonPath && !(wonPath.bonus === 'ticket' && wonPath.tickets <= heroTickets(afterHero))
          ? wonPath.bonus
          : null;
        const nextHero = {
          ...current,
          clearedLevel: cleared ? level : current.clearedLevel,
          bossProgress: monster.boss
            ? { ...current.bossProgress, [level]: nextBossDamage }
            : current.bossProgress,
          battleDate: today,
          ...after,
          ...(potion ? { potions: currentPotions - 1 } : {}),
          ...(wonPath ? { path: wonPath.path } : {}),
          ...(wonPath?.petCare ? { petCare: wonPath.petCare } : {}),
          ...(wonPath?.tickets !== undefined ? { tickets: wonPath.tickets } : {}),
          monsterLog: bumpMonsterLog(current, monster),
          lastBattle: {
            level,
            won,
            power: currentPower,
            monsterPower: fight.monsterPower,
            stance,
            monsterStance,
            stanceOutcome: outcome,
            reward,
            damage,
            critical: damageResult.critical,
            criticalDamage: damageResult.criticalDamage,
            criticalMultiplier: damageResult.criticalMultiplier,
            bossDamageBonus: damageResult.bossDamage || 0,
            bossDamage: nextBossDamage,
            bossHp: monster.maxHp,
            bossDefeated,
            attempt: after.battleCount,
            multiplier,
            paidBy: currentPayment.kind,
            potion,
            path: chosenPath.id,
            pathBonus,
            at: Date.now(),
          },
        };
        const update = { rpg: nextHero };
        if (won) {
          update.records = bumpRecord(s, 'wins');
          if (monster.boss && bossDefeated) update.records = bumpRecord({ records: update.records }, 'bossKills');
        }
        // 보스에게 피해만 준 판은 의뢰의 승리로 세지 않는다.
        if (cleared) update.daily = bumpQuest(s, 'win', today);
        if (extraCost > 0 || reward > 0) {
          update.cash = Math.round((currentCash - extraCost + reward) * 100) / 100;
        }
        tx.update(studentRef, update);
        battleResult = {
          won, monster, chance, currentPower, reward,
          stance, monsterStance, stanceOutcome: outcome,
          stanceText: stanceResultText({ stance, monsterStance, stanceOutcome: outcome }),
          pathText: pathResultText({ path: chosenPath.id, pathBonus, won }),
          damage, critical: damageResult.critical,
          criticalDamage: damageResult.criticalDamage,
          criticalMultiplier: damageResult.criticalMultiplier,
          bossDamageBonus: damageResult.bossDamage || 0,
          bossDamage: nextBossDamage, bossHp: monster.maxHp, bossDefeated,
          attempt: after.battleCount, limit: settings.limit, extraCost,
          multiplier, paidBy: currentPayment.kind, potion, freeRetry: Boolean(after.freeRetry),
        };
      });
      setPotionPicked(false);
      setBattleFx(battleResult);
      setBattlePhase(battleResult.won ? 'win' : 'lose');
      fxTimers.current.push(setTimeout(() => setBattlePhase('idle'), 2800));
      // 폭죽은 단계가 실제로 넘어갔을 때만. 보스에게 피해만 준 판은 아직 이긴 것이 아니다.
      if (battleResult.won && battleResult.bossDefeated) {
        setFireworks(true);
        fxTimers.current.push(setTimeout(() => setFireworks(false), 3000));
      }
      const costText = battleResult.extraCost > 0
        ? ` 추가 도전 비용 ${fmt(battleResult.extraCost)}${klass.currency}를 냈어요.`
        : '';
      const bonusText = battleResult.multiplier > 1 ? ` (보상 ${battleResult.multiplier}배)` : '';
      const turnText = battleResult.paidBy === 'ticket'
        ? '전투권 1장 사용'
        : battleResult.freeRetry
          ? '무료 재도전이라 횟수를 쓰지 않았어요'
          : `${battleResult.attempt}/${battleResult.limit}회`;
      if (battleResult.won && battleResult.monster.boss) {
        setMsg({
          type: 'ok',
          detail: battleResult.stanceText, path: battleResult.pathText,
          potion: battleResult.potion,
          text: '' + battleResult.monster.name + '에게 ' + fmt(battleResult.damage) + ' 데미지' +
            (battleResult.critical ? ` (크리티컬 ${(battleResult.criticalMultiplier || bossCriticalMultiplier(hero)).toFixed(2).replace(/\.00$/, '')}배!)` : '') + '! ' +
            (battleResult.bossDefeated ? '보스를 쓰러뜨렸어요!' : '아직 보스 HP가 남았어요.') +
            ' 보상 ' + fmt(battleResult.reward) + klass.currency + bonusText +
            (battleResult.extraCost > 0 ? ' · 추가 도전 비용 ' + fmt(battleResult.extraCost) + klass.currency : '') +
            ' (' + turnText + ')',
        });
      } else {
        setMsg(battleResult.won
          ? { type: 'ok', detail: battleResult.stanceText, path: battleResult.pathText, potion: battleResult.potion, text: `${battleResult.monster.name}을(를) 물리쳤어요! ${fmt(battleResult.reward)}${klass.currency}를 받았어요.${bonusText}${costText} (${turnText})` }
          : { type: 'err', detail: battleResult.stanceText, path: battleResult.pathText, potion: battleResult.potion, text: `아쉽게 졌어요. 승리 확률은 ${Math.round(battleResult.chance * 100)}%였어요. ${battleResult.reward > 0 ? `${fmt(battleResult.reward)}${klass.currency}를 받았어요.` : '패배 보상은 0이에요.'}${costText} (${turnText})` });
      }
    } catch (e) {
      setBattlePhase('idle');
      setMsg({ type: 'err', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <VictoryFireworks active={fireworks} />
      <div className="flex items-center gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl">용사키우기</h2>
          <p className="text-sm text-gray-400">장비를 돈으로 사고 전투력으로 100단계 몬스터에 도전해요.</p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <RecordBookLink student={student} />
          <Link to="/student/hero/shop" className="rounded-2xl px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white shadow">
            용사 상점
          </Link>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
        {doubleReward && <b>오늘 승리 보상 2배{dayRule?.id === 'prize' && ' (상금의 날 1.5배 대신)'}</b>}
        {dayRule && <span><b>{dayRule.name}</b> · {dayRule.desc}</span>}
        {dayRule?.id === 'retry' && (
          <span>남은 무료 재도전 {Math.max(0, HERO_FREE_RETRY_LIMIT - heroFreeRetryUsed(hero, today))}번</span>
        )}
        <span className="inline-flex items-center gap-1">
          <Icon name="ticket" size={16} />
          전투권 {tickets}장 (오늘 {heroTicketsUsed(hero, today)}/{heroTicketLimit(klass)}장 사용)
        </span>
      </div>

      <QuestCard klass={klass} student={student} />

      {msg && (
        <div className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.detail && <div className="font-bold">{msg.detail}</div>}
          {msg.text}
          {msg.path && <div>{msg.path}</div>}
          {msg.potion && <div>물약 사용 (승률 +{HERO_POTION_CHANCE}%p)</div>}
        </div>
      )}

      <div className="hero-page-columns grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
        <div className="hero-profile-panel hero-profile-panel-tall text-white rounded-3xl shadow-lg p-5 text-center">
          <div
            className={`hero-profile-visual-stage flex w-full justify-center ${hero.character ? 'cursor-pointer' : ''}`}
            onClick={() => hero.character && setEnhancementItemId(hero.character)}
            title={hero.character ? '캐릭터를 눌러 강화' : undefined}
          >
            {hero.character ? <HeroCardVisual hero={hero} size="min(360px, calc(100vw - 5rem))" animated /> : <div className="flex h-[300px] w-[300px] items-center justify-center rounded-2xl bg-white/15"><Icon name="help" size={72} /></div>}
          </div>
          {hero.character ? (
            <>
              <button
                onClick={renameHero}
                disabled={busy}
                className="text-xl font-semibold hover:text-amber-200 disabled:opacity-60"
                title="클릭해서 용사 이름 바꾸기"
              >
                {heroDisplayName(hero)}
              </button>
              <div className="text-xs text-white/60">{HERO_ITEM_MAP[hero.character]?.name} · 이름 변경 1회 무료, 이후 {fmt(1000)}{klass.currency}</div>
            </>
          ) : <div className="text-xl">아직 용사가 없어요</div>}
          <div className="text-white/70 text-sm mt-1">{dayRule?.boost ? `오늘 전투력 (${dayRule.name})` : '카드 전투력'}</div>
          <div className="text-5xl font-bold tabular-nums">{fmt(power)}</div>
          <div className="hero-profile-effects mt-3" aria-label="장착 장비 효과">
            <div className="hero-profile-effect-title">장비 효과</div>
            <div className="hero-profile-effect-grid">
              <span><small>공명 전투력</small><b>+{battleProfile.powerBonus}%</b></span>
              <span><small>승률 보너스</small><b>+{battleProfile.chanceBonus}%</b></span>
              <span><small>보스 피해</small><b>+{battleProfile.bossDamageBonus}%</b></span>
              <span><small>보스 크리</small><b>{battleProfile.criticalChance}%</b></span>
            </div>
          </div>
          <div className="mt-3 text-sm bg-white/15 rounded-xl px-3 py-2">정복 단계 {hero.clearedLevel} / 100</div>
          <div className="mt-1 text-xs text-amber-100/90">최종 보스 처치 시 보상 {fmt(finalBossReward)}{klass.currency}</div>
        </div>

        <div className="hero-loadout-panel bg-white rounded-3xl shadow p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-lg text-gray-600">장착 장비</h3>
            <span className="hero-loadout-count">{HERO_SLOTS.filter(([slot]) => hero.equipment[slot]).length}/6 슬롯</span>
          </div>
          <HeroLoadoutList hero={hero} onSelect={setEnhancementItemId} />
          <p className="mt-3 text-center text-xs text-gray-400">장착한 장비를 누르면 강화 창이 열려요.</p>
          <Link to="/student/hero/shop?view=inventory" className="block text-center text-sm text-indigo-500 underline mt-1">내 장비 바꾸러 가기 →</Link>
          {pet && (
            <div className="mt-4 rounded-2xl bg-white/10 p-3">
              <div className="flex items-center gap-3">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center">
                  <HeroPetVisual item={pet} size={64} stage={petGrowth.id} />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base">펫 돌보기</h3>
                  <div className="text-sm text-gray-600">{pet.name} · {petGrowth.name}</div>
                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-white/15"
                    role="progressbar"
                    aria-label="펫 성장"
                    aria-valuemin={0}
                    aria-valuemax={petNext ? petNext.from : petCare.xp}
                    aria-valuenow={petCare.xp}
                  >
                    <div className="h-full rounded-full bg-amber-400" style={{ width: `${petNext ? (petCare.xp / petNext.from) * 100 : 100}%` }} />
                  </div>
                  <div className="mt-1 text-xs text-gray-400">
                    {petNext ? `'${petNext.name}'까지 ${petCare.xp} / ${petNext.from}` : '다 자랐어요'}
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <button
                  type="button"
                  onClick={() => carePet(false)}
                  disabled={busy || petNow.petted}
                  className="rounded-xl bg-amber-600 px-3 py-2 text-white hover:bg-amber-700 disabled:bg-gray-300"
                >
                  쓰다듬기
                  <span className="block text-xs font-medium">{petNow.petted ? '오늘은 했어요' : '하루 1번'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => carePet(true)}
                  disabled={busy || petNow.fed >= PET_FEED_LIMIT}
                  className="rounded-xl bg-amber-600 px-3 py-2 text-white hover:bg-amber-700 disabled:bg-gray-300"
                >
                  먹이 주기 {PET_FEED_COST}{klass.currency}
                  <span className="block text-xs font-medium">오늘 {Math.max(0, PET_FEED_LIMIT - petNow.fed)}번 남음</span>
                </button>
              </div>
              <div className="mt-2 text-xs text-gray-400">
                {petNow.petted && petNow.fed >= PET_FEED_LIMIT && '오늘은 다 했어요. 내일 또 돌봐 주세요. '}
                자라면 전투력이 올라요: {PET_STAGES.map((stage) => `${stage.name} +${stage.power}`).join(' · ')}
              </div>
            </div>
          )}
        </div>
      </div>

      {nextMonster && hero.character && (
        <HeroBattleArena
          hero={hero}
          power={nextFight.power}
          monster={{ ...nextMonster, power: nextFight.monsterPower }}
          phase={battlePhase}
          chance={nextChance}
          bossDamage={bossProgress}
          battleFx={battleFx}
        />
      )}

      {nextMonster && (
        <HeroPathMap
          nodes={segmentMap(klass.id, hero.clearedLevel, hero)}
          pathId={path.id}
          pathNote={`승률 ${Math.round(nextChance * 100)}% · ${nextMonster.boss ? '처치하면' : '이기면'} ${fmt(nextWinReward)}${klass.currency}${path.id === 'trap' ? ` · 받는 것: ${trapGift}` : ''}`}
          restNote={restNote()}
          onPick={(id) => setPicked({ level: nextMonster.level, id })}
          onRest={rest}
          busy={busy || !hero.character}
        />
      )}

      {nextMonster ? (
        <div className="hero-next-stage-card bg-white rounded-3xl shadow p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-20 w-20 items-center justify-center"><MonsterVisual monster={nextMonster} size={72} /></div>
            <div>
              <div className="text-xs text-gray-400">NEXT · {nextMonster.level}단계 {nextMonster.boss ? '보스' : '몬스터'}</div>
              <h3 className="text-xl text-gray-700">{nextMonster.name}</h3>
              <div className="text-sm text-rose-500">몬스터 전투력 {fmt(nextFight.monsterPower)}{path.monsterPowerPercent && ` (${path.name} +${path.monsterPowerPercent}%)`}</div>
              {nextMonster.boss && (
                <div className="text-xs text-fuchsia-600">
                  보스 HP {fmt(Math.max(0, nextMonster.maxHp - bossProgress))} / {fmt(nextMonster.maxHp)}
                  {bossCriticalChance(hero) > 0 && <> · 펫 크리티컬 {bossCriticalChance(hero)}%</>}
                </div>
              )}
              <div className="text-xs text-amber-600">
                {nextMonster.boss ? `보스 처치 ${fmt(nextWinReward)}` : `승리 ${fmt(nextWinReward)}`} · 패배 {fmt(config.loseReward)} {klass.currency}
                {path.rewardPercent && ` (${path.name} +${path.rewardPercent}%)`}
                {nextMonster.boss && <span className="ml-1 text-fuchsia-500">(데미지 보상 없음)</span>}
              </div>
            </div>
          </div>
          <div className="mt-4 space-y-1 text-sm text-gray-700">
            <div>
              이번 몬스터는 <ElementBadge element={nextFight.matchup.target} className="font-bold" /> 속성이에요. {goodElement.name} 장비가 유리해요.
            </div>
            <div>
              유리한 장비 {nextFight.matchup.good}개 · 불리한 장비 {nextFight.matchup.bad}개 → 전투력 {signed(nextFight.matchup.percent)}%
            </div>
            <div>{elementSetText(nextFight.set)}</div>
            <div>
              {path.hideHabit
                ? `함정 길에서는 버릇이 보이지 않아요. 이기면 받는 것: ${trapGift}`
                : habitKnown(hero, nextMonster)
                ? `이 몬스터는 ${STANCE_MAP[monsterHabit(nextMonster)].name}${monsterHabit(nextMonster) === 'guard' ? '를' : '을'} 자주 써요`
                : `${HABIT_REVEAL_AFTER}번 싸우면 버릇을 알 수 있어요 (지금 ${monsterFights(hero, nextMonster)}번)`}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-gray-700">
            <span>물약 {potions}개</span>
            {potions > 0 ? (
              <button
                type="button"
                onClick={() => setPotionPicked(!potion)}
                disabled={busy || !hero.character}
                aria-pressed={potion}
                className={`rounded-xl px-3 py-2 disabled:opacity-60 ${potion ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600'}`}
              >
                {potion ? `물약 쓰는 중 · 승률 +${HERO_POTION_CHANCE}%p` : '물약 쓰기'}
              </button>
            ) : (
              <span className="text-xs text-gray-400">정원에서 키운 작물을 물약으로 바꿀 수 있어요.</span>
            )}
            {potion && <span className="text-xs text-gray-400">이기든 지든 1개를 써요.</span>}
          </div>
          <div className="mt-4 text-sm font-bold text-amber-600">
            {fighting
              ? '전투 중...'
              : payment.kind === 'ticket'
                ? '전투권으로 도전 · 자세를 골라 주세요'
                : payment.kind === 'cash'
                  ? `추가 도전 ${payment.cost}${klass.currency} · 자세를 골라 주세요`
                  : '자세를 고르면 바로 싸워요'}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2" role="group" aria-label="자세 고르기">
            {STANCES.map((stance) => (
              <button
                key={stance.id}
                type="button"
                onClick={() => battle(stance.id)}
                disabled={busy || !hero.character}
                className="rounded-2xl px-2 py-3 bg-rose-500 hover:bg-rose-600 disabled:bg-gray-300 text-white shadow font-bold"
              >
                {stance.name}
                <span className="mt-1 block break-keep text-xs font-medium">{stance.desc}</span>
              </button>
            ))}
          </div>
          {!hero.character && <p className="text-sm text-rose-500 mt-4">상점에서 캐릭터를 먼저 구매해야 전투할 수 있어요.</p>}
          <div className="text-xs text-gray-400 mt-3">
            오늘 기본 도전 {Math.min(usedToday, config.limit)} / {config.limit}회
            {extraAttempts > 0 && <> · 추가 도전 {extraAttempts}회</>}
            {' · '}장비 효과{potion && '·물약'} 포함 승률 {Math.round(nextChance * 100)}% (자세로 이기면 {signed(STANCE_CHANCE.win)}%p, 지면 {signed(STANCE_CHANCE.lose)}%p)
            {payment.kind === 'ticket' && <> · 다음 도전 전투권 1장</>}
            {payment.kind === 'cash' && <> · 다음 추가 도전 {payment.cost}{klass.currency}</>}
          </div>
        </div>
      ) : (
        <div className="bg-amber-50 text-amber-700 rounded-3xl shadow p-6 text-center">100단계 정복 완료! 진정한 경제 용사예요.</div>
      )}

      {hero.lastBattle && (
        <div className="text-center text-xs text-gray-400">
          마지막 전투: {hero.lastBattle.level}단계 · {hero.lastBattle.won ? '승리' : '패배'} · 보상 {fmt(hero.lastBattle.reward || 0)} {klass.currency}{hero.lastBattle.multiplier > 1 && ` (${hero.lastBattle.multiplier}배)`}{hero.lastBattle.paidBy === 'ticket' && ' · 전투권 사용'}{hero.lastBattle.potion && ' · 물약 사용'}{pathResultText(hero.lastBattle) && ` · ${pathResultText(hero.lastBattle)}`}{hero.lastBattle.stance && ` · ${stanceResultText(hero.lastBattle)}`} · {new Date(hero.lastBattle.at).toLocaleString('ko-KR')}
        </div>
      )}

      {enhancementItem && enhancement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={() => !enhancementBusy && setEnhancementItemId(null)}>
          <div className="w-full max-w-sm space-y-4 rounded-3xl bg-white p-6 shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center gap-3">
              <HeroItemVisual item={enhancementItem} size={72} />
              <div>
                <h3 className="text-xl font-bold">{enhancementItem.name} 강화</h3>
                <p className="text-sm text-gray-500">현재 +{enhancement.level}강 · 누적 투자 {fmt(enhancement.invested)}{klass.currency}</p>
                <ElementBadge element={itemElement(enhancementItem)} />
              </div>
            </div>
            <div className="rounded-2xl bg-indigo-50 p-3 text-sm text-indigo-700">
              <div>아이템 가치: <b>{fmt(itemPrice(enhancementItem.price, klass) + enhancement.invested)}{klass.currency}</b></div>
              {enhancementItem.limited
                ? <div>한정 물건이라 환불할 수 없어요.</div>
                : <div>환불 예상액: <b>{fmt(Math.floor((refundBase(enhancementItem.price, klass) + enhancement.invested) * 0.5))}{klass.currency}</b></div>}
            </div>
            {enhancementTarget <= HERO_ENHANCEMENT_MAX_LEVEL ? (
              <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                <div className="flex items-center justify-between"><b>+{enhancementTarget}강 도전</b><b>{fmt(enhancementCost)}{klass.currency}</b></div>
                <div>성공 확률 {enhancementChance}% · 실패해도 비용은 아이템 가치에 누적</div>
                {enhancementTarget === HERO_ENHANCEMENT_MAX_LEVEL && <div className="font-semibold text-fuchsia-600">성공하면 특수능력: 강화 전투력 +10</div>}
              </div>
            ) : (
              <div className="rounded-2xl bg-fuchsia-50 p-4 text-sm text-fuchsia-700">
                +10강 달성! 특수능력 강화 전투력 +10이 적용되어 있어요.
              </div>
            )}
            <div className="flex gap-2">
              {enhancementTarget <= HERO_ENHANCEMENT_MAX_LEVEL && (
                <button onClick={enhanceItem} disabled={enhancementBusy} className="flex-1 rounded-xl bg-amber-600 py-2 font-bold text-white disabled:bg-gray-300">
                  {enhancementBusy ? '강화 중...' : `+${enhancementTarget}강 도전`}
                </button>
              )}
              <button onClick={() => setEnhancementItemId(null)} disabled={enhancementBusy} className="flex-1 rounded-xl bg-gray-100 py-2 text-gray-500 disabled:opacity-50">닫기</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
