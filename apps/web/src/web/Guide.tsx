// First-time guide: two short steps after sign-up, so a new player knows what party.quest
// does and finds the overlay.

import { signal } from '@preact/signals';
import { lang } from '../lib/i18n';
import { useState } from 'preact/hooks';
import { me } from '../lib/store';
import { Button, Icon } from '../ui/kit';
import { openOverlayWindow, overlaySupported } from '../lib/overlayWindow';

const key = (userId: string) => `tq.guide.${userId}`;

/** Whether this player should see the guide now. */
export const guideOpen = signal(false);

export function initGuide(userId: string) {
  try { guideOpen.value = localStorage.getItem(key(userId)) !== 'done'; } catch { guideOpen.value = false; }
}

export function finishGuide() {
  const m = me.value;
  if (m) try { localStorage.setItem(key(m.userId), 'done'); } catch { /* private mode */ }
  guideOpen.value = false;
}

export function showGuideAgain() {
  guideOpen.value = true;
}

export function Guide() {
  const [step, setStep] = useState(0);
  const ign = me.value?.profile?.ign ?? '';
  const vi = lang.value === 'vi';
  const steps = [
    {
      icon: 'check',
      title: vi ? `Chào ${ign}!` : `Welcome, ${ign}!`,
      body: (
        <>
          <p>{vi ? 'party.quest trong ba bước:' : 'party.quest in three steps:'}</p>
          {vi ? (
            <ol class="guide__list">
              <li>Mở <b>overlay</b> và đặt nó lên trên game.</li>
              <li>Bấm <b>Share my EXP</b> và chọn cửa sổ game: bạn thấy EXP/giờ và thời gian tới cấp tiếp theo.</li>
              <li>Tạo một <b>phòng</b> hoặc vào phòng có sẵn: cả nhóm thấy thanh EXP của nhau.</li>
            </ol>
          ) : (
            <ol class="guide__list">
              <li>Open the <b>overlay</b> and put it over the game.</li>
              <li>Tap <b>Share my EXP</b> and pick the game window: you see your EXP/hr and time to your next level.</li>
              <li>Start a <b>room</b> or walk into one: your party sees each other’s EXP bars.</li>
            </ol>
          )}
          <p class="small muted" style={{ marginTop: '8px' }}>{vi ? 'Màn hình của bạn chỉ được đọc trên máy của bạn; chỉ các con số được chia sẻ.' : 'Your screen is read on your own computer; only the numbers are shared.'}</p>
        </>
      ),
    },
    {
      icon: 'expand',
      title: vi ? 'Chơi với overlay' : 'Play from the overlay',
      body: (
        <>
          {vi
            ? <p>Overlay là một cửa sổ nhỏ luôn <b>nằm trên game</b>. Từ đó bạn theo dõi EXP, vào phòng và dán bảng xếp hạng của nhóm vào chat game.</p>
            : <p>The overlay is a small window that stays <b>on top of the game</b>. From it you track your EXP, join a room and paste your party’s ranking into game chat.</p>}
          {overlaySupported() ? (
            <div class="btn-row" style={{ marginTop: '16px' }}><Button icon="expand" onClick={() => void openOverlayWindow()}>Open the overlay</Button></div>
          ) : (
            vi
              ? <p class="small muted" style={{ marginTop: '8px' }}>Trên máy chơi game, hãy mở trang này bằng <b>Chrome hoặc Edge</b>.</p>
              : <p class="small muted" style={{ marginTop: '8px' }}>On your gaming PC, open this site in <b>Chrome or Edge</b>.</p>
          )}
          {vi
            ? <p class="small muted" style={{ marginTop: '12px' }}>Hãy chơi game ở chế độ <b>cửa sổ hoặc không viền</b>: không gì hiện được trên chế độ toàn màn hình độc quyền.</p>
            : <p class="small muted" style={{ marginTop: '12px' }}>Play the game in <b>windowed or borderless</b> mode: nothing can show on top of exclusive fullscreen.</p>}
        </>
      ),
    },
  ];
  const s = steps[step];
  const last = step === steps.length - 1;
  return (
    <div class="signin guide" role="dialog" aria-label="Getting started">
      <div class="card card__pad stack">
        <div class="row">
          <span class="small muted grow">Getting started · {step + 1} of {steps.length}</span>
          <Button kind="text" onClick={finishGuide}>Skip</Button>
        </div>
        <div class="guide__icon"><Icon name={s.icon} /></div>
        <h1 class="card__title">{s.title}</h1>
        <div class="guide__body">{s.body}</div>
        <div class="guide__dots" aria-hidden="true">{steps.map((_, i) => <span class={i === step ? 'on' : ''} />)}</div>
        <div class="row">
          {step > 0 && <Button kind="text" onClick={() => setStep(step - 1)}>Back</Button>}
          <span class="grow" />
          <Button onClick={() => (last ? finishGuide() : setStep(step + 1))}>{last ? (vi ? 'Bắt đầu' : 'Let’s go') : 'Next'}</Button>
        </div>
      </div>
    </div>
  );
}
