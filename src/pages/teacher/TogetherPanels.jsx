import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { collection, doc, getDocs, onSnapshot, runTransaction, writeBatch } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt, periodKeys } from '../../lib/util';
import { heroBattlePower, heroDateKey, normalizeHero } from '../../lib/hero';
import { ITEM_MAP } from '../../lib/items';
import {
  TEAM_COUNT_MAX, autoTeams, currentSummonRaid, newSummonRaid, raidAttackers, raidHpPercent,
  teamMembers, teamOf, teamRaidPrize, teamRaidRanking, teamsOf,
} from '../../lib/teamRaid.js';
import {
  CLASS_SPACE_COLS, CLASS_SPACE_LIMIT, CLASS_SPACE_ROWS, classSpaceCount, classSpaceEntry, classSpaceGoal, classSpaceMap,
  classSpaceRewardText, takeFromClassSpace,
} from '../../lib/classSpace.js';
import { isActiveStudent } from '../../lib/studentState.js';
import Icon from '../../components/Icon.jsx';

const RoomScene = lazy(() => import('../../three/RoomScene.jsx'));

const card = 'bg-white rounded-3xl shadow p-6';
const input = 'rounded-xl border border-gray-200 px-3 py-2 focus:border-indigo-400 outline-none bg-white';
const btn = 'rounded-xl px-4 py-2 text-white shadow transition disabled:opacity-40 bg-indigo-500 hover:bg-indigo-600';
const subBtn = 'rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-600 transition disabled:opacity-40';
const TEAM_PRIZE_MAX = 10000;
const SUMMON_PRIZE_MAX = 100000;
const GOAL_MAX = CLASS_SPACE_COLS * CLASS_SPACE_ROWS;
const REWARD_TEXT_MAX = 40;

/** 이름에 든 번호 순서(번호가 없으면 뒤로, 이름순). 학생 탭의 「숫자순」과 같다. */
const numberIn = (name) => Number((String(name || '').match(/\d+/) || [Infinity])[0]);
export const byNumber = (a, b) => (numberIn(a.name) - numberIn(b.name))
  || String(a.name || '').localeCompare(String(b.name || ''), 'ko-KR', { numeric: true });

