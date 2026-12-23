import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { collection, doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import { ITEM_MAP, canPlaceAt, isStackableRoomItem } from '../../lib/items';
import {
  CLASS_SPACE_COLS, CLASS_SPACE_LIMIT, CLASS_SPACE_ROWS, classSpaceCount, classSpaceEntry, classSpaceGoal,
  classSpaceMap, classSpaceRewardText, donatableItems, myClassSpaceCount, placeInClassSpace, takeFromClassSpace,
} from '../../lib/classSpace';
import { studentData } from '../../lib/studentState';
import { useFlash } from '../../lib/useFlash';
import RoomScene from '../../three/RoomScene.jsx';
import { ThumbProvider, ItemThumb } from '../../three/Thumbs.jsx';

const MODE = 'largeClassroom'; // 넓은 교실(16×12)
const TAKEN = '다른 친구가 먼저 놓았어요. 다른 자리를 골라 주세요.';

// 자료의 id 는 가구 id 라서, 문서 id 는 cell 에 따로 둔다.
const entriesOf = (snap) => snap.docs.map((d) => ({ ...d.data(), cell: d.id }));

export default function ClassSpacePage() {
  const { klass, student } = useOutletContext();
  const [entries, setEntries] = useState(null);
  const [listOpen, setListOpen] = useState(false);
  const [placing, setPlacing] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, flash] = useFlash(3000);
  const busyRef = useRef(false);
  const stageRef = useRef(null);

  const spaceRef = collection(db, 'classes', klass.id, 'classSpace');
  const studentRef = doc(db, 'classes', klass.id, 'students', student.id);

  useEffect(() => onSnapshot(spaceRef, (snap) => setEntries(entriesOf(snap))), [klass.id]);
  const roomMap = useMemo(() => classSpaceMap(entries), [entries]);

  const count = classSpaceCount(entries);
  const mine = myClassSpaceCount(entries, student.id);
  const full = mine >= CLASS_SPACE_LIMIT;
  const goal = classSpaceGoal(klass);
  const rewardText = classSpaceRewardText(klass);
  // 보관함에는 펫·모자처럼 바닥에 놓지 못하는 물건도 있어서 가구만 고른다.
  const spares = donatableItems(student).filter(({ item }) => isStackableRoomItem(item.slot));
  const picked = selected ? classSpaceEntry(entries, selected) : null;

  /** 두 번 빠르게 눌러도 한 번만 처리한다. */
  const runOnce = async (work, done) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await runTransaction(db, work);
      done();
    } catch (error) {
      flash({ type: 'err', text: error.message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const place = (cell) => {
    const itemId = placing;
    const fits = (list) => canPlaceAt(classSpaceMap(list), cell, ITEM_MAP[itemId], 0, null, CLASS_SPACE_COLS, CLASS_SPACE_ROWS);
    const wasFree = fits(entries);
    return runOnce(async (tx) => {
      const current = entriesOf(await tx.get(spaceRef));
      const me = studentData(await tx.get(studentRef));
      if (wasFree && !fits(current)) throw new Error(TAKEN);
      const placed = placeInClassSpace({
        entries: current, cell, itemId, student: me, myId: student.id, myName: me.name || student.name,
      });
      if (typeof placed === 'string') throw new Error(placed);
      // 빈 칸도 읽어 두어야, 두 친구가 동시에 놓을 때 늦은 쪽이 다시 실행되어 막힌다.
      const writes = placed.writes.map((write) => ({ ref: doc(spaceRef, write.cell), data: write.data }));
      for (const { ref } of writes) {
        if ((await tx.get(ref)).exists()) throw new Error(TAKEN);
      }
      writes.forEach(({ ref, data }) => tx.set(ref, data));
      tx.update(studentRef, { inventory: placed.inventory });
    }, () => {
      setPlacing(null);
      flash({ type: 'ok', text: `우리 반 공간에 '${ITEM_MAP[itemId].name}'을(를) 놓았어요!` });
    });
  };

  const takeBack = () => {
    const { cell, id: itemId } = picked;
    return runOnce(async (tx) => {
      const current = entriesOf(await tx.get(spaceRef));
      const me = studentData(await tx.get(studentRef));
      const taken = takeFromClassSpace({ entries: current, cell, myId: student.id });
      if (typeof taken === 'string') throw new Error(taken);
      if (taken.itemId !== itemId) throw new Error('그사이 다른 물건으로 바뀌었어요. 다시 골라 주세요.');
      taken.deletes.forEach((key) => tx.delete(doc(spaceRef, key)));
      tx.update(studentRef, { inventory: [...(Array.isArray(me.inventory) ? me.inventory : []), itemId] });
    }, () => {
      setSelected(null);
      flash({ type: 'ok', text: `'${ITEM_MAP[itemId].name}'을(를) 보관함으로 가져왔어요.` });
    });
  };

  const startPlacing = (itemId) => {
    setPlacing(placing === itemId ? null : itemId);
    setSelected(null);
    stageRef.current?.scrollIntoView({ block: 'nearest' });
  };

  if (!entries) return <div className="py-10 text-center text-gray-400">불러오는 중...</div>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl">우리 반 공간 · {fmt(count)}개 놓임</h2>
          <p className="text-sm text-gray-400">보관함에 남는 가구를 내서 우리 반이 함께 꾸며요.</p>
        </div>
        <Link to="/student/visit" className="rounded-2xl bg-indigo-100 px-4 py-2 text-sm text-indigo-600">놀러가기 →</Link>
      </div>

      {goal > 0 && (
        <div className="rounded-3xl bg-white p-5 shadow">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="text-lg">우리 반 목표</h3>
            <span className="ml-auto text-sm tabular-nums text-gray-500">{fmt(count)} / {fmt(goal)}</span>
          </div>
          <div
            className="mt-2 h-2 overflow-hidden rounded-full bg-indigo-100"
            role="progressbar"
            aria-label="우리 반 목표"
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(goal, count)}
          >
            <div className="h-full rounded-full bg-indigo-600" style={{ width: `${Math.min(100, (count / goal) * 100)}%` }} />
          </div>
          {rewardText && <p className="mt-2 text-sm text-amber-600">{rewardText}</p>}
          {count >= goal && <p className="mt-2 text-emerald-700">목표를 채웠어요! 모두 함께 해냈어요.</p>}
        </div>
      )}

      {msg && (
        <div role="status" className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}

      <div ref={stageRef} className="room-stage">
        <RoomScene
          mode={MODE}
          avatar={student.avatar || {}}
          roomMap={roomMap}
          placing={placing}
          onPlace={place}
          selectedKey={selected}
          onSelectFurniture={setSelected}
          height="52vh"
        />
        {placing && (
          <div className="room-stage-hint" role="status">
            <span>{busy ? '놓는 중이에요...' : `'${ITEM_MAP[placing].name}' 놓을 곳을 바닥에서 눌러 주세요`}</span>
            <button type="button" onClick={() => setPlacing(null)} disabled={busy}>취소</button>
          </div>
        )}
        {picked && !placing && (
          <div className="room-stage-toolbar">
            <span className="room-stage-toolbar-name">
              {picked.by === student.id ? '내가' : `${picked.byName || '우리 반'} 친구가`} 놓은 {ITEM_MAP[picked.id].name}
            </span>
            {picked.by === student.id && (
              <button type="button" onClick={takeBack} disabled={busy} className="room-stage-btn room-stage-btn-pickup">가져오기</button>
            )}
            <button type="button" onClick={() => setSelected(null)} className="room-stage-btn-close" aria-label="선택 해제">✕</button>
          </div>
        )}
      </div>

      <div className="rounded-3xl bg-white p-5 shadow">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-gray-700">내가 놓은 가구 {mine} / {CLASS_SPACE_LIMIT}</p>
            <p className="text-sm text-gray-400">
              {full ? '모두 놓았어요. 다른 가구를 내려면 놓은 것을 먼저 가져와요.' : '낸 가구는 보관함에서 빠져요. 내가 놓은 것은 언제든 다시 가져올 수 있어요.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => { setListOpen(!listOpen); setPlacing(null); }}
            disabled={full || busy}
            aria-expanded={listOpen && !full}
            className="rounded-xl bg-indigo-700 px-4 py-2 text-white hover:bg-indigo-800 disabled:bg-gray-300"
          >
            {listOpen && !full ? '닫기' : '가구 내기'}
          </button>
        </div>
        {listOpen && !full && (
          <div className="mt-4">
            {spares.length ? (
              <ThumbProvider>
                <div className="room-tile-grid">
                  {spares.map(({ item, spare }) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => startPlacing(item.id)}
                      disabled={busy}
                      aria-pressed={placing === item.id}
                      className={`room-tile${placing === item.id ? ' is-placing' : ''}`}
                    >
                      <ItemThumb id={item.id} size={56} />
                      <span className="room-tile-name">{item.name}</span>
                      <span className="room-tile-badge">남은 것 {spare}개</span>
                    </button>
                  ))}
                </div>
              </ThumbProvider>
            ) : (
              <p className="room-empty">남는 가구가 없어요. 내 공간에 놓은 것을 집거나 상점에서 하나 더 사면 낼 수 있어요.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
