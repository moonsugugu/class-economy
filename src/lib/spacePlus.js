// 내 공간 추가 규칙 — 공간 점수와 등급, 주간 꾸미기 대회, 보물찾기.
// 설계: docs/2026-12-23-hero-room-new-features.md (C-1, C-2, C-3)
import { hashSeed, seededRandom } from './hero.js';
import { ITEM_MAP, ROOM_COLS, ROOM_ROWS, SETS, normalizeRoom, occupancyOf } from './items.js';
import { SPACE_TABS } from './spaces.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback);

/* ===== 공간 점수와 등급 ===== */
export const SPACE_LIGHT_BONUS = 5;
export const SPACE_SET_BONUS = 10;
export const SPACE_SKIN_BONUS = 3;

/** 공간 하나의 점수 = 놓인 물건 수 + 서로 다른 종류 수 × 2 + (조명이 있으면 5). */
export function spaceScore(roomMap) {
  const placed = Object.values(normalizeRoom(roomMap && typeof roomMap === 'object' ? roomMap : {}))
    .map((entry) => ITEM_MAP[entry.id]).filter(Boolean);
  if (!placed.length) return 0;
  const kinds = new Set(placed.map((item) => item.id)).size;
  return placed.length + kinds * 2 + (placed.some((item) => item.slot === 'light') ? SPACE_LIGHT_BONUS : 0);
}

/** 다 모은 세트 수(보관함 기준). */
export function completedSets(student) {
  const inventory = Array.isArray(student?.inventory) ? student.inventory : [];
  return SETS.filter((set) => set.items.every((id) => inventory.includes(id))).length;
}

/** 전체 점수 = 공간 8개의 합 + 다 모은 세트 × 10 + 벽지·바닥을 입혔으면 3씩. */
export function totalSpaceScore(student) {
  const spaces = SPACE_TABS.reduce((sum, space) => sum + spaceScore(student?.[space.mapField]), 0);
  const skin = student?.roomSkin || {};
  return spaces + completedSets(student) * SPACE_SET_BONUS
    + (skin.wall ? SPACE_SKIN_BONUS : 0) + (skin.floor ? SPACE_SKIN_BONUS : 0);
}

export const SPACE_GRADES = [
  { id: 0, name: '새싹', from: 0 },
  { id: 1, name: '아늑', from: 40 },
  { id: 2, name: '근사', from: 100 },
  { id: 3, name: '멋짐', from: 200 },
  { id: 4, name: '으뜸', from: 350 },
];
export const spaceGrade = (score) => SPACE_GRADES.reduce((found, grade) => (score >= grade.from ? grade : found), SPACE_GRADES[0]);
/** 다음 등급. 으뜸이면 null. */
export const spaceNextGrade = (score) => SPACE_GRADES[spaceGrade(score).id + 1] || null;

/* ===== 주간 꾸미기 대회 ===== */
export const CONTEST_THEMES = [
  '책 읽고 싶은 방', '친구를 초대하는 카페', '쉬는 시간이 기다려지는 교실', '봄 소풍 정원',
  '비 오는 날의 방', '우리 반 작은 도서관', '생일 잔치', '겨울밤 따뜻한 방',
  '동물 친구들의 놀이터', '초록이 가득한 공간', '미래의 교실', '내가 꿈꾸는 가게',
];
export const CONTEST_PICKS = 3;
export const CONTEST_TROPHIES = ['contest_cup_gold', 'contest_cup_silver', 'contest_cup_bronze'];

/** 한 학생의 표에서 셀 수 있는 것만: 자기 것 제외, 출품작만, 겹치지 않게 3개까지. */
export function validPicks(picks, voterId, entryIds) {
  return [...new Set(Array.isArray(picks) ? picks : [])]
    .filter((sid) => sid !== voterId && entryIds.includes(sid)).slice(0, CONTEST_PICKS);
}

/**
 * 표를 세어 순위를 매긴다. entries: [{sid, weekKey, name, at}], votes: [{sid, weekKey, picks}].
 * 표가 같으면 먼저 출품한 학생이 앞선다.
 */
