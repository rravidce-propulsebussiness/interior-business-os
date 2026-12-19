let incomingAudio: AudioContext | null = null;
/** Short two-note chime; no audio file needed. */
export function playIncomingTone(repeat = false) {
  try {
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return;
    incomingAudio ??= new AudioCtor();
    const ctx = incomingAudio;
    if (ctx.state !== 'running') return;
    (repeat === true
      ? [660, 880, 1100, 880, 660, 880, 1100, 880]
      : [880, 1320]
    ).forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + index * 0.15;
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.28, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at);
      osc.stop(at + 0.2);
    });
  } catch {
    // Audio can be blocked until the user interacts with the page.
  }
}

export function soundReady() {
  return incomingAudio?.state === 'running';
}

export function unlockAudio() {
  try {
    incomingAudio ??= new AudioContext();
    if (incomingAudio.state === 'suspended')
      void incomingAudio.resume().catch(() => undefined);
  } catch {
    // Visual alerts remain available.
  }
}

export function ringUntil(expires: number, ring: () => void) {
  const tick = () => {
    if (Date.now() >= expires) {
      window.clearInterval(timer);
      return;
    }
    ring();
  };
  const timer = window.setInterval(tick, 2500);
  tick();
  return () => window.clearInterval(timer);
}
