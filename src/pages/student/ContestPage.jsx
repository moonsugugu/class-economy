import { useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { collection, doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import { normalizeRoom } from '../../lib/items';
import { CONTEST_PICKS, validPicks } from '../../lib/spacePlus';
import { spaceConfig } from '../../lib/spaces';
import { useFlash } from '../../lib/useFlash';
import RoomScene from '../../three/RoomScene.jsx';

const card = 'rounded-3xl bg-white p-5 shadow';
const Loading = () => <div className="py-10 text-center text-gray-400">불러오는 중...</div>;

/** 출품할 때의 모습(사본)을 읽기 전용으로 보여 준다. 화면에 하나만 띄운다. */
function EntryScene({ entry, avatar }) {
  const space = spaceConfig(entry.spaceId).id;
  return (
    // 같은 종류의 공간끼리는 3D 화면을 새로 만들지 않고 내용만 바꾼다.
    <RoomScene
      key={space}
      mode={space}
      avatar={avatar || {}}
      roomMap={normalizeRoom(entry.map || {})}
      wallId={entry.wallId}
      floorId={entry.floorId}
      height="52vh"
    />
  );
}

/** 이번 대회의 출품작(먼저 낸 순서). 아직 못 받았으면 null. */
function useEntries(classId, weekKey) {
  const [entries, setEntries] = useState(null);
  useEffect(() => onSnapshot(collection(db, 'classes', classId, 'decoEntries'), (s) => setEntries(
    s.docs.map((d) => ({ ...d.data(), sid: d.id }))
      .filter((entry) => entry.weekKey === weekKey)
      .sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0)),
  )), [classId, weekKey]);
  return entries;
}

function OpenContest({ klass, student, contest }) {
  const entries = useEntries(klass.id, contest.weekKey);
  if (!entries) return <Loading />;
  const mine = entries.find((entry) => entry.sid === student.id);
  return (
    <>
      <div className={`${card} flex flex-wrap items-center gap-3`}>
        <div className="min-w-0 flex-1">
          <p className="text-gray-700">내 공간에서 「이 공간 출품하기」를 눌러요.</p>
          <p className="text-sm text-gray-400">지금까지 {entries.length}명이 출품했어요.</p>
        </div>
        <Link to="/student/room" className="rounded-xl bg-indigo-700 px-4 py-2 text-white hover:bg-indigo-800">내 공간으로 가기</Link>
      </div>
      {mine ? (
        <>
          <h3 className="text-lg">내 출품작 · {spaceConfig(mine.spaceId).label}</h3>
          <EntryScene entry={mine} avatar={student.avatar} />
        </>
      ) : (
        <div className={`${card} text-center text-gray-400`}>아직 출품하지 않았어요.</div>
      )}
    </>
  );
}

