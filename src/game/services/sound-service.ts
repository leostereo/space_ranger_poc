import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SoundAssetKey } from "../assets/asset-keys";
import type { AssetRegistry } from "../assets/asset-registry";
import {
  EventManager,
  GameEvents,
  GenericSoundPayload,
  LoopStartPayload,
  type ProjectileHitPayload,
  type Unsubscribe,
} from "./event-manager";
import { Sound } from "@babylonjs/core/Audio/sound";
import { ThrusterAudio, ThrusterAudioOptions } from "./thruster-audio";

export type SoundGroupKey =
  | "block_destroyed"
  | "kamikaze_being_hit"
  | "kamikaze_explosion"
  | "kamikaze_falling"
  | "kamikaze_chasing_alarm"
  | "player_laser_shoot"
  | "projectile_wall_impact"
  | "static_drone_explosion_hit"
  | "static_drone_laser_shoot"
  | "character_dead"
  | "character_falling_jetpack"
  | "character_jump"
  | "character_receive_hit"
  | "drone_projectile_hit";



const SOUND_GROUPS: Record<SoundGroupKey, readonly SoundAssetKey[]> = {
  block_destroyed: ["block_destroyed_1"],
  kamikaze_being_hit: ["kamikaze_being_hit_1"],
  kamikaze_explosion: ["kamikaze_explosion_1"],
  player_laser_shoot: ["player_laser_shoot_1"],
  projectile_wall_impact: ["projectile_wall_impact_1"],
  static_drone_explosion_hit: ["static_drone_explosion_hit_1"],
  static_drone_laser_shoot: ["static_drone_laser_shoot_1"],
  kamikaze_falling: ["kamikaze_falling_1"],
  kamikaze_chasing_alarm: ["kamikaze_chasing_alarm_1"],
  character_dead: [
    "character_gesture_dead_1",
    "character_gesture_dead_2",
  ],
  character_falling_jetpack: [
    "character_gesture_falling_from_jetpack",
  ],
  character_jump: [
    "character_gesture_jump",
  ],
  character_receive_hit: [
    "character_gesture_recibe_hit_1",
    "character_gesture_recibe_hit_2",
    "character_gesture_recibe_hit_3",
    "character_gesture_recibe_hit_4",
    "character_gesture_recibe_hit_5",
    "character_gesture_recibe_hit_6",
    "character_gesture_recibe_hit_7",
  ],
  "drone_projectile_hit": [
    "drone_projectile_hit_1",
    "drone_projectile_hit_2",
    "drone_projectile_hit_3",
    "drone_projectile_hit_4",
  ],
};

export interface PlaySfxOptions {
  volume?: number;
  playbackRate?: number;
  pitchJitter?: number;
}

export interface SpatialSfxOptions extends PlaySfxOptions {
  maxDistance?: number;
}

const DEFAULT_MAX_HEARING_DISTANCE = 45;

export class SoundService {
  private readonly cursors = new Map<SoundGroupKey, number>();
  private readonly unsubscribers: Unsubscribe[] = [];
  private readonly activeLoops = new Map<string, Sound>();

  private listenerPositionProvider: (() => Vector3) | null = null;
  private masterVolume = 1;
  private muted = false;
  private paused = false;
  private readonly thrusters = new Set<ThrusterAudio>();

  constructor(private readonly registry: AssetRegistry) {
    this.bindGameEvents();
  }

  public unlockAudio(): void {
    const audioEngine = Engine.audioEngine;
    if (audioEngine && !audioEngine.unlocked) {
      audioEngine.unlock();
    }
  }

  public setListenerProvider(provider: () => Vector3): void {
    this.listenerPositionProvider = provider;
  }

  public clearListenerProvider(): void {
    this.listenerPositionProvider = null;
  }

