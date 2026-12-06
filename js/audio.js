/**
 * Procedural Web Audio API SoundEngine + Web Speech API pronunciation
 * with automatic BGM ducking during voice playback.
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.sfxMuted = false;
    this.bgmMuted = false;
    this.bgmTimer = null;
    this.bgmGain = null;
    this.bgmStep = 0;

    // Lively game-show pentatonic synth pattern
    this.melody = [523.25, 0, 659.25, 587.33, 523.25, 783.99, 659.25, 0, 587.33, 659.25, 880.00, 783.99, 659.25, 587.33, 523.25, 0];
    this.bass = [130.81, 0, 130.81, 0, 164.81, 0, 196.00, 0, 146.83, 0, 146.83, 0, 196.00, 0, 130.81, 0];
  }

  ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock() {
    const ac = this.ensureContext();
    if (!ac) return;
    if (!this.bgmMuted) this.startBGM();
  }

  setSfxMuted(muted) {
    this.sfxMuted = Boolean(muted);
  }

  setBgmMuted(muted) {
    this.bgmMuted = Boolean(muted);
    if (this.bgmMuted) this.stopBGM();
    else this.startBGM();
  }

  _tone(freq, dur, type = 'triangle', vol = 0.12, slideTo = null, delay = 0, dest = null) {
    if (this.sfxMuted && !dest) return;
    const ac = this.ensureContext();
    if (!ac || freq <= 0) return;

    const t = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo && slideTo > 0) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    }

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(gain);
    gain.connect(dest || ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.015);
  }

  _noise(dur = 0.05, filterFreq = 1800, vol = 0.07, delay = 0) {
    if (this.sfxMuted) return;
    const ac = this.ensureContext();
    if (!ac) return;

    const t = ac.currentTime + delay;
    const len = Math.max(1, Math.floor(ac.sampleRate * dur));
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = ac.createBufferSource();
    src.buffer = buf;

    const flt = ac.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(filterFreq, t);
    flt.Q.value = 1.4;

    const gain = ac.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(flt);
    flt.connect(gain);
    gain.connect(ac.destination);
    src.start(t);
  }

  playJoin() {
    this._tone(480, 0.08, 'sine', 0.12, 760);
    this._tone(760, 0.09, 'triangle', 0.10, 960, 0.05);
  }

  playRoundStart() {
    this._tone(587.33, 0.10, 'triangle', 0.14);
    this._tone(880.00, 0.22, 'triangle', 0.15, null, 0.09);
  }

  playTick(urgent = false) {
    if (urgent) {
      this._tone(980, 0.055, 'triangle', 0.13, 820);
    } else {
      this._tone(660, 0.035, 'sine', 0.07);
    }
  }

  playPinLand() {
    this._noise(0.035, 2200, 0.08);
    this._tone(340, 0.055, 'triangle', 0.10, 170);
  }

  playHitBurst() {
    this._noise(0.05, 4200, 0.06);
    this._tone(783.99, 0.12, 'triangle', 0.13);
    this._tone(1174.66, 0.24, 'sine', 0.14, null, 0.07);
  }

  playCritFanfare() {
    this._noise(0.06, 5200, 0.08);
    this._tone(783.99, 0.11, 'triangle', 0.14);
    this._tone(1046.50, 0.13, 'triangle', 0.15, null, 0.06);
    this._tone(1567.98, 0.28, 'sine', 0.16, null, 0.12);
  }

  playWrongBuzzer() {
    this._tone(210, 0.14, 'sawtooth', 0.10, 165);
    this._tone(165, 0.22, 'sawtooth', 0.11, 120, 0.12);
  }

  playMissBoing() {
    this._tone(240, 0.22, 'triangle', 0.12, 105);
  }

  playBossHit() {
    this._tone(115, 0.22, 'sawtooth', 0.14, 48);
    this._tone(880, 0.12, 'sine', 0.09, 260, 0.02);
  }

  playVictory() {
    [523.25, 659.25, 783.99, 1046.50, 1318.51].forEach((freq, idx) => {
      this._tone(freq, 0.24, 'triangle', 0.14, null, idx * 0.085);
    });
  }

  startBGM() {
    if (this.bgmMuted || this.bgmTimer) return;
    const ac = this.ensureContext();
    if (!ac) return;

    if (!this.bgmGain) {
      this.bgmGain = ac.createGain();
      this.bgmGain.gain.value = 0.04;
      this.bgmGain.connect(ac.destination);
    }

    const tick = () => {
      if (this.bgmMuted || !this.ctx || this.ctx.state !== 'running') return;
      const idx = this.bgmStep % this.melody.length;
      if (this.melody[idx] > 0) this._tone(this.melody[idx], 0.26, 'sine', 0.45, null, 0, this.bgmGain);
      if (this.bass[idx] > 0) this._tone(this.bass[idx], 0.34, 'triangle', 0.50, null, 0, this.bgmGain);
      this.bgmStep++;
    };
    tick();
    this.bgmTimer = window.setInterval(tick, 340);
  }

  stopBGM() {
    if (this.bgmTimer) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  speakWord(text) {
    if (!text || typeof window.speechSynthesis === 'undefined') return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'en-US';
      utter.rate = 0.95;

      // Duck BGM while speaking
      if (this.bgmGain && this.ctx) {
        this.bgmGain.gain.setTargetAtTime(0.012, this.ctx.currentTime, 0.05);
        utter.onend = () => {
          if (this.bgmGain && this.ctx) {
            this.bgmGain.gain.setTargetAtTime(0.04, this.ctx.currentTime, 0.15);
          }
        };
      }
      window.speechSynthesis.speak(utter);
    } catch (e) {}
  }
}
