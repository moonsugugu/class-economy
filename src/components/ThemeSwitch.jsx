import { useState } from 'react';
import { THEMES, currentTheme, setTheme } from '../lib/theme.js';
import Icon from './Icon.jsx';

// 오른쪽 위의 작은 단추. 누르면 테마 다섯 가지가 펼쳐진다.
export default function ThemeSwitch({ className = '' }) {
  const [open, setOpen] = useState(false);
  const [theme, setCurrent] = useState(currentTheme);
  const pick = (id) => { setTheme(id); setCurrent(id); setOpen(false); };
  return (
    <div className={`theme-switch ${className}`}>
      <button type="button" className="theme-switch-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label="화면 테마 바꾸기" title="화면 테마 바꾸기">
        <Icon name="palette" size={18} />
      </button>
      {open && (
        <>
          <div className="theme-switch-shade" onClick={() => setOpen(false)} />
          <div className="theme-switch-menu" role="menu" aria-label="화면 테마">
            {THEMES.map(([id, name, bg, dot]) => (
              <button key={id} type="button" role="menuitemradio" aria-checked={theme === id} onClick={() => pick(id)}>
                <i style={{ background: bg }}><b style={{ background: dot }} /></i>
                {name}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
