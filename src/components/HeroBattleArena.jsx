import HeroCardVisual from './HeroCardVisual.jsx';
import { fmt } from '../lib/util';
import { bossCriticalMultiplier } from '../lib/hero.js';
import MonsterVisual from './MonsterVisual.jsx';

const phaseText = {
  idle: '전투 준비 완료',
  charge: '용사의 힘이 모이고 있어요!',
  attack: '공격 발동!',
  win: '승리! 다음 단계로 전진!',
  lose: '아쉬워요! 다시 장비를 점검해 보세요.',
};

export default function HeroBattleArena({ hero, power = 0, monster, phase = 'idle', chance = 0, bossDamage = 0, battleFx = null }) {
  const heroAction = phase === 'attack' ? 'attack' : phase === 'charge' ? 'charge' : phase;
  const monsterMotion = phase === 'attack' ? 'battle-monster-attack' : phase === 'win' || phase === 'lose' ? 'battle-monster-hit' : '';
  const showActionFx = phase === 'attack' || phase === 'win' || phase === 'lose';
  // 보스에게 피해만 준 판은 단계가 넘어가지 않으니 "다음 단계로 전진"이라고 하지 않는다.
  const bossHit = phase === 'win' && monster.boss && battleFx && !battleFx.bossDefeated;
  const title = bossHit ? '보스에게 피해를 입혔어요!' : (phaseText[phase] || phaseText.idle);
  const notes = (phase === 'win' || phase === 'lose') && battleFx
    ? [
      battleFx.multiplier > 1 && `보상 ${battleFx.multiplier}배`,
      battleFx.paidBy === 'ticket' && '전투권 사용',
      battleFx.potion && '물약 사용',
      battleFx.pathText,
    ].filter(Boolean)
    : [];
  return (
    <section className="battle-arena hero-battle-card rounded-[2rem] border border-indigo-300/30 p-4 shadow-xl sm:p-6">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h3 className="text-lg font-bold text-white">{title}</h3>
        </div>
        <div className="rounded-2xl border border-white/15 bg-slate-950/35 px-3 py-2 text-right text-xs text-indigo-100">
          <div>승리 확률</div>
          <b className="text-lg text-cyan-200">{Math.round(chance * 100)}%</b>
        </div>
      </div>

      <div className="relative grid min-h-[270px] grid-cols-[1fr_auto_1fr] items-end gap-2 sm:gap-6">
        <div className={`relative flex flex-col items-center justify-end transition ${phase === 'win' ? 'battle-hero-win' : phase === 'lose' ? 'battle-hero-lose' : ''}`}>
          <div className="mb-1 rounded-full bg-indigo-400/20 px-3 py-1 text-xs font-medium text-white/80">내 용사</div>
          <HeroCardVisual hero={hero} size={172} animated action={heroAction} />
          <div className="mt-[-6px] rounded-full bg-indigo-500 px-3 py-1 text-xs font-bold text-white shadow-lg">용사 전투력 {fmt(power)}</div>
        </div>

        <div className="relative flex h-full items-center justify-center pb-8">
          <div className={`rounded-full border-2 border-white/80 bg-indigo-700 px-3 py-2 text-sm font-bold text-white shadow-lg ${phase === 'attack' ? ' rotate-6' : ''} transition`}>
            VS
          </div>
          {phase === 'charge' && <div key={phase} className="battle-charge-ring" />}
          {showActionFx && <div key={`${phase}-slash`} className="battle-slash" />}
          {showActionFx && [
            ['-48px', '-34px'], ['36px', '-42px'], ['-58px', '38px'], ['48px', '34px'],
          ].map(([x, y], index) => (
            <span
              key={`${phase}-spark-${index}`}
              className="battle-spark"
              style={{ '--spark-x': x, '--spark-y': y, animationDelay: `${index * 70}ms` }}
            />
          ))}
        </div>

        <div className="relative flex flex-col items-center justify-end">
          <div className="mb-1 rounded-full bg-rose-500/10 px-3 py-1 text-[11px] font-bold text-rose-600">다음 몬스터</div>
          <div className={['flex h-[172px] w-[172px] items-center justify-center rounded-[2rem] border border-rose-200/30 bg-slate-950/35 shadow-inner', monsterMotion].join(' ')}>
            <div className="battle-monster">
              <MonsterVisual monster={monster} size={132} />
            </div>
          </div>
          <div className="mt-[-6px] rounded-full bg-rose-500 px-3 py-1 text-xs font-bold text-white shadow-lg">{monster.name} · 전투력 {fmt(monster.power)}</div>
          {monster.boss && (
            <div className="mt-2 w-full max-w-[172px]">
              <div className="mb-1 flex justify-between text-[10px] font-bold text-fuchsia-200">
                <span>보스 HP</span>
                <span>{fmt(Math.max(0, monster.maxHp - bossDamage))} / {fmt(monster.maxHp)}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-fuchsia-100">
                <div
                  className="h-full rounded-full bg-fuchsia-500 transition-all"
                  style={{ width: Math.max(0, Math.min(100, ((monster.maxHp - bossDamage) / monster.maxHp) * 100)) + '%' }}
                />
              </div>
              {battleFx?.critical && <div className="mt-1 text-center text-[10px] font-bold text-amber-600 animate-pulse">CRITICAL ×{(battleFx.criticalMultiplier || bossCriticalMultiplier(hero)).toFixed(2).replace(/\.00$/, '')}</div>}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-center gap-2 text-xs text-indigo-100">
        <span className={`h-2 w-2 rounded-full ${phase === 'win' ? 'bg-emerald-600' : phase === 'lose' ? 'bg-rose-600' : phase === 'idle' ? 'bg-slate-300' : 'bg-amber-600 animate-pulse'}`} />
        {title}
      </div>
      {(phase === 'win' || phase === 'lose') && battleFx?.stanceText && (
        <div className="mt-1 text-center text-sm font-bold text-white">{battleFx.stanceText}</div>
      )}
      {notes.length > 0 && <div className="mt-1 text-center text-xs font-bold text-cyan-200">{notes.join(' · ')}</div>}
    </section>
  );
}
