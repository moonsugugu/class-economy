import { ELEMENT_MAP } from '../lib/heroFight.js';

// 속성 색은 화면 테마와 상관없이 같아야 알아볼 수 있어서 고정 색 점으로 그린다. 글자는 주변 색을 따른다.
export const ELEMENT_COLORS = { fire: '#d9534f', water: '#3b82c4', grass: '#4b9b5a' };

/** 속성 표시: 색 점 + 이름(불·물·풀). element 가 없으면 아무것도 그리지 않는다. */
export default function ElementBadge({ element, className = '' }) {
  const info = ELEMENT_MAP[element];
  if (!info) return null;
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap text-xs ${className}`}>
      <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full" style={{ background: ELEMENT_COLORS[element] }} />
      {info.name}
    </span>
  );
}
