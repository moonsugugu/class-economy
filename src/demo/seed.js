/* 미리보기용 가짜 학급 — 열 때마다 지금 시각을 기준으로 새로 만든다(미션 마감·적금 만기가 늘 살아 있게).
 * 문서 모양은 화면이 실제로 저장하는 것과 같게 맞췄다. 줄 끝 괄호는 그 문서를 저장하는 화면이다.
 * 이름은 모두 지어낸 것이다.
 */
import { DEMO_CLASS_ID, DEMO_SESSION, DEMO_STUDENT_ID, DEMO_TEACHER } from '../lib/demo.js';
import { MARKET_PATH, advance, makeCustomStock, makeInitialMarket } from '../lib/stocks.js';
import { SHOP_PRESETS } from '../lib/shopPresets.js';
import { JOB_PRESETS } from '../lib/jobs.js';
import { LOAN_TERM_MS } from '../lib/loans.js';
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
const nameOf = (id) => STUDENTS.find((s) => s[0] === id)[1];

export function seed(now = Date.now()) {
  const C = `classes/${DEMO_CLASS_ID}`;
  const docs = {};

  // 학급 (선생님 화면 「학급 만들기」·「설정」)
  docs[C] = {
    name: DEMO_SESSION.className, code: 'AB12CD', joinPin: '0000', teacherUid: DEMO_TEACHER.uid,
    currency: '미소', krwPerUnit: 100, salary: 100, depositRate: 2, savingsRate: 5, loanRate: 10, loanLimit: 1000,
    lotteryPrice: DEFAULT_LOTTERY_PRICE, lotteryWinProbability: DEFAULT_LOTTERY_WIN_PROBABILITY, lotteryPrize: DEFAULT_LOTTERY_PRIZE,
    lotterySupportRate: DEFAULT_LOTTERY_SUPPORT_RATE, lotterySupportRecipients: DEFAULT_LOTTERY_RECIPIENTS,
    lotteryDistributionRate: DEFAULT_LOTTERY_DISTRIBUTION_RATE, lotterySupportFund: 0,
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
      inventory: [], room: {}, garden: {}, classroom: {}, cafe: {}, walking: [],
      jobId: job ? job.id : null, jobName: job ? job.name : null, jobEmoji: job ? job.emoji : null, jobSalary: job ? job.salary : 0,
      roomLikes: [], holdings,
      createdAt: now - 20 * DAY + i,
    };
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
