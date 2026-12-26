// "Your EXP on your phone": a QR code your phone's camera opens, signed in as you, at the overlay view.
// The code works once, for 2 minutes, and stays blurred until you ask for it. Loaded only when opened
// (the QR drawing isn't part of the overlay's own code).

import qrcode from 'qrcode-generator';
import {useEffect, useState} from 'preact/hooks';
import {api} from '../lib/api';

export function PhoneCode({onClose}: {onClose?: () => void}) {
  const [code, setCode] = useState<{img: string; exp: number} | null>(null);
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);
  const left = code
    ? Math.max(0, Math.ceil((code.exp - Date.now()) / 1000))
    : 0;
  useEffect(() => {
    if (!code) return;
    const t = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(t);
  }, [code]);
  const show = async () => {
    setBusy(true);
    try {
      const response = await api<{url: string; exp: number}>(
        '/api/phone-link',
        {
          method: 'POST',
        },
      );
      const qrCode = qrcode(0, 'L');
      qrCode.addData(response.url);
      qrCode.make();
      // Our clock may differ from the server's: count the 2 minutes from now.
      setCode({
        img: qrCode.createDataURL(4, 2),
        exp:
          Date.now() +
          Math.min(120_000, Math.max(0, response.exp - Date.now() + 1000)),
      });
    } catch {
      setCode(null);
    }
    setBusy(false);
  };
  const live = code && left > 0;
  return (
    <div class="phone-card" role="region" aria-label="Your EXP on your phone">
      <div
        class={`phone-card-qr-code${live ? '' : ' phone-card-qr-code-hidden'}`}
      >
        {live ? (
          <img
            src={code!.img}
            width={110}
            height={110}
            alt="QR code: scan it with your phone camera"
          />
        ) : (
          <span class="phone-card-blur" aria-hidden="true" />
        )}
        {!live && (
          <button
            class="phone-card-show"
            type="button"
            disabled={busy}
            onClick={() => void show()}
          >
            {code ? 'New code' : 'Show code'}
          </button>
        )}
      </div>
      <div class="phone-card-text">
        <span class="phone-card-top">
          <b class="phone-card-title">Your EXP on your phone</b>
          {onClose && (
            <button
              class="icon-button phone-card-close"
              type="button"
              aria-label="Close"
              onClick={onClose}
            >
              ×
            </button>
          )}
        </span>
        <span>Scan with your phone camera.</span>
        {live && (
          <span class="phone-card-muted">{`Works once, for ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`}</span>
        )}
        <span class="phone-card-muted">
          Or open <b class="phone-card-address">partyquest.gg/overlay</b>
        </span>
      </div>
    </div>
  );
}
