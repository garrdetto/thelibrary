export enum Sound {
  Fire = 1,
  Reload = 2,
  Switch = 3,
  Empty = 4,
  Impact = 5,
  Explosion = 6,
  Throw = 7,
  Bounce = 8,
  Swing = 9,
  Melt = 10,
  Land = 11,
  Step = 12,
  Jump = 13,
  Zoom = 14,
  TargetUp = 15,
  Flesh = 16,
  RemoteFire = 17,
  Pin = 18,
}

interface Listener {
  x: number
  y: number
  z: number
  yaw: number
}

const FIRE_TONE = [
  { body: 150, crack: 2600, length: 0.12, gain: 0.32 },
  { body: 120, crack: 2200, length: 0.14, gain: 0.34 },
  { body: 210, crack: 3200, length: 0.1, gain: 0.28 },
  { body: 70, crack: 1500, length: 0.5, gain: 0.5 },
]

export class Sfx {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private noise: AudioBuffer | null = null
  private listener: Listener = { x: 0, y: 0, z: 0, yaw: 0 }
  private lastStep = 0

  unlock(): void {
    if (!this.context) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Context) return
      this.context = new Context()
      this.master = this.context.createGain()
      this.master.gain.value = 0.7
      const compressor = this.context.createDynamicsCompressor()
      this.master.connect(compressor)
      compressor.connect(this.context.destination)
      const length = this.context.sampleRate
      this.noise = this.context.createBuffer(1, length, this.context.sampleRate)
      const data = this.noise.getChannelData(0)
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1
    }
    if (this.context.state === 'suspended') void this.context.resume()
  }

  setListener(listener: Listener): void {
    this.listener = listener
  }

  private spatial(x: number, y: number, z: number, volume: number): { gain: number; pan: number } {
    const dx = x - this.listener.x, dy = y - this.listener.y, dz = z - this.listener.z
    const distance = Math.hypot(dx, dy, dz)
    const gain = volume / (1 + Math.max(0, distance - 2) * 0.06)
    const rightX = -Math.cos(this.listener.yaw), rightZ = Math.sin(this.listener.yaw)
    const side = distance > 0.5 ? (dx * rightX + dz * rightZ) / distance : 0
    return { gain, pan: Math.max(-1, Math.min(1, side * 0.8)) }
  }

  private output(gain: number, pan: number): GainNode | null {
    const context = this.context
    if (!context || !this.master || gain < 0.004) return null
    const node = context.createGain()
    node.gain.value = gain
    const panner = context.createStereoPanner()
    panner.pan.value = pan
    node.connect(panner)
    panner.connect(this.master)
    return node
  }

  private burst(into: AudioNode, start: number, length: number, filter: BiquadFilterType, frequency: number, q: number, level: number, endFrequency?: number): void {
    const context = this.context
    if (!context || !this.noise) return
    const source = context.createBufferSource()
    source.buffer = this.noise
    source.playbackRate.value = 0.8 + Math.random() * 0.4
    const shape = context.createBiquadFilter()
    shape.type = filter
    shape.frequency.setValueAtTime(frequency, start)
    if (endFrequency) shape.frequency.exponentialRampToValueAtTime(endFrequency, start + length)
    shape.Q.value = q
    const envelope = context.createGain()
    envelope.gain.setValueAtTime(level, start)
    envelope.gain.exponentialRampToValueAtTime(0.0008, start + length)
    source.connect(shape)
    shape.connect(envelope)
    envelope.connect(into)
    source.start(start, Math.random() * 0.5, length + 0.05)
  }

  private tone(into: AudioNode, start: number, length: number, from: number, to: number, level: number, type: OscillatorType = 'sine'): void {
    const context = this.context
    if (!context) return
    const oscillator = context.createOscillator()
    oscillator.type = type
    oscillator.frequency.setValueAtTime(from, start)
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + length)
    const envelope = context.createGain()
    envelope.gain.setValueAtTime(level, start)
    envelope.gain.exponentialRampToValueAtTime(0.0008, start + length)
    oscillator.connect(envelope)
    envelope.connect(into)
    oscillator.start(start)
    oscillator.stop(start + length + 0.05)
  }

  play(id: number, variant: number, x: number, y: number, z: number, volume: number): void {
    const context = this.context
    if (!context || context.state !== 'running') return
    const now = context.currentTime
    const local = id !== Sound.RemoteFire && id !== Sound.Explosion && id !== Sound.Impact && id !== Sound.Bounce && id !== Sound.Swing && id !== Sound.Melt && id !== Sound.TargetUp
    const { gain, pan } = local ? { gain: volume, pan: 0 } : this.spatial(x, y, z, volume)
    const out = this.output(gain, pan)
    if (!out) return
    switch (id) {
      case Sound.Fire:
      case Sound.RemoteFire: {
        const tone = FIRE_TONE[variant] ?? FIRE_TONE[0]
        this.burst(out, now, tone.length * 0.5, 'highpass', tone.crack, 0.7, tone.gain)
        this.burst(out, now, tone.length * 1.6, 'lowpass', tone.body * 6, 0.9, tone.gain * 1.2, tone.body * 2)
        this.tone(out, now, tone.length, tone.body * 1.6, tone.body * 0.6, tone.gain * 0.9, 'triangle')
        if (variant === 3) this.burst(out, now + 0.04, 0.9, 'lowpass', 900, 0.5, 0.18, 120)
        break
      }
      case Sound.Reload:
        this.burst(out, now + 0.05, 0.05, 'bandpass', 2400, 4, 0.25)
        this.burst(out, now + 0.55, 0.06, 'bandpass', 1800, 4, 0.3)
        this.burst(out, now + 0.85, 0.04, 'bandpass', 3000, 5, 0.25)
        break
      case Sound.Switch:
        this.burst(out, now, 0.05, 'bandpass', 2000, 3, 0.2)
        this.burst(out, now + 0.16, 0.06, 'bandpass', 1400, 3, 0.22)
        break
      case Sound.Empty:
        this.burst(out, now, 0.03, 'bandpass', 3500, 6, 0.3)
        break
      case Sound.Pin:
        this.tone(out, now, 0.08, 3800, 3000, 0.12, 'square')
        break
      case Sound.Zoom:
        this.burst(out, now, 0.04, 'bandpass', variant ? 4200 : 3000, 6, 0.2)
        break
      case Sound.Impact:
      case Sound.Flesh:
        this.burst(out, now, 0.07, 'bandpass', 1800 + Math.random() * 1600, 2, 0.25)
        break
      case Sound.Explosion:
        this.burst(out, now, 1.6, 'lowpass', 1600, 0.7, 1.2, 60)
        this.tone(out, now, 0.9, 90, 30, 0.9)
        this.burst(out, now, 0.15, 'highpass', 1800, 0.5, 0.5)
        break
      case Sound.Throw:
      case Sound.Swing:
        this.burst(out, now, 0.25, 'bandpass', 600, 1.5, 0.25, 1600)
        break
      case Sound.Bounce:
        this.tone(out, now, 0.08, 1400 + Math.random() * 400, 900, 0.25, 'triangle')
        break
      case Sound.Melt:
        this.burst(out, now, 1.2, 'highpass', 3000, 0.4, 0.2, 6000)
        this.tone(out, now, 0.8, 220, 60, 0.15, 'sawtooth')
        break
      case Sound.Land:
        this.burst(out, now, 0.12, 'lowpass', 500, 0.8, 0.5 * volume + 0.15, 120)
        break
      case Sound.Step: {
        if (now - this.lastStep < 0.12) break
        this.lastStep = now
        this.burst(out, now, 0.06, 'bandpass', 900 + variant * 150, 1.2, 0.35)
        break
      }
      case Sound.Jump:
        this.burst(out, now, 0.08, 'lowpass', 700, 0.7, 0.25)
        break
      case Sound.TargetUp:
        this.tone(out, now, 0.15, 520, 480, 0.25, 'square')
        this.burst(out, now, 0.1, 'bandpass', 1200, 2, 0.3)
        break
    }
  }
}
