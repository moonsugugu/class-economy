// 정원 가꾸기 — 텃밭(garden_veg)에 씨앗을 심고 물을 줘서 수확한다.
// 설계: docs/2026-12-23-hero-room-new-features.md (C-4)
// 실패하면 까닭을 글(문자열)로 돌려준다. 성공하면 학생 문서에 쓸 값(객체)을 준다.
import { normalizeRoom } from './items.js';

const count = (value) => Math.max(0, Math.floor(Number(value) || 0));

export const PLOT_ITEM = 'garden_veg';
export const GARDEN_SPACES = ['garden', 'largeGarden'];
export const CROP_LIMIT = 4;
export const POTION_MAX = 10;
export const WATER_HELP_LIMIT = 3; // 하루에 도와줄 수 있는 친구 정원 수

// 씨앗 값과 수확 값에는 물가·세금을 적용하지 않는다(작은 고정 값).
export const SEEDS = [
  { id: 'tomato', name: '방울토마토', cost: 10, days: 2, sell: 12, potions: 1, color: '#e5484d' },
  { id: 'carrot', name: '당근', cost: 20, days: 3, sell: 25, potions: 2, color: '#f08c3a' },
  { id: 'pumpkin', name: '호박', cost: 40, days: 5, sell: 50, potions: 3, color: '#d9822b' },
  { id: 'starflower', name: '별꽃', cost: 80, days: 7, item: 'garden_starflower', color: '#7dd3fc' },
];
export const SEED_MAP = Object.fromEntries(SEEDS.map((seed) => [seed.id, seed]));

export const cropKey = (spaceId, cell) => `${spaceId}:${cell}`;
export const cropsOf = (student) => (student?.crops && typeof student.crops === 'object' ? student.crops : {});
export const heroPotions = (rpg) => Math.min(POTION_MAX, count(rpg?.potions));
export const harvestSellOn = (klass) => klass?.harvestSell !== false;

/** 정원·넓은 정원에 놓인 텃밭들: [{key, spaceId, cell}]. */
export function gardenPlots(student) {
  return GARDEN_SPACES.flatMap((spaceId) => Object.entries(normalizeRoom(student?.[spaceId] || {}))
    .filter(([, placed]) => placed.id === PLOT_ITEM)
    .map(([cell]) => ({ key: cropKey(spaceId, cell), spaceId, cell })));
}

/** 텃밭이 치워진 자리의 작물은 없는 것으로 본다. */
export function growingCrops(student) {
  const crops = cropsOf(student);
  return gardenPlots(student).filter((plot) => SEED_MAP[crops[plot.key]?.seed])
    .map((plot) => ({ ...plot, ...crops[plot.key], info: SEED_MAP[crops[plot.key].seed] }));
}

export const cropReady = (crop) => Boolean(SEED_MAP[crop?.seed]) && count(crop.growth) >= SEED_MAP[crop.seed].days;
/** 3D 모습: 0 새싹 · 1 줄기 · 2 열매(다 자람). */
export function cropStage(crop) {
  if (cropReady(crop)) return 2;
  return count(crop?.growth) * 2 >= (SEED_MAP[crop?.seed]?.days || 1) ? 1 : 0;
}

/** 씨앗 심기. 돈(seed.cost)은 부르는 쪽에서 뺀다. */
export function plantCrop(student, key, seedId, now = Date.now()) {
  const seed = SEED_MAP[seedId];
  if (!seed) return '그런 씨앗은 없어요.';
  if (!gardenPlots(student).some((plot) => plot.key === key)) return '정원에 놓인 텃밭에만 심을 수 있어요.';
  const growing = growingCrops(student);
  if (growing.some((crop) => crop.key === key)) return '이 텃밭에는 이미 심어 둔 것이 있어요.';
  if (growing.length >= CROP_LIMIT) return `텃밭은 ${CROP_LIMIT}개까지만 가꿀 수 있어요.`;
  const kept = Object.fromEntries(growing.map((crop) => [crop.key, { seed: crop.seed, growth: count(crop.growth), at: crop.at || 0 }]));
  return { crops: { ...kept, [key]: { seed: seed.id, growth: 0, at: now } } };
}

function grown(student) {
  return Object.fromEntries(growingCrops(student).map((crop) => [crop.key, {
    seed: crop.seed, growth: Math.min(crop.info.days, count(crop.growth) + 1), at: crop.at || 0,
  }]));
}