/** 적은 글자가 0부터 max 까지의 정수면 그 수, 아니면 null. */
const wholeNumber = (text, max) => {
  const n = Number(text);
  return String(text).trim() !== '' && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

/* ===== 저장하는 일 ===== */

/** 모둠을 새로 나눈다. 학급의 모둠 목록과 학생들의 모둠을 한 번에 쓴다. */
export async function splitTeams(classId, studentIds, count) {
  // 그사이 삭제된 학생의 문서를 빈 문서로 되살리지 않게, 지금 있는 학생만 나눈다.
  const here = new Set((await getDocs(collection(db, 'classes', classId, 'students'))).docs.map((d) => d.id));
  const { teams, assign } = autoTeams(studentIds.filter((id) => here.has(id)), count);
  const batch = writeBatch(db);
  batch.update(doc(db, 'classes', classId), { teams });
  Object.entries(assign).forEach(([id, teamId]) => batch.update(doc(db, 'classes', classId, 'students', id), { teamId }));
  await batch.commit();
  return teams;
}

/** 학생 한 명의 모둠을 바꾼다(null 이면 모둠 없음). 그사이 삭제된 학생의 문서를 새로 만들지 않게 먼저 읽는다. */
export const assignTeam = (classId, studentId, teamId) => runTransaction(db, async (tx) => {
  const ref = doc(db, 'classes', classId, 'students', studentId);
  if (!(await tx.get(ref)).exists()) throw new Error('삭제된 학생이에요.');
  tx.update(ref, { teamId });
});

/** 오늘의 보스를 소환한다. 하루에 하나라서 두 번 누르거나 두 기기에서 눌러도 먼저 만든 것만 남는다. */
export async function summonBoss(classId, reward, today) {
  // 전투력은 거래 밖에서 읽는다. 거래에서 반 전체를 읽으면 학생이 활동할 때마다 저장이 거절된다.
  const powers = (await getDocs(collection(db, 'classes', classId, 'students'))).docs.map((d) => d.data())
    .filter((student) => isActiveStudent(student) && normalizeHero(student.rpg).character)
    .map((student) => heroBattlePower(student.rpg));
  const raid = newSummonRaid(powers, reward, today);
  if (!raid) throw new Error('용사가 있는 학생이 없어요.');
  return runTransaction(db, async (tx) => {
    const ref = doc(db, 'classes', classId, 'summonRaids', today);
    if ((await tx.get(ref)).exists()) throw new Error('오늘은 이미 소환했어요.');
    tx.set(ref, raid);
    return raid;
  });
}

/**
 * 우리 반 공간의 물건 하나를 치우고 주인 보관함에 돌려준다. row 는 화면에서 고른 줄.
 * 돌려주는 값: 주인에게 돌려줬으면 true, 주인이 삭제된 학생이라 치우기만 했으면 false.
 */
export const clearClassSpaceItem = (classId, row) => runTransaction(db, async (tx) => {
  const entries = (await tx.get(collection(db, 'classes', classId, 'classSpace'))).docs.map((d) => ({ ...d.data(), cell: d.id }));
  const current = classSpaceEntry(entries, row.cell);
  // 그사이 주인이 가져가고 같은 칸에 다른 물건이 놓였으면, 고르지 않은 물건을 치우지 않는다.
  if (!current || current.id !== row.id || current.by !== row.by || current.at !== row.at) throw new Error('그사이 바뀐 물건이에요. 목록을 다시 확인해 주세요.');
  const taken = takeFromClassSpace({ entries, cell: row.cell, teacher: true });
  if (typeof taken === 'string') throw new Error(taken);
  const ownerRef = taken.owner ? doc(db, 'classes', classId, 'students', taken.owner) : null;
  const owner = ownerRef && await tx.get(ownerRef);
  taken.deletes.forEach((cell) => tx.delete(doc(db, 'classes', classId, 'classSpace', cell)));
  if (!owner?.exists()) return false;
  const { inventory } = owner.data();
  tx.update(ownerRef, { inventory: [...(Array.isArray(inventory) ? inventory : []), taken.itemId] });
  return true;
});

/* ===== 화면 ===== */

/** 하위 컬렉션 구독. 문서 이름은 key 칸에 넣는다(내용에 같은 칸이 있어도 문서 이름이 이긴다). 받기 전에는 null. */
function useRows(classId, name, key = 'id') {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    setRows(null);
    return onSnapshot(collection(db, 'classes', classId, name), (snap) => setRows(snap.docs.map((d) => ({ ...d.data(), [key]: d.id }))));
  }, [classId, name, key]);
  return rows;
}

function useRun(flash) {
  const [busy, setBusy] = useState(false);
  const run = async (work, done) => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await work();
      flash(typeof done === 'function' ? done(result) : done);
    } catch (error) {
      flash(`처리하지 못했습니다: ${error.message}`);
    } finally {
      setBusy(false);
    }
  };
  return [busy, run];
}

/** 접어 두는 칸. 펼쳤을 때만 안쪽을 만들어, 탭을 여는 것만으로 학생·공간 자료를 구독하지 않는다. */
function FoldSection({ icon, title, desc, children }) {
  const [open, setOpen] = useState(false);
  return (
    <section className={card + ' space-y-4'}>
      <div className="flex flex-wrap items-start gap-3">
        <Icon name={icon} size={30} />
        <div className="min-w-[220px] flex-1">
          <h2 className="text-xl font-bold">{title}</h2>
          <p className="text-sm text-gray-500 mt-1">{desc}</p>
        </div>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`${title} ${open ? '접기' : '펼치기'}`} className={subBtn}>
          {open ? '접기' : '펼치기'}
        </button>
      </div>
      {open && children}
    </section>
  );
}

