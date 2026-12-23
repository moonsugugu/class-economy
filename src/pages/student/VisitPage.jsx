import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  collection, doc, query, orderBy, limit as qlimit, onSnapshot, getDoc, getDocs,
  deleteDoc, updateDoc, arrayUnion, arrayRemove, serverTimestamp, runTransaction,
} from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt, periodKeys } from '../../lib/util';
import { ITEM_MAP, normalizeRoom } from '../../lib/items';
import { heroPetLook } from '../../lib/hero';
import RoomScene from '../../three/RoomScene.jsx';
import { bumpRecord } from '../../lib/records';
import { bumpQuest } from '../../lib/quests';
import { DAY_CHANGED, cashOf, isActiveStudent, roundCash, studentData } from '../../lib/studentState';
import { HERO_TICKET_MAX, addHeroTickets, heroTickets } from '../../lib/heroPlus';
import { GARDEN_SPACES, canBeHelped, sceneCrops, waterFriend, waterHelpLeft } from '../../lib/garden';
import {
  claimTreasure, spaceGrade, totalSpaceScore, treasureCell, treasureFound, treasureHosts, treasureReward, treasureTargets,
} from '../../lib/spacePlus';
import { SPACE_TABS, spaceConfig, spaceGuestbookLabel, isSpaceUnlocked } from '../../lib/spaces';
import Icon from '../../components/Icon.jsx';
import { useFlash } from '../../lib/useFlash';

