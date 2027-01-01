/** Small Web Audio synth for move / capture / check / game-end ticks (no audio assets). */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gain: number) {
  const a = audio();
  if (!a) return;
  const osc = a.createOscillator();
  const g = a.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, a.currentTime + start);
  g.gain.setValueAtTime(0.0001, a.currentTime + start);
  g.gain.exponentialRampToValueAtTime(gain, a.currentTime + start + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  osc.connect(g).connect(a.destination);
  osc.start(a.currentTime + start);
  osc.stop(a.currentTime + start + dur + 0.02);
}

function noise(start: number, dur: number, gain: number, cutoff: number) {
  const a = audio();
  if (!a) return;
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = cutoff;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(a.destination);
  src.start(a.currentTime + start);
}

export type SoundKind = 'move' | 'capture' | 'check' | 'castle' | 'end' | 'error' | 'success';

export function playSound(kind: SoundKind): void {
  try {
    switch (kind) {
      case 'move':
        noise(0, 0.06, 0.5, 2200);
        tone(420, 0, 0.05, 'triangle', 0.08);
        break;
      case 'capture':
        noise(0, 0.1, 0.8, 1400);
        tone(220, 0, 0.09, 'square', 0.05);
        break;
      case 'castle':
        noise(0, 0.05, 0.5, 2200);
        noise(0.09, 0.05, 0.5, 2200);
        break;
      case 'check':
        tone(880, 0, 0.09, 'sine', 0.12);
        tone(1175, 0.08, 0.12, 'sine', 0.1);
        break;
      case 'end':
        tone(523, 0, 0.15, 'sine', 0.12);
        tone(659, 0.12, 0.15, 'sine', 0.12);
        tone(784, 0.24, 0.3, 'sine', 0.12);
        break;
      case 'success':
        tone(660, 0, 0.1, 'sine', 0.1);
        tone(990, 0.08, 0.16, 'sine', 0.1);
        break;
      case 'error':
        tone(200, 0, 0.18, 'sawtooth', 0.06);
        break;
    }
  } catch {
    /* audio is best-effort */
  }
}

export function soundForSan(san: string, isLast = false): SoundKind {
  if (isLast && san.includes('#')) return 'end';
  if (san.includes('+') || san.includes('#')) return 'check';
  if (san.startsWith('O-O')) return 'castle';
  if (san.includes('x')) return 'capture';
  return 'move';
}
