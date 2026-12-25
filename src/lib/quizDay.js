// 오늘의 문제 — 하루 몇 문제를 풀면 학급 화폐와 용사 전투권을 받는다. 선생님이 켠 학급에만 나온다.
// 문제 자료는 public/quizbank 에 복사해 둔 공통 문제은행이다. 틀린 문제는 여기서 고치지 말고 coderule 저장소의 원본을 고친다.
// 저장: 학급 문서 quiz{on,grade,semester,subjects,units,count,reward,tickets}
//       학생 문서 quizDay{date,ids,done,ok} — done 은 푼 문제 수, ok 는 맞힌 수. 고른 답은 저장하지 않는다. 다 풀면 paid(받은 돈)·tickets(받은 전투권)가 붙는다. 날마다 덮어쓴다.
import { mixChoices, pick, shuffled } from '../../public/quizbank/quizbank.mjs';
import { seededRandom } from './hero.js';
import { addHeroTickets, heroTickets } from './heroPlus.js';
import { cashOf, roundCash } from './studentState.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback);

export const QUIZ_COUNTS = [3, 5, 10];
export const QUIZ_TICKETS_MAX = 3;
export const QUIZ_SUBJECTS = {
  korean: '국어', math: '수학', social: '사회', science: '과학', english: '영어', ethics: '도덕',
  practical: '실과', music: '음악', art: '미술', pe: '체육', general: '계기교육',
};

/* ===== 선생님 설정 ===== */
/** 한 문제 상금의 기본값: 학급 월급의 1%(적어도 1). 화폐 단위가 큰 학급은 상금도 같이 커진다. */
export const defaultQuizReward = (klass) => Math.max(1, Math.round((Number(klass?.salary) || 0) / 100));

/** 학급의 오늘의 문제 설정. 켠 적이 없으면 꺼짐이고, 나머지 칸은 처음 보여 줄 기본값이다. */
export function quizSettings(klass, date = new Date()) {
  const quiz = klass?.quiz || {};
  const month = date.getMonth() + 1;
  return {
    on: quiz.on === true,
    grade: clamp(intOr(quiz.grade, Number(/([1-6])\s*학년/.exec(klass?.name || '')?.[1]) || 3), 1, 6),
    semester: [0, 1, 2].includes(quiz.semester) ? quiz.semester : (month >= 3 && month <= 8 ? 1 : 2), // 0 은 두 학기 모두
    subjects: Array.isArray(quiz.subjects) ? quiz.subjects : ['korean', 'math'],
    units: Array.isArray(quiz.units) ? quiz.units : [], // 비어 있으면 모든 단원
    count: QUIZ_COUNTS.includes(quiz.count) ? quiz.count : 5,
    reward: clamp(intOr(quiz.reward, defaultQuizReward(klass)), 0, 1_000_000),
    tickets: clamp(intOr(quiz.tickets, 1), 0, QUIZ_TICKETS_MAX),
  };
}

/** 학년·과목·학기에 맞는 묶음. 도덕·실과는 두 학년이 한 묶음이라 '5학년 …' 처럼 학년이 적힌 단원은 그 학년 것만 남긴다. */
export function quizBundles(index, { grade, semester, subjects }) {
  return index
    .filter((b) => b.grades.includes(grade) && subjects.includes(b.subject) && (!semester || !b.semester || b.semester === semester))
    .map((b) => ({ id: b.id, title: b.title, units: b.units.filter((unit) => !/^[1-6]학년 /.test(unit) || unit[0] === String(grade)) }));
}

/** 선생님이 고른 단원만 남긴 묶음. 고른 단원이 하나도 맞지 않으면(자료가 바뀐 때) 모든 단원으로 본다. */
function chosenBundles(index, settings) {
  const all = quizBundles(index, settings);
  const chosen = all.map((b) => ({ ...b, units: b.units.filter((unit) => settings.units.includes(unit)) })).filter((b) => b.units.length);
  return chosen.length ? chosen : all;
}