export default function VisitPage() {
  const { klass, student } = useOutletContext();
  const [friends, setFriends] = useState(null);
  const [friendsError, setFriendsError] = useState(false);
  const [host, setHost] = useState(null);   // 방문 중인 친구
  const [space, setSpace] = useState('room');
  const [book, setBook] = useState([]);
  const [text, setText] = useState('');
  const [msg, flash] = useFlash(3000, '');
  const [writeBusy, setWriteBusy] = useState(false);
  const [actBusy, setActBusy] = useState(false); // 보물 줍기·물 주기
  const actRef = useRef(false);
  const [hall, setHall] = useState(null); // 이번 주의 공간(대회 1등)
  const today = periodKeys().d;
  const rewardState = student.guestbookRewards?.date === today ? student.guestbookRewards : null;
  const todayRewardCount = Math.max(0, Math.min(5, Number(rewardState?.count) || 0));
  const rewardedHostIds = Array.isArray(rewardState?.hostIds) ? rewardState.hostIds : [];

  const contest = klass.decoContest;
  const contestClosed = contest?.status === 'closed';
  useEffect(() => {
    setHall(null);
    if (!contestClosed || !contest.weekKey) return;
    return onSnapshot(doc(db, 'classes', klass.id, 'decoHall', contest.weekKey), (s) => setHall(s.exists() ? s.data() : null));
  }, [klass.id, contestClosed, contest?.weekKey]);

  const grades = useMemo(
    () => Object.fromEntries((friends || []).map((f) => [f.id, spaceGrade(totalSpaceScore(f)).name])),
    [friends],
  );
  const hosts = useMemo(() => treasureHosts(klass.id, today, (friends || []).map((f) => f.id)), [klass.id, today, friends]);
  const targets = treasureTargets(hosts, student.id);
  const found = treasureFound(student, today);

  // 친구 목록 (한 번만 읽어요)
  const loadFriends = async () => {
    setFriendsError(false);
    try {
      const snap = await getDocs(collection(db, 'classes', klass.id, 'students'));
      setFriends(
          snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter(isActiveStudent)
            .sort((a, b) => (b.roomLikes || []).length - (a.roomLikes || []).length)
      );
    } catch {
      setFriendsError(true);
    }
  };
  useEffect(() => { loadFriends(); }, [klass.id]);

  // 방문 중인 친구의 방명록
  useEffect(() => {
    if (!host) return;
    const q = query(
      collection(db, 'classes', klass.id, 'students', host.id, 'guestbook'),
      orderBy('at', 'desc'), qlimit(30)
    );
    return onSnapshot(q, (s) => setBook(s.docs.map((d) => ({ id: d.id, ...d.data() }))));
  }, [klass.id, host?.id]);

  // 방문 중 친구 정보 실시간 갱신 (좋아요 수 등)
  useEffect(() => {
    if (!host) return;
    return onSnapshot(doc(db, 'classes', klass.id, 'students', host.id), (s) => {
      if (s.exists()) setHost({ id: s.id, ...s.data() });
    });
  }, [klass.id, host?.id]);

  const toggleLike = async () => {
    if (host.id === student.id) return flash('내 공간에는 좋아요를 누를 수 없어요.');
    const liked = (host.roomLikes || []).includes(student.id);
    try {
      await updateDoc(doc(db, 'classes', klass.id, 'students', host.id), {
        roomLikes: liked ? arrayRemove(student.id) : arrayUnion(student.id),
      });
    } catch (error) {
      flash(`좋아요를 저장하지 못했어요. 다시 눌러 주세요. (${error.message})`);
    }
  };

  /** 보물 줍기·물 주기: 두 번 빠르게 눌러도 한 번만 실행한다. run 은 안내 글을 돌려준다. */
  const act = async (run) => {
    if (actRef.current) return;
    if (periodKeys().d !== today) return flash(DAY_CHANGED);
    actRef.current = true;
    setActBusy(true);
    try {
      flash(await run());
    } catch (error) {
      flash(error.message);
    } finally {
      actRef.current = false;
      setActBusy(false);
    }
  };

  const findTreasure = () => act(async () => {
    const myRef = doc(db, 'classes', klass.id, 'students', student.id);
    let reward = 0;
    let complete = false;
    let gotTicket = false;
    await runTransaction(db, async (tx) => {
      const me = studentData(await tx.get(myRef));
      const classData = (await getDoc(doc(db, 'classes', klass.id))).data() || klass;
      const claimed = claimTreasure({ student: me, myId: student.id, hostId: host.id, hosts, today });
      if (!claimed) throw new Error('이미 찾았어요.');
      reward = treasureReward(classData);
      complete = claimed.complete;
      const patch = { treasure: claimed.treasure, daily: bumpQuest(me, 'treasure', today) };
      if (reward > 0) patch.cash = roundCash(cashOf(me) + reward);
      if (complete) {
        const tickets = addHeroTickets(me.rpg, 1);
        gotTicket = tickets > heroTickets(me.rpg);
        patch.rpg = { ...(me.rpg || {}), tickets };
      }
      tx.update(myRef, patch);
    });
    const money = reward > 0 ? ` ${fmt(reward)}${klass.currency}` : '';
    if (!complete) return `보물을 찾았어요!${money}`;
    return `오늘 보물을 다 찾았어요!${money}${money && ' ·'} ${gotTicket ? '전투권 1장' : `전투권은 이미 ${HERO_TICKET_MAX}장이라 더 받지 못했어요.`}`;
  });

  const waterGarden = () => act(async () => {
    const myRef = doc(db, 'classes', klass.id, 'students', student.id);
    const hostRef = doc(db, 'classes', klass.id, 'students', host.id);
    await runTransaction(db, async (tx) => {
      const me = studentData(await tx.get(myRef));
      const hostSnap = await tx.get(hostRef);
      if (!hostSnap.exists() || !isActiveStudent(hostSnap.data())) throw new Error('친구 정보를 찾을 수 없어요.');
      const watered = waterFriend({ host: hostSnap.data(), hostId: host.id, helper: me, helperId: student.id, today });
      if (typeof watered === 'string') throw new Error(watered);
      tx.update(hostRef, watered.host);
      tx.update(myRef, { ...watered.helper, daily: bumpQuest(me, 'water', today) });
    });
    return `${host.name}의 정원에 물을 줬어요. 작물이 하루치 더 자랐어요!`;
  });

  const write = async (e) => {
    e.preventDefault();
    if (writeBusy) return;
    if (host.id === student.id) return flash('친구 공간에서만 방명록 보상을 받을 수 있어요.');
    if (!isSpaceUnlocked(host, space)) return flash('친구가 아직 이 공간을 열지 않았어요.');
    if (todayRewardCount >= 5) return flash('오늘 방명록 보상 5회를 모두 받았어요.');
    if (rewardedHostIds.includes(host.id)) return flash('오늘은 이 친구에게 이미 방명록을 남겼어요. 다른 친구 공간을 방문해 주세요.');
    const t = text.trim();
    if (t.length < 2) return flash('한 마디만 더 써 주세요!');
    setWriteBusy(true);
    const visitorRef = doc(db, 'classes', klass.id, 'students', student.id);
    const hostRef = doc(db, 'classes', klass.id, 'students', host.id);
    const guestbookRef = doc(collection(db, 'classes', klass.id, 'students', host.id, 'guestbook'));
    try {
      let rewardResult = null;
      await runTransaction(db, async (tx) => {
        const visitorSnap = await tx.get(visitorRef);
        const hostSnap = await tx.get(hostRef);
        if (!visitorSnap.exists() || !hostSnap.exists() || !isActiveStudent(hostSnap.data())) {
          throw new Error('친구 정보를 찾을 수 없어요.');
        }
        if (!isSpaceUnlocked(hostSnap.data(), space)) throw new Error('친구가 아직 이 공간을 열지 않았어요.');
        const current = visitorSnap.data() || {};
        const saved = current.guestbookRewards && typeof current.guestbookRewards === 'object'
          ? current.guestbookRewards
          : {};
        const count = saved.date === today ? Math.max(0, Number(saved.count) || 0) : 0;
        const hostIds = saved.date === today && Array.isArray(saved.hostIds) ? saved.hostIds : [];
        if (count >= 5) throw new Error('오늘 방명록 보상 5회를 모두 받았어요.');
        if (hostIds.includes(host.id)) throw new Error('오늘은 이 친구에게 이미 방명록을 남겼어요.');
        const reward = count === 0 ? 2 : 1;
        const nextCount = count + 1;
        tx.update(visitorRef, {
          cash: (Number(current.cash) || 0) + reward,
          records: bumpRecord(current, 'guestbooks'),
          daily: bumpQuest(current, 'guest', today),
          guestbookRewards: {
            date: today,
            count: nextCount,
            hostIds: [...hostIds, host.id],
            lastReward: reward,
            updatedAt: Date.now(),
          },
        });
        tx.set(guestbookRef, {
          fromId: student.id,
          fromName: student.name,
          avatar: student.avatar?.base || '🙂',
          text: t.slice(0, 200),
          reward,
          rewardDate: today,
          space,
          spaceLabel: spaceGuestbookLabel(space),
          at: Date.now(),
          createdAt: serverTimestamp(),
        });
        rewardResult = { reward, count: nextCount };
      });
      setText('');
      flash(`방명록을 남겼어요! +${rewardResult.reward}${klass.currency} (오늘 ${rewardResult.count}/5회)`);
    } catch (error) {
      flash(error.message);
    } finally {
      setWriteBusy(false);
    }
  };

  const remove = async (g) => {
    if (g.fromId !== student.id && host.id !== student.id) return;
    if (!confirm('이 글을 지울까요?')) return;
    try {
      await deleteDoc(doc(db, 'classes', klass.id, 'students', host.id, 'guestbook', g.id));
    } catch (error) {
      window.alert(`글을 지우지 못했어요. 다시 시도해 주세요. (${error.message})`);
    }
  };

  /* ---------- 친구 목록 화면 ---------- */
  if (!host) {
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-2xl">친구 방 놀러가기</h2>
          <p className="text-sm text-gray-400">친구가 꾸민 방·정원·교실·카페를 구경하고 방명록을 남겨 보세요!</p>
        </div>
        <Link to="/student/class-space" className="flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 shadow">
          <Icon name="users" size={32} className="text-indigo-600" />
          <span className="min-w-0 flex-1">
            <span className="block text-lg">우리 반 공간</span>
            <span className="block text-sm text-gray-500">남는 가구를 하나씩 내서 다 같이 꾸미는 넓은 교실이에요.</span>
          </span>
          <span className="rounded-xl bg-indigo-700 px-4 py-2 text-sm text-white">들어가기</span>
        </Link>
        {(contest?.status === 'open' || contest?.status === 'voting') && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
            <Icon name="trophy" size={18} />
            <span className="min-w-0 flex-1">
              <b>이번 주 꾸미기 대회</b> · 주제: {contest.theme} · {contest.status === 'open' ? '출품을 받고 있어요' : '투표하고 있어요'}
            </span>
            <Link to="/student/contest" className="rounded-xl bg-amber-600 px-3 py-1.5 text-white hover:bg-amber-700">
              {contest.status === 'open' ? '대회 보기' : '투표하러 가기'}
            </Link>
          </div>
        )}
        {contestClosed && hall && (
          <div className="flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 shadow">
            <Icon name="trophy" size={32} className="text-amber-600" />
            <div className="min-w-0 flex-1">
              <h3 className="text-lg">이번 주의 공간</h3>
              <p className="text-sm text-gray-500">주제: {hall.theme} · 1등 {hall.name} · {fmt(hall.votes)}표</p>
            </div>
            <Link to="/student/contest" className="rounded-xl bg-indigo-700 px-4 py-2 text-sm text-white hover:bg-indigo-800">구경하기</Link>
          </div>
        )}
        {targets.length > 0 && (
          <div className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700">
            <b>오늘의 보물 {targets.filter((id) => found.includes(id)).length}/{targets.length}개 찾음</b>
            {' · '}친구 방 어딘가에 보물 상자가 숨어 있어요.
          </div>
        )}
        {friendsError ? (
          <div className="text-center text-gray-400 py-10">
            친구 목록을 불러오지 못했어요.
            <div className="mt-3">
              <button onClick={loadFriends} className="rounded-xl px-3 py-1.5 bg-white shadow text-sm">다시 불러오기</button>
            </div>
          </div>
        ) : !friends ? (
          <div className="text-center text-gray-400 py-10">친구들을 찾는 중...</div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {friends.map((f) => {
              const items = SPACE_TABS
                .reduce((a, entry) => a + Object.keys(f[entry.mapField] || {}).length, 0);
              const likes = (f.roomLikes || []).length;
              const me = f.id === student.id;
              return (
                <button
                  key={f.id}
                  onClick={() => { setHost(f); setSpace('room'); }}
                  className={`bg-white rounded-3xl shadow p-4 text-center transition ${me ? 'ring-2 ring-indigo-300' : ''}`}
                >
                  <div className="text-4xl mb-1">{f.avatar?.base || '🙂'}</div>
                  <div className="text-sm">{f.name}{me && ' (나)'}</div>
                  <div className="text-[11px] text-gray-400">{grades[f.id]} · 아이템 {items}개</div>
                  <div className="text-[11px] text-rose-400"><Icon name="heart" size={12} className="-mt-0.5 fill-current" /> {likes}</div>
                </button>
              );
            })}
            {!friends.length && (
              <div className="col-span-full text-center text-gray-400 py-10">아직 친구가 없어요.</div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* ---------- 친구 방 구경 화면 ---------- */
  const currentSpace = spaceConfig(space);
  const currentSpaceUnlocked = isSpaceUnlocked(host, space);
  const roomMap = normalizeRoom(host[currentSpace.mapField]);
  const skin = host.roomSkin || {};
  const companions = (host.walking || []).map((id) => ITEM_MAP[id]).filter(Boolean).slice(0, 8);
  const liked = (host.roomLikes || []).includes(student.id);
  const likes = (host.roomLikes || []).length;
  // 보물은 「내 방」에만 숨는다. 찾은 뒤에도 빈 방 장면이 갑자기 사라지지 않게 장면은 그대로 둔다.
  const treasureRoom = space === 'room' && targets.includes(host.id);
  const treasure = treasureRoom && !found.includes(host.id)
    ? { cell: treasureCell(klass.id, today, host.id, host.room) } : null;
  const canWater = GARDEN_SPACES.includes(space) && currentSpaceUnlocked && host.id !== student.id
    && canBeHelped(host, today) && waterHelpLeft(student, today) > 0;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => setHost(null)} className="rounded-xl px-3 py-1.5 bg-white shadow text-sm">← 친구 목록</button>
        <h2 className="text-xl">{host.avatar?.base || '🙂'} {host.name}의 공간</h2>
        <button
          onClick={toggleLike}
          className={`ml-auto rounded-xl px-4 py-2 shadow transition ${liked ? 'bg-rose-500 text-white' : 'bg-white text-rose-500'}`}
        >
          <Icon name="heart" size={14} className={`-mt-0.5 ${liked ? 'fill-current' : ''}`} /> {likes}
        </button>
      </div>

      {msg && <div className="rounded-2xl px-4 py-3 bg-emerald-50 text-emerald-700">{msg}</div>}

      <div className="flex min-w-0 max-w-full flex-nowrap overflow-x-auto rounded-2xl bg-white shadow w-fit">
        {SPACE_TABS.map((entry) => {
          const unlocked = isSpaceUnlocked(host, entry.id);
          return (
            <button
              key={entry.id}
              onClick={() => unlocked && setSpace(entry.id)}
              disabled={!unlocked}
              title={!unlocked ? '친구가 아직 구매하지 않은 공간이에요.' : entry.visitLabel}
              className={`shrink-0 whitespace-nowrap px-2 py-1 text-xs transition disabled:cursor-not-allowed disabled:opacity-45 sm:px-2.5 ${space === entry.id ? 'bg-indigo-700 text-white' : 'text-gray-500'}`}
            >
              {!unlocked && <Icon name="lock" size={13} className="-mt-0.5" />} {entry.visitLabel}
            </button>
          );
        })}
      </div>

      {!currentSpaceUnlocked ? (
        <div className="bg-white rounded-3xl shadow p-10 text-center text-gray-400">
          이 친구는 아직 {currentSpace.label}을(를) 열지 않았어요.
        </div>
      ) : Object.keys(roomMap).length === 0 && !treasureRoom ? (
        <div className="bg-white rounded-3xl shadow p-10 text-center text-gray-400">
          이 공간은 아직 비어 있어요. 다른 공간을 구경해 보세요!
        </div>
      ) : (
        <RoomScene
          key={`${host.id}-${space}`}
          mode={space}
          avatar={host.avatar || {}}
          roomMap={roomMap}
          wallId={skin.wall}
          floorId={skin.floor}
          companions={companions}
          heroPet={heroPetLook(host.rpg)}
          crops={sceneCrops(host, space)}
          treasure={treasure}
          onTreasure={findTreasure}
          height="52vh"
        />
      )}

      {canWater && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow">
          <span className="min-w-0 flex-1 text-sm text-gray-500">
            물을 주면 친구의 작물이 하루치 더 자라요. 오늘 {waterHelpLeft(student, today)}곳 더 도와줄 수 있어요.
          </span>
          <button
            type="button"
            onClick={waterGarden}
            disabled={actBusy}
            className="rounded-xl bg-indigo-700 px-4 py-2 text-white hover:bg-indigo-800 disabled:bg-gray-300"
          >
            {actBusy ? '물 주는 중...' : '물 주기'}
          </button>
        </div>
      )}

      {/* 방명록 */}
      <div className="bg-white rounded-3xl shadow p-5">
        <div className="mb-3 flex items-center gap-2 flex-wrap">
          <h3 className="text-xl">방명록</h3>
          <span className="ml-auto rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-600">
            오늘 보상 {todayRewardCount}/5회
          </span>
        </div>
        <form onSubmit={write} className="flex gap-2 mb-3">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={200}
            placeholder={`${host.name}에게 한 마디 남기기...`}
            className="flex-1 rounded-2xl border border-gray-200 px-4 py-2.5 focus:border-indigo-600 outline-none"
          />
          <button
            disabled={writeBusy || host.id === student.id || todayRewardCount >= 5 || rewardedHostIds.includes(host.id)}
            className="rounded-2xl px-5 bg-indigo-700 hover:bg-indigo-800 text-white shadow disabled:bg-gray-300"
          >
            {writeBusy ? '저장 중...' : '남기기'}
          </button>
        </form>
        <p className="mb-3 text-xs text-gray-400">
          오늘 첫 방명록은 +2{klass.currency}, 이후 다른 친구에게 남기는 방명록은 +1{klass.currency} · 하루 최대 5회
          {rewardedHostIds.includes(host.id) && ' · 오늘은 이미 이 친구에게 보상을 받았어요.'}
        </p>
        {!book.length ? (
          <p className="text-gray-400 text-center py-6">첫 방명록을 남겨 보세요!</p>
        ) : (
          book.map((g) => (
            <div key={g.id} className="flex items-start gap-2 py-2.5 border-b border-gray-100">
              <span className="text-xl">{g.avatar}</span>
              <div className="flex-1">
                <div className="text-sm text-gray-500">{g.fromName}</div>
                <div className="text-gray-700">
                  {g.spaceLabel && <span className="mr-1 text-xs font-bold text-indigo-600">({g.spaceLabel})</span>}
                  {g.text}
                </div>
              </div>
              <span className="text-[11px] text-gray-300">
                {new Date(g.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })}
              </span>
              {(g.fromId === student.id || host.id === student.id) && (
                <button onClick={() => remove(g)} className="text-gray-300 hover:text-rose-500 text-xs">삭제</button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