export function contestRanking(entries, votes, weekKey) {
  const valid = (entries || []).filter((entry) => entry.weekKey === weekKey);
  const ids = valid.map((entry) => entry.sid);
  const count = {};
  (votes || []).filter((vote) => vote.weekKey === weekKey).forEach((vote) => {
    validPicks(vote.picks, vote.sid, ids).forEach((sid) => { count[sid] = (count[sid] || 0) + 1; });
  });
  return valid
    .map((entry) => ({ sid: entry.sid, name: entry.name || '', votes: count[entry.sid] || 0, at: Number(entry.at) || 0 }))
    .sort((a, b) => b.votes - a.votes || a.at - b.at);
}

/** 1~3등. 학급 문서 decoContest.winners 에 그대로 넣는다. */
export const contestWinners = (entries, votes, weekKey) => contestRanking(entries, votes, weekKey)
  .slice(0, 3).map((entry, index) => ({ sid: entry.sid, name: entry.name, votes: entry.votes, rank: index + 1 }));

/** 상금: 1등은 decoPrize(기본 0), 2등은 절반, 3등은 4분의 1(소수 내림). */
export function contestPrizes(klass) {
  const first = clamp(intOr(klass?.decoPrize, 0), 0, 100000);
  return [first, Math.floor(first / 2), Math.floor(first / 4)];
}

/* ===== 보물찾기 ===== */
export const TREASURE_COUNT = 3;
/** 보물 하나를 찾으면 받는 돈(학급 설정, 기본 2). */
export const treasureReward = (klass) => clamp(intOr(klass?.treasureReward, 2), 0, 20);

/** 오늘 보물이 숨은 방의 주인들(3명까지). studentIds: 지금 반에 있는 학생 id. 반 전체가 같은 결과를 본다. */
export function treasureHosts(classId, date, studentIds) {
  // 학생마다 따로 뽑은 수가 작은 세 명. 낮에 학생이 들어오거나 빠져도 나머지의 차례는 그대로다.
  return [...new Set(studentIds || [])]
    .map((id) => [hashSeed(`${classId}:treasure:${date}:${id}`), id])
    .sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])))
    .slice(0, TREASURE_COUNT).map(([, id]) => id);
}

/** 그 친구의 「내 방」에서 보물이 놓이는 칸. 가구가 없는 칸 가운데 고르고, 방이 꽉 찼으면 아무 칸이나. */
export function treasureCell(classId, date, hostId, roomMap) {
  const occupied = occupancyOf(normalizeRoom(roomMap && typeof roomMap === 'object' ? roomMap : {}));
  const all = [];
  for (let r = 0; r < ROOM_ROWS; r += 1) for (let c = 0; c < ROOM_COLS; c += 1) all.push(`${r}-${c}`);
  const free = all.filter((key) => !occupied[key]);
  const pool = free.length ? free : all;
  return pool[Math.floor(seededRandom(`${classId}:treasure:${date}:${hostId}`)() * pool.length)];
}

/** 오늘 내가 찾은 보물(친구 id 목록). */
export const treasureFound = (student, today) => (
  student?.treasure?.date === today && Array.isArray(student.treasure.found) ? student.treasure.found : []
);

/** 오늘의 보물을 다 찾아 전투권까지 받았는지. */
export const treasureDone = (student, today) => student?.treasure?.date === today && Boolean(student.treasure.done);

/** 내가 찾을 수 있는 보물의 주인들(내 방에 숨은 것은 뺀다). */
export const treasureTargets = (hosts, myId) => hosts.filter((id) => id !== myId);

/**
 * 보물을 찾았을 때 학생 문서에 쓸 값. 찾을 수 없으면(내 방·이미 찾음·오늘 보물이 아님) null.
 * complete 가 참이면 오늘 찾을 수 있는 보물을 다 찾은 것이라 전투권 1장을 준다.
 */
export function claimTreasure({ student, myId, hostId, hosts, today }) {
  const targets = treasureTargets(hosts, myId);
  const found = treasureFound(student, today);
  // 오늘 치를 이미 다 찾았으면 끝. 낮에 학생 명단이 바뀌어 보물 주인이 달라져도 전투권과 돈을 또 주지 않는다.
  if (treasureDone(student, today) || found.length >= TREASURE_COUNT) return null;
  if (!targets.includes(hostId) || found.includes(hostId)) return null;
  const next = [...found, hostId];
  const complete = targets.every((id) => next.includes(id));
  return { treasure: { date: today, found: next, done: complete }, complete };
}
