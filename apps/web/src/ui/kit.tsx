// Small GM2 building blocks on top of the compiled Material Components CSS.

import type {ComponentChildren, JSX} from 'preact';
import type {OnStatus} from '@tq/protocol';
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import {grabFocus, releaseFocus} from '../lib/platform';

// ---------- icons (one inline set, only the icons used) ----------

const PATHS: Record<string, string> = {
  back: 'M19 12H5M12 19l-7-7 7-7',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0',
  'bell-on':
    'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9zM13.7 21a2 2 0 0 1-3.4 0',
  up: 'M18 15l-6-6-6 6',
  down: 'M6 9l6 6 6-6',
  close: 'M18 6L6 18M6 6l12 12',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM21 21l-4.35-4.35',
  plus: 'M12 5v14M5 12h14',
  'person-remove':
    'M15 19c0-3.3-2.7-6-6-6s-6 2.7-6 6M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M16 11h6',
  more: 'M12 5h.01M12 12h.01M12 19h.01',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  collapse: 'M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7',
  minimize: 'M5 12h14',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  grip: 'M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01',
  check: 'M20 6L9 17l-5-5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9.2a2.6 2.6 0 0 1 5 .8c0 1.7-2.5 2.2-2.5 3.6M12 17.2v.1',
  whisper: 'M4 5h16v10H10l-4 4v-4H4z',
  invite:
    'M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 3-5.5 7-5.5 1.6 0 3 .3 4.2.9M19 13v7M15.5 16.5h7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  swap: 'M7 4l-4 4 4 4M3 8h14M17 20l4-4-4-4M21 16H7',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
};

