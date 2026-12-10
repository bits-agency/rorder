// Web Audio API Synthesizer for rich interactive feedback without external audio assets

class SoundEffects {
  constructor() {
    this.ctx = null;
    this.isUnlocked = false;
    this.volume = this._loadVolume();
    this._attachGlobalUnlock();
  }

  _loadVolume() {
    try {
      const saved = Number(localStorage.getItem('rorder.sound.volume'));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
    } catch {}
    return 0.85;
  }

  getVolume() {
    return this.volume;
  }

  setVolume(next) {
    const clamped = Math.min(1, Math.max(0, Number(next) || 0));
    this.volume = clamped;
    try {
      localStorage.setItem('rorder.sound.volume', String(clamped));
    } catch {}
    return clamped;
  }

  _attachGlobalUnlock() {
    if (typeof window === 'undefined') return;
    const unlock = () => {
      this.init();
      if (this.ctx && this.ctx.state === 'running') {
        this.isUnlocked = true;
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
        window.removeEventListener('touchstart', unlock);
      }
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
  }

  init() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().then(() => {
        this.isUnlocked = true;
      }).catch(() => {});
    } else if (this.ctx && this.ctx.state === 'running') {
      this.isUnlocked = true;
    }
  }

  isAudioReady() {
    return !!(this.ctx && this.ctx.state === 'running');
  }

  playPop() {
    try {
      this.init();
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      
      osc.type = 'sine';
      osc.frequency.setValueAtTime(440, this.ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, this.ctx.currentTime + 0.08);

      gain.gain.setValueAtTime(0.12, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 0.08);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start();
      osc.stop(this.ctx.currentTime + 0.08);
    } catch {
      // Audio autoplay policy fallback
    }
  }

  playOrderPlaced() {
    try {
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      
      // Joyful 3-chord chime
      const notes = [523.25, 659.25, 783.99, 1046.50]; // C5, E5, G5, C6
      notes.forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        
        const startTime = now + (i * 0.09);
        gain.gain.setValueAtTime(0.001, startTime);
        gain.gain.linearRampToValueAtTime(0.15, startTime + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.4);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(startTime);
        osc.stop(startTime + 0.45);
      });
    } catch {
      // Audio fallback
    }
  }

  playKitchenAlert(volumeOverride) {
    try {
      this.init();
      if (!this.ctx) return;
      const vol = volumeOverride != null ? Math.min(1, Math.max(0, Number(volumeOverride))) : this.volume;
      if (vol <= 0) return;
      const now = this.ctx.currentTime;

      // Loud two-harmonic kitchen bell chime (cuts through kitchen noise, respects volume slider)
      const pulses = [
        { freq: 880, start: 0, dur: 0.3 },
        { freq: 1174.66, start: 0.16, dur: 0.45 },
        { freq: 1318.51, start: 0.34, dur: 0.58 },
        { freq: 1760, start: 0.52, dur: 0.42 },
      ];
      pulses.forEach(({ freq, start, dur }) => {
        const osc = this.ctx.createOscillator();
        const overtone = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        overtone.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + start);
        overtone.frequency.setValueAtTime(freq * 1.5, now + start);

        const peak = Math.max(0.05, Math.min(0.9, vol * 0.7));
        gain.gain.setValueAtTime(peak, now + start);
        gain.gain.exponentialRampToValueAtTime(0.001, now + start + dur);

        osc.connect(gain);
        overtone.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + start);
        overtone.start(now + start);
        osc.stop(now + start + dur + 0.05);
        overtone.stop(now + start + dur + 0.05);
      });

      // Hardware vibration on supported mobile/tablet devices
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([200, 100, 200, 100, 300]);
        } catch {}
      }
    } catch {
      // Audio fallback
    }
  }
}

export const sounds = new SoundEffects();