  public setMasterVolume(volume: number): void {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (Engine.audioEngine) {
      Engine.audioEngine.setGlobalVolume(this.muted ? 0 : this.masterVolume);
    }
    for (const thruster of this.thrusters) {
      thruster.setGlobalMix(this.masterVolume, this.muted);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (Engine.audioEngine) {
      Engine.audioEngine.setGlobalVolume(this.muted ? 0 : this.masterVolume);
    }
    for (const thruster of this.thrusters) {
      thruster.setGlobalMix(this.masterVolume, this.muted);
    }
  }

  public pauseAll(): void {
    if (this.paused) return;
    this.paused = true;

    for (const group of Object.values(SOUND_GROUPS)) {
      for (const key of group) {
        const sound = this.registry.getSound(key);
        if (sound.isPlaying) {
          sound.pause();
        }
      }
    }

    for (const loop of this.activeLoops.values()) {
      if (loop.isPlaying) {
        loop.pause();
      }
    }

    for (const thruster of this.thrusters) {
      thruster.pause();
    }
  }

  public resumeAll(): void {
    if (!this.paused) return;
    this.paused = false;

    for (const group of Object.values(SOUND_GROUPS)) {
      for (const key of group) {
        const sound = this.registry.getSound(key);
        if (sound.isPaused) {
          sound.play();
        }
      }
    }

    for (const loop of this.activeLoops.values()) {
      if (loop.isPaused) {
        loop.play();
      }
    }

    for (const thruster of this.thrusters) {
      thruster.resume();
    }
  }

  public playGroupSfx(group: SoundGroupKey, options?: PlaySfxOptions): void {
    if (this.muted || this.paused) return;

    const key = this.nextRoundRobinKey(group);
    this.playKey(key, options);
  }

  public playSpatialGroupSfx(
    group: SoundGroupKey,
    sourcePosition: Vector3,
    options?: SpatialSfxOptions
  ): void {
    if (this.muted || this.paused) return;

    const attenuation = this.computeDistanceAttenuation(
      sourcePosition,
      options?.maxDistance ?? DEFAULT_MAX_HEARING_DISTANCE
    );

    if (attenuation <= 0.01) return;

    const baseVolume = options?.volume ?? 1;
    const key = this.nextRoundRobinKey(group);

    this.playKey(key, {
      ...options,
      volume: baseVolume * attenuation,
    });
  }

  public playKey(key: SoundAssetKey, options?: PlaySfxOptions): void {
    if (this.muted || this.paused) return;

    this.unlockAudio();

    const sound = this.registry.getSound(key);
    const volume = (options?.volume ?? 1) * this.masterVolume;

    let rate = options?.playbackRate ?? 1;
    if (options?.pitchJitter && options.pitchJitter > 0) {
      const offset = (Math.random() * 2 - 1) * options.pitchJitter;
      rate += offset;
    }

    sound.setVolume(Math.max(0, Math.min(1, volume)));
    sound.setPlaybackRate(Math.max(0.5, Math.min(2, rate)));

    if (sound.isPlaying) {
      sound.stop();
    }
    sound.play();
  }

  public dispose(): void {
    for (const unsubscribe of this.unsubscribers) {
      unsubscribe();
    }
    this.unsubscribers.length = 0;
    this.cursors.clear();
    this.clearListenerProvider();
  }

  public createThrusterAudio(
    key: SoundAssetKey = "thruster_cruising",
    options?: ThrusterAudioOptions
  ): ThrusterAudio {
    const buffer = this.registry.getSoundBuffer(key);
    if (!buffer) {
      throw new Error(`[SoundService] Missing ArrayBuffer for thruster sound: "${key}"`);
    }

    const thruster = new ThrusterAudio(
      buffer,
      (instance) => this.thrusters.delete(instance),
      options
    );
    thruster.setGlobalMix(this.masterVolume, this.muted);
    this.thrusters.add(thruster);
    return thruster;
  }

  private nextRoundRobinKey(group: SoundGroupKey): SoundAssetKey {
    const pool = SOUND_GROUPS[group];
    const currentIndex = this.cursors.get(group) ?? 0;
    const selectedKey = pool[currentIndex];

    this.cursors.set(group, (currentIndex + 1) % pool.length);
    return selectedKey;
  }

  private computeDistanceAttenuation(sourcePosition: Vector3, maxDistance: number): number {
    if (!this.listenerPositionProvider) {
      return 1;
    }

    const listenerPos = this.listenerPositionProvider();
    const distance = Vector3.Distance(sourcePosition, listenerPos);

    if (distance >= maxDistance) {
      return 0;
    }

    const normalized = 1 - distance / maxDistance;
    return normalized * normalized;
  }

  private resolveExplosionGroup(source?: string): SoundGroupKey {
    const id = source?.toLowerCase() ?? "";
    if (id.includes("static") || id.includes("drone")) {
      return "static_drone_explosion_hit";
    }
    if (id.includes("block")) {
      return "block_destroyed";
    }
    return "kamikaze_explosion";
  }

  private startLoop(payload: LoopStartPayload): void {
    this.stopLoop(payload.id);

    const key = this.nextRoundRobinKey(payload.group as SoundGroupKey);
    const prototype = this.registry.getSound(key);
    const baseVolume = payload.volume ?? 0.9;
    const finalVolume = this.muted || this.paused ? 0 : baseVolume * this.masterVolume;

    const isInfinite = payload.loops === undefined || payload.loops < 0;
    let remainingRepeats = isInfinite ? 0 : Math.floor(payload.loops!);

    const setupAndPlay = (sound: Sound, _isPrototype: boolean) => {
      sound.onEndedObservable.clear();
      sound.loop = isInfinite;
      sound.setVolume(finalVolume);
      this.activeLoops.set(payload.id, sound);

      if (!isInfinite) {
        sound.onEndedObservable.add(() => {
          // Si ya fue detenido manualmente por LoopStop, no hacemos nada
          if (this.activeLoops.get(payload.id) !== sound) return;

          if (remainingRepeats > 0) {
            remainingRepeats -= 1;
            if (!this.paused && !this.muted) {
              sound.play();
            }
          } else {
            this.stopLoop(payload.id);
          }
        });
      }

      sound.play();
    };

    // Caso 1: El prototipo base está libre
    if (!prototype.isPlaying) {
      setupAndPlay(prototype, true);
      return;
    }

    // Caso 2: Instancia paralela desde el ArrayBuffer
    const buffer = this.registry.getSoundBuffer(key);
    if (!buffer) return;

    const instance = new Sound(
      payload.id,
      buffer,
      null,
      () => {
        if (this.activeLoops.get(payload.id) === instance) {
          setupAndPlay(instance, false);
        }
      },
      {
        autoplay: false,
        loop: isInfinite,
        volume: finalVolume,
      }
    );

    this.activeLoops.set(payload.id, instance);
  }

  private stopLoop(id: string): void {
    const sound = this.activeLoops.get(id);
    if (!sound) return;

    this.activeLoops.delete(id);
    sound.onEndedObservable.clear();
    sound.stop();

    if (!this.isBasePrototype(sound)) {
      sound.dispose();
    }
  }

  private isBasePrototype(sound: Sound): boolean {
    for (const group of Object.values(SOUND_GROUPS)) {
      for (const key of group) {
        if (this.registry.getSound(key) === sound) return true;
      }
    }
    return false;
  }

  private bindGameEvents(): void {
    this.unsubscribers.push(
      EventManager.on(GameEvents.ProjectileFired, (payload) => {
        const isPlayer = !payload.sourceId || payload.sourceId.toLowerCase().includes("player");

        if (isPlayer) {
          this.playGroupSfx("player_laser_shoot", {
            volume: 0.75,
            pitchJitter: 0.04,
          });
        } else {
          this.playSpatialGroupSfx("static_drone_laser_shoot", payload.origin, {
            volume: 0.7,
            pitchJitter: 0.05,
            maxDistance: 50,
          });
        }
      }),

      EventManager.on(GameEvents.ProjectileHit, (payload: ProjectileHitPayload) => {
        const meshName = payload.mesh.name.toLowerCase();

        if (meshName.includes("player")) return;

        if (meshName.includes("kamikaze")) {
          this.playSpatialGroupSfx("kamikaze_being_hit", payload.point, {
            volume: 0.9,
            pitchJitter: 0.05,
            maxDistance: 50,
          });
          return;
        }

        // Impacto en dron estático o centinela
        if (meshName.includes("drone") || meshName.includes("sentinel")) {
          this.playSpatialGroupSfx("drone_projectile_hit", payload.point, {
            volume: 0.9,
            pitchJitter: 0.05,
            maxDistance: 50,
          });
          return;
        }

        this.playSpatialGroupSfx("projectile_wall_impact", payload.point, {
          volume: 0.85,
          pitchJitter: 0.05,
          maxDistance: 45,
        });
      }),

      EventManager.on(GameEvents.SomeExplosion, (payload: GenericSoundPayload) => {
        const group = this.resolveExplosionGroup(payload.source);
        this.playSpatialGroupSfx(group, payload.position, {
          volume: 10.0,
          pitchJitter: 0.06,
          maxDistance: 60,
        });
      }),

      EventManager.on(GameEvents.LoopStart, (payload) => {
        this.startLoop(payload);
      }),

      EventManager.on(GameEvents.LoopStop, (payload) => {
        this.stopLoop(payload.id);
      }),

      EventManager.on(GameEvents.PlayerJumped, () => {
        this.playGroupSfx("character_jump");
      }),

      EventManager.on(GameEvents.PlayerDamaged, () => {
        this.playGroupSfx("character_receive_hit");
      }),

      EventManager.on(GameEvents.PlayerDied, (payload) => {
        for (const thruster of [...this.thrusters]) {
          thruster.dispose();
        }

        if (payload.standing === "air") {
          this.playGroupSfx("character_falling_jetpack");
          return;
        }

        // standing === "ground", "impact" o undefined
        this.playGroupSfx("character_dead");
      }),

    );
  }
}
