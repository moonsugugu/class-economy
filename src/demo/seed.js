/* 미리보기용 가짜 학급 — 열 때마다 지금 시각을 기준으로 새로 만든다(미션 마감·적금 만기가 늘 살아 있게).
 * 문서 모양은 화면이 실제로 저장하는 것과 같게 맞췄다. 줄 끝 괄호는 그 문서를 저장하는 화면이다.
 * 이름은 모두 지어낸 것이다.
 */
import { DEMO_CLASS_ID, DEMO_SESSION, DEMO_STUDENT_ID, DEMO_TEACHER } from '../lib/demo.js';
import { MARKET_PATH, advance, makeCustomStock, makeInitialMarket } from '../lib/stocks.js';
import { SHOP_PRESETS } from '../lib/shopPresets.js';
import { JOB_PRESETS } from '../lib/jobs.js';
import { LOAN_TERM_MS } from '../lib/loans.js';
import { CONTEST_THEMES } from '../lib/spacePlus.js';
import { heroBattlePower, heroDateKey } from '../lib/hero.js';
import { attackRaid, autoTeams, newSummonRaid, newTeamRaid } from '../lib/teamRaid.js';
import { placeInClassSpace } from '../lib/classSpace.js';
import { periodKeys } from '../lib/util.js';
import {
  DEFAULT_LOTTERY_DISTRIBUTION_RATE, DEFAULT_LOTTERY_PRICE, DEFAULT_LOTTERY_PRIZE,
  DEFAULT_LOTTERY_RECIPIENTS, DEFAULT_LOTTERY_SUPPORT_RATE, DEFAULT_LOTTERY_WIN_PROBABILITY,
} from '../lib/lottery.js';

const MIN = 60000, DAY = 24 * 60 * MIN;
const CUSTOM = 'CDEMO1'; // 우리 반 종목(학급 화폐로 바로 사고판다)

// [id, 이름, 프로필, 현금, 예금, 직업 이름, 보유 주식]
const STUDENTS = [
  [DEMO_STUDENT_ID, DEMO_SESSION.name, '🐰', 1240, 300, '선생님 비서', { [CUSTOM]: { qty: 4, avg: 38, cur: 'UNIT' } }],
  ['s2', '이두리', '🐱', 860, 0, '칠판클리너', {}],
  ['s3', '박세찬', null, 2150, 1000, null, { SAMSUNG: { qty: 1, avg: 74000, cur: 'KRW' } }],
  ['s4', '최다온', '🐼', 430, 150, '패드 관리원', {}],
  ['s5', '정서율', '🦊', 95, 0, null, {}],
  ['s6', '강민재', null, 1730, 600, null, { [CUSTOM]: { qty: 10, avg: 41, cur: 'UNIT' } }],
  ['s7', '윤하람', '🐶', 640, 200, '교실 환경미화원', {}],
  ['s8', '한지우', '🐧', 1020, 0, null, {}],
];
// 용사키우기(학생 「용사키우기」). 여기 없는 학생은 아직 시작하지 않은 상태로 둔다.
const hero = (name, character, clearedLevel, equipment, pet = null, extra = {}) => ({
  character, pet, name, nameChangeCount: 1, clearedLevel, equipment,
  owned: [character, ...Object.values(equipment), ...(pet ? [pet] : [])],
  enhancements: {}, bossProgress: {}, ...extra,
});
const HEROES = {
  [DEMO_STUDENT_ID]: hero('하나별', 'hero_female', 12, {
    helmet: 'hero_helmet_iron', weapon: 'hero_weapon_iron', armor: 'hero_armor_chain',
    gloves: 'hero_gloves_6', shoes: 'hero_shoes_boots', accessory: 'hero_accessory_ruby',
  }, 'hero_pet_2', {
    tickets: 2, enhancements: { hero_weapon_iron: { level: 3, invested: 60, attempts: 3, specialAbility: null } },
    petCare: { hero_pet_2: { xp: 25, date: '', fed: 0, petted: false } }, // 「자람」 단계
    monsterLog: { slime: 5, bat: 4, goblin: 3 }, // 다음 몬스터(불꽃 게)는 한 번 싸워 보면 버릇이 보인다
  }),
  s2: hero('두리번', 'hero_male', 4, { helmet: 'hero_helmet_2', weapon: 'hero_weapon_3', armor: 'hero_armor_2' }),
  s3: hero('세찬바람', 'hero_male', 27, {
    helmet: 'hero_helmet_knight', weapon: 'hero_weapon_flame', armor: 'hero_armor_knight',
    gloves: 'hero_gloves_11', shoes: 'hero_shoes_wing', accessory: 'hero_accessory_11',
  }, 'hero_pet_8'),
  s6: hero('민첩이', 'hero_male', 8, {
    helmet: 'hero_helmet_5', weapon: 'hero_weapon_5', armor: 'hero_armor_5',
    gloves: 'hero_gloves_5', shoes: 'hero_shoes_5',
  }),
};

