// 펫 키우기 — 쓰다듬기와 먹이로 자란다. 설계: docs/2026-12-23-hero-room-new-features.md (B-3)
// hero.js 가 이 파일을 불러 전투력에 더하므로, 여기서는 hero.js 를 import 하지 않는다.

export const PET_STAGES = [
  { id: 0, name: '아기', from: 0, power: 0, scale: 0.85 },
  { id: 1, name: '자람', from: 20, power: 6, scale: 1 },
  { id: 2, name: '다 자람', from: 70, power: 15, scale: 1.15 },
];
export const PET_PAT_XP = 1; // 쓰다듬기: 하루 1번, 무료
export const PET_FEED_XP = 2; // 먹이: 하루 3번
export const PET_FEED_LIMIT = 3;
export const PET_FEED_COST = 3; // 물가·세금을 적용하지 않는 고정 값

const count = (value) => Math.max(0, Math.floor(Number(value) || 0));

export function petCareOf(rpg, petId = rpg?.pet) {
  const care = (petId && rpg?.petCare?.[petId]) || {};
  return { xp: count(care.xp), date: care.date || '', fed: count(care.fed), petted: Boolean(care.petted) };
}

export function petStage(xp) {
  return PET_STAGES.reduce((found, stage) => (count(xp) >= stage.from ? stage : found), PET_STAGES[0]);
}

/** 다음 단계. 다 자랐으면 null. */
export const petNextStage = (xp) => PET_STAGES[petStage(xp).id + 1] || null;

/** 오늘 한 돌보기. 날짜가 바뀌었으면 처음부터. */
export function petToday(care, today) {
  return care.date === today ? { fed: care.fed, petted: care.petted } : { fed: 0, petted: false };
}

function cared(rpg, petId, today, change) {
  const care = petCareOf(rpg, petId);
  const next = change(care, petToday(care, today));
  return next ? { ...(rpg?.petCare || {}), [petId]: { date: today, ...next } } : null;
}

/** 쓰다듬은 뒤의 petCare 전체. 오늘 이미 쓰다듬었으면 null. */
export const patPet = (rpg, petId, today) => cared(rpg, petId, today, (care, now) => (
  now.petted ? null : { xp: care.xp + PET_PAT_XP, fed: now.fed, petted: true }
));

/** 먹이를 준 뒤의 petCare 전체. 오늘 3번을 다 줬으면 null. 돈은 부르는 쪽에서 뺀다. */
export const feedPet = (rpg, petId, today) => cared(rpg, petId, today, (care, now) => (
  now.fed >= PET_FEED_LIMIT ? null : { xp: care.xp + PET_FEED_XP, fed: now.fed + 1, petted: now.petted }
));

/** 데리고 있는 펫이 자란 만큼 더해지는 전투력. */
export const petGrowthPower = (rpg) => (rpg?.pet ? petStage(petCareOf(rpg).xp).power : 0);
