import { Suspense, lazy, useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt, periodKeys } from '../../lib/util';
import { ITEM_MAP, normalizeRoom } from '../../lib/items';
import { CONTEST_THEMES, CONTEST_TROPHIES, contestPrizes, contestWinners } from '../../lib/spacePlus.js';
import { spaceConfig } from '../../lib/spaces.js';
import { cashOf, isActiveStudent, roundCash } from '../../lib/studentState.js';
import Icon from '../../components/Icon.jsx';

const RoomScene = lazy(() => import('../../three/RoomScene.jsx'));

const card = 'bg-white rounded-3xl shadow p-6';
const input = 'rounded-xl border border-gray-200 px-3 py-2 focus:border-indigo-400 outline-none bg-white';
const btn = 'rounded-xl px-4 py-2 text-white shadow transition disabled:opacity-40 bg-indigo-500 hover:bg-indigo-600';
const subBtn = 'rounded-xl border border-gray-200 bg-white px-4 py-2 text-sm text-gray-600 transition disabled:opacity-40';
const THEME_MAX = 30;
const PRIZE_MAX = 100000;
const STALE = '대회 상태가 그사이 바뀌었어요. 화면을 확인하고 다시 눌러 주세요.';

const running = (contest) => contest?.status === 'open' || contest?.status === 'voting';
const isAt = (contest, weekKey, status) => contest?.weekKey === weekKey && contest.status === status;

/** 새 대회 열기. 진행 중인 대회가 있으면 멈춘다. weekKey 는 대회마다 다른 열쇠(주 + 연 시각)라 지난 출품작과 섞이지 않는다. */
export const openContest = (classId, weekKey, theme) => runTransaction(db, async (tx) => {
  const classRef = doc(db, 'classes', classId);
  const contest = (await tx.get(classRef)).data()?.decoContest;
  if (running(contest)) throw new Error(STALE);
  tx.update(classRef, { decoContest: { weekKey, theme, status: 'open', winners: [] } });
});

/** 출품 중인 대회를 투표로 넘기거나(voting) 취소한다(cancelled — 학생 화면에서는 대회가 없는 것으로 보인다). */
export const moveOpenContest = (classId, weekKey, status) => runTransaction(db, async (tx) => {
  const classRef = doc(db, 'classes', classId);
  const contest = (await tx.get(classRef)).data()?.decoContest;
  if (!isAt(contest, weekKey, 'open')) throw new Error(STALE);
  tx.update(classRef, { decoContest: { ...contest, status, winners: [] } });
});

/** 반을 떠났거나 보관된 학생의 출품작은 등수에서 뺀다. 지금 반에 있는 아이가 3등 밖으로 밀려나지 않게. */
const hereEntries = (entries, studentDocs) => {
  const here = new Set(studentDocs.filter((d) => isActiveStudent(d.data())).map((d) => d.id));
  return entries.filter((entry) => here.has(entry.sid));
};

/** 마감과 시상을 거래 하나로 한다. 학급 문서가 아직 투표 중일 때만 주므로 두 번 눌러도 한 번만 나간다. */
export const awardContest = (classId, weekKey) => runTransaction(db, async (tx) => {
  const classRef = doc(db, 'classes', classId);
  const klass = (await tx.get(classRef)).data() || {};
  if (!isAt(klass.decoContest, weekKey, 'voting')) throw new Error(STALE);
  // 문서 이름이 학생 id 다. 한 학생이 두 번 상을 받지 않게 내용의 sid 대신 이것을 쓴다.
  const rows = async (name) => (await tx.get(collection(db, 'classes', classId, name))).docs.map((d) => ({ ...d.data(), sid: d.id }));
  // 명단은 버전 검사 없이 읽는다. 거래로 반 전체를 읽으면 상과 상관없는 학생이 저장할 때마다 시상이 처음부터 다시 돈다.
  const roster = (await getDocs(collection(db, 'classes', classId, 'students'))).docs;
  const entries = hereEntries(await rows('decoEntries'), roster);
  const winners = contestWinners(entries, await rows('decoVotes'), weekKey);
  const prizes = contestPrizes(klass);
  // 상을 받는 학생만 거래로 다시 읽어 확인한다. 읽기를 모두 끝낸 뒤에 쓴다.
  const snaps = await Promise.all(winners.map((winner) => tx.get(doc(db, 'classes', classId, 'students', winner.sid))));
  if (snaps.some((snap) => !snap.exists() || !isActiveStudent(snap.data()))) throw new Error('그사이 학생 명단이 바뀌었습니다. 다시 눌러 주세요.');
  for (const [index, winner] of winners.entries()) {
    const student = snaps[index].data();
    const prize = prizes[winner.rank - 1];
    tx.update(doc(db, 'classes', classId, 'students', winner.sid), {
      inventory: [...(Array.isArray(student.inventory) ? student.inventory : []), CONTEST_TROPHIES[winner.rank - 1]],
      ...(prize > 0 ? { cash: roundCash(cashOf(student) + prize) } : {}),
    });
  }
  if (winners.length) {
    const first = entries.find((entry) => entry.sid === winners[0].sid);
    tx.set(doc(db, 'classes', classId, 'decoHall', weekKey), {
      weekKey, theme: klass.decoContest.theme || '', sid: first.sid, name: first.name || '', spaceId: first.spaceId || 'room',
      map: first.map || {}, wallId: first.wallId || null, floorId: first.floorId || null, votes: winners[0].votes,
    });
  }
  tx.update(classRef, { decoContest: { ...klass.decoContest, status: 'closed', winners } });
  return { winners };
});