function Voting({ klass, student, contest }) {
  const entries = useEntries(klass.id, contest.weekKey);
  const [vote, setVote] = useState(); // 낸 표. undefined 는 아직 불러오는 중, null 은 안 냈음
  const [draft, setDraft] = useState(null); // 고르는 중인 표. 손대기 전에는 null
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, flash] = useFlash(3500);
  const voteRef = doc(db, 'classes', klass.id, 'decoVotes', student.id);

  useEffect(() => onSnapshot(voteRef, (s) => {
    const data = s.exists() ? s.data() : null;
    setVote(data?.weekKey === contest.weekKey ? data : null);
  }), [klass.id, student.id, contest.weekKey]);

  if (!entries || vote === undefined) return <Loading />;
  const others = entries.filter((entry) => entry.sid !== student.id);
  if (!others.length) return <div className={`${card} text-center text-gray-400`}>투표할 수 있는 친구 출품작이 없어요.</div>;

  const ids = others.map((entry) => entry.sid);
  const saved = validPicks(vote?.picks, student.id, ids);
  const picks = validPicks(draft || saved, student.id, ids);
  const changed = [...picks].sort().join() !== [...saved].sort().join();
  const at = Math.min(index, others.length - 1);
  const entry = others[at];
  const picked = picks.includes(entry.sid);
  const move = (step) => setIndex((at + step + others.length) % others.length);

  const toggle = () => {
    if (picked) return setDraft(picks.filter((sid) => sid !== entry.sid));
    if (picks.length >= CONTEST_PICKS) return flash({ type: 'err', text: `${CONTEST_PICKS}개까지 고를 수 있어요. 다른 공간의 표를 먼저 취소해 주세요.` });
    setDraft([...picks, entry.sid]);
  };

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // 마감과 거의 동시에 누른 표가 "냈어요"만 뜨고 집계에서 빠지지 않게, 아직 투표 중인지 확인하고 저장한다.
      await runTransaction(db, async (tx) => {
        const now = (await tx.get(doc(db, 'classes', klass.id))).data()?.decoContest;
        if (now?.weekKey !== contest.weekKey || now.status !== 'voting') throw new Error('투표가 이미 마감됐어요');
        tx.set(voteRef, { sid: student.id, weekKey: contest.weekKey, picks });
      });
      flash({ type: 'ok', text: picks.length ? '투표를 냈어요. 마감 전까지 바꿀 수 있어요.' : '표를 모두 취소했어요.' });
    } catch (error) {
      flash({ type: 'err', text: `투표를 저장하지 못했어요. 다시 눌러 주세요. (${error.message})` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {msg && (
        <div role="status" className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => move(-1)} disabled={others.length < 2} className="rounded-xl bg-white px-4 py-2 shadow disabled:opacity-45">← 이전</button>
        <div className="min-w-0 flex-1 text-center">
          <div className="truncate text-lg">{entry.name}의 {spaceConfig(entry.spaceId).label}</div>
          <div className="text-xs text-gray-400">{at + 1} / {others.length}</div>
        </div>
        <button type="button" onClick={() => move(1)} disabled={others.length < 2} className="rounded-xl bg-white px-4 py-2 shadow disabled:opacity-45">다음 →</button>
      </div>
      <EntryScene entry={entry} />
      <div className={`${card} space-y-3`}>
        <button
          type="button"
          onClick={toggle}
          disabled={busy}
          aria-pressed={picked}
          className={`w-full rounded-2xl px-4 py-3 ${picked ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600'} disabled:opacity-60`}
        >
          {picked ? '한 표를 줬어요 · 다시 누르면 취소' : '이 공간에 한 표'}
        </button>
        <p className="text-sm text-gray-500">
          고른 공간 {picks.length}/{CONTEST_PICKS}개
          {picks.length > 0 && `: ${others.filter((other) => picks.includes(other.sid)).map((other) => other.name).join(', ')}`}
        </p>
        <button
          type="button"
          onClick={submit}
          disabled={busy || !changed}
          className="w-full rounded-2xl bg-amber-600 px-4 py-3 text-white hover:bg-amber-700 disabled:bg-gray-300"
        >
          {busy ? '저장 중...' : vote ? '바꾼 투표 내기' : '투표 내기'}
        </button>
        <p className="text-xs text-gray-400">
          {!vote ? '「투표 내기」를 눌러야 표가 들어가요.'
            : changed ? '아직 바꾼 표를 내지 않았어요.' : '투표를 냈어요. 마감 전까지 바꿀 수 있어요.'}
        </p>
      </div>
    </>
  );
}

function ClosedContest({ klass, contest }) {
  const [hall, setHall] = useState(); // undefined 는 아직 불러오는 중
  const winners = Array.isArray(contest.winners) ? contest.winners : [];
  useEffect(() => onSnapshot(
    doc(db, 'classes', klass.id, 'decoHall', contest.weekKey),
    (s) => setHall(s.exists() ? s.data() : null),
  ), [klass.id, contest.weekKey]);

  if (!winners.length) return <div className={`${card} text-center text-gray-400`}>이번 대회는 시상 없이 끝났어요.</div>;
  return (
    <>
      <ol className={`${card} space-y-2`}>
        {winners.map((winner) => (
          <li key={winner.sid} className="flex items-center gap-3">
            <b className="text-amber-600">{winner.rank}등</b>
            <span className="min-w-0 flex-1 truncate text-gray-700">{winner.name}</span>
            <span className="text-sm text-gray-500">{fmt(winner.votes)}표</span>
          </li>
        ))}
      </ol>
      {hall === undefined ? <Loading /> : hall && (
        <>
          <h3 className="text-lg">이번 주의 공간 · {hall.name}의 {spaceConfig(hall.spaceId).label}</h3>
          <EntryScene entry={hall} />
        </>
      )}
    </>
  );
}

const STEPS = {
  open: ['출품을 받고 있어요', OpenContest],
  voting: ['투표하고 있어요', Voting],
  closed: ['대회가 끝났어요', ClosedContest],
};

export default function ContestPage() {
  const { klass, student } = useOutletContext();
  const contest = klass.decoContest;
  const [status, Step] = (contest?.weekKey && STEPS[contest.status]) || [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl">꾸미기 대회</h2>
          {Step && <p className="text-sm text-gray-500">주제: <b>{contest.theme}</b> · {status}</p>}
        </div>
        <Link to="/student/visit" className="rounded-2xl bg-indigo-100 px-4 py-2 text-sm text-indigo-600">놀러가기 →</Link>
      </div>
      {Step
        ? <Step key={contest.weekKey} klass={klass} student={student} contest={contest} />
        : <div className={`${card} text-center text-gray-400`}>지금은 열린 대회가 없어요.</div>}
    </div>
  );
}
