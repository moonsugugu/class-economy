import { useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { doc, runTransaction } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import { heroDateKey, heroDisplayName, heroTitleFor, normalizeHero } from '../../lib/hero';
import { HERO_FRAMES, claimRecord, recordList, recordRewardLabel } from '../../lib/records';
import { ITEM_MAP } from '../../lib/items';
import { studentData } from '../../lib/studentState';
import { useFlash } from '../../lib/useFlash';
import HeroCardVisual from '../../components/HeroCardVisual.jsx';

const rewardLabel = (reward) => recordRewardLabel(reward, ITEM_MAP[reward.value]?.name);

export default function RecordsPage() {
  const { klass, student } = useOutletContext();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [msg, showMsg] = useFlash(3500);
  const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
  const hero = normalizeHero(student.rpg);
  const records = recordList(student);
  const titles = Array.isArray(hero.titles) ? hero.titles : [];
  const frames = (Array.isArray(hero.frames) ? hero.frames : []).filter((id) => HERO_FRAMES[id]);
  const title = titles.includes(hero.title) ? hero.title : '';
  const frame = frames.includes(hero.frame) ? hero.frame : '';

  /** 방금 읽은 학생으로 쓸 값을 만들어 저장한다. 두 번 빠르게 눌러도 한 번만 실행된다. */
  const save = async (makePatch, done) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await runTransaction(db, async (tx) => {
        tx.update(studentRef, makePatch(studentData(await tx.get(studentRef))));
      });
      showMsg({ type: 'ok', text: done });
    } catch (e) {
      showMsg({ type: 'err', text: e.message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const claim = (record) => save((s) => {
    const patch = claimRecord(s, record.id, heroDateKey());
    if (!patch) throw new Error('아직 받을 수 없어요.');
    return patch;
  }, `「${record.title}」 보상을 받았어요: ${rewardLabel(record.reward)}`);

  // field: title(가진 것은 titles) · frame(가진 것은 frames). 빈 값이면 쓰지 않는다.
  const pick = (field, value) => save((s) => {
    const rpg = s.rpg && typeof s.rpg === 'object' ? s.rpg : {};
    const owned = rpg[`${field}s`];
    if (value && !(Array.isArray(owned) && owned.includes(value))) throw new Error('아직 받지 않은 보상이에요.');
    return { rpg: { ...rpg, [field]: value } };
  }, field === 'title' ? '칭호를 바꿨어요.' : '카드 테두리를 바꿨어요.');

  const choices = (field, current, options) => (
    <div className="flex flex-wrap gap-2">
      {options.map(([value, label]) => (
        <button
          key={value || 'none'}
          type="button"
          onClick={() => pick(field, value)}
          disabled={busy || current === value}
          aria-pressed={current === value}
          className={`rounded-xl px-3 py-2 text-sm ${current === value ? 'bg-indigo-600 text-white' : 'bg-indigo-50 text-indigo-600 disabled:opacity-60'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const stageTitle = heroTitleFor(hero.clearedLevel);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 flex-wrap">
        <div>
          <h2 className="text-2xl">기록 책</h2>
          <p className="text-sm text-gray-400">기록을 채우면 칭호·카드 테두리·트로피를 한 번씩 받아요.</p>
        </div>
        <Link to="/student/hero" className="ml-auto rounded-2xl bg-indigo-100 px-4 py-2 text-sm text-indigo-600">용사키우기 →</Link>
      </div>

      {msg && (
        <div role="status" className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}

      <section className="flex flex-wrap items-center gap-5 rounded-3xl bg-white p-5 shadow">
        {hero.character && <HeroCardVisual hero={hero} size={172} />}
        <div className="min-w-0 flex-1 space-y-4">
          <div className="text-lg font-bold text-gray-700">{heroDisplayName(hero)}</div>
          <div>
            <h3 className="mb-2 text-sm text-gray-600">칭호</h3>
            {choices('title', title, [
              ['', stageTitle ? `단계 칭호 쓰기 (${stageTitle})` : '단계 칭호 쓰기'],
              ...titles.map((value) => [value, value]),
            ])}
          </div>
          <div>
            <h3 className="mb-2 text-sm text-gray-600">용사 카드 테두리</h3>
            {choices('frame', frame, [['', '테두리 없음'], ...frames.map((id) => [id, HERO_FRAMES[id]])])}
          </div>
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        {records.map((record) => (
          <section key={record.id} className="rounded-3xl bg-white p-4 shadow">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="text-gray-700">{record.title}</h3>
                <p className="text-xs text-gray-400">{record.desc}</p>
              </div>
              {record.claimed ? (
                <span className="shrink-0 rounded-xl bg-gray-100 px-3 py-1.5 text-sm text-gray-500">받음</span>
              ) : (
                <button
                  type="button"
                  onClick={() => claim(record)}
                  disabled={busy || !record.done}
                  className="shrink-0 rounded-xl bg-amber-600 px-3 py-1.5 text-sm text-white hover:bg-amber-700 disabled:bg-gray-300"
                >
                  받기
                </button>
              )}
            </div>
            <div
              className="mt-3 h-2 overflow-hidden rounded-full bg-indigo-100"
              role="progressbar"
              aria-label={record.title}
              aria-valuemin={0}
              aria-valuemax={record.target}
              aria-valuenow={record.current}
            >
              <div className="h-full rounded-full bg-indigo-600" style={{ width: `${(record.current / record.target) * 100}%` }} />
            </div>
            <div className="mt-2 flex justify-between gap-2 text-xs">
              <span className="text-amber-600">보상 {rewardLabel(record.reward)}</span>
              <span className="tabular-nums text-gray-500">{fmt(record.current)} / {fmt(record.target)}</span>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