function TeamBody({ klass, now, save, saving, flash }) {
  const allStudents = useRows(klass.id, 'students');
  const raids = useRows(klass.id, 'teamRaids');
  const [busy, run] = useRun(flash);
  const teams = teamsOf(klass);
  const [count, setCount] = useState(Math.max(2, teams.length || 4));
  const savedPrize = teamRaidPrize(klass);
  const [prize, setPrize] = useState(String(savedPrize));
  useEffect(() => { setPrize(String(savedPrize)); }, [savedPrize]);

  if (!allStudents || !raids) return <p className="py-6 text-center text-gray-400">불러오는 중...</p>;
  const students = allStudents.filter(isActiveStudent).sort(byNumber);
  const ranking = teamRaidRanking(teams, Object.fromEntries(raids.map((raid) => [raid.id, raid])), periodKeys(now).w);

  const split = () => {
    if (teams.length && !window.confirm('모둠을 새로 나눌까요? 지금 모둠은 사라지고 번호 순서대로 다시 들어갑니다. 이번 주 모둠 보스의 남은 HP와 피해 기록은 1모둠, 2모둠 자리에 그대로 이어집니다.')) return;
    run(() => splitTeams(klass.id, students.map((student) => student.id), count), (made) => `${made.length}모둠으로 나누었습니다.`);
  };
  const removeTeams = () => window.confirm('모둠을 없앨까요? 학생 화면의 모둠 보스가 닫힙니다.')
    && save({ teams: [] }, '모둠을 없앴습니다.');
  const savePrize = (event) => {
    event.preventDefault();
    const amount = wholeNumber(prize, TEAM_PRIZE_MAX);
    if (amount === null) { flash(`상금은 0부터 ${fmt(TEAM_PRIZE_MAX)}까지 정수로 적어 주세요.`); return; }
    save({ teamRaidPrize: amount }, `저장했습니다. 모둠 보스 상금: 한 사람에 ${fmt(amount)}${klass.currency || ''}`);
  };
  const rankText = ({ raid, defeatedAt, cut }) => {
    if (!raid) return '아직 공격하지 않았어요';
    return `${defeatedAt ? '쓰러뜨림' : `${cut}% 깎음`} · 공격한 학생 ${raidAttackers(raid).length}명`;
  };

  return (
    <>
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
        <label className="text-sm text-gray-600">
          모둠 수
          <select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy} className={input + ' mt-1 block'}>
            {Array.from({ length: TEAM_COUNT_MAX - 1 }, (_, i) => i + 2).map((n) => <option key={n} value={n}>{n}모둠</option>)}
          </select>
        </label>
        <button type="button" onClick={split} disabled={busy || saving || !students.length} className={btn}>자동으로 나누기</button>
        {teams.length > 0 && <button type="button" onClick={removeTeams} disabled={busy || saving} className={subBtn}>모둠 없애기</button>}
      </div>

      {teams.length === 0 ? <p className="text-sm text-gray-500">아직 모둠이 없어요. 나누면 학생의 보스레이드 화면에 모둠 보스가 열려요.</p> : (
        <>
          <div>
            <b>이번 주 순위</b>
            <ol className="mt-2 space-y-2">
              {ranking.map((row, i) => (
                <li key={row.team.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm">
                  <b className="w-8 text-gray-700">{row.raid ? `${i + 1}위` : '-'}</b>
                  <b className="text-gray-700">{row.team.name}</b>
                  <span className="text-gray-500">{teamMembers(students, row.team.id).length}명</span>
                  <span className="flex-1 text-right text-gray-600">{rankText(row)}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <b>학생별 모둠</b>
            <p className="text-xs text-gray-500">주중에 옮겨도 그 학생이 준 피해는 원래 모둠의 보스에 남아요.</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {students.map((student) => (
                <label key={student.id} className="flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-gray-700">{student.name}</span>
                  <select
                    value={teamOf(klass, student)?.id || ''}
                    disabled={busy}
                    onChange={(e) => run(() => assignTeam(klass.id, student.id, e.target.value || null), `${student.name} 학생의 모둠을 바꾸었습니다.`)}
                    className={input}
                  >
                    <option value="">모둠 없음</option>
                    {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        </>
      )}

      <form onSubmit={savePrize} className="flex flex-wrap items-center gap-3 rounded-xl bg-gray-50 px-3 py-2">
        <label htmlFor="team-raid-prize" className="min-w-[200px] flex-1">
          <span className="block text-sm text-gray-600">모둠 보스 상금({klass.currency})</span>
          <span className="block text-xs text-gray-400">쓰러뜨리면 그 주에 공격한 모둠원이 한 사람씩 이만큼 받아요. 0이면 전투권 2장만 줘요. 기본 0.</span>
        </label>
        <input id="team-raid-prize" type="number" min="0" max={TEAM_PRIZE_MAX} step="1" value={prize} onChange={(e) => setPrize(e.target.value)} className={input + ' w-28'} />
        <button type="submit" disabled={saving || Number(prize) === savedPrize} className={subBtn}>저장</button>
      </form>
    </>
  );
}

/* 모둠 나누기와 모둠 보스 */
export function TeamPanel(props) {
  return (
    <FoldSection icon="users" title="모둠과 모둠 보스" desc="모둠을 나누면 모둠마다 보스가 하나씩 생깁니다. 보스는 매주 새로 나오고, 모둠원은 하루에 한 번 공격합니다.">
      <TeamBody {...props} />
    </FoldSection>
  );
}

/* 오늘 하루만 나오는 소환 보스 */
export function SummonPanel({ klass, now, flash }) {
  const today = heroDateKey(now);
  const [stored, setStored] = useState(undefined); // 받기 전에는 undefined
  const [prize, setPrize] = useState('0');
  const [busy, run] = useRun(flash);
  useEffect(() => {
    setStored(undefined);
    return onSnapshot(doc(db, 'classes', klass.id, 'summonRaids', today), (snap) => setStored(snap.exists() ? snap.data() : null));
  }, [klass.id, today]);

  const raid = currentSummonRaid(stored, today);
  const money = (amount) => `${fmt(amount)}${klass.currency || ''}`;
  const percent = raidHpPercent(raid);

  const summon = (event) => {
    event.preventDefault();
    const amount = wholeNumber(prize, SUMMON_PRIZE_MAX);
    if (amount === null) { flash(`상금은 0부터 ${fmt(SUMMON_PRIZE_MAX)}까지 정수로 적어 주세요.`); return; }
    const reward = amount > 0 ? `쓰러뜨리면 상금(${money(amount)})을 피해만큼 나눠 줍니다.` : '쓰러뜨리면 공격한 학생 모두 전투권 1장을 받습니다.';
    if (!window.confirm(`오늘의 보스를 소환할까요? ${reward} 소환한 뒤에는 상금을 바꾸거나 취소할 수 없습니다.`)) return;
    run(() => summonBoss(klass.id, amount, heroDateKey()), '오늘의 보스를 소환했습니다. 오늘 자정까지 학생 화면에 나옵니다.');
  };

  return (
    <section className={card + ' space-y-4'}>
      <div className="flex items-start gap-3">
        <Icon name="flag" size={30} />
        <div>
          <h2 className="text-xl font-bold">보스 소환</h2>
          <p className="text-sm text-gray-500 mt-1">오늘 자정까지만 있는 보스를 부릅니다. 하루에 한 번 소환할 수 있고, 학생은 한 번씩 공격합니다.</p>
        </div>
      </div>
      {stored === undefined && <p className="text-sm text-gray-400">불러오는 중...</p>}
      {raid && (
        <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <b>{raid.defeatedAt ? '오늘의 보스를 쓰러뜨렸어요' : '오늘의 보스가 나와 있어요'}</b>
          <div className="h-3 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-label="소환 보스 HP" aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}>
            <div className="h-full bg-indigo-500" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-sm text-amber-800">HP {fmt(raid.hp)} / {fmt(raid.maxHp)} · 공격한 학생 {raidAttackers(raid).length}명</p>
          <p className="text-xs text-gray-500">{raid.reward > 0 ? `상금(${money(raid.reward)})을 피해만큼 나눠요.` : '상금 없이 전투권 1장씩 줘요.'} 못 쓰러뜨리면 보상 없이 사라져요.</p>
        </div>
      )}
      {stored === null && (
        <form onSubmit={summon} className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
          <label htmlFor="summon-prize" className="min-w-[200px] flex-1">
            <span className="block text-sm text-gray-600">상금({klass.currency})</span>
            <span className="block text-xs text-gray-400">반 전체가 피해만큼 나눠 받는 돈이에요. 0이면 공격한 학생 모두 전투권 1장을 받아요.</span>
          </label>
          <input id="summon-prize" type="number" min="0" max={SUMMON_PRIZE_MAX} step="1" value={prize} onChange={(e) => setPrize(e.target.value)} disabled={busy} className={input + ' w-28'} />
          <button type="submit" disabled={busy} className={btn}>오늘의 보스 소환</button>
        </form>
      )}
    </section>
  );
}

function ClassSpaceBody({ klass, save, saving, flash, scene, setScene }) {
  const entries = useRows(klass.id, 'classSpace', 'cell');
  const [busy, run] = useRun(flash);
  const savedGoal = classSpaceGoal(klass);
  const savedText = classSpaceRewardText(klass);
  const [goal, setGoal] = useState(String(savedGoal));
  const [text, setText] = useState(savedText);
  useEffect(() => { setGoal(String(savedGoal)); }, [savedGoal]);
  useEffect(() => { setText(savedText); }, [savedText]);
  useEffect(() => () => setScene((current) => (current === 'classSpace' ? null : current)), [setScene]); // 칸을 접으면 3D 자리도 비운다

  const roomMap = useMemo(() => classSpaceMap(entries), [entries]);
  const placed = (entries || []).filter((entry) => roomMap[entry.cell]).sort((a, b) => (a.at || 0) - (b.at || 0));
  const count = classSpaceCount(entries);
  const shown = scene === 'classSpace';

  const saveGoal = (event) => {
    event.preventDefault();
    const amount = wholeNumber(goal, GOAL_MAX);
    if (amount === null) { flash(`목표는 0부터 ${GOAL_MAX}까지 정수로 적어 주세요.`); return; }
    save({ classSpaceGoal: amount, classSpaceRewardText: text.trim().slice(0, REWARD_TEXT_MAX) }, amount > 0 ? `저장했습니다. 목표: ${amount}개` : '저장했습니다. 목표 없음');
  };
  const clear = (row) => {
    const name = ITEM_MAP[row.id].name;
    if (!window.confirm(`${row.byName || '이름 없는 학생'} 학생이 놓은 ${name}을(를) 치울까요? 물건은 주인의 보관함으로 돌아갑니다.`)) return;
    run(() => clearClassSpaceItem(klass.id, row), (returned) => (
      returned ? `${name}을(를) 치우고 주인 보관함에 돌려주었습니다.` : `${name}을(를) 치웠습니다. 주인이 삭제된 학생이라 돌려줄 곳은 없었습니다.`
    ));
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
        <div className="min-w-[200px] flex-1">
          <b>{entries ? `지금 ${count}개 놓임` : '세는 중'}{savedGoal > 0 && ` · 목표 ${savedGoal}개`}</b>
          {savedGoal > 0 && entries && count >= savedGoal && <p className="text-sm text-gray-600">목표를 채웠어요.{savedText && ` 약속한 보상: ${savedText}`}</p>}
        </div>
        <button type="button" onClick={() => setScene(shown ? null : 'classSpace')} disabled={!entries} className={subBtn}>{shown ? '공간 닫기' : '공간 보기'}</button>
      </div>

      {shown && entries && (count === 0 ? <p className="text-sm text-gray-500">아직 놓인 물건이 없어요.</p> : (
        <>
          <Suspense fallback={<p className="py-10 text-center text-gray-400">공간을 불러오는 중...</p>}>
            <RoomScene mode="largeClassroom" avatar={{}} roomMap={roomMap} height="46vh" />
          </Suspense>
          <ul className="space-y-2">
            {placed.map((row) => (
              <li key={row.cell} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 text-gray-700"><b>{ITEM_MAP[row.id].name}</b> · {row.byName || '이름 없는 학생'}</span>
                <button type="button" onClick={() => clear(row)} disabled={busy} className={subBtn}>치우기</button>
              </li>
            ))}
          </ul>
        </>
      ))}

      <form onSubmit={saveGoal} className="flex flex-wrap items-end gap-3 rounded-xl bg-gray-50 px-3 py-2">
        <label className="text-sm text-gray-600">
          목표 개수(0이면 목표 없음)
          <input type="number" min="0" max={GOAL_MAX} step="1" value={goal} onChange={(e) => setGoal(e.target.value)} className={input + ' mt-1 block w-28'} />
        </label>
        <label className="min-w-[200px] flex-1 text-sm text-gray-600">
          다 채우면 줄 보상({REWARD_TEXT_MAX}자까지)
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={REWARD_TEXT_MAX} placeholder="예: 자유 시간 10분" className={input + ' mt-1 w-full'} />
        </label>
        <button type="submit" disabled={saving || (Number(goal) === savedGoal && goal.trim() !== '' && text.trim() === savedText)} className={subBtn}>저장</button>
      </form>
      <p className="text-xs text-gray-500">보상은 글로만 보여 줘요. 목표를 채워도 돈이나 물건이 저절로 나가지 않아요.</p>
    </>
  );
}

/* 반 전체가 같이 꾸미는 공간 */
export function ClassSpacePanel(props) {
  return (
    <FoldSection icon="sofa" title="우리 반 공간" desc={`반 전체가 넓은 교실 하나를 같이 꾸밉니다. 학생은 보관함에 남는 가구를 ${CLASS_SPACE_LIMIT}개까지 놓을 수 있습니다.`}>
      <ClassSpaceBody {...props} />
    </FoldSection>
  );
}
