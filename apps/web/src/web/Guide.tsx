// First-time guide: a few short steps after profile setup, so a new player knows how
// queues work, turns on alerts and finds the overlay before joining their first line.

import { signal } from '@preact/signals';
import { lang } from '../lib/i18n';
import { useState } from 'preact/hooks';
import { chime } from '../lib/platform';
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

const notifState = () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

export function Guide() {
  const [step, setStep] = useState(0);
  const [perm, setPerm] = useState(notifState());
  const ign = me.value?.profile?.ign ?? '';
  const vi = lang.value === 'vi';
  const steps = [
    {
      icon: 'check',
      title: `Welcome, ${ign}!`,
      body: (
        <>
          {vi ? (
            <>
              <p>Hàng chờ luyện cấp hoạt động như sau:</p>
              <ol class="guide__list">
                <li>Một <b>đội trưởng</b> giữ vị trí luyện và mở hàng chờ cho bản đồ và kênh đó.</li>
                <li>Bạn <b>vào hàng</b>. Bạn thấy thứ tự của mình, ví dụ <b>#3</b>, và nó tự cập nhật.</li>
                <li>Khi có chỗ trống, đội trưởng <b>gọi bạn</b>. Bạn nhận thông báo và có khoảng <b>3 phút</b> để đến.</li>
                <li>Bấm <b>Đang tới</b>, đổi sang kênh đó, và đội trưởng sẽ mời bạn trong game.</li>
              </ol>
              <p style={{ marginTop: '8px' }}>Bạn làm tất cả từ <b>overlay</b>, một cửa sổ nhỏ nằm trên game.</p>
            </>
          ) : (
            <>
              <p>Here’s how a training queue works:</p>
              <ol class="guide__list">
                <li>A <b>leader</b> holds a training spot and opens a queue for that map and channel.</li>
                <li>You <b>join the line</b>. You see your place, like <b>#3</b>, and it updates live.</li>
                <li>When a spot opens, the leader <b>calls you</b>. You get an alert and about <b>3 minutes</b> to get there.</li>
                <li>Tap <b>On my way</b>, change to that channel, and the leader invites you in game.</li>
              </ol>
              <p style={{ marginTop: '8px' }}>You do all of this from the <b>overlay</b>, a small window on top of the game.</p>
            </>
          )}
        </>
      ),
    },
    {
      icon: 'expand',
      title: 'Play from the overlay',
      body: (
        <>
          {vi
            ? <p>Overlay là một cửa sổ nhỏ luôn <b>nằm trên game</b>. Từ đó bạn có thể vào hàng chờ, xem thứ tự, được gọi và bấm <b>Đang tới</b> mà không rời game.</p>
            : <p>The overlay is a small window that stays <b>on top of the game</b>. From it you can join a queue, see your place, get called and tap <b>On my way</b>, without leaving the game.</p>}
          {overlaySupported() ? (
            <div class="btn-row" style={{ marginTop: '16px' }}><Button you icon="expand" onClick={() => void openOverlayWindow()}>Open the overlay</Button></div>
          ) : (
            vi
              ? <p class="small muted" style={{ marginTop: '8px' }}>Trên máy chơi game, hãy mở trang này bằng <b>Chrome hoặc Edge</b>. Sau đó dùng nút <b>Mở overlay</b> ở trên cùng.</p>
              : <p class="small muted" style={{ marginTop: '8px' }}>On your gaming PC, open this site in <b>Chrome or Edge</b>. Then use the <b>Open overlay</b> button at the top.</p>
          )}
          {vi
            ? <p class="small muted" style={{ marginTop: '12px' }}>Hãy chơi game ở chế độ <b>cửa sổ hoặc không viền</b>: không gì hiện được trên chế độ toàn màn hình độc quyền. Overlay không đọc hay can thiệp vào game.</p>
            : <p class="small muted" style={{ marginTop: '12px' }}>Play the game in <b>windowed or borderless</b> mode: nothing can show on top of exclusive fullscreen. The overlay never reads or touches the game.</p>}
        </>
      ),
    },
    {
      icon: 'bell',
      title: 'Turn on alerts',
      body: (
        <>
          <p>So you don’t miss your turn while you’re training somewhere else, the app plays a sound and shows a notification when you’re called or a spot needs filling.</p>
          <div class="btn-row" style={{ marginTop: '16px' }}>
            {perm === 'granted' ? (
              <Button kind="outlined" disabled>Notifications on ✓</Button>
            ) : perm === 'denied' ? (
              <p class="small muted">Notifications are blocked for this site. You can allow them from the lock icon in the address bar.</p>
            ) : perm === 'unsupported' ? (
              <p class="small muted">This browser doesn’t support notifications; you’ll still hear the sound.</p>
            ) : (
              <Button you onClick={() => void Notification.requestPermission().then(() => setPerm(notifState()))}>Allow notifications</Button>
            )}
            <Button kind="outlined" onClick={() => chime()}>Play test sound</Button>
          </div>
        </>
      ),
    },
    {
      icon: 'arrow',
      title: 'Join or subscribe',
      body: (
        <>
          {vi ? (
            <>
              <ul class="guide__list">
                <li><b>Vào</b> hàng chờ từ overlay. Mỗi lúc bạn chỉ ở một hàng chờ.</li>
                <li><b>Chuông</b> cạnh mỗi hàng chờ giúp bạn theo dõi mà không cần vào: bạn nhận thông báo khi đội trưởng cần người lấp chỗ, và ai nhận trước sẽ được chỗ.</li>
                <li>Bạn tự giữ vị trí? <b>Hàng chờ mới</b> trong overlay sẽ mở một hàng; các vị trí của bản đồ được tạo sẵn.</li>
              </ul>
              <p class="small muted" style={{ marginTop: '8px' }}>Liên kết mời cũng là liên kết đăng nhập của bạn. Hãy giữ kín, và dùng nó để đăng nhập trên thiết bị khác.</p>
            </>
          ) : (
            <>
              <ul class="guide__list">
                <li><b>Join</b> a queue from the overlay. You can be in one queue at a time.</li>
                <li>The <b>bell</b> next to a queue subscribes you without joining: you get a ping when the leader needs someone to fill a spot, and the first to accept gets it.</li>
                <li>Holding a spot yourself? <b>New queue</b> in the overlay opens one; the map’s party spots are set up for you.</li>
              </ul>
              <p class="small muted" style={{ marginTop: '8px' }}>Your invite link is also your sign-in link. Keep it private, and use it to sign in on another device.</p>
            </>
          )}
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
          <Button onClick={() => (last ? finishGuide() : setStep(step + 1))}>{last ? 'Go to the lobby' : 'Next'}</Button>
        </div>
      </div>
    </div>
  );
}
