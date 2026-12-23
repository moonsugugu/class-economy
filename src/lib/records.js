// 기록 책 — 쌓은 기록을 채우면 칭호·카드 테두리·트로피 가구를 한 번씩 받는다. 돈은 주지 않는다.
// 설계: docs/2026-12-23-hero-room-new-features.md (A-4)
import { HERO_ENHANCEMENT_MAX_LEVEL, HERO_ITEM_MAP, normalizeHero } from './hero.js';
import { SPACE_TABS } from './spaces.js';
import { SPACE_GRADES, totalSpaceScore } from './spacePlus.js';

const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
const tally = (student, key) => count(student?.records?.[key]);

/** 여덟 공간에 놓인 가구 수. */
export function placedFurnitureCount(student) {
  return SPACE_TABS.reduce((total, space) => {
    const map = student?.[space.mapField];
    return total + (map && typeof map === 'object' ? Object.keys(map).length : 0);
  }, 0);
}

const collected = (student) => normalizeHero(student?.rpg).collected.filter((id) => HERO_ITEM_MAP[id]?.slot !== 'character');

export const HERO_FRAMES = { bronze: '동 테두리', silver: '은 테두리', gold: '금 테두리' };

// 공간 등급(아늑·근사·멋짐·으뜸)마다 색만 다른 벽지·바닥을 하나씩, 으뜸에는 칭호도 준다.
const gradeRecord = (gradeId, title, itemId, bonus) => ({
  id: `space${gradeId}`, title, desc: `내 공간 점수 ${SPACE_GRADES[gradeId].from}점을 넘겨요.`, target: SPACE_GRADES[gradeId].from,
  value: (s) => totalSpaceScore(s), reward: { type: 'item', value: itemId }, ...(bonus ? { bonus } : {}),
});

// reward.type: title(칭호, 이름 앞에 붙는다) · frame(용사 카드 테두리) · item(비매품 가구). bonus 는 함께 주는 두 번째 보상.
export const RECORDS = [
  { id: 'win1', title: '첫 승리', desc: '전투에서 처음 이겨요.', target: 1, value: (s) => tally(s, 'wins'), reward: { type: 'title', value: '새내기' } },
  { id: 'win50', title: '50번 승리', desc: '전투에서 50번 이겨요.', target: 50, value: (s) => tally(s, 'wins'), reward: { type: 'frame', value: 'bronze' } },
  { id: 'win200', title: '200번 승리', desc: '전투에서 200번 이겨요.', target: 200, value: (s) => tally(s, 'wins'), reward: { type: 'frame', value: 'silver' } },
  { id: 'win500', title: '500번 승리', desc: '전투에서 500번 이겨요.', target: 500, value: (s) => tally(s, 'wins'), reward: { type: 'frame', value: 'gold' } },
  // 기록 책이 생기기 전에 잡은 보스는 깬 단계로 센다.
  { id: 'boss1', title: '첫 보스 처치', desc: '10단계마다 나오는 보스를 처음 잡아요.', target: 1, value: (s) => bossKills(s), reward: { type: 'title', value: '보스 잡는' } },
  { id: 'boss5', title: '보스 5마리', desc: '보스를 5번 잡아요.', target: 5, value: (s) => bossKills(s), reward: { type: 'item', value: 'prize_cup_bronze' } },
  { id: 'boss10', title: '보스 10마리', desc: '보스를 10번 잡아요.', target: 10, value: (s) => bossKills(s), reward: { type: 'item', value: 'prize_cup_gold' } },
  { id: 'collect20', title: '장비 20종', desc: '장비와 펫을 20종 모아요.', target: 20, value: (s) => collected(s).length, reward: { type: 'title', value: '수집왕' } },
  { id: 'collect60', title: '장비 60종', desc: '장비와 펫을 60종 모아요.', target: 60, value: (s) => collected(s).length, reward: { type: 'item', value: 'prize_cup_silver' } },
  {
    id: 'legend', title: '전설을 손에', desc: '전설 등급이 넘는 장비나 펫을 가져요.', target: 1,
    value: (s) => collected(s).filter((id) => ['legendary', 'transcendent'].includes(HERO_ITEM_MAP[id]?.rarity)).length,
    reward: { type: 'title', value: '보물 찾는' },
  },
  {
    id: 'enhance10', title: '10강 성공', desc: '장비 하나를 10강까지 강화해요.', target: 1,
    // 10강 장비를 환불하면 강화 기록이 지워지므로, 환불할 때 records.enhance10 에 옮겨 적는다(용사 상점).
    value: (s) => tally(s, 'enhance10')
      + Object.values(normalizeHero(s?.rpg).enhancements).filter((e) => e.level >= HERO_ENHANCEMENT_MAX_LEVEL).length,
    reward: { type: 'title', value: '손재주 좋은' },
  },
  { id: 'duel20', title: '대결 20승', desc: '친구 대결에서 20번 이겨요.', target: 20, value: (s) => tally(s, 'duelWins'), reward: { type: 'title', value: '맞수 많은' } },
  { id: 'raid10', title: '레이드 10번', desc: '보스레이드에 10번 힘을 보태요.', target: 10, value: (s) => tally(s, 'raidHits'), reward: { type: 'title', value: '든든한' } },
  { id: 'guest20', title: '방명록 20번', desc: '친구 공간에 방명록을 20번 남겨요.', target: 20, value: (s) => tally(s, 'guestbooks'), reward: { type: 'title', value: '다정한' } },
  { id: 'deco30', title: '가구 30개', desc: '내 공간에 가구를 30개 놓아요.', target: 30, value: (s) => placedFurnitureCount(s), reward: { type: 'title', value: '꾸미기 장인' } },
  { id: 'like10', title: '좋아요 10개', desc: '내 공간이 좋아요를 10개 받아요.', target: 10, value: (s) => (Array.isArray(s?.roomLikes) ? s.roomLikes.length : 0), reward: { type: 'title', value: '인기 많은' } },
  gradeRecord(1, '아늑한 공간', 'wall_grade_cozy'),
  gradeRecord(2, '근사한 공간', 'floor_grade_cozy'),
  gradeRecord(3, '멋진 공간', 'wall_grade_star'),
  gradeRecord(4, '으뜸 공간', 'floor_grade_star', { type: 'title', value: '공간 으뜸' }),
];

