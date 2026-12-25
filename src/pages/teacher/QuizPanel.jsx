import { useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { fmt } from '../../lib/util';
import { QUIZ_COUNTS, QUIZ_SUBJECTS, QUIZ_TICKETS_MAX, loadQuizFile, quizBundles, quizSettings } from '../../lib/quizDay.js';
import { useFlash } from '../../lib/useFlash.js';
import Icon from '../../components/Icon.jsx';

const btn = 'rounded-xl px-4 py-2 text-sm font-bold shadow disabled:opacity-40';
const plain = 'rounded-xl border border-gray-200 px-4 py-2 text-sm text-gray-600 disabled:opacity-40';
const input = 'rounded-lg border border-gray-200 bg-white px-2 py-1';
const row = 'flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600';
const SEMESTERS = { 1: '1학기', 2: '2학기', 0: '두 학기 모두' };

const toggled = (list, value) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

/** 「오늘의 문제」 설정. 학급 문서의 quiz 칸 하나에 저장한다. */
export default function QuizPanel({ klass }) {
  const saved = quizSettings(klass);
  const [form, setForm] = useState(null); // 설정을 펼쳤을 때만 있다
  const [index, setIndex] = useState(null); // 문제 묶음 목록
  const [busy, setBusy] = useState(false);
  const [msg, flash] = useFlash(4000);

  const run = async (job) => {
    if (busy) return;
    setBusy(true);
    try { await job(); } catch (error) { flash(error.message); } finally { setBusy(false); }
  };
  const open = () => run(async () => {
    setIndex(await loadQuizFile('index'));
    setForm(saved);
  });
  const save = (quiz, done) => run(async () => {
    await updateDoc(doc(db, 'classes', klass.id), { quiz: quizSettings({ ...klass, quiz }) });
    setForm(null);
    flash(done);
  });

  const change = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const subjects = form ? Object.keys(QUIZ_SUBJECTS).filter((key) => index.some((b) => b.subject === key && b.grades.includes(form.grade))) : [];
  const bundles = form ? quizBundles(index, form) : [];
  const allUnits = bundles.flatMap((b) => b.units);
  const units = form ? form.units.filter((unit) => allUnits.includes(unit)) : []; // 학년·과목을 바꾸면 맞지 않는 단원은 뺀다
  const picked = form ? form.subjects.filter((key) => subjects.includes(key)) : [];

  const submit = () => {
    if (!picked.length) return flash('과목을 하나 이상 골라 주세요.');
    if (String(form.reward).trim() === '') return flash('한 문제 상금을 적어 주세요. 상금 없이 하려면 0을 적습니다.');
    return save({ ...form, on: true, subjects: picked, units: units.length === allUnits.length ? [] : units },
      saved.on ? '오늘의 문제 설정을 저장했습니다.' : '오늘의 문제를 켰습니다. 학생의 오늘 미션 화면 맨 위에 나옵니다.');
  };

  return (
    <section className="rounded-3xl bg-white p-6 shadow">
      <div className="flex flex-wrap items-start gap-3">
        <Icon name="help" size={30} />
        <div className="min-w-[220px] flex-1">
          <h2 className="text-xl font-bold">
            오늘의 문제
            <span className={`ml-2 rounded-full px-2 py-1 align-middle text-xs font-bold ${saved.on ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}>{saved.on ? '켜짐' : '꺼짐'}</span>
          </h2>
          <p className="mt-1 text-sm text-gray-500">학생이 하루에 몇 문제를 풀면 맞힌 만큼 상금을 바로 받습니다. 선생님 확인은 필요 없습니다.</p>
          {saved.on && (
            <p className="mt-2 text-sm text-gray-700">
              {saved.grade}학년 {SEMESTERS[saved.semester]} · {saved.subjects.map((key) => QUIZ_SUBJECTS[key]).join(', ')} · {saved.units.length ? `단원 ${saved.units.length}개` : '모든 단원'} · 하루 {saved.count}문제 · 한 문제 {fmt(saved.reward)}{klass.currency} · 다 맞히면 전투권 {saved.tickets}장
            </p>
          )}
        </div>
        <div className="flex gap-2">
          {form ? <button type="button" onClick={() => setForm(null)} disabled={busy} className={plain}>닫기</button>
            : <button type="button" onClick={open} disabled={busy} className={saved.on ? plain : btn + ' bg-indigo-700 text-white'}>{saved.on ? '설정 바꾸기' : '설정하고 켜기'}</button>}
          {saved.on && <button type="button" onClick={() => save({ ...saved, on: false }, '오늘의 문제를 껐습니다. 학생 화면에서 바로 사라집니다.')} disabled={busy} className={plain}>끄기</button>}
        </div>
      </div>

      {form && (
        <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className={row}>
              <span className="flex-1">학년</span>
              <select value={form.grade} onChange={(e) => change({ grade: Number(e.target.value) })} className={input}>
                {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}학년</option>)}
              </select>
            </label>
            <label className={row}>
              <span className="flex-1">학기</span>
              <select value={form.semester} onChange={(e) => change({ semester: Number(e.target.value) })} className={input}>
                {[1, 2, 0].map((n) => <option key={n} value={n}>{SEMESTERS[n]}</option>)}
              </select>
            </label>
          </div>
          <fieldset className="rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600">
            <legend className="float-left mr-4">과목</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {subjects.map((key) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={form.subjects.includes(key)} onChange={() => change({ subjects: toggled(form.subjects, key) })} className="h-4 w-4" />
                  {QUIZ_SUBJECTS[key]}
                </label>
              ))}
            </div>
          </fieldset>
          <details className="rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600">
            <summary className="cursor-pointer">단원 고르기 ({units.length ? `${units.length}개` : '모든 단원'})</summary>
            <p className="mt-2 text-xs text-gray-500">고르지 않으면 모든 단원에서, 고르면 고른 단원에서만 나옵니다.</p>
            {bundles.map((b) => (
              <div key={b.id} className="mt-3">
                <b className="text-gray-700">{b.title}</b>
                <div className="mt-1 grid gap-x-4 gap-y-1 md:grid-cols-2">
                  {b.units.map((unit) => (
                    <label key={unit} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={units.includes(unit)} onChange={() => change({ units: toggled(units, unit) })} className="h-4 w-4 shrink-0" />
                      {unit}
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </details>
          <div className="grid gap-3 md:grid-cols-3">
            <label className={row}>
              <span className="flex-1">하루 문제 수</span>
              <select value={form.count} onChange={(e) => change({ count: Number(e.target.value) })} className={input}>
                {QUIZ_COUNTS.map((n) => <option key={n} value={n}>{n}문제</option>)}
              </select>
            </label>
            <label className={row}>
              <span className="flex-1">한 문제 맞힐 때</span>
              <input type="number" min="0" value={form.reward} onChange={(e) => change({ reward: e.target.value })} className={input + ' w-24 text-right'} /> {klass.currency}
            </label>
            <label className={row}>
              <span className="flex-1">다 맞히면 전투권</span>
              <select value={form.tickets} onChange={(e) => change({ tickets: Number(e.target.value) })} className={input}>
                {Array.from({ length: QUIZ_TICKETS_MAX + 1 }, (_, n) => <option key={n} value={n}>{n}장</option>)}
              </select>
            </label>
          </div>
          <p className="text-xs leading-5 text-gray-500">
            한 학생이 하루에 많게는 {fmt(form.count * Math.max(0, Math.floor(Number(form.reward) || 0)))}{klass.currency}까지 받습니다. 오늘 이미 풀기 시작한 학생에게는 바뀐 학년·과목·문제 수가 내일부터 적용되고, 상금과 전투권은 저장하면 바로 적용됩니다. 몇 명이 풀었는지는 「학생」 메뉴의 학생 목록 위에 나옵니다.
          </p>
          <button type="button" onClick={submit} disabled={busy} className={btn + ' w-full bg-indigo-700 text-white'}>{busy ? '저장 중…' : saved.on ? '저장' : '저장하고 켜기'}</button>
        </div>
      )}
      {msg && <p role="status" className="mt-3 rounded-xl bg-indigo-50 px-3 py-2 text-sm text-indigo-700">{msg}</p>}
      <p className="mt-3 text-xs text-gray-500">문제: ChubbyEdu 문제은행</p>
    </section>
  );
}