// 학생들의 공간(학생 「내 공간」). "행-열" 은 가구의 왼쪽 위 칸이고, 놓은 가구도 보관함(inventory)에 들어 있다.
const ROOMS = {
  [DEMO_STUDENT_ID]: {
    '0-0': 'room_bed', '0-2': 'room_sofa', '0-4': 'room_lamp', '0-5': 'room_books', '0-7': 'room_plant_big',
    '2-3': 'room_basketballrug', '3-6': 'room_bear',
  },
  s2: { '0-1': 'room_books', '0-2': 'room_books_white', '1-4': 'room_chair_pink', '0-6': 'room_lamp_pink' },
  s3: { '0-0': 'room_sofa_blue', '0-3': 'room_books', '0-7': 'room_clock', '2-2': 'room_rug_blue' },
  s6: { '0-2': 'room_books', '0-3': 'room_table', '1-3': 'room_chair', '0-7': 'room_plant' },
};
const GARDENS = {
  [DEMO_STUDENT_ID]: { '1-1': 'garden_veg', '1-4': 'garden_veg', '3-1': 'garden_veg' },
  s3: { '2-2': 'garden_veg', '0-6': 'garden_tree' },
};
// 텃밭에 심은 작물. 김하나는 다 자란 방울토마토와 자라는 호박(나머지 한 칸은 비었다), 박세찬은 물이 필요한 당근.
const CROPS = {
  [DEMO_STUDENT_ID]: { 'garden:1-1': ['tomato', 2], 'garden:1-4': ['pumpkin', 2] },
  s3: { 'garden:2-2': ['carrot', 1] },
};
// 보관함에 남겨 둔 가구 — 우리 반 공간에 바로 내 볼 수 있다.
const SPARES = { [DEMO_STUDENT_ID]: ['class_plant', 'room_globe'] };
// 우리 반 공간에 놓인 가구 [칸, 가구, 놓은 학생]. 학급 게시판은 두 칸을 덮는다.
const CLASS_SPACE = [
  ['0-3', 'class_notice', 's3'], ['0-7', 'class_library', 's2'], ['4-5', 'room_roundtable', 's6'], ['2-10', 'class_aquarium', DEMO_STUDENT_ID],
];
// 오늘의 문제를 이미 다 푼 친구와 맞힌 수. 김하나는 아직 안 풀어서 바로 풀어 볼 수 있다.
const QUIZ_IDS = ['math-6-1-001', 'math-6-1-002', 'math-6-2-001', 'korean-6-1-001', 'korean-6-2-001'];
const QUIZ_OK = { s2: 4, s3: 5, s6: 3 };
const TEAMS = autoTeams(STUDENTS.map((s) => s[0]), 2);
const powerOf = (id) => heroBattlePower(HEROES[id]);
const placed = (map = {}) => Object.fromEntries(Object.entries(map).map(([key, id]) => [key, { id, rot: 0 }]));

const nameOf = (id) => STUDENTS.find((s) => s[0] === id)[1];

