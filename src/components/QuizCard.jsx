import { useRef, useState } from 'react';
import { doc, getDoc, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { fmt } from '../lib/util';
import { heroDateKey } from '../lib/hero';
import { HERO_TICKET_MAX, heroTickets } from '../lib/heroPlus';
import { answerQuiz, quizDayOf, quizDone, quizSettings, todayQuiz } from '../lib/quizDay';
import { DAY_CHANGED, studentData } from '../lib/studentState';
import Icon from './Icon.jsx';

const primary = 'rounded-2xl bg-indigo-700 px-5 py-3 text-sm font-bold text-white shadow disabled:opacity-40';

/** 오늘의 문제. 선생님이 켠 학급의 미션 화면 맨 위에 나온다. */
export default function QuizCard({ klass, student }) {
  const [quiz, setQuiz] = useState(null); // 받아 온 오늘 문제 { date, list }
  const [answer, setAnswer] = useState(null); // 방금 고른 답 { at, choice } — 「다음 문제」를 누를 때까지 그 문제를 보여 준다
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState('');

  const settings = quizSettings(klass);
  if (!settings.on) return null;

  const today = heroDateKey();
  const day = quizDayOf(student, today);
  // 날짜가 바뀌었거나 다른 창에서 다른 문제로 시작했으면 받아 둔 문제를 버리고 다시 연다
  const list = quiz?.date === today && (!day || day.ids.join() === quiz.list.map((q) => q.id).join()) ? quiz.list : null;
  const at = answer ? answer.at : day ? day.picks.length : 0;
  const question = list && list[at];
  const saved = Boolean(answer && day && day.picks.length > answer.at);
  const correct = saved && answer.choice === question?.answer;

  const run = async (job) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try { await job(); } catch (e) { setAnswer(null); setError(e.message); } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const open = () => run(async () => {
    setAnswer(null);
    setQuiz({ date: today, list: await todayQuiz({ klass, studentId: student.id, today, ids: day?.ids }) });
  });

  const choose = (choice) => run(async () => {
    if (heroDateKey() !== today) throw new Error(DAY_CHANGED);
    setAnswer({ at, choice });
    const studentRef = doc(db, 'classes', klass.id, 'students', student.id);
    await runTransaction(db, async (tx) => {
      const current = studentData(await tx.get(studentRef));
      const patch = answerQuiz({
        student: current,
        klass: (await getDoc(doc(db, 'classes', klass.id))).data() || klass,
        today, ids: list.map((q) => q.id), at, choice, correct: choice === question.answer,
      });
      if (typeof patch === 'string') throw new Error(patch);
      tx.update(studentRef, patch);
    });
  });

  const prize = [
    settings.reward > 0 && `맞힐 때마다 ${fmt(settings.reward)}${klass.currency}`,
    settings.tickets > 0 && `다 맞히면 전투권 ${settings.tickets}장`,
  ].filter(Boolean).join(' · ');

  const body = () => {
    if (question) {
      return (
        <div className="mt-4">
          <p className="whitespace-pre-wrap break-words text-lg font-bold leading-8 text-gray-800">{question.prompt}</p>
          <div className="mt-3 grid gap-2">
            {question.choices.map((text, i) => {
              const isAnswer = saved && i === question.answer;
              const isWrong = saved && i === answer.choice && !isAnswer;
              const tone = isAnswer ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                : isWrong ? 'border-rose-400 bg-rose-50 text-rose-700'
                  : answer?.choice === i ? 'border-indigo-500 bg-indigo-50 text-gray-800' : 'border-gray-200 bg-white text-gray-800';
              // 답한 뒤에는 단추가 아니다(테마가 못 누르는 단추를 흐리게 칠해 정답 색이 묻힌다)
              const Choice = saved ? 'div' : 'button';
              return (
                <Choice
                  key={i}
                  {...(saved ? {} : { type: 'button', onClick: () => choose(i), disabled: busy || Boolean(answer) })}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left ${tone} ${answer ? '' : 'hover:border-indigo-400'}`}
                >
                  <span className="shrink-0 font-bold tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words">{text}</span>
                  {isAnswer && <span className="shrink-0 text-xs font-bold">정답</span>}
                  {isWrong && <span className="shrink-0 text-xs font-bold">내가 고른 답</span>}
                </Choice>
              );
            })}
          </div>
          {answer && !saved && <p className="mt-3 text-sm text-gray-500">답을 저장하는 중…</p>}
          {saved && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <div role="status" className={`min-w-[200px] flex-1 rounded-2xl px-4 py-3 text-sm leading-6 ${correct ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
                <b>{correct ? '맞았어요!' : `아쉬워요. 정답은 ${question.answer + 1}번이에요.`}</b>
                {question.explanation && <span className="block break-words">{question.explanation}</span>}
              </div>
              <button type="button" onClick={() => setAnswer(null)} className={primary}>{quizDone(day) ? '결과 보기' : '다음 문제'}</button>
            </div>
          )}
        </div>
      );
    }
    if (quizDone(day)) {
      const ticketsFull = settings.tickets > 0 && day.ok === day.ids.length && !day.tickets && heroTickets(student.rpg) >= HERO_TICKET_MAX;
      return (
        <div className="mt-4">
          <dl className="grid grid-cols-3 gap-2 text-center">
            {[['맞힌 문제', `${day.ok} / ${day.ids.length}`], ['받은 돈', `${fmt(day.paid)}${klass.currency}`], ['받은 전투권', `${day.tickets || 0}장`]].map(([label, value]) => (
              <div key={label} className="rounded-2xl bg-indigo-50 px-2 py-3">
                <dt className="text-xs text-gray-600">{label}</dt>
                <dd className="mt-1 text-lg font-bold text-indigo-700 tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          {ticketsFull && <p className="mt-2 text-xs text-amber-700">전투권이 {HERO_TICKET_MAX}장으로 가득 차서 더 받지 못했어요.</p>}
          <p className="mt-3 text-sm text-gray-600">내일 새 문제가 나와요.</p>
        </div>
      );
    }
    return (
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="min-w-[200px] flex-1 text-sm leading-6 text-gray-600">
          {prize && <p>{prize}</p>}
          {settings.reward > 0 && <p>돈은 다 풀면 한 번에 들어와요.</p>}
        </div>
        <button type="button" onClick={open} disabled={busy} className={primary}>
          {busy ? '불러오는 중…' : day ? '이어서 풀기' : '풀기 시작'}
        </button>
      </div>
    );
  };

  return (
    <section className="rounded-3xl border border-indigo-100 bg-white p-5 shadow-md">
      <div className="flex items-center gap-2">
        <Icon name="help" size={24} className="text-indigo-700" />
        <h2 className="flex-1 text-lg font-bold text-gray-800">오늘의 문제</h2>
        <span className="text-sm tabular-nums text-gray-500">
          {question ? `${at + 1} / ${list.length}` : day ? `${day.picks.length} / ${day.ids.length}` : `${settings.count}문제`}
        </span>
      </div>
      {body()}
      {error && <p role="alert" className="mt-3 rounded-2xl bg-rose-50 px-4 py-2 text-sm text-rose-700">{error}</p>}
      <p className="mt-4 text-xs text-gray-500">문제: ChubbyEdu 문제은행</p>
    </section>
  );
}
