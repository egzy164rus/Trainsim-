export class AudioEngine {
  private context?: AudioContext;
  private master?: GainNode;
  private motor?: OscillatorNode;
  private motorGain?: GainNode;
  private inverter?: OscillatorNode;
  private inverterGain?: GainNode;
  private compressor?: OscillatorNode;
  private compressorGain?: GainNode;
  private rainGain?: GainNode;
  private slipGain?: GainNode;
  private slipOsc?: OscillatorNode;
  private volume = 0.65;

  init() {
    if (this.context) {
      void this.context.resume();
      return;
    }
    const AudioContextClass = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    this.context = new AudioContextClass();
    this.master = this.context.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.context.destination);

    this.motor = this.context.createOscillator();
    this.motor.type = 'sawtooth';
    this.motorGain = this.context.createGain();
    this.motorGain.gain.value = 0;
    const filter = this.context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 360;
    this.motor.connect(filter).connect(this.motorGain).connect(this.master);
    this.motor.start();
    this.createSlipVoice(this.context, this.master);

    this.inverter = this.context.createOscillator();
    this.inverter.type = 'sine';
    this.inverterGain = this.context.createGain();
    this.inverterGain.gain.value = 0;
    this.inverter.connect(this.inverterGain).connect(this.master);
    this.inverter.start();

    this.compressor = this.context.createOscillator();
    this.compressor.type = 'square';
    this.compressor.frequency.value = 43;
    this.compressorGain = this.context.createGain();
    this.compressorGain.gain.value = 0;
    const compressorFilter = this.context.createBiquadFilter();
    compressorFilter.type = 'lowpass';
    compressorFilter.frequency.value = 115;
    this.compressor.connect(compressorFilter).connect(this.compressorGain).connect(this.master);
    this.compressor.start();

    const length = this.context.sampleRate * 2;
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const noise = this.context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const rainFilter = this.context.createBiquadFilter();
    rainFilter.type = 'highpass';
    rainFilter.frequency.value = 900;
    this.rainGain = this.context.createGain();
    this.rainGain.gain.value = 0;
    noise.connect(rainFilter).connect(this.rainGain).connect(this.master);
    noise.start();
  }

  setVolume(value: number) {
    this.volume = value;
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(value, this.context.currentTime, 0.03);
    }
  }

  update(speed: number, throttle: number, brake: number, powered: boolean, air: number, rain: boolean, slip = 0) {
    if (!this.context || !this.motor || !this.motorGain || !this.inverter || !this.inverterGain) return;
    const now = this.context.currentTime;
    const kmh = Math.abs(speed) * 3.6;
    this.motor.frequency.setTargetAtTime(38 + kmh * 2.7 + throttle * 24, now, 0.06);
    this.motorGain.gain.setTargetAtTime(powered ? 0.012 + throttle * 0.025 + kmh * 0.0005 : 0, now, 0.08);
    this.inverter.frequency.setTargetAtTime(270 + kmh * 14 + throttle * 90, now, 0.05);
    this.inverterGain.gain.setTargetAtTime(powered ? 0.008 + throttle * 0.014 : 0, now, 0.06);
    this.compressorGain?.gain.setTargetAtTime(powered && air < 0.79 ? 0.014 : 0, now, 0.1);
    this.rainGain?.gain.setTargetAtTime(rain ? 0.016 : 0, now, 0.3);
    // визг при заносе/скольжении на мокрой дороге
    this.slipGain?.gain.setTargetAtTime(Math.min(0.02, Math.abs(slip) * 0.06) * (kmh > 12 ? 1 : 0), now, 0.08);
    if (this.slipOsc) this.slipOsc.frequency.setTargetAtTime(1450 + Math.abs(slip) * 260, now, 0.1);
    if (brake > 0.7 && kmh > 8) {
      this.inverterGain.gain.setTargetAtTime(0.008, now, 0.04);
    }
  }

  private createSlipVoice(context: AudioContext, master: GainNode) {
    const osc = context.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 1500;
    const gain = context.createGain();
    gain.gain.value = 0;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1600;
    filter.Q.value = 6;
    osc.connect(filter).connect(gain).connect(master);
    osc.start();
    this.slipOsc = osc;
    this.slipGain = gain;
  }

  beep(frequency = 520, duration = 0.08, volume = 0.04) {
    if (!this.context || !this.master) return;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.frequency.value = frequency;
    oscillator.type = 'sine';
    gain.gain.setValueAtTime(volume, this.context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, this.context.currentTime + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start();
    oscillator.stop(this.context.currentTime + duration);
  }

  horn() {
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    [220, 277.18].forEach((frequency) => {
      const oscillator = this.context!.createOscillator();
      const gain = this.context!.createGain();
      oscillator.type = 'sawtooth';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.035, now);
      gain.gain.setValueAtTime(0.035, now + 0.38);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
      oscillator.connect(gain).connect(this.master!);
      oscillator.start(now);
      oscillator.stop(now + 0.5);
    });
  }

  suspend() {
    void this.context?.suspend();
  }
}
