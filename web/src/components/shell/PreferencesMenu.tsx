// Preferences popover in the status capsule: Theme (System / Night / Daylight), Motion (System /
// Full / Reduced) and the Calm Field switch (docs/design 11.4). Everything goes through the theme
// hooks, which persist the choice and put the classes on <html>.
import { useEffect, useId, useRef, useState } from 'react';
import { THEME_KEY, useMotionPreference, useTheme, type MotionPref } from '../../lib/themeCore';
import { Icon } from '../icons';

type ThemeChoice = 'system' | 'night' | 'daylight';

const THEME_OPTIONS: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'night', label: 'Night' },
  { value: 'daylight', label: 'Daylight' },
];
const MOTION_OPTIONS: ReadonlyArray<{ value: MotionPref; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'full', label: 'Full' },
  { value: 'reduced', label: 'Reduced' },
];

function storedThemeChoice(fallback: ThemeChoice): ThemeChoice {
  try {
    return window.localStorage.getItem(THEME_KEY) === null ? 'system' : fallback;
  } catch {
    return fallback;
  }
}

function osPrefersDark(): boolean {
  try {
    return typeof window.matchMedia !== 'function'
      ? true
      : window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return true;
  }
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <div className="prefs__row">
      <span className="prefs__label" id={`${label}-label`}>
        {label}
      </span>
      <div className="prefs__seg" role="radiogroup" aria-labelledby={`${label}-label`}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            className="prefs__opt"
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PreferencesMenu() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const { theme, themeName, setTheme } = useTheme();
  const { motion, setMotion, calmField, setCalmField } = useMotionPreference();
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(() => storedThemeChoice(themeName));

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pickTheme = (choice: ThemeChoice) => {
    setThemeChoice(choice);
    if (choice === 'system') {
      setTheme(osPrefersDark() ? 'night' : 'daylight');
      // "System" means no saved choice: the next visit follows the OS again.
      try {
        window.localStorage.removeItem(THEME_KEY);
      } catch {
        /* storage blocked */
      }
    } else {
      setTheme(choice);
    }
  };
  // The panel mounts closed, so the choice is read from storage each time it opens.
  const shownTheme = open ? themeChoice : storedThemeChoice(themeName);

  return (
    <div
      ref={rootRef}
      className="prefs"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="capsule__btn"
        aria-label="Preferences"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title="Preferences"
        onClick={() => {
          if (!open) setThemeChoice(storedThemeChoice(themeName));
          setOpen((o) => !o);
        }}
      >
        <Icon name={theme === 'dark' ? 'moon' : 'sun'} />
      </button>
      {open && (
        <div
          id={panelId}
          className="prefs__panel shell-glass"
          role="group"
          aria-label="Preferences"
        >
          <Segmented
            label="Theme"
            value={shownTheme}
            options={THEME_OPTIONS}
            onChange={pickTheme}
          />
          <Segmented label="Motion" value={motion} options={MOTION_OPTIONS} onChange={setMotion} />
          <div className="prefs__row prefs__row--switch">
            <span className="prefs__label" id="calm-field-label">
              Calm Field
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={calmField}
              aria-labelledby="calm-field-label"
              className="prefs__switch"
              onClick={() => setCalmField(!calmField)}
            >
              <span className="prefs__thumb" aria-hidden="true" />
            </button>
            <p className="prefs__hint">Stills the background only.</p>
          </div>
        </div>
      )}
    </div>
  );
}