/* ===== 문제 뽑기 ===== */
/**
 * 오늘 풀 문제 [{id, prompt, choices, answer, explanation}]. 학생·날짜로 정해지므로 새로 고쳐도 문제와 보기 순서가 같다.
 * ids(학생 문서에 적힌 오늘 문제 번호)가 있으면 그대로 다시 읽고, 없으면 지금 설정으로 새로 뽑는다.
 * load(이름) 은 자료 파일 하나를 읽는 함수.
 */
export async function todayQuiz({ klass, studentId, today, ids, load = loadQuizFile }) {
  const seed = `${klass.id}:quiz:${today}:${studentId}`;
  const read = async (bundleIds) => (await Promise.all(bundleIds.map((id) => load(`choice4/${id}`)))).flatMap((file) => file.questions);
  let questions;
  let picked = ids;
  if (picked) {
    questions = await read([...new Set(picked.map((id) => id.slice(0, id.lastIndexOf('-'))))]);
  } else {
    const settings = quizSettings(klass);
    // 묶음 하나가 100~200KB 라, 여러 과목을 골라도 문제 수보다 많이 받지 않는다.
    const bundles = shuffled(chosenBundles(await load('index'), settings), seededRandom(`${seed}:bundle`)).slice(0, settings.count);
    questions = await read(bundles.map((b) => b.id));
    picked = pick(questions, { count: settings.count, units: bundles.flatMap((b) => b.units), random: seededRandom(seed) }).map((q) => q.id);
  }
  const byId = new Map(questions.map((q) => [q.id, q]));
  if (!picked.length || picked.some((id) => !byId.has(id))) throw new Error('풀 문제를 찾지 못했어요. 선생님께 알려 주세요.');
  return picked.map((id) => mixChoices(byId.get(id), seededRandom(`${seed}:${id}`)));
}

const files = new Map(); // 이름 → 받는 중이거나 받은 자료. 실패하면 지워서 다시 받게 한다.
export function loadQuizFile(name) {
  if (!files.has(name)) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    files.set(name, fetch(`/quizbank/${name}.json`, { signal: controller.signal })
      .then((response) => { if (!response.ok) throw new Error(response.status); return response.json(); })
      .catch(() => { files.delete(name); throw new Error('문제를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.'); })
      .finally(() => clearTimeout(timeout)));
  }
  return files.get(name);
}

/* ===== 학생 진행과 보상 ===== */
/** 오늘 푼 기록. 오늘 답한 문제가 없거나 기록이 망가졌으면 null. */
export const quizDayOf = (student, today) => {
  const day = student?.quizDay;
  return day?.date === today && Array.isArray(day.ids) && Number.isInteger(day.done) ? day : null;
};
export const quizDone = (day) => Boolean(day) && day.done >= day.ids.length;

/**
 * 답 하나를 저장할 때 학생 문서에 쓸 값. 저장하면 안 되면 까닭(문자열).
 * 거래 안에서 방금 읽은 학생으로 불러야 한다. 그래야 두 창에서 풀거나 다시 보내도 한 문제는 한 번만, 돈은 한 번만 들어간다.
 * at 은 몇 번째 문제인지. 돈은 미션 승인처럼 세금 없이 현금에 더한다.
 */
export function answerQuiz({ student, klass, today, ids, at, correct }) {
  const settings = quizSettings(klass);
  if (!settings.on) return '선생님이 오늘의 문제를 껐어요.';
  const day = quizDayOf(student, today) || { date: today, ids, done: 0, ok: 0 };
  if (quizDone(day)) return '오늘 문제는 이미 다 풀었어요.';
  if (day.done !== at || day.ids[at] !== ids[at]) return '이미 답한 문제예요. 이어서 풀어 주세요.';
  const next = { ...day, done: day.done + 1, ok: day.ok + (correct ? 1 : 0) };
  if (!quizDone(next)) return { quizDay: next };
  const paid = next.ok * settings.reward;
  const tickets = addHeroTickets(student.rpg, next.ok === next.ids.length ? settings.tickets : 0);
  const got = tickets - heroTickets(student.rpg);
  return {
    quizDay: { ...next, paid, tickets: got },
    ...(paid > 0 ? { cash: roundCash(cashOf(student) + paid) } : {}),
    ...(got > 0 ? { rpg: { ...(student.rpg || {}), tickets } } : {}),
  };
}
