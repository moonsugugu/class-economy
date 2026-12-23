import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 잠깐 떴다 사라지는 안내.
 * 새 안내가 뜨면 앞 안내의 타이머를 지워서, 뒤 안내가 앞 타이머 때문에 일찍 사라지지 않게 한다.
 * 돌려주는 값: [지금 안내, 잠깐 띄우기, 사라지지 않게 그대로 두기]
 */
export function useFlash(ms = 3000, empty = null) {
  const [msg, setMsg] = useState(empty);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const keep = useCallback((value) => {
    clearTimeout(timer.current);
    setMsg(value);
  }, []);
  const show = useCallback((value) => {
    keep(value);
    timer.current = setTimeout(() => setMsg(empty), ms);
  }, [keep, ms, empty]);
  return [msg, show, keep];
}
