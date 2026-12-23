import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { collection, doc, onSnapshot, runTransaction } from 'firebase/firestore';
import { db } from '../firebase';
import { fmt, periodKeys } from '../lib/util';
import { heroBattlePower, heroDateKey, heroDisplayName, normalizeHero } from '../lib/hero';
import { bossRaidFor } from '../lib/bossRaid';
import { addHeroTickets } from '../lib/heroPlus';
import { bumpQuest } from '../lib/quests';
import { bumpRecord } from '../lib/records';
import { DAY_CHANGED, cashOf, isActiveStudent, roundCash, studentData } from '../lib/studentState';
import {
  TEAM_RAID_TICKETS, attackRaid, attackedToday, currentTeamRaid, newTeamRaid,
  teamMembers, teamOf, teamRaidPrize, teamRaidRanking, teamRaidRewards, teamsOf,
} from '../lib/teamRaid';
import { useFlash } from '../lib/useFlash';
import BossRaidVisual from './BossRaidVisual.jsx';
import Icon from './Icon.jsx';
import VictoryFireworks from './VictoryFireworks.jsx';

/* ===== 모둠 보스·소환 보스가 함께 쓰는 부분 ===== */

export const raidPower = (rpg) => {
  const hero = normalizeHero(rpg);
  return hero.character ? Math.max(1, heroBattlePower(hero)) : 0;
};

const rewardPatch = (data, reward) => ({
  ...(reward?.tickets > 0 ? { rpg: { ...(data.rpg || {}), tickets: addHeroTickets(data.rpg, reward.tickets) } } : {}),
  ...(reward?.cash > 0 ? { cash: roundCash(cashOf(data) + reward.cash) } : {}),
});

/**
 * 공격 한 번. 쓰러뜨리면 보상까지 이 거래 하나에서 모두 준다.
 * openRaid(저장된 보스 또는 null, 방금 읽은 내 문서) → 공격할 보스, finish(보스, 방금 읽은 학급) → { raid, rewards }.
 */
export async function runRaidAttack({ classId, studentId, raidRef, today, openRaid, finish, dayField }) {
  const studentRef = (id) => doc(db, 'classes', classId, 'students', id);
  let result = null;
  await runTransaction(db, async (tx) => {
    const [raidSnap, studentSnap] = await Promise.all([tx.get(raidRef), tx.get(studentRef(studentId))]);
    const me = studentData(studentSnap);
    if (!isActiveStudent(me)) throw new Error('현재 참여할 수 없는 학생 계정이에요.');
    const power = raidPower(me.rpg);
    if (!power) throw new Error('먼저 용사키우기에서 캐릭터를 구매해 주세요.');
    // 공격 기록은 보스 문서마다 따로라, 주중에 모둠을 옮긴 학생이 같은 날 두 모둠의 보스를 치지 못하게 학생 문서에도 날짜를 둔다.
    if (dayField && me[dayField] === today) throw new Error('오늘은 이미 공격했어요. 내일 다시 도전해요.');
    const hit = attackRaid({ raid: openRaid(raidSnap.exists() ? raidSnap.data() : null, me), studentId, power, today });
    if (typeof hit === 'string') throw new Error(hit);

    let { raid } = hit;
    let rewards = [];
    if (hit.defeated) {
      const classSnap = await tx.get(doc(db, 'classes', classId));
      ({ raid, rewards } = finish(raid, classSnap.data() || {}));
    }
    const mine = rewards.find((reward) => reward.studentId === studentId) || null;
    const others = rewards.filter((reward) => reward.studentId !== studentId);
    const otherSnaps = await Promise.all(others.map((reward) => tx.get(studentRef(reward.studentId))));

    tx.set(raidRef, raid);
    tx.update(studentRef(studentId), {
      daily: bumpQuest(me, 'boss', today),
      records: bumpRecord(me, 'raidHits'),
      ...(dayField ? { [dayField]: today } : {}),
      ...rewardPatch(me, mine),
    });
    others.forEach((reward, index) => {
      if (!otherSnaps[index].exists()) return;
      const patch = rewardPatch(otherSnaps[index].data() || {}, reward);
      if (Object.keys(patch).length) tx.update(studentRef(reward.studentId), patch);
    });
    result = { damage: hit.damage, defeated: hit.defeated, hp: raid.hp, reward: mine };
  });
  return result;
}

