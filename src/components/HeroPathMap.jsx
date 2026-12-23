import Icon from './Icon.jsx';
import { PATHS } from '../lib/heroPath';

const PATH_ICON = { main: 'flag', treasure: 'coins', trap: 'help', rest: 'sofa' };

/** 지금 구간 10단계의 갈림길 지도. 아래에서 위로 올라가 맨 위 보스에 닿는다. */
export default function HeroPathMap({ nodes, pathId, pathNote, restNote, onPick, onRest, busy }) {
  const first = nodes[0].level;
  const last = nodes[nodes.length - 1].level;
  return (
    <section className="rounded-3xl bg-white p-4 shadow-md">
      <h3 className="text-gray-700">갈림길 지도 · {first}~{last}단계</h3>
      <p className="mt-1 text-xs text-gray-500">단계마다 갈 길을 골라요. 옆길은 우리 반 모두 같아요.</p>
      <ol reversed start={last} className="mt-3">
        {nodes.slice().reverse().map((node) => {
          const now = node.state === 'now';
          const done = node.state === 'done';
          const side = node.choices.filter((id) => id !== 'main');
          const roads = node.choices.filter((id) => id !== 'rest');
          return (
            <li key={node.level} aria-current={now ? 'step' : undefined} className="relative flex gap-3 py-1.5">
              <span
                aria-hidden="true"
                className={`absolute left-[15px] w-0.5 bg-gray-300 ${node.level === last ? 'top-5 bottom-0' : node.level === first ? 'top-0 h-5' : 'inset-y-0'}`}
              />
              <span
                className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold tabular-nums ${
                  now ? 'border-amber-600 bg-amber-600 text-white'
                    : done ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-gray-300 bg-white text-gray-600'
                }`}
              >
                {node.level}
              </span>
              {now ? (
                <div className="min-w-0 flex-1 rounded-2xl bg-amber-50 p-3">
                  <div className="text-sm font-bold text-amber-700">
                    지금 {node.level}단계{node.boss ? ' · 보스' : ' · 어디로 갈까요?'}
                  </div>
                  {node.boss ? (
                    <p className="mt-1 text-xs text-gray-600">보스 앞은 큰길 하나예요.</p>
                  ) : (
                    <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="길 고르기">
                      {roads.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onPick(id)}
                          disabled={busy}
                          aria-pressed={pathId === id}
                          className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-sm disabled:opacity-60 ${
                            pathId === id ? 'bg-indigo-600 font-bold text-white' : 'bg-indigo-50 text-indigo-600'
                          }`}
                        >
                          <Icon name={PATH_ICON[id]} size={18} />
                          {PATHS[id].name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="mt-2 break-keep text-xs text-gray-600" aria-live="polite">
                    {!node.boss && <div>{PATHS[pathId].desc}</div>}
                    <div className="font-bold">{pathNote}</div>
                  </div>
                  {node.choices.includes('rest') && (
                    <div className="mt-3 border-t border-amber-200 pt-3">
                      <button
                        type="button"
                        onClick={onRest}
                        disabled={busy || Boolean(restNote)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3 py-2 text-sm text-white hover:bg-amber-700 disabled:bg-gray-300"
                      >
                        <Icon name={PATH_ICON.rest} size={18} />
                        쉬어 가기
                      </button>
                      <p className="mt-1 break-keep text-xs text-gray-600">{restNote || `${PATHS.rest.name}: ${PATHS.rest.desc}`}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  {node.boss && (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-rose-600">
                      <Icon name="trophy" size={18} />보스
                    </span>
                  )}
                  {done && <span className="text-gray-500">{PATHS[node.taken]?.name || PATHS.main.name}로 지나왔어요</span>}
                  {node.state === 'ahead' && side.map((id) => (
                    <span key={id} className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2.5 py-1 text-gray-600">
                      <Icon name={PATH_ICON[id]} size={14} />{PATHS[id].name}
                    </span>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