/** 이번 대회의 출품작·투표만 구독한다. 아직 받지 못했으면 null. */
function useContestRows(classId, name, weekKey, on) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    setRows(null);
    if (!on) return undefined;
    return onSnapshot(collection(db, 'classes', classId, name), (snap) => setRows(
      snap.docs.map((d) => ({ ...d.data(), sid: d.id })).filter((row) => row.weekKey === weekKey),
    ));
  }, [classId, name, weekKey, on]);
  return rows;
}

const winnerLine = (winner) => `${winner.rank}등 ${winner.name || '이름 없는 학생'} · ${winner.votes}표`;

/* 주간 꾸미기 대회: 열기 → 출품 → 투표 열기 → 마감·시상. 단계는 선생님이 넘긴다. */
export default function DecoContestPanel({ klass, now, save, saving, flash, scene, setScene }) {
  const contest = klass.decoContest || null;
  const status = contest?.status;
  const weekKey = contest?.weekKey;
  const active = running(contest);
  const entries = useContestRows(klass.id, 'decoEntries', weekKey, active);
  const votes = useContestRows(klass.id, 'decoVotes', weekKey, status === 'voting');
  const prizes = contestPrizes(klass);
  const money = (amount) => `${fmt(amount)}${klass.currency || ''}`;

  const [picked, setPicked] = useState(CONTEST_THEMES[0]);
  const [custom, setCustom] = useState('');
  const [prize, setPrize] = useState(String(prizes[0]));
  const [busy, setBusy] = useState(false);
  const [hall, setHall] = useState(null);
  useEffect(() => { setPrize(String(prizes[0])); }, [prizes[0]]);

  const theme = (picked || custom).trim().slice(0, THEME_MAX);
  const winners = Array.isArray(contest?.winners) ? contest.winners : [];
  const shownHall = scene === 'hall' && hall?.weekKey === weekKey ? hall : null;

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

  const open = () => run(
    () => openContest(klass.id, `${periodKeys().w}-${Date.now().toString(36)}`, theme),
    `꾸미기 대회를 열었습니다. 주제: ${theme}`,
  );
  const startVoting = () => window.confirm('투표를 열까요? 이제부터는 출품하거나 출품작을 바꿀 수 없습니다.')
    && run(() => moveOpenContest(klass.id, weekKey, 'voting'), '투표를 열었습니다.');
  const cancel = () => window.confirm('이 대회를 취소할까요? 지금까지 받은 출품작은 쓰지 않고, 새 대회를 바로 열 수 있습니다.')
    && run(() => moveOpenContest(klass.id, weekKey, 'cancelled'), '대회를 취소했습니다.');
  const award = async () => {
    // 확인 창의 등수가 실제 시상과 같도록, 시상과 같은 기준(지금 반에 있는 학생)으로 미리 센다.
    const here = await getDocs(collection(db, 'classes', klass.id, 'students')).catch(() => null);
    if (!here) return flash('학생 목록을 읽지 못했습니다. 다시 눌러 주세요.');
    const preview = contestWinners(hereEntries(entries, here.docs), votes, weekKey);
    const lines = preview.map((winner) => {
      const amount = prizes[winner.rank - 1];
      return `${winnerLine(winner)}${amount > 0 ? ` · 상금 ${money(amount)}` : ''}`;
    });
    const notes = [
      ...(votes.length ? [] : ['아직 투표한 학생이 없어 먼저 출품한 순서로 정해집니다.']),
      '표가 같으면 먼저 출품한 학생이 앞섭니다. 마감하면 되돌릴 수 없습니다.',
    ];
    if (!window.confirm(['투표를 마감하고 시상할까요?', '', ...(lines.length ? lines : ['출품작이 없어 시상 없이 끝납니다.']), '', ...notes].join('\n'))) return;
    run(() => awardContest(klass.id, weekKey), ({ winners: list }) => (
      !list.length ? '출품작이 없어 시상 없이 대회를 마쳤습니다.' : `시상을 마쳤습니다. ${list.map(winnerLine).join(', ')}`
    ));
  };

  const savePrize = (event) => {
    event.preventDefault();
    const amount = Number(prize);
    if (prize.trim() === '' || !Number.isInteger(amount) || amount < 0 || amount > PRIZE_MAX) {
      flash(`상금은 0부터 ${fmt(PRIZE_MAX)}까지 정수로 적어 주세요.`);
      return;
    }
    save({ decoPrize: amount }, `저장했습니다. 1등 상금: ${money(amount)}`);
  };

  const showHall = () => run(async () => {
    const snap = await getDoc(doc(db, 'classes', klass.id, 'decoHall', weekKey));
    if (!snap.exists()) throw new Error('1등 공간 자료를 찾지 못했어요.');
    setHall(snap.data());
    setScene('hall');
  }, null);

  return (
    <section className={card + ' space-y-4'}>
      <div className="flex items-start gap-3">
        <Icon name="palette" size={30} />
        <div>
          <h2 className="text-xl font-bold">꾸미기 대회</h2>
          <p className="text-sm text-gray-500 mt-1">대회를 열면 학생이 내 공간을 출품하고, 투표를 열면 친구 작품에 3표까지 줍니다. 대회가 끝나면 새 대회를 열 수 있습니다.</p>
        </div>
      </div>

      {active && (
        <div className="space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
          <div>
            <b>{status === 'open' ? '출품 받는 중' : '투표 중'} · {contest.theme}</b>
            <p className="text-sm text-amber-800">
              출품 {entries ? `${entries.length}개` : '세는 중'}
              {status === 'voting' && ` · 투표한 학생 ${votes ? `${votes.length}명` : '세는 중'}`}
            </p>
            {status === 'open' && <p className="mt-1 text-xs text-gray-500">출품작이 2개 이상이면 투표를 열 수 있어요.</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {status === 'open' ? (
              <>
                <button type="button" onClick={startVoting} disabled={busy || !entries || entries.length < 2} className={btn}>투표 열기</button>
                <button type="button" onClick={cancel} disabled={busy} className={subBtn}>대회 취소</button>
              </>
            ) : (
              <button type="button" onClick={award} disabled={busy || !entries || !votes} className={btn}>마감하고 시상하기</button>
            )}
          </div>
        </div>
      )}

      {status === 'closed' && (
        <div className="space-y-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
          <b>지난 대회 결과 · {contest.theme}</b>
          {winners.length ? (
            <>
              <ol className="space-y-1 text-sm text-gray-600">
                {winners.map((winner) => <li key={winner.sid}>{winnerLine(winner)}</li>)}
              </ol>
              {shownHall ? (
                <>
                  <p className="text-sm text-gray-500">{shownHall.name}의 {spaceConfig(shownHall.spaceId).label}</p>
                  <Suspense fallback={<p className="py-10 text-center text-gray-400">공간을 불러오는 중...</p>}>
                    <RoomScene
                      key={shownHall.weekKey}
                      mode={shownHall.spaceId}
                      avatar={{}}
                      roomMap={normalizeRoom(shownHall.map)}
                      wallId={shownHall.wallId}
                      floorId={shownHall.floorId}
                      height="46vh"
                    />
                  </Suspense>
                  <button type="button" onClick={() => setScene(null)} className={subBtn}>닫기</button>
                </>
              ) : (
                <button type="button" onClick={showHall} disabled={busy} className={subBtn}>1등 공간 보기</button>
              )}
            </>
          ) : <p className="text-sm text-gray-500">시상 없이 끝난 대회예요.</p>}
        </div>
      )}

      {!active && (
        <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-gray-100 bg-gray-50 px-4 py-3">
          <label className="min-w-[200px] flex-1 text-sm text-gray-600">
            이번 주 주제
            <select value={picked} onChange={(e) => setPicked(e.target.value)} disabled={busy} className={input + ' mt-1 w-full'}>
              {CONTEST_THEMES.map((name) => <option key={name} value={name}>{name}</option>)}
              <option value="">직접 쓰기</option>
            </select>
          </label>
          {!picked && (
            <label className="min-w-[200px] flex-1 text-sm text-gray-600">
              직접 쓴 주제({THEME_MAX}자까지)
              <input value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={THEME_MAX} disabled={busy} className={input + ' mt-1 w-full'} />
            </label>
          )}
          <button type="button" onClick={open} disabled={busy || !theme} className={btn}>대회 열기</button>
        </div>
      )}

      <form onSubmit={savePrize} className="flex flex-wrap items-center gap-3 rounded-xl bg-gray-50 px-3 py-2">
        <label htmlFor="deco-prize" className="min-w-[200px] flex-1">
          <span className="block text-sm text-gray-600">1등 상금({klass.currency})</span>
          <span className="block text-xs text-gray-400">
            2등은 절반, 3등은 4분의 1을 받아요. 0이면 트로피만 줘요. 지금은 {prizes.map((amount, i) => `${i + 1}등 ${fmt(amount)}`).join(' · ')}
          </span>
        </label>
        <input id="deco-prize" type="number" min="0" max={PRIZE_MAX} step="1" value={prize} onChange={(e) => setPrize(e.target.value)} className={input + ' w-28'} />
        <button type="submit" disabled={saving || Number(prize) === prizes[0]} className={subBtn}>저장</button>
      </form>
      <p className="text-xs text-gray-500">트로피: {CONTEST_TROPHIES.map((id) => ITEM_MAP[id].name).join(', ')}. 받은 학생의 보관함에 들어가요.</p>
    </section>
  );
}
