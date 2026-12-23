// 같이 꾸미는 학급 공간 — 넓은 교실 크기(16×12) 하나를 반 전체가 꾸민다.
// 설계: docs/2026-12-23-hero-room-new-features.md (D-3)
// classes/{id}/classSpace/{칸} 문서. 가구가 놓인 첫 칸에는 { id, rot, by, byName, at },
// 그 가구가 덮는 나머지 칸에는 { part: 첫 칸 } 을 둔다. 덮는 칸마다 문서가 있어야
// 두 학생이 겹치는 자리에 동시에 놓을 때 같은 문서를 만들다가 한쪽이 막힌다.
import { ITEM_MAP, canPlaceAt, cellsOf, isStackableRoomItem } from './items.js';
import { SPACE_TABS } from './spaces.js';

export const CLASS_SPACE_COLS = 16;
export const CLASS_SPACE_ROWS = 12;
export const CLASS_SPACE_LIMIT = 5; // 한 사람이 놓을 수 있는 수

/** 바닥에 놓는 가구·장식만 낼 수 있다(펫·모자·얼굴·손 아이템·벽지는 아님). */
const isFurniture = (item) => Boolean(item && item.model && isStackableRoomItem(item.slot));

const anchors = (entries) => (entries || []).filter((entry) => entry && entry.cell && entry.id && ITEM_MAP[entry.id]);

/** 3D 장면에 넘길 roomMap. entries: [{cell, id, rot, by, byName} 또는 {cell, part}] (cell 은 문서 id) */
export const classSpaceMap = (entries) => Object.fromEntries(anchors(entries)
  .map((entry) => [entry.cell, { id: entry.id, rot: Number(entry.rot) || 0 }]));
export const classSpaceCount = (entries) => anchors(entries).length;
export const myClassSpaceCount = (entries, myId) => anchors(entries).filter((entry) => entry.by === myId).length;
export const classSpaceEntry = (entries, cell) => anchors(entries).find((entry) => entry.cell === cell) || null;

/** 목표 개수(0이면 목표 없음)와 보상 글. */
export const classSpaceGoal = (klass) => Math.max(0, Math.min(CLASS_SPACE_COLS * CLASS_SPACE_ROWS, Math.floor(Number(klass?.classSpaceGoal) || 0)));
export const classSpaceRewardText = (klass) => String(klass?.classSpaceRewardText || '').slice(0, 40);

/** 내 공간 어디에도 놓지 않고 보관함에 남아 있는 수. */
export function spareCount(student, itemId) {
  const owned = (Array.isArray(student?.inventory) ? student.inventory : []).filter((id) => id === itemId).length;
  const placed = SPACE_TABS.reduce((count, space) => count + Object.values(student?.[space.mapField] || {})
    .filter((entry) => (typeof entry === 'string' ? entry : entry?.id) === itemId).length, 0);
  return Math.max(0, owned - placed);
}

/** 학급 공간에 낼 수 있는 가구들(남는 것만): [{item, spare}] */
export function donatableItems(student) {
  const ids = [...new Set(Array.isArray(student?.inventory) ? student.inventory : [])];
  return ids.map((id) => ({ item: ITEM_MAP[id], spare: spareCount(student, id) }))
    .filter(({ item, spare }) => isFurniture(item) && spare > 0);
}

/**
 * 가구 하나를 학급 공간에 놓는다. 실패하면 까닭(문자열),
 * 성공하면 { writes: [{cell, data}](새로 만들 문서들), inventory(새 보관함) }.
 * 거래 안에서 writes 의 칸 문서를 모두 읽어 비어 있는지 확인한 뒤 쓴다.
 */
export function placeInClassSpace({ entries, cell, itemId, rot = 0, student, myId, myName, now = Date.now() }) {
  const item = ITEM_MAP[itemId];
  if (!isFurniture(item)) return '놓을 수 없는 물건이에요.';
  if (spareCount(student, itemId) < 1) return '보관함에 남는 것이 없어요. 내 공간에 놓은 것을 먼저 집어 주세요.';
  if (myClassSpaceCount(entries, myId) >= CLASS_SPACE_LIMIT) return `학급 공간에는 한 사람이 ${CLASS_SPACE_LIMIT}개까지 놓을 수 있어요.`;
  if (!canPlaceAt(classSpaceMap(entries), cell, item, rot, null, CLASS_SPACE_COLS, CLASS_SPACE_ROWS)) return '거기엔 놓을 수 없어요.';
  const inventory = [...student.inventory];
  inventory.splice(inventory.indexOf(itemId), 1);
  const writes = cellsOf(cell, item, rot).map((key) => (key === cell
    ? { cell: key, data: { id: itemId, rot, by: myId, byName: myName || '', at: now } }
    : { cell: key, data: { part: cell } }));
  return { writes, inventory };
}

/**
 * 놓인 가구를 치운다. 학생은 자기 것만, 선생님은 무엇이든. 실패하면 까닭(문자열),
 * 성공하면 { deletes: [칸], owner(주인 학생 id), itemId }. 물건은 주인 보관함으로 돌아간다.
 */
export function takeFromClassSpace({ entries, cell, myId, teacher = false }) {
  const entry = classSpaceEntry(entries, cell);
  if (!entry) return '치울 물건이 없어요.';
  if (!teacher && entry.by !== myId) return '내가 놓은 물건만 가져올 수 있어요.';
  return { deletes: cellsOf(cell, ITEM_MAP[entry.id], Number(entry.rot) || 0), owner: entry.by, itemId: entry.id };
}
