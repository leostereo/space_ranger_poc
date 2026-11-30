import { Sound } from "@babylonjs/core/Audio/sound";

export type ThrusterAudioState = "off" | "idle" | "accelerating" | "boost";

export interface ThrusterStatePreset {
  volume: number;
  playbackRate: number;
}

export type ThrusterPresetMap = Record<ThrusterAudioState, ThrusterStatePreset>;

export const DEFAULT_THRUSTER_PRESETS: ThrusterPresetMap = {
  off: { volume: 0, playbackRate: 0.75 },
  idle: { volume: 0.25, playbackRate: 0.85 },
  accelerating: { volume: 0.8, playbackRate: 1.35 },
  boost: { volume: 0.95, playbackRate: 1.6 },
};

export interface ThrusterAudioOptions {
  presets?: Partial<ThrusterPresetMap>;
  /** Velocidad de transición entre estados (mayor = respuesta más rápida). */
  smoothingSpeed?: number;
}

export class ThrusterAudio {
  private readonly presets: ThrusterPresetMap;
  private readonly smoothingSpeed: number;

  private sound: Sound | null = null;
  private isReady = false;
  private disposed = false;
  private paused = false;

  private state: ThrusterAudioState = "off";
  private currentVolume = 0;
  private currentRate = 0.85;

  private masterVolume = 1;
  private muted = false;

  constructor(
    buffer: ArrayBuffer,
    private readonly onDisposeCallback: (instance: ThrusterAudio) => void,
    options?: ThrusterAudioOptions
  ) {
    this.presets = {
      ...DEFAULT_THRUSTER_PRESETS,
      ...options?.presets,
    };
    this.smoothingSpeed = options?.smoothingSpeed ?? 7;

    this.sound = new Sound(
      "thruster_loop",
      buffer,
      null,
      () => {
        this.isReady = true;
      },
      {
        autoplay: false,
        loop: true,
        volume: 0,
      }
    );
  }

  public setState(newState: ThrusterAudioState): void {
    this.state = newState;
  }

  public getState(): ThrusterAudioState {
    return this.state;
  }

  public update(dt: number): void {
    if (this.disposed || !this.sound || !this.isReady || this.paused) return;

    const target = this.presets[this.state];
    const alpha = 1 - Math.exp(-this.smoothingSpeed * dt);

    this.currentVolume += (target.volume - this.currentVolume) * alpha;
    this.currentRate += (target.playbackRate - this.currentRate) * alpha;

    const effectiveVolume = this.muted ? 0 : this.currentVolume * this.masterVolume;
    this.sound.setVolume(Math.max(0, Math.min(1, effectiveVolume)));
    this.sound.setPlaybackRate(Math.max(0.5, Math.min(2.0, this.currentRate)));

    // Encendido / apagado automático según el volumen interpolado
    if (this.currentVolume > 0.01 && !this.sound.isPlaying && !this.muted) {
      this.sound.play();
    } else if (this.state === "off" && this.currentVolume <= 0.01 && this.sound.isPlaying) {
      this.sound.stop();
    }
  }

  public setGlobalMix(masterVolume: number, muted: boolean): void {
    this.masterVolume = masterVolume;
    this.muted = muted;
    if (this.muted && this.sound?.isPlaying) {
      this.sound.pause();
    }
  }

  public pause(): void {
    this.paused = true;
    if (this.sound?.isPlaying) {
      this.sound.pause();
    }
  }

  public resume(): void {
    this.paused = false;
    if (this.sound?.isPaused && this.currentVolume > 0.01 && !this.muted) {
      this.sound.play();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.sound) {
      this.sound.stop();
      this.sound.dispose();
      this.sound = null;
    }
    this.onDisposeCallback(this);
  }
}