export function Icon({
  name,
  small,
  title,
  class: className,
}: {
  name: keyof typeof PATHS | string;
  small?: boolean;
  title?: string;
  class?: string;
}) {
  return (
    <svg
      class={`icon${small ? ' icon-small' : ''}${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
    >
      {title && <title>{title}</title>}
      <path
        d={PATHS[name] ?? ''}
        fill={name === 'bell-on' ? 'currentColor' : 'none'}
      />
    </svg>
  );
}

export function IconButton(props: {
  icon: string;
  label: string;
  onClick?: () => void;
  small?: boolean;
  on?: boolean;
  disabled?: boolean;
  href?: string;
}) {
  const className = `round-icon-button${props.small ? ' round-icon-button-small' : ''}${props.on ? ' on' : ''}`;
  if (props.href)
    return (
      <a
        class={className}
        href={props.href}
        aria-label={props.label}
        title={props.label}
      >
        <Icon name={props.icon} small={props.small} />
      </a>
    );
  return (
    <button
      type="button"
      class={className}
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.on === undefined ? undefined : props.on}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      <Icon name={props.icon} small={props.small} />
    </button>
  );
}

// ---------- buttons ----------

type ButtonKind = 'contained' | 'outlined' | 'text';
export function Button(props: {
  kind?: ButtonKind;
  children: ComponentChildren;
  onClick?: (e: MouseEvent) => void;
  type?: 'button' | 'submit';
  disabled?: boolean;
  you?: boolean;
  danger?: boolean;
  full?: boolean;
  icon?: string;
  href?: string;
  class?: string;
  title?: string;
}) {
  const kind = props.kind ?? 'contained';
  const className = [
    'mdc-button',
    kind === 'contained'
      ? 'mdc-button--unelevated'
      : kind === 'outlined'
        ? 'mdc-button--outlined'
        : '',
    props.you ? 'mdc-button--you' : '',
    props.danger ? 'mdc-button--danger' : '',
    props.full ? 'full' : '',
    props.class ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const inner = (
    <>
      <span class="mdc-button__ripple" />
      {props.icon && (
        <span class="mdc-button__icon">
          <Icon name={props.icon} small />
        </span>
      )}
      <span class="mdc-button__label">{props.children}</span>
    </>
  );
  if (props.href)
    return (
      <a class={className} href={props.href} title={props.title}>
        {inner}
      </a>
    );
  return (
    <button
      type={props.type ?? 'button'}
      class={className}
      disabled={props.disabled}
      onClick={props.onClick}
      title={props.title}
    >
      {inner}
    </button>
  );
}

// ---------- outlined text field ----------

let fieldIds = 0;
export function TextField(props: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  type?: string;
  help?: string;
  error?: string | null;
  maxLength?: number;
  autoFocus?: boolean;
  inputMode?: JSX.HTMLAttributes['inputMode'];
  class?: string;
  min?: number;
  max?: number;
  placeholder?: string;
  /** In the overlay, take focus from the game while this field is open (O10). */
  grabsFocus?: boolean;
}) {
  const [id] = useState(() => `tf${++fieldIds}`);
  const [focused, setFocused] = useState(false);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [notch, setNotch] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    // The notch in the outline fits the floated label (already drawn at 12 px) plus padding. Measure
    // again once the bundled Roboto has loaded, since it's wider than the fallback font.
    let live = true;
    const measure = () => {
      if (live && labelRef.current)
        setNotch(labelRef.current.getBoundingClientRect().width + 8);
    };
    measure();
    void document.fonts?.ready.then(measure);
    return () => {
      live = false;
    };
  }, [props.label]);
  useEffect(() => {
    if (props.autoFocus) {
      if (props.grabsFocus)
        void grabFocus().then(() => inputRef.current?.focus());
      else inputRef.current?.focus();
    }
  }, []);
  const className = [
    'mdc-text-field',
    'mdc-text-field--outlined',
    'mdc-text-field--label-floating',
    focused ? 'mdc-text-field--focused' : '',
    props.error ? 'mdc-text-field--invalid' : '',
    props.class ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div class="field">
      <label class={className}>
        <span class="mdc-notched-outline mdc-notched-outline--notched">
          <span class="mdc-notched-outline__leading" />
          <span
            class="mdc-notched-outline__notch"
            style={{width: `${notch}px`}}
          >
            <span
              ref={labelRef}
              class="mdc-floating-label mdc-floating-label--float-above"
              id={`${id}-l`}
            >
              {props.label}
            </span>
          </span>
          <span class="mdc-notched-outline__trailing" />
        </span>
        <input
          ref={inputRef}
          class="mdc-text-field__input"
          aria-labelledby={`${id}-l`}
          aria-describedby={props.help || props.error ? `${id}-h` : undefined}
          aria-invalid={props.error ? 'true' : undefined}
          type={props.type ?? 'text'}
          value={props.value}
          maxLength={props.maxLength}
          inputMode={props.inputMode}
          min={props.min}
          max={props.max}
          placeholder={props.placeholder}
          onInput={e => props.onInput((e.target as HTMLInputElement).value)}
          onFocus={() => {
            setFocused(true);
            if (props.grabsFocus) void grabFocus();
          }}
          onBlur={() => setFocused(false)}
        />
      </label>
      {props.error ? (
        <span id={`${id}-h`} class="field-error">
          {props.error}
        </span>
      ) : props.help ? (
        <span id={`${id}-h`} class="field-help">
          {props.help}
        </span>
      ) : null}
    </div>
  );
}

// ---------- dialog ----------

export function Dialog(props: {
  title: string;
  children: ComponentChildren;
  actions: ComponentChildren;
  onClose: () => void;
  onSubmit?: () => void;
  releaseOnClose?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (props.releaseOnClose) void releaseFocus();
    };
  }, []);
  return (
    <div
      class="dialog-scrim"
      onClick={e => {
        if (e.target === e.currentTarget) props.onClose();
      }}
    >
      <form
        class="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={props.title}
        onSubmit={e => {
          e.preventDefault();
          props.onSubmit?.();
        }}
      >
        <h2 class="dialog-title">{props.title}</h2>
        <div class="dialog-body">{props.children}</div>
        <div class="dialog-actions">{props.actions}</div>
      </form>
    </div>
  );
}

// ---------- time ----------

/** Re-renders every second while mounted. Only mounted while a called player is on screen. */
export function useTick(active = true, ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = window.setInterval(() => set(x => x + 1), ms);
    return () => window.clearInterval(t);
  }, [active, ms]);
}

const mmss = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "47 min", "1 h 34 min" */
export function duration(ms: number) {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function clockTime(at: number) {
  return new Date(at).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Countdown for a called player. Turns red when time runs out. */
export function Countdown({
  until,
  now,
  class: className,
}: {
  until: number;
  now: () => number;
  class?: string;
}) {
  useTick(true);
  const left = until - now();
  return (
    <span
      class={`${className ?? 'mono'}${left <= 0 ? ' late' : ''}`}
      aria-live="off"
    >
      {left > 0 ? mmss(left) : 'Late'}
    </span>
  );
}

import {appUsers, discordUsers, overlayUsers} from '../lib/store';
/**
 * For the leader: can this player see alerts right now? overlay (green), app open (blue),
 * offline (grey: whisper them), or added by hand (not on the app).
 */
/** The same dot from a status the server worked out (what players see about each other). */
export function StatusDot({
  on,
  hand,
  dot,
}: {
  on?: OnStatus;
  hand?: boolean;
  dot?: boolean;
}) {
  if (hand) return <OverlayDot userId={null} hand dot={dot} />;
  if (!on) return null;
  const [className, title, word] =
    on === 'overlay'
      ? ['', 'Has the overlay open', 'overlay']
      : on === 'app'
        ? [
            'overlay-dot-app',
            'Has the site open, so they get alerts, but not the overlay',
            'app',
          ]
        : on === 'discord'
          ? [
              'overlay-dot-discord',
              "On Discord: the bot DMs them when they're called",
              'discord',
            ]
          : [
              'overlay-dot-off',
              "Nothing open right now: they won't see alerts",
              'offline',
            ];
  return dot ? (
    <span
      class={`overlay-dot overlay-dot-marker ${className}`}
      title={title}
      role="img"
      aria-label={word}
    />
  ) : (
    <span class={`overlay-dot ${className}`} title={title}>
      {word}
    </span>
  );
}

function OverlayDot({
  userId,
  hand,
  short,
  dot,
}: {
  userId: string | null;
  hand?: boolean;
  short?: boolean;
  dot?: boolean;
}) {
  // dot: just a coloured dot (the waiting line), with the same words for hover and screen readers.
  const badge = (className: string, title: string, word: string) =>
    dot ? (
      <span
        class={`overlay-dot overlay-dot-marker ${className}`}
        title={title}
        role="img"
        aria-label={word}
      />
    ) : (
      <span class={`overlay-dot ${className}`} title={title}>
        {word}
      </span>
    );
  if (!userId)
    return hand
      ? badge(
          'overlay-dot-hand',
          'Added by hand: not on the app, so no alerts. Whisper them in game.',
          short || dot ? 'no app' : 'not on app',
        )
      : null;
  if (overlayUsers.value.has(userId))
    return badge('', 'Has the overlay open', 'overlay');
  if (appUsers.value.has(userId))
    return badge(
      'overlay-dot-app',
      'Has the site open, so they get alerts, but not the overlay',
      'app',
    );
  if (discordUsers.value.has(userId))
    return badge(
      'overlay-dot-discord',
      "On Discord: the bot DMs them when they're called",
      'discord',
    );
  return badge(
    'overlay-dot-off',
    "Nothing open right now: they won't see alerts. Whisper them in game.",
    'offline',
  );
}

import {lang, setLang} from '../lib/i18n';
/** English / Tiếng Việt switch. Its own labels are never translated. */
export function LangToggle({class: className}: {class?: string}) {
  const isVietnamese = lang.value === 'vi';
  return (
    <button
      type="button"
      data-notranslate
      class={`language-toggle${className ? ` ${className}` : ''}`}
      title={isVietnamese ? 'Ngôn ngữ / Language' : 'Language / Ngôn ngữ'}
      onClick={() => setLang(isVietnamese ? 'en' : 'vi')}
    >
      {isVietnamese ? 'English' : 'Tiếng Việt'}
    </button>
  );
}

import {
  accounts,
  addAnotherAccount,
  chooseAccount,
  me as meSig,
} from '../lib/store';
/** "Which character?": for players with more than one account on this browser. */
export function AccountPicker({overlay}: {overlay?: boolean}) {
  const currentUserId = meSig.value?.userId;
  return (
    <div
      class={
        overlay ? 'account-picker account-picker-ov' : 'account-picker card'
      }
    >
      <h2 class="account-picker-title">Which character?</h2>
      <p class="small muted">
        You have more than one character on this browser.
      </p>
      <div class="account-picker-list">
        {accounts.value.map(account => (
          <button
            type="button"
            class={`account-picker-row${account.userId === currentUserId ? ' account-picker-row-on' : ''}`}
            onClick={() => void chooseAccount(account.userId)}
          >
            <span class="avatar">{(account.ign ?? '?')[0]}</span>
            <span class="grow">
              <b>{account.ign ?? 'New character'}</b>
              {account.guild ? (
                <span class="muted">{` · ${account.guild}`}</span>
              ) : null}
            </span>
            {account.userId === currentUserId && (
              <span class="small muted">signed in</span>
            )}
          </button>
        ))}
      </div>
      <button
        type="button"
        class="account-picker-add"
        onClick={addAnotherAccount}
      >
        Use a different key
      </button>
    </div>
  );
}

/** Shown when an IGN is already on another account: the same person on a new device or a second invite can take it over. */
export function ClaimIgn({
  ign,
  busy,
  onClaim,
}: {
  ign: string;
  busy: boolean;
  onClaim: () => void;
}) {
  return (
    <div class="claim-ign" role="alert">
      <span>{`Is ${ign} you, on another device or an earlier invite?`}</span>
      <button
        class="button button-accent"
        type="button"
        disabled={busy}
        onClick={onClaim}
      >{`Yes, that’s me: use ${ign}`}</button>
      <span class="small muted">Your old account gives up the name.</span>
    </div>
  );
}