/** 그 기록의 보상들(하나 또는 둘). */
export const recordRewards = (record) => [record.reward, record.bonus].filter(Boolean);

function bossKills(student) {
  return Math.max(tally(student, 'bossKills'), Math.floor(normalizeHero(student?.rpg).clearedLevel / 10));
}

/** 단계를 초기화하기 전에 부른다. 깬 단계로 어림하던 보스 수를 기록에 적어 둬서 초기화 뒤에도 줄지 않게 한다. */
export const keepBossKills = (student) => ({ ...(student?.records || {}), bossKills: bossKills(student) });

const RECORD_MAP = Object.fromEntries(RECORDS.map((record) => [record.id, record]));

/** 거래 안에서 누적 횟수를 올린 새 records 객체. `tx.update(ref, { records: bumpRecord(student, 'wins') })` */
export function bumpRecord(student, key, amount = 1) {
  return { ...(student?.records || {}), [key]: tally(student, key) + count(amount) };
}

/** 화면에 보여 줄 기록 목록: 지금 값·다 했는지·보상을 받았는지. */
export function recordList(student) {
  return RECORDS.map((record) => {
    const current = Math.min(record.target, count(record.value(student)));
    return { ...record, current, done: current >= record.target, claimed: Boolean(student?.recordClaims?.[record.id]) };
  });
}

/** 받을 수 있는데 아직 안 받은 보상 수(단추의 점 표시용). */
export const claimableRecordCount = (student) => recordList(student).filter((r) => r.done && !r.claimed).length;

/**
 * 보상 받기. 받을 수 있으면 학생 문서에 쓸 값({recordClaims, rpg 또는 inventory})을, 아니면 null 을 준다.
 * 거래 안에서 방금 읽은 학생으로 불러야 두 번 받지 못한다.
 */
export function claimRecord(student, recordId, today) {
  const record = RECORD_MAP[recordId];
  if (!record || student?.recordClaims?.[recordId]) return null;
  if (count(record.value(student)) < record.target) return null;
  const patch = { recordClaims: { ...(student.recordClaims || {}), [recordId]: today } };
  recordRewards(record).forEach(({ type, value }) => {
    if (type === 'item') {
      patch.inventory = [...(patch.inventory || (Array.isArray(student.inventory) ? student.inventory : [])), value];
      return;
    }
    const rpg = patch.rpg || (student.rpg && typeof student.rpg === 'object' ? student.rpg : {});
    const field = type === 'title' ? 'titles' : 'frames';
    const picked = type === 'title' ? 'title' : 'frame';
    const owned = Array.isArray(rpg[field]) ? rpg[field] : [];
    // 처음 받은 칭호·테두리는 바로 쓰게 한다. 한 번이라도 골랐으면(안 쓰기 '' 포함) 그대로 둔다.
    patch.rpg = { ...rpg, [field]: [...new Set([...owned, value])], [picked]: rpg[picked] === undefined ? value : rpg[picked] };
  });
  return patch;
}

/** 보상을 화면 글로. */
export function recordRewardLabel(reward, itemName = '') {
  if (reward.type === 'title') return `칭호 「${reward.value}」`;
  if (reward.type === 'frame') return `용사 카드 ${HERO_FRAMES[reward.value] || '테두리'}`;
  return `${itemName || '트로피'} 가구`;
}
