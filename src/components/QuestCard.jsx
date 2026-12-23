import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { fmt } from '../lib/util';
import { heroDateKey } from '../lib/hero';
import { HERO_TICKET_MAX, addHeroTickets, heroTickets } from '../lib/heroPlus';
import { QUEST_BONUS_AFTER, claimQuest, questBonus, questList } from '../lib/quests';
import { studentData, cashOf, roundCash, DAY_CHANGED } from '../lib/studentState';
import { useFlash } from '../lib/useFlash';

/** 오늘의 의뢰 3개와 보상 받기. 마이 화면과 용사 화면에 놓는다. */
export default function QuestCard({ klass, student }) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [msg, showMsg] = useFlash(3500);
  const today = heroDateKey();
  const bonus = questBonus(klass);

  const claim = async (questId) => {
    if (busyRef.current) return;
    // 화면을 켜 둔 채 날짜가 바뀌었으면 어제 의뢰가 보이고 있다. 안내를 띄우면 오늘 의뢰로 다시 그려진다.
    if (heroDateKey() !== today) return showMsg({ type: 'err', text: DAY_CHANGED });
    busyRef.current = true;
    setBusy(true);
    const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
    try {
      let cash = 0;
      let gotTicket = false;
      await runTransaction(db, async (tx) => {
        const s = studentData(await tx.get(studentRef));
        const classData = (await getDoc(doc(db, 'classes', klass.id))).data() || klass;
        const claimed = claimQuest({ student: s, classId: klass.id, questId, today, klass: classData });
        if (typeof claimed === 'string') throw new Error(claimed);
        // 전투권이 꽉 찼어도 받기를 막지 않는다. 막으면 전투권을 쓸 수 없는 학생(용사 없음·100단계 끝)은 보너스 돈까지 못 받는다.
        const tickets = addHeroTickets(s.rpg, claimed.tickets);
        gotTicket = tickets > heroTickets(s.rpg);
        cash = claimed.cash;
        const patch = { daily: claimed.daily, rpg: { ...(s.rpg || {}), tickets } };
        if (cash > 0) patch.cash = roundCash(cashOf(s) + cash);
        tx.update(studentRef, patch);
      });
      const money = `보너스 ${fmt(cash)}${klass.currency}`;
      showMsg({
        type: 'ok',
        text: gotTicket
          ? `전투권 1장${cash > 0 ? `과 ${money}를` : '을'} 받았어요.`
          : `${cash > 0 ? `${money}를 받았어요. ` : ''}전투권은 이미 ${HERO_TICKET_MAX}장이라 더 받지 못했어요.`,
      });
    } catch (e) {
      showMsg({ type: 'err', text: e.message });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <section className="rounded-3xl bg-white p-4 shadow-md">
      <h3 className="text-gray-700">오늘의 의뢰</h3>
      {msg && (
        <div role="status" className={`mt-2 rounded-2xl px-4 py-2 text-sm ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>
          {msg.text}
        </div>
      )}
      <ul className="mt-3 space-y-3">
        {questList(student, klass.id, today).map((quest) => (
          <li key={quest.id} className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex justify-between gap-2 text-sm">
                <Link to={quest.to} className="text-indigo-600 underline">{quest.label}</Link>
                <span className="shrink-0 tabular-nums text-gray-500">{quest.count}/{quest.target}</span>
              </div>
              <div
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-indigo-100"
                role="progressbar"
                aria-label={quest.label}
                aria-valuemin={0}
                aria-valuemax={quest.target}
                aria-valuenow={quest.count}
              >
                <div className="h-full rounded-full bg-indigo-600" style={{ width: `${(quest.count / quest.target) * 100}%` }} />
              </div>
            </div>
            {quest.claimed && <span className="shrink-0 rounded-xl bg-gray-100 px-3 py-1.5 text-sm text-gray-500">받음</span>}
            {quest.done && !quest.claimed && (
              <button
                type="button"
                onClick={() => claim(quest.id)}
                disabled={busy}
                aria-label={`${quest.label} 보상 받기`}
                className="shrink-0 rounded-xl bg-amber-600 px-3 py-1.5 text-sm text-white hover:bg-amber-700 disabled:bg-gray-300"
              >
                받기
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-500">
        의뢰 하나마다 전투권 1장{bonus > 0 && ` · ${QUEST_BONUS_AFTER}개를 끝내면 ${fmt(bonus)}${klass.currency} 더`}
      </p>
      {heroTickets(student.rpg) >= HERO_TICKET_MAX && (
        <p className="mt-1 text-xs text-amber-700">전투권이 {HERO_TICKET_MAX}장으로 가득 찼어요. 지금 받으면 전투권은 더 늘지 않아요.</p>
      )}
    </section>
  );
}
