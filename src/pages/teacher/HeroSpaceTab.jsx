import { useEffect, useState } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../../firebase';
import { heroDateKey } from '../../lib/hero';
import {
  HERO_DAY_RULES, HERO_TICKET_MAX, heroDayRule, heroEventOn, heroMissionTickets, heroTicketLimit,
} from '../../lib/heroPlus.js';
import { harvestSellOn } from '../../lib/garden.js';
import { merchantStock, merchantWeekday } from '../../lib/merchant.js';
import { treasureReward } from '../../lib/spacePlus.js';
import { questBonus } from '../../lib/quests.js';
import { useFlash } from '../../lib/useFlash.js';
import Icon from '../../components/Icon.jsx';
import DecoContestPanel from './DecoContestPanel.jsx';
import { ClassSpacePanel, SummonPanel, TeamPanel } from './TogetherPanels.jsx';

const card = 'bg-white rounded-3xl shadow p-6';
const input = 'rounded-xl border border-gray-200 px-3 py-2 focus:border-indigo-400 outline-none';
const btn = 'rounded-xl px-4 py-2 text-white shadow transition disabled:opacity-40';
const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/* 용사키우기·내 공간 운영 단추. 설정 폼과 달리 누른 항목 하나만 바로 저장한다. */
export default function HeroSpaceTab({ klass }) {
  const [now, setNow] = useState(() => new Date());
  const [busy, setBusy] = useState(false);
  const [scene, setScene] = useState(null); // 지금 3D 를 띄운 칸('hall'·'classSpace'). 3D 는 한 화면에 하나만 띄운다.
  const [msg, flash] = useFlash(4000);

  // 화면을 켜 둔 채 자정이 지나면 오늘 단추와 요일 표시를 새 날짜로 바꾼다.
  useEffect(() => {
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = setTimeout(() => setNow(new Date()), Math.max(0, midnight - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [now]);

  const doubleOn = heroEventOn(klass, 'doubleReward', heroDateKey(now));
  const merchantOn = heroEventOn(klass, 'merchant', heroDateKey(now));
  const merchantDay = merchantWeekday(klass.id, now);
  const merchantToday = now.getDay() === merchantDay;
  const { furniture, gear } = merchantStock(now);
  const rulesOn = klass.heroDayRules !== false;
  const todayRule = heroDayRule(klass, now);

  const save = async (patch, done) => {
    if (busy) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'classes', klass.id), patch);
      flash(done);
    } catch (error) {
      flash(`저장 실패: ${error.message}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleDouble = () => save(
    { heroEvents: { ...(klass.heroEvents || {}), doubleReward: doubleOn ? '' : heroDateKey() } },
    doubleOn ? '오늘 보상 2배를 껐습니다.' : '오늘 보상 2배를 켰습니다. 학생들의 다음 판부터 적용됩니다.',
  );

  const toggleMerchant = () => save(
    { heroEvents: { ...(klass.heroEvents || {}), merchant: merchantOn ? '' : heroDateKey() } },
    merchantOn ? '한정 상인 부르기를 껐습니다.' : '한정 상인을 불렀습니다. 오늘 자정까지 학생 상점에 나옵니다.',
  );

  const countField = (label, hint, key, value, max, unit = '장') => (
    <label className="flex items-center gap-3 rounded-xl bg-gray-50 px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-gray-600">{label}</span>
        <span className="block text-xs text-gray-400">{hint}</span>
      </span>
      <select
        value={value}
        disabled={busy}
        onChange={(e) => save({ [key]: Number(e.target.value) }, `저장했습니다. ${label}: ${e.target.value}${unit}`)}
        className={input + ' bg-white'}
      >
        {Array.from({ length: max + 1 }, (_, n) => <option key={n} value={n}>{n}{unit}</option>)}
      </select>
    </label>
  );

  return (
    <div className="space-y-4">
      <section className={card + ' space-y-4'}>
        <div className="flex items-start gap-3">
          <Icon name="bolt" size={30} />
          <div>
            <h2 className="text-xl font-bold">오늘의 단추</h2>
            <p className="text-sm text-gray-500 mt-1">누른 날 하루만 켜집니다. 다시 누르면 바로 꺼집니다.</p>
          </div>
        </div>
        <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 ${doubleOn ? 'border-amber-200 bg-amber-50' : 'border-gray-100 bg-gray-50'}`}>
          <div className="min-w-[220px] flex-1">
            <b>오늘 보상 2배</b>
            <p className={`text-sm ${doubleOn ? 'text-amber-800' : 'text-gray-500'}`}>
              {doubleOn ? '오늘 자정까지 용사 전투의 승리 보상이 2배예요.' : '켜면 오늘 자정까지 용사 전투의 승리 보상이 2배가 돼요.'}
            </p>
            <p className="mt-1 text-xs text-gray-500">친구 대결과 보스레이드, 100단계 보스 보상은 그대로예요. 상금의 날(1.5배)과 겹치면 2배만 적용돼요.</p>
          </div>
          <button type="button" onClick={toggleDouble} disabled={busy} aria-pressed={doubleOn} className={btn + (doubleOn ? ' bg-amber-700' : ' bg-indigo-500 hover:bg-indigo-600')}>
            {doubleOn ? '끄기' : '켜기'}
          </button>
        </div>
        <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 ${merchantOn ? 'border-amber-200 bg-amber-50' : 'border-gray-100 bg-gray-50'}`}>
          <div className="min-w-[220px] flex-1">
            <b>한정 상인 부르기</b>
            <p className={`text-sm ${merchantOn ? 'text-amber-800' : 'text-gray-500'}`}>
              {merchantOn ? '오늘 자정까지 용사 상점과 내 공간 상점에 한정 상인이 있어요.' : '켜면 오늘 자정까지 용사 상점과 내 공간 상점에 한정 상인이 와요.'}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              이번 주에는 {DAY_NAMES[merchantDay]}요일에 저절로 와요.{merchantToday && ' 오늘이 그날이라 켜지 않아도 와 있고, 꺼도 오늘은 남아 있어요.'}
            </p>
            <p className="mt-1 text-xs text-gray-500">이번 주 물건: {[...furniture, gear].map((item) => item.name).join(', ')}</p>
          </div>
          <button type="button" onClick={toggleMerchant} disabled={busy} aria-pressed={merchantOn} className={btn + (merchantOn ? ' bg-amber-700' : ' bg-indigo-500 hover:bg-indigo-600')}>
            {merchantOn ? '끄기' : '켜기'}
          </button>
        </div>
      </section>

      <section className={card + ' space-y-4'}>
        <div className="flex flex-wrap items-start gap-3">
          <Icon name="sword" size={30} />
          <div className="min-w-[220px] flex-1">
            <h2 className="text-xl font-bold">요일 규칙</h2>
            <p className="text-sm text-gray-500 mt-1">요일마다 용사 전투에 다른 규칙이 붙습니다. 주말에는 규칙이 없습니다.</p>
          </div>
          <label className="flex items-center gap-2 rounded-xl bg-gray-50 px-3 py-2 text-sm text-gray-600">
            <input
              type="checkbox"
              checked={rulesOn}
              disabled={busy}
              onChange={(e) => save({ heroDayRules: e.target.checked }, e.target.checked ? '요일 규칙을 켰습니다.' : '요일 규칙을 껐습니다.')}
              className="h-4 w-4"
            />
            요일 규칙 쓰기
          </label>
        </div>
        <ul className={`space-y-2 ${rulesOn ? '' : 'opacity-50'}`}>
          {Object.entries(HERO_DAY_RULES).map(([day, rule]) => {
            const isToday = todayRule?.id === rule.id;
            return (
              <li key={rule.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm ${isToday ? 'border-indigo-400 bg-indigo-50' : 'border-gray-100 bg-gray-50'}`}>
                <b className="w-6 text-center text-gray-700">{DAY_NAMES[day]}</b>
                <b className="text-gray-700">{rule.name}</b>
                <span className="flex-1 text-gray-600">{rule.desc}</span>
                {isToday && <span className="rounded-full bg-indigo-700 px-2 py-0.5 text-xs font-bold text-white">오늘</span>}
              </li>
            );
          })}
        </ul>
      </section>

      <section className={card + ' space-y-3'}>
        <div className="flex items-start gap-3">
          <Icon name="ticket" size={30} />
          <div>
            <h2 className="text-xl font-bold">전투권</h2>
            <p className="text-sm text-gray-500 mt-1">하루 기본 횟수를 다 쓴 학생이 돈 대신 내고 한 판 더 하는 표입니다. 한 학생이 {HERO_TICKET_MAX}장까지 모을 수 있습니다.</p>
          </div>
        </div>
        {countField('미션 하나를 승인할 때 주는 전투권', '0장이면 미션 상금만 줘요. 기본 2장.', 'heroMissionTickets', heroMissionTickets(klass), 5)}
        {countField('하루에 쓸 수 있는 전투권', '0장이면 전투권을 쓸 수 없어요. 기본 5장.', 'heroTicketLimit', heroTicketLimit(klass), HERO_TICKET_MAX)}
      </section>

      <SummonPanel klass={klass} now={now} flash={flash} />

      <TeamPanel klass={klass} now={now} save={save} saving={busy} flash={flash} />

      <section className={card + ' space-y-3'}>
        <div className="flex items-start gap-3">
          <Icon name="list" size={30} />
          <div>
            <h2 className="text-xl font-bold">오늘의 의뢰</h2>
            <p className="text-sm text-gray-500 mt-1">날마다 반 전체에 같은 의뢰 3개가 나옵니다. 하나를 끝낼 때마다 전투권 1장을 받습니다.</p>
          </div>
        </div>
        {countField('의뢰 2개를 끝내면 더 주는 돈', '하루에 한 번 줘요. 0이면 전투권만 줘요. 기본 3.', 'questBonus', questBonus(klass), 50, klass.currency || '')}
      </section>

      <DecoContestPanel klass={klass} now={now} save={save} saving={busy} flash={flash} scene={scene} setScene={setScene} />

      <ClassSpacePanel klass={klass} save={save} saving={busy} flash={flash} scene={scene} setScene={setScene} />

      <section className={card + ' space-y-3'}>
        <div className="flex items-start gap-3">
          <Icon name="coins" size={30} />
          <div>
            <h2 className="text-xl font-bold">보물찾기와 정원</h2>
            <p className="text-sm text-gray-500 mt-1">날마다 친구 세 명의 방에 보물이 숨고, 정원 텃밭에서는 씨앗을 길러 수확합니다.</p>
          </div>
        </div>
        {countField('보물 하나를 찾으면 주는 돈', '0이면 돈은 없고, 그날 보물을 다 찾았을 때 전투권 1장만 줘요. 기본 2.', 'treasureReward', treasureReward(klass), 20, klass.currency || '')}
        <label className="flex items-center gap-3 rounded-xl bg-gray-50 px-3 py-2">
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-gray-600">수확물 팔기</span>
            <span className="block text-xs text-gray-400">끄면 수확물을 돈으로 팔 수 없고 물약으로만 바꿔요. 별꽃은 그대로 화분으로 받아요.</span>
          </span>
          <input
            type="checkbox"
            checked={harvestSellOn(klass)}
            disabled={busy}
            onChange={(e) => save({ harvestSell: e.target.checked }, e.target.checked ? '수확물 팔기를 켰습니다.' : '수확물 팔기를 껐습니다.')}
            className="h-4 w-4"
          />
        </label>
      </section>

      {msg && <div role="status" className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-2xl bg-indigo-600 px-4 py-3 text-sm font-bold text-white shadow-xl">{msg}</div>}
    </div>
  );
}
