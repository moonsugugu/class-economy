import { useEffect, useState } from 'react';
import { collection, doc, getDocs, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { fmt } from '../lib/util';
import { heroDateKey } from '../lib/hero';
import { bossRaidFor } from '../lib/bossRaid';
import { SUMMON_RAID_TICKETS, currentSummonRaid, raidAttackers, summonRaidRewards } from '../lib/teamRaid';
import { RaidBossCard, RaidEmpty, RaidNotice, RaidRow, raidRewardText, useRaidAttack } from './TeamRaidPanel.jsx';

/** 선생님이 부른 오늘 하루짜리 보스. */
export default function SummonRaidPanel({ klass, student }) {
  const today = heroDateKey();
  const [saved, setSaved] = useState(undefined);
  const [names, setNames] = useState({});
  const { busy, msg, fireworks, attack } = useRaidAttack(today, klass.currency);
  const raidRef = doc(db, 'classes', klass.id, 'summonRaids', today);

  useEffect(() => {
    setSaved(undefined);
    return onSnapshot(raidRef, (snap) => setSaved(snap.exists() ? snap.data() : null));
  }, [klass.id, today]);

  const raid = currentSummonRaid(saved, today);
  const summoned = Boolean(raid);
  // 보스 문서에는 학생 id 만 있다. 이름은 자주 바뀌지 않으니 보스가 있을 때 한 번만 읽는다.
  useEffect(() => {
    if (!summoned) return undefined;
    let alive = true;
    getDocs(collection(db, 'classes', klass.id, 'students'))
      .then((snap) => { if (alive) setNames(Object.fromEntries(snap.docs.map((item) => [item.id, item.data().name]))); })
      .catch(() => {}); // 이름을 못 읽어도 '친구'로 보여 주고 공격은 할 수 있다
    return () => { alive = false; };
  }, [klass.id, summoned]);

  if (saved === undefined) return <RaidEmpty>소환 보스를 불러오고 있어요.</RaidEmpty>;
  if (!raid) {
    return (
      <div className="space-y-4">
        <RaidNotice msg={msg} fireworks={fireworks} />
        <RaidEmpty>오늘은 소환된 보스가 없어요. 선생님이 부르면 나타나요.</RaidEmpty>
      </div>
    );
  }

  const prize = Math.max(0, Number(raid.reward) || 0);
  const defeated = Boolean(raid.defeatedAt);
  const rewards = defeated ? Object.fromEntries(summonRaidRewards(raid).map((reward) => [reward.studentId, reward])) : {};
  const attackers = raidAttackers(raid).sort((a, b) => raid.damage[b] - raid.damage[a]);
  const dealt = attackers.reduce((total, id) => total + raid.damage[id], 0);

  const onAttack = () => attack({
    classId: klass.id,
    studentId: student.id,
    raidRef,
    openRaid: (current) => currentSummonRaid(current, today),
    finish: (beaten) => ({ raid: beaten, rewards: summonRaidRewards(beaten) }),
  });

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-2xl">오늘의 소환 보스</h2>
        <p className="text-sm text-gray-400">선생님이 부른 보스예요. 자정이 지나면 사라져요.</p>
      </div>
      <RaidNotice msg={msg} fireworks={fireworks} />
      <RaidBossCard
        kicker={`소환 보스 · ${today}`}
        look={{ ...bossRaidFor(50, today), level: 1 }}
        title="오늘 하루만 나타나요"
        desc={prize > 0
          ? `쓰러뜨리면 상금을 피해만큼 나눠요. (상금 ${fmt(prize)}${klass.currency})`
          : `쓰러뜨리면 공격한 사람 모두 전투권 ${SUMMON_RAID_TICKETS}장을 받아요.`}
        raid={raid}
        chips={[`내가 준 데미지 ${fmt(raid.damage?.[student.id] || 0)}`, `공격한 친구 ${attackers.length}명`]}
        student={student}
        today={today}
        busy={busy}
        onAttack={onAttack}
        note="오늘 한 번만 공격해요 · 자정이 지나면 사라져요"
      />
      <section className="rounded-3xl bg-white p-5 shadow">
        <h3 className="mb-3 text-xl text-gray-700">공격한 친구</h3>
        {!attackers.length ? (
          <div className="rounded-2xl bg-violet-50 py-8 text-center text-sm text-violet-500">아직 공격한 친구가 없어요. 첫 번째로 공격해 보세요!</div>
        ) : (
          <div className="space-y-2">
            {attackers.map((id, index) => (
              <RaidRow
                key={id}
                rank={index + 1}
                name={`${names[id] || (id === student.id ? student.name : '친구')}${id === student.id ? ' (나)' : ''}`}
                me={id === student.id}
                percent={(raid.damage[id] / dealt) * 100}
                value={fmt(raid.damage[id])}
                side={raidRewardText(rewards[id], klass.currency)}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
