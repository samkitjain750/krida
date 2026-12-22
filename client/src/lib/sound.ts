let ctx: AudioContext | null = null;

/** Resume the shared audio context after a user gesture (required by most browsers). */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
  } catch { /* audio not available */ }
}

/** Short, soft two-tone chime (used for new claims on the host dashboard). */
export function chime() {
  try {
    unlockAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 880].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, now + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.16 + 0.35);
      o.connect(g).connect(ctx!.destination);
      o.start(now + i * 0.16);
      o.stop(now + i * 0.16 + 0.4);
    });
  } catch { /* audio not available */ }
}

/** Soft descending ping so a player notices a new call without looking. */
export function callChime() {
  try {
    unlockAudio();
    if (!ctx) return;
    const now = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(920, now);
    o.frequency.exponentialRampToValueAtTime(460, now + 0.2);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.3, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
    o.connect(g).connect(ctx.destination);
    o.start(now);
    o.stop(now + 0.36);
  } catch { /* audio not available */ }
}

/** Speaks a called number, e.g. "B, 12". Needs one user gesture to unlock on most browsers. */
export function speakNumber(letter: string, n: number) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(`${letter}. ${n}.`);
  u.lang = 'en-US'; // the calls are English ("B. 12."), so don't let the device pick a voice in another language
  const voice = window.speechSynthesis.getVoices?.().find((v) => v.lang?.toLowerCase().startsWith('en'));
  if (voice) u.voice = voice;
  u.rate = 0.85;
  u.pitch = 1;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

/** Attention ping + spoken call for the player phone. */
export function announceCall(letter: string, n: number) {
  callChime();
  // Let the ping finish a beat before speech so the number is clear.
  window.setTimeout(() => speakNumber(letter, n), 260);
}

export const CALL_SOUND_KEY = 'krida_call_sound';

export function callSoundEnabled(): boolean {
  try {
    const v = localStorage.getItem(CALL_SOUND_KEY);
    return v !== '0'; // default on
  } catch {
    return true;
  }
}

export function setCallSoundEnabled(on: boolean) {
  try { localStorage.setItem(CALL_SOUND_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  if (on) unlockAudio();
}