const waterOf = (student, today) => (student?.gardenWater?.date === today ? student.gardenWater : {});
/** 오늘 내가 물을 줄 수 있는지 / 친구가 도와줄 수 있는지. */
export const canWaterOwn = (student, today) => growingCrops(student).some((crop) => !cropReady(crop)) && !waterOf(student, today).self;
export const canBeHelped = (student, today) => growingCrops(student).some((crop) => !cropReady(crop)) && !waterOf(student, today).helper;

/** 내 정원에 물 주기: 하루 한 번, 모든 텃밭이 하루치 자란다. */
export function waterOwn(student, today) {
  if (!growingCrops(student).some((crop) => !cropReady(crop))) return '물을 줄 작물이 없어요.';
  const water = waterOf(student, today);
  if (water.self) return '오늘은 이미 물을 줬어요. 내일 또 만나요.';
  return { crops: grown(student), gardenWater: { date: today, self: true, helper: water.helper || '' } };
}

const helpOf = (student, today) => (student?.waterHelp?.date === today && Array.isArray(student.waterHelp.hosts) ? student.waterHelp.hosts : []);
export const waterHelpLeft = (student, today) => Math.max(0, WATER_HELP_LIMIT - helpOf(student, today).length);

/**
 * 친구 정원에 물 주기: 정원마다 하루 한 명, 도와주는 쪽은 하루 3곳.
 * 성공하면 { host: 친구 문서에 쓸 값, helper: 내 문서에 쓸 값 }.
 */
export function waterFriend({ host, hostId, helper, helperId, today }) {
  if (hostId === helperId) return '내 정원은 내 공간에서 물을 줘요.';
  if (!growingCrops(host).some((crop) => !cropReady(crop))) return '물을 줄 작물이 없어요.';
  const water = waterOf(host, today);
  if (water.helper) return '오늘은 다른 친구가 먼저 도와줬어요.';
  const helped = helpOf(helper, today);
  if (helped.includes(hostId)) return '이 친구 정원은 오늘 이미 도와줬어요.';
  if (helped.length >= WATER_HELP_LIMIT) return `물 주기 도움은 하루 ${WATER_HELP_LIMIT}곳까지예요.`;
  return {
    host: { crops: grown(host), gardenWater: { date: today, self: Boolean(water.self), helper: helperId } },
    helper: { waterHelp: { date: today, hosts: [...helped, hostId] } },
  };
}

/**
 * 수확. mode: 'sell'(돈) · 'potion'(물약) · 'item'(별꽃 화분).
 * 성공하면 { crops, cash(더할 돈), potions(새 물약 수 또는 null), item(보관함에 넣을 id 또는 null) }.
 */
export function harvestCrop({ student, key, mode, klass }) {
  const crop = growingCrops(student).find((entry) => entry.key === key);
  if (!crop) return '수확할 작물이 없어요.';
  if (!cropReady(crop)) return '아직 다 자라지 않았어요.';
  const rest = Object.fromEntries(growingCrops(student).filter((entry) => entry.key !== key)
    .map((entry) => [entry.key, { seed: entry.seed, growth: count(entry.growth), at: entry.at || 0 }]));
  const seed = crop.info;
  if (seed.item) return mode === 'item' ? { crops: rest, cash: 0, potions: null, item: seed.item } : '이 작물은 가구로만 받을 수 있어요.';
  if (mode === 'sell') {
    if (!harvestSellOn(klass)) return '우리 반은 수확물을 물약으로만 바꿀 수 있어요.';
    return { crops: rest, cash: seed.sell, potions: null, item: null };
  }
  if (mode !== 'potion') return '수확 방법을 다시 골라 주세요.';
  const have = heroPotions(student?.rpg);
  if (have >= POTION_MAX) return `물약은 ${POTION_MAX}개까지만 가질 수 있어요.`;
  return { crops: rest, cash: 0, potions: Math.min(POTION_MAX, have + seed.potions), item: null };
}

/** 텃밭을 회수·환불할 때: 그 칸의 작물을 지운 crops. 작물이 없었으면 null(쓸 필요 없음). */
export function cropsWithout(student, spaceId, cell) {
  const crops = cropsOf(student);
  const key = cropKey(spaceId, cell);
  if (!crops[key]) return null;
  return Object.fromEntries(Object.entries(crops).filter(([entryKey]) => entryKey !== key));
}

/** 3D 장면에 그릴 작물: 그 공간의 텃밭 칸 → {seed, stage, color}. RoomScene 의 crops prop 에 그대로 넘긴다. */
export function sceneCrops(student, spaceId) {
  return Object.fromEntries(growingCrops(student).filter((crop) => crop.spaceId === spaceId)
    .map((crop) => [crop.cell, { seed: crop.seed, stage: cropStage(crop), color: crop.info.color }]));
}
