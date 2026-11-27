import { Engine } from "@babylonjs/core/Engines/engine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SoundAssetKey } from "../assets/asset-keys";
import type { AssetRegistry } from "../assets/asset-registry";
import {
  EventManager,
  GameEvents,
  type ProjectileHitPayload,
  type Unsubscribe,
} from "./event-manager";

export type SoundGroupKey =
  | "block_destroyed"
  | "kamikaze_being_hit"
  | "kamikaze_explosion"
  | "player_laser_shoot"
  | "projectile_wall_impact"
  | "static_drone_explosion_hit"
  | "static_drone_laser_shoot";

const SOUND_GROUPS: Record<SoundGroupKey, readonly SoundAssetKey[]> = {
  block_destroyed: ["block_destroyed_1"],
  kamikaze_being_hit: ["kamikaze_being_hit_1"],
  kamikaze_explosion: ["kamikaze_explosion_1"],
  player_laser_shoot: ["player_laser_shoot_1"],
  projectile_wall_impact: ["projectile_wall_impact_1"],
  static_drone_explosion_hit: ["static_drone_explosion_hit_1"],
  static_drone_laser_shoot: ["static_drone_laser_shoot_1"],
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

  private listenerPositionProvider: (() => Vector3) | null = null;
  private masterVolume = 1;
  private muted = false;
  private paused = false;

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
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (Engine.audioEngine) {
      Engine.audioEngine.setGlobalVolume(this.muted ? 0 : this.masterVolume);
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

  private bindGameEvents(): void {
    this.unsubscribers.push(
      EventManager.on(GameEvents.ProjectileHit, (payload: ProjectileHitPayload) => {
        const meshName = payload.mesh.name.toLowerCase();

        if (!meshName.includes("player")) {
          this.playSpatialGroupSfx("projectile_wall_impact", payload.point, {
            volume: 0.85,
            pitchJitter: 0.05,
            maxDistance: 145,
          });
        }
      })
    );
  }
}
