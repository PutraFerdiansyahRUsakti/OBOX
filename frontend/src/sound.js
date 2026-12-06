const SOUND_PREF_KEY = 'orangebox_sound_enabled';
let sharedAudioCtx = null;

export function isSoundEnabled() {
  try {
    const val = localStorage.getItem(SOUND_PREF_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_PREF_KEY, String(Boolean(enabled)));
  } catch {
    // Abaikan jika storage penuh
  }
}

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

export function unlockAudio() {
  getAudioContext();
}

function playTone(ctx, freq, startOffset, duration, type = 'sine', volume = 0.18) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ctx.currentTime + startOffset);

  gain.gain.setValueAtTime(0.001, ctx.currentTime + startOffset);
  gain.gain.exponentialRampToValueAtTime(volume, ctx.currentTime + startOffset + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startOffset + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(ctx.currentTime + startOffset);
  osc.stop(ctx.currentTime + startOffset + duration);
}

/**
 * Bel dua nada cerah saat pesanan baru masuk ke dapur/bar atau siap diantar.
 */
export function playOrderChime() {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const trigger = () => {
    try {
      playTone(ctx, 880, 0, 0.16, 'triangle', 0.25);
      playTone(ctx, 1174.66, 0.14, 0.26, 'triangle', 0.25);
    } catch {
      // Abaikan
    }
  };
  if (ctx.state === 'suspended') {
    ctx.resume().then(trigger).catch(() => {});
  } else {
    trigger();
  }
}

/**
 * Nada singkat rendah saat terjadi error validasi atau jaringan.
 */
export function playErrorTone() {
  if (!isSoundEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const trigger = () => {
    try {
      playTone(ctx, 260, 0, 0.15, 'sine', 0.16);
    } catch {
      // Abaikan
    }
  };
  if (ctx.state === 'suspended') {
    ctx.resume().then(trigger).catch(() => {});
  } else {
    trigger();
  }
}