/** 공격 단추 하나의 상태: 두 번 눌림 막기, 안내, 폭죽. */
export function useRaidAttack(today, currency) {
  const [busy, setBusy] = useState(false);
  const [msg, showMsg] = useFlash(4000);
  const [fireworks, setFireworks] = useState(false);
  const lock = useRef(false);
  const attack = async (options) => {
    if (lock.current) return;
    // 화면을 켜 둔 채 날짜가 바뀌었으면 안내만 띄운다. 그러면 오늘 날짜로 다시 그려진다.
    if (heroDateKey() !== today) { showMsg({ type: 'err', text: DAY_CHANGED }); return; }
    lock.current = true;
    setBusy(true);
    try {
      const result = await runRaidAttack({ ...options, today });
      if (result.defeated) {
        setFireworks(true);
        setTimeout(() => setFireworks(false), 3200);
        const reward = raidRewardText(result.reward, currency);
        showMsg({ type: 'ok', text: `보스를 쓰러뜨렸어요!${reward ? ` 받은 보상: ${reward}` : ''}` });
      } else {
        showMsg({ type: 'ok', text: `${fmt(result.damage)} 데미지를 입혔어요! 보스 HP ${fmt(result.hp)} 남음` });
      }
    } catch (error) {
      showMsg({ type: 'err', text: error.message });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return { busy, msg, fireworks, attack };
}

/** "전투권 2장 · 상금 5미소" — 받은 것이 없으면 빈 글. */
export const raidRewardText = (reward, currency) => [
  reward?.tickets > 0 && `전투권 ${reward.tickets}장`,
  reward?.cash > 0 && `상금 ${fmt(reward.cash)}${currency}`,
].filter(Boolean).join(' · ');

export function RaidNotice({ msg, fireworks }) {
  return (
    <>
      <VictoryFireworks active={fireworks} />
      {msg && <div role="status" className={`rounded-2xl px-4 py-3 ${msg.type === 'ok' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-600'}`}>{msg.text}</div>}
    </>
  );
}

export const RaidEmpty = ({ children }) => (
  <div className="rounded-3xl bg-white p-8 text-center text-sm text-gray-500 shadow">{children}</div>
);

/** 보스 카드(그림·HP 막대·공격 단추). 반 보스 화면과 같은 모양. */
export function RaidBossCard({ kicker, look, title, desc, raid, chips, student, today, busy, onAttack, note }) {
  const hero = normalizeHero(student.rpg);
  const hp = Math.max(0, Number(raid.hp) || 0);
  const defeated = Boolean(raid.defeatedAt) || hp <= 0;
  const attacked = attackedToday(raid, student.id, today);
  return (
    <section className="boss-raid-panel rounded-[2rem] p-4 shadow-xl sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="boss-raid-kicker">{kicker}</span>
        {defeated
          ? <span className="boss-raid-status boss-raid-status-done">토벌 완료</span>
          : <span className="boss-raid-status">확률 없음 · 확정 데미지</span>}
      </div>
      <div className="grid items-center gap-5 lg:grid-cols-[260px_minmax(0,1fr)_220px]">
        <div className="flex justify-center">
          <BossRaidVisual boss={look} size={230} defeated={defeated} />
        </div>
        <div className="min-w-0 text-white">
          <div className="text-sm text-white/70">{title}</div>
          <h3 className="mt-1 text-3xl font-bold tracking-tight">{look.name}</h3>
          <p className="mt-1 text-sm text-indigo-100">{desc}</p>
          <div className="mt-5 text-xs text-indigo-200">남은 HP</div>
          <div className="text-3xl font-bold tabular-nums">{fmt(hp)} <span className="text-base text-indigo-200">/ {fmt(raid.maxHp)}</span></div>
          <div className="boss-raid-hp-track mt-2"><div style={{ width: `${Math.max(0, Math.min(100, (hp / raid.maxHp) * 100))}%` }} /></div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs text-indigo-100">
            {chips.map((chip) => <span key={chip} className="rounded-full bg-white/10 px-3 py-1.5">{chip}</span>)}
          </div>
        </div>
        <div className="boss-raid-action-card rounded-3xl p-4 text-center">
          {hero.character ? (
            <>
              <div className="text-xs text-indigo-200">{heroDisplayName(hero)}</div>
              <div className="mt-1 text-4xl font-bold tabular-nums text-white">{fmt(raidPower(student.rpg))}</div>
              <div className="text-xs text-indigo-200">이번 공격 확정 데미지</div>
              <button
                onClick={onAttack}
                disabled={busy || defeated || attacked}
                className="mt-4 w-full rounded-2xl bg-cyan-700 px-4 py-3 font-bold text-white shadow-lg transition disabled:cursor-not-allowed disabled:bg-slate-500 disabled:bg-none disabled:opacity-55"
              >
                {busy ? '공격 처리 중...' : defeated ? '토벌 완료' : attacked ? '오늘 공격 완료' : '공격하기'}
              </button>
            </>
          ) : (
            <>
              <Icon name="sword" size={30} className="mx-auto" />
              <div className="mt-2 font-bold text-white">용사가 필요해요</div>
              <Link to="/student/hero/shop" className="mt-3 inline-block text-xs text-cyan-200 underline">용사 상점으로 가기</Link>
            </>
          )}
          <div className="mt-3 text-[11px] leading-relaxed text-indigo-200">{note}</div>
        </div>
      </div>
    </section>
  );
}

/** 이름·막대·값 한 줄. */
export function RaidRow({ rank, name, me, percent, value, side }) {
  return (
    <div className={`boss-raid-participant flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${me ? 'boss-raid-participant-me' : ''}`}>
      <div className={`boss-raid-rank boss-raid-rank-${Math.min(rank, 4)}`}>{rank}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-bold text-gray-700">{name}</div>
        <div className="mt-1 h-2 overflow-hidden rounded-full bg-gray-100"><div className="h-full rounded-full bg-violet-500" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} /></div>
      </div>
      <div className="shrink-0 text-right">
        <div className="font-bold tabular-nums text-violet-600">{value}</div>
        {side && <div className="text-xs text-gray-500">{side}</div>}
      </div>
    </div>
  );
}

/* ===== 모둠 보스 ===== */

export default function TeamRaidPanel({ klass, student }) {
  const team = teamOf(klass, student);
  return team
    ? <TeamRaid key={team.id} klass={klass} student={student} team={team} />
    : <RaidEmpty>아직 모둠이 없어요. 선생님이 모둠을 나누면 열려요.</RaidEmpty>;
}

function TeamRaid({ klass, student, team }) {
  const [students, setStudents] = useState(null);
  const [raids, setRaids] = useState(null);
  const today = heroDateKey();
  const weekKey = periodKeys().w;
  const { busy, msg, fireworks, attack } = useRaidAttack(today, klass.currency);

  useEffect(() => onSnapshot(collection(db, 'classes', klass.id, 'students'), (snap) => {
    setStudents(snap.docs.map((item) => ({ ...item.data(), id: item.id })).filter(isActiveStudent));
  }), [klass.id]);
  useEffect(() => onSnapshot(collection(db, 'classes', klass.id, 'teamRaids'), (snap) => {
    setRaids(Object.fromEntries(snap.docs.map((item) => [item.id, item.data()])));
  }), [klass.id]);

  const members = useMemo(() => teamMembers(students, team.id), [students, team.id]);
  const powers = useMemo(() => members.map((member) => raidPower(member.rpg)).filter((power) => power > 0), [members]);

  if (!students || !raids) return <RaidEmpty>모둠 보스를 불러오고 있어요.</RaidEmpty>;

  // 이번 주 첫 공격 전에는 문서가 없다. 그때 만들어질 보스를 미리 보여 준다.
  const raid = currentTeamRaid(raids[team.id], weekKey) || newTeamRaid(powers, weekKey);
  const teams = teamsOf(klass);
  const ranking = teamRaidRanking(teams, raids, weekKey);
  // 보스 모습은 주와 모둠으로 정해 한 주 동안 그대로다.
  const look = {
    ...bossRaidFor(1 + ((Number(weekKey.slice(-2)) * 7 + teams.findIndex((item) => item.id === team.id) * 13) % 100)),
    level: 1,
  };
  const damageOf = (id) => Math.max(0, Number(raid?.damage?.[id]) || 0);
  const defeated = Boolean(raid?.defeatedAt);
  // 상금은 쓰러뜨릴 때의 금액(prize)으로 보여 준다. 나중에 선생님이 금액을 바꿔도 받은 돈은 그대로다.
  const myReward = defeated
    ? teamRaidRewards(raid, { teamRaidPrize: raid.prize }).find((reward) => reward.studentId === student.id)
    : null;
  const prize = teamRaidPrize(klass);

  const onAttack = () => attack({
    classId: klass.id,
    studentId: student.id,
    raidRef: doc(db, 'classes', klass.id, 'teamRaids', team.id),
    dayField: 'teamRaidDay',
    openRaid: (saved, me) => {
      if (me.teamId !== team.id) throw new Error('모둠이 바뀌었어요. 잠시 후 다시 눌러 주세요.');
      const target = currentTeamRaid(saved, weekKey) || newTeamRaid(powers, weekKey);
      if (!target) throw new Error('모둠에 용사가 아직 없어요.');
      return target;
    },
    finish: (beaten, classData) => ({
      raid: { ...beaten, prize: teamRaidPrize(classData) },
      rewards: teamRaidRewards(beaten, classData),
    }),
  });

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl">{team.name} 보스</h2>
        <p className="text-sm text-gray-400">모둠 친구들과 힘을 모아 한 주 동안 보스를 쓰러뜨려요. 월요일에 새 보스가 나와요.</p>
      </div>
      <RaidNotice msg={msg} fireworks={fireworks} />

      {defeated && (
        <div className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          이번 주 보스를 쓰러뜨렸어요. {myReward ? `받은 보상: ${raidRewardText(myReward, klass.currency)}` : '이번 주에 공격한 친구들이 보상을 받았어요.'}
          {myReward && ' (전투권은 10장까지 모을 수 있어요)'}
        </div>
      )}

      {raid ? (
        <RaidBossCard
          kicker={`모둠 보스 · ${weekKey.slice(0, 4)}년 ${Number(weekKey.slice(-2))}번째 주`}
          look={look}
          title={team.name}
          desc={defeated ? '모둠 친구들이 힘을 모아 보스를 쓰러뜨렸어요.' : '내 용사의 전투력이 그대로 데미지가 돼요.'}
          raid={raid}
          chips={[
            `내가 준 데미지 ${fmt(damageOf(student.id))}`,
            `쓰러뜨리면 전투권 ${TEAM_RAID_TICKETS}장${prize > 0 ? `, 상금 ${fmt(prize)}${klass.currency}` : ''}`,
          ]}
          student={student}
          today={today}
          busy={busy}
          onAttack={onAttack}
          note="하루에 한 번 공격해요 · 이번 주에 한 번이라도 공격한 모둠원이 보상을 받아요"
        />
      ) : <RaidEmpty>모둠에 용사가 아직 없어요. 용사가 생기면 보스가 나타나요.</RaidEmpty>}

      <section className="rounded-3xl bg-white p-5 shadow">
        <h3 className="mb-3 text-xl text-gray-700">우리 모둠</h3>
        <div className="space-y-2">
          {[...members].sort((a, b) => damageOf(b.id) - damageOf(a.id)).map((member, index) => (
            <RaidRow
              key={member.id}
              rank={index + 1}
              name={`${member.name || '학생'}${member.id === student.id ? ' (나)' : ''}`}
              me={member.id === student.id}
              percent={raid ? (damageOf(member.id) / raid.maxHp) * 100 : 0}
              value={fmt(damageOf(member.id))}
              side={attackedToday(raid, member.id, today) ? '오늘 공격함' : ''}
            />
          ))}
        </div>
      </section>

      <section className="rounded-3xl bg-white p-5 shadow">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h3 className="text-xl text-gray-700">모둠 순위</h3>
          <span className="text-xs text-gray-400">먼저 쓰러뜨린 모둠이 위예요. 아직이면 HP를 많이 깎은 순서예요.</span>
        </div>
        <div className="space-y-2">
          {ranking.map((entry, index) => (
            <RaidRow
              key={entry.team.id}
              rank={index + 1}
              name={`${entry.team.name}${entry.team.id === team.id ? ' (우리 모둠)' : ''}`}
              me={entry.team.id === team.id}
              percent={entry.cut}
              value={`${entry.cut}%`}
              side={entry.defeatedAt ? '쓰러뜨림' : entry.raid ? '도전 중' : '시작 전'}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