export function seed(now = Date.now()) {
  const C = `classes/${DEMO_CLASS_ID}`;
  const docs = {};
  const weekKey = periodKeys(new Date(now)).w;
  const today = heroDateKey(new Date(now));

  // 학급 (선생님 화면 「학급 만들기」·「설정」)
  docs[C] = {
    name: DEMO_SESSION.className, code: 'AB12CD', joinPin: '0000', teacherUid: DEMO_TEACHER.uid,
    currency: '미소', krwPerUnit: 100, salary: 100, depositRate: 2, savingsRate: 5, loanRate: 10, loanLimit: 1000,
    lotteryPrice: DEFAULT_LOTTERY_PRICE, lotteryWinProbability: DEFAULT_LOTTERY_WIN_PROBABILITY, lotteryPrize: DEFAULT_LOTTERY_PRIZE,
    lotterySupportRate: DEFAULT_LOTTERY_SUPPORT_RATE, lotterySupportRecipients: DEFAULT_LOTTERY_RECIPIENTS,
    lotteryDistributionRate: DEFAULT_LOTTERY_DISTRIBUTION_RATE, lotterySupportFund: 0,
    decoContest: { weekKey, theme: CONTEST_THEMES[0], status: 'voting', winners: [] },
    teams: TEAMS.teams, classSpaceGoal: 10, classSpaceRewardText: '다 채우면 자유 시간 10분',
    quiz: { on: true, grade: 6, semester: 0, subjects: ['korean', 'math'], units: [], count: 5, reward: 1, tickets: 1 },
    createdAt: now - 30 * DAY,
  };

  // 직업 (선생님 「직업」) — 맡은 학생은 학생 문서에도 같은 내용이 적힌다
  const jobs = [['선생님 비서', 'j1'], ['칠판클리너', 'j2'], ['패드 관리원', 'j3'], ['교실 환경미화원', 'j4']].map(([name, id]) => ({ id, ...JOB_PRESETS.find((j) => j.name === name) }));
  jobs.forEach(({ id, ...job }, i) => {
    docs[`${C}/jobs/${id}`] = {
      ...job,
      holders: STUDENTS.filter((s) => s[5] === job.name).map((s) => s[0]),
      applicants: id === 'j4' ? ['s8'] : [],
      createdAt: now - 20 * DAY + i,
    };
  });

  // 학생 (첫 화면 「교실 입장하기」)
  STUDENTS.forEach(([id, name, face, cash, deposit, jobName, holdings], i) => {
    const job = jobs.find((j) => j.name === jobName);
    docs[`${C}/students/${id}`] = {
      pin: '0000', name, cash, krw: 0, usd: 0, deposit, depositLastAt: now - 3 * DAY,
      avatar: { base: face, hat: null, face: null, acc: null },
      inventory: [...Object.values(ROOMS[id] || {}), ...Object.values(GARDENS[id] || {}), ...(SPARES[id] || [])],
      room: placed(ROOMS[id]), garden: placed(GARDENS[id]), classroom: {}, cafe: {}, walking: [],
      jobId: job ? job.id : null, jobName: job ? job.name : null, jobEmoji: job ? job.emoji : null, jobSalary: job ? job.salary : 0,
      roomLikes: [], holdings, teamId: TEAMS.assign[id],
      ...(HEROES[id] ? { rpg: HEROES[id] } : {}),
      ...(CROPS[id] ? { crops: Object.fromEntries(Object.entries(CROPS[id]).map(([key, [seedId, growth]]) => [key, { seed: seedId, growth, at: now - 4 * DAY }])) } : {}),
      ...(id === DEMO_STUDENT_ID ? { records: { wins: 49 } } : {}), // 한 판만 더 이기면 「50번 승리」
      ...(QUIZ_OK[id] === undefined ? {} : { quizDay: { date: today, ids: QUIZ_IDS, picks: QUIZ_IDS.map(() => 0), ok: QUIZ_OK[id], paid: QUIZ_OK[id], tickets: QUIZ_OK[id] === QUIZ_IDS.length ? 1 : 0 } }),
      createdAt: now - 20 * DAY + i,
    };
  });

  // 꾸미기 대회 출품작과 표 (학생 「내 공간」·대회 화면, 선생님 「용사·공간」)
  ['s2', 's3', 's6'].forEach((sid, i) => {
    docs[`${C}/decoEntries/${sid}`] = { sid, weekKey, name: nameOf(sid), spaceId: 'room', map: placed(ROOMS[sid]), wallId: null, floorId: null, at: now - (90 - i * 10) * MIN };
  });
  [['s4', ['s3', 's6']], ['s5', ['s3']], ['s7', ['s6', 's3', 's2']]].forEach(([sid, picks]) => {
    docs[`${C}/decoVotes/${sid}`] = { sid, weekKey, picks };
  });

  // 모둠 보스와 소환 보스 (학생 「보스레이드」, 선생님 「용사·공간」) — 김하나는 아직 공격하지 않아 바로 눌러 볼 수 있다
  const hit = (raid, studentId) => attackRaid({ raid, studentId, power: powerOf(studentId), today, now }).raid;
  TEAMS.teams.forEach(({ id }) => {
    const heroes = Object.keys(HEROES).filter((sid) => TEAMS.assign[sid] === id);
    docs[`${C}/teamRaids/${id}`] = hit(newTeamRaid(heroes.map(powerOf), weekKey), heroes.find((sid) => sid !== DEMO_STUDENT_ID));
  });
  docs[`${C}/summonRaids/${today}`] = hit(newSummonRaid(Object.keys(HEROES).map(powerOf), 0, today), 's2');

  // 우리 반 공간 (학생 「놀러가기」, 선생님 「용사·공간」) — 낸 가구는 보관함에서 빠져 있다
  const space = [];
  CLASS_SPACE.forEach(([cell, itemId, sid], i) => {
    const { writes } = placeInClassSpace({ entries: space, cell, itemId, student: { inventory: [itemId] }, myId: sid, myName: nameOf(sid), now: now - (60 - i * 10) * MIN });
    writes.forEach((write) => { docs[`${C}/classSpace/${write.cell}`] = write.data; space.push({ ...write.data, cell: write.cell }); });
  });

  // 주식 시장 (선생님 「주식」) — 시세를 몇 번 움직여 둬야 작은 그래프가 그려진다
  const market = makeInitialMarket();
  const stocks = [
    ...market.stocks,
    { ...makeCustomStock('우리 반 떡볶이', 40), symbol: CUSTOM },
    { ...makeCustomStock('6-1 문구점', 120), symbol: 'CDEMO2' },
  ].map((stock) => { let s = stock; for (let i = 0; i < 24; i++) s = advance(s); return s; });
  docs[MARKET_PATH(DEMO_CLASS_ID).join('/')] = { ...market, stocks, tickCount: 6 };

  // 상점 상품 (선생님 「상점」)
  const picks = [...SHOP_PRESETS[0].items.slice(0, 4), ...SHOP_PRESETS[1].items.slice(0, 2)];
  picks.forEach((item, i) => {
    docs[`${C}/products/g${i + 1}`] = { name: item.name, emoji: item.emoji, price: item.price, qty: item.qty, imageUrl: null, createdAt: now - 10 * DAY - i * MIN };
  });

  // 선생님 확인을 기다리는 일 — 「알림」 메뉴에 숫자로 뜬다 (학생 「상점」·「지급요청」)
  [['p1', 's2', 1, 12], ['p2', 's7', 4, 3]].forEach(([id, sid, pick, minutesAgo]) => {
    const item = picks[pick];
    docs[`${C}/purchases/${id}`] = {
      studentId: sid, studentName: nameOf(sid), productId: `g${pick + 1}`, productName: item.name, emoji: item.emoji,
      price: item.price, subtotal: item.price, tax: 0, status: 'pending', createdAt: now - minutesAgo * MIN,
    };
  });
  docs[`${C}/paymentRequests/r1`] = {
    studentId: 's4', studentName: nameOf('s4'), amount: 30, reason: '아픈 친구 대신 급식 당번을 했어요',
    status: 'pending', createdAtMs: now - 8 * MIN, createdAt: now - 8 * MIN,
  };

  // 오늘의 미션 (선생님 「오늘의 미션」, 학생 「오늘 미션」)
  docs[`${C}/missions/m1`] = {
    title: '교실 책꽂이 정리하기', description: '책을 크기 순서로 꽂고 선생님께 확인받아요.', reward: 20,
    startedAt: now - 20 * MIN, deadlineAt: now + 40 * MIN, status: 'active', createdAt: now - 20 * MIN,
  };
  ['s3', 's6'].forEach((sid, i) => {
    docs[`${C}/missionSubmissions/m1_${sid}`] = { missionId: 'm1', studentId: sid, studentName: nameOf(sid), status: 'submitted', submittedAt: now - (9 - i * 4) * MIN };
  });

  // 적금·대출 (학생 「은행」)
  [['a1', DEMO_STUDENT_ID, 500, 12], ['a2', 's6', 300, 5]].forEach(([id, sid, amount, daysAgo]) => {
    docs[`${C}/accounts/${id}`] = { studentId: sid, type: 'savings', amount, rate: 5, bonus: 0, days: 30, startAt: now - daysAgo * DAY, status: 'active', createdAt: now - daysAgo * DAY };
  });
  docs[`${C}/loans/l1`] = {
    studentId: 's5', studentName: nameOf('s5'), principal: 200, rate: 10,
    borrowedAt: now - 3 * DAY, dueAt: now - 3 * DAY + LOAN_TERM_MS, status: 'active', createdAt: now - 3 * DAY,
  };

  return docs;
}
