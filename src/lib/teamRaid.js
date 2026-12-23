// 모둠 보스와 소환 보스 — 반 보스(bossRaid.js)와 따로 돈다.
// 설계: docs/2026-12-23-hero-room-new-features.md (D-2, D-4)
// 보스 문서 하나에 피해·공격 기록을 함께 둔다: { maxHp, hp, damage: {학생id: 피해}, attacked: {학생id: 날짜}, defeatedAt }
import { allocateBossRaidRewards } from './bossRaid.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const intOr = (value, fallback) => (Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback);

export const TEAM_RAID_HP_RATE = 3.5; // 모둠원 전투력 합 × 3.5
export const SUMMON_RAID_HP_RATE = 0.6; // 반 전체 전투력 합 × 0.6
export const TEAM_RAID_TICKETS = 2;
export const SUMMON_RAID_TICKETS = 1;
export const TEAM_COUNT_MAX = 10;

/* ===== 모둠 나누기 ===== */
/** 학생을 번호 순서대로 돌아가며 모둠에 넣는다. → { teams: [{id, name}], assign: {학생id: 모둠id} } */
export function autoTeams(studentIds, teamCount) {
  const count = clamp(intOr(teamCount, 0), 1, TEAM_COUNT_MAX);
  const teams = Array.from({ length: count }, (_, index) => ({ id: `t${index + 1}`, name: `${index + 1}모둠` }));
  const assign = {};
  (studentIds || []).forEach((id, index) => { assign[id] = teams[index % count].id; });
  return { teams, assign };
}

export const teamsOf = (klass) => (Array.isArray(klass?.teams) ? klass.teams.filter((team) => team && team.id) : []);
export const teamOf = (klass, student) => teamsOf(klass).find((team) => team.id === student?.teamId) || null;
export const teamMembers = (students, teamId) => (students || []).filter((student) => teamId && student.teamId === teamId);
/** 모둠 보스를 쓰러뜨렸을 때 공격한 모둠원이 한 사람씩 받는 돈(학급 설정, 기본 0). */
export const teamRaidPrize = (klass) => clamp(intOr(klass?.teamRaidPrize, 0), 0, 10000);

/* ===== 보스 만들기 ===== */
const sum = (powers) => (powers || []).reduce((total, power) => total + Math.max(0, Number(power) || 0), 0);
const fresh = (maxHp, extra) => ({ maxHp, hp: maxHp, damage: {}, attacked: {}, defeatedAt: null, ...extra });

/** 이번 주 모둠 보스. powers: 용사가 있는 모둠원들의 전투력. 용사가 한 명도 없으면 null. */
export function newTeamRaid(powers, weekKey) {
  const total = sum(powers);
  return total > 0 ? fresh(Math.max(1, Math.floor(total * TEAM_RAID_HP_RATE)), { weekKey }) : null;
}

/** 오늘의 소환 보스. powers: 용사가 있는 학생들의 전투력, reward: 선생님이 적은 상금(없으면 0). */
export function newSummonRaid(powers, reward, date) {
  const total = sum(powers);
  return total > 0
    ? fresh(Math.max(1, Math.floor(total * SUMMON_RAID_HP_RATE)), { date, reward: clamp(intOr(reward, 0), 0, 100000) })
    : null;
}

/** 저장된 모둠 보스가 이번 주 것이면 그대로, 지난 주 것이면 null(새로 만든다). */
export const currentTeamRaid = (raid, weekKey) => (raid && raid.weekKey === weekKey ? raid : null);
/** 저장된 소환 보스가 오늘 것이면 그대로, 아니면 null(자정이 지나면 사라진다). */
export const currentSummonRaid = (raid, today) => (raid && raid.date === today ? raid : null);

/* ===== 공격 ===== */
export const raidAttackers = (raid) => Object.keys(raid?.damage || {}).filter((id) => Number(raid.damage[id]) > 0);
export const attackedToday = (raid, studentId, today) => raid?.attacked?.[studentId] === today;
export const raidHpPercent = (raid) => (raid && raid.maxHp > 0 ? Math.round((Math.max(0, raid.hp) / raid.maxHp) * 100) : 0);

/**
 * 한 번 공격한다(하루 한 번, 피해는 전투력만큼). 실패하면 까닭(문자열),
 * 성공하면 { raid(쓸 값), damage, defeated }.
 */
export function attackRaid({ raid, studentId, power, today, now = Date.now() }) {
  if (!raid) return '지금은 보스가 없어요.';
  const hp = Math.max(0, Number(raid.hp) || 0);
  if (hp <= 0 || raid.defeatedAt) return '이미 쓰러뜨린 보스예요.';
  if (attackedToday(raid, studentId, today)) return '오늘은 이미 공격했어요. 내일 또 도전해요.';
  const damage = Math.min(Math.max(1, Math.floor(Number(power) || 0)), hp);
  const next = {
    ...raid,
    hp: hp - damage,
    damage: { ...(raid.damage || {}), [studentId]: (Number(raid.damage?.[studentId]) || 0) + damage },
    attacked: { ...(raid.attacked || {}), [studentId]: today },
    defeatedAt: hp - damage <= 0 ? now : null,
  };
  return { raid: next, damage, defeated: hp - damage <= 0 };
}

/* ===== 처치 보상 ===== */
/** 모둠 보스: 한 번이라도 공격한 모둠원이 전투권 2장(+상금)씩. → [{studentId, tickets, cash}] */
export const teamRaidRewards = (raid, klass) => raidAttackers(raid)
  .map((studentId) => ({ studentId, tickets: TEAM_RAID_TICKETS, cash: teamRaidPrize(klass) }));

/** 소환 보스: 상금이 있으면 피해 비율대로 돈만, 없으면 공격한 학생 모두 전투권 1장. */
export function summonRaidRewards(raid) {
  const attackers = raidAttackers(raid);
  const reward = Math.max(0, intOr(raid?.reward, 0));
  if (reward <= 0) return attackers.map((studentId) => ({ studentId, tickets: SUMMON_RAID_TICKETS, cash: 0 }));
  return allocateBossRaidRewards(attackers.map((studentId) => ({ studentId, damage: raid.damage[studentId] })), reward)
    .map((entry) => ({ studentId: entry.studentId, tickets: 0, cash: entry.reward }));
}

/* ===== 모둠 순위 ===== */
/** 먼저 쓰러뜨린 모둠이 위, 못 잡은 모둠은 많이 깎은 순. raids: {모둠id: 보스 문서}. */
export function teamRaidRanking(teams, raids, weekKey) {
  return (teams || []).map((team) => {
    const raid = currentTeamRaid(raids?.[team.id], weekKey);
    return { team, raid, defeatedAt: raid?.defeatedAt || 0, cut: raid ? 100 - raidHpPercent(raid) : 0 };
  }).sort((a, b) => (
    (a.defeatedAt ? 0 : 1) - (b.defeatedAt ? 0 : 1) || a.defeatedAt - b.defeatedAt || b.cut - a.cut
  ));
}
