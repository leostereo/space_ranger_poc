import { Ray } from "@babylonjs/core/Culling/ray";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";

import { EventManager, GameEvents, type ProjectileHitPayload } from "@/game/services/event-manager";
import { ExplosionFX } from "@/game/utils/explosion-fx";
import type { EnemySpawn } from "../../../levels/level-definition";
import { DroneBase } from "../drone/drone-base";
import { shatterDroneParts } from "../drone/drone-shatter";
import type { EnemyDeps } from "../enemy-factory";
import { buildBombCannonModel } from "./bomb-cannon-model";
import { RollingBomb } from "./rolling-bomb";

export type BombCannonState = "Calibrating" | "Idle" | "Charging" | "Firing" | "Cooldown" | "Depleted" | "Destroyed";

const BASE_CHARGE_DURATION = 0.45;
const BASE_COOLDOWN_DURATION = 0.35;
const DEFAULT_EMITER_RATE = 3.0;
const DEFAULT_SPHERE_SIZE = 0.68;
const DEFAULT_FORWARD_FORCE_TOP = 10.0;
const DEFAULT_FORWARD_FORCE_BOTTOM = 14.0;
const DEFAULT_VERTICAL_VEL_TOP = -2.0;
const DEFAULT_VERTICAL_VEL_BOTTOM = 11.5;
const DEFAULT_OSCILLATION_SPEED = 1.6;

export class BombCannon extends DroneBase {
  private readonly deps: EnemyDeps;
  private readonly placement: "top" | "bottom";
  private readonly canDestroy: boolean;
  private readonly sphereSizeMin: number;
  private readonly sphereSizeMax: number;
  private readonly emiterRate: number;
  private readonly forwardForce: number;
  private readonly oscillationAngleRad: number;
  private readonly oscillationSpeed: number;

  private readonly chargeDuration: number;
  private readonly cooldownDuration: number;
  private readonly idleDuration: number;

  private state: BombCannonState = "Calibrating";
  private stateTimer = 0;
  private oscillationTime = 0;
  private bombCounter = 0;
  private readonly activeBombs: RollingBomb[] = [];
  private barrelNode: TransformNode | null = null;

  constructor(id: string, spawn: EnemySpawn, deps: EnemyDeps) {
    let capturedBarrel: TransformNode | null = null;

    super(id, "bombCannon", spawn, deps, {
      accentMaterial: "sentinel-drone-accent",
      pitchToForward: false,
      spawnAtExactPosition: true,
      armed: false,
      customModelBuilder: (scene, modelId, materials, position, forward, pitchToForward) => {
        const model = buildBombCannonModel(scene, modelId, materials, position, forward, pitchToForward);
        capturedBarrel = model.barrel;
        return model;
      },
    });

    this.deps = deps;
    this.barrelNode = capturedBarrel;

    this.canDestroy = spawn.can_destroy ?? true;
    this.sphereSizeMin = Math.max(0.15, spawn.sphere_size_min ?? DEFAULT_SPHERE_SIZE);
    const rawMax = spawn.sphere_size_max ?? spawn.shpere_size_max ?? this.sphereSizeMin;
    this.sphereSizeMax = Math.max(this.sphereSizeMin, rawMax);

    // Respeta 0 explícito; si es undefined/null usa DEFAULT_EMITER_RATE
    this.emiterRate = spawn.emiter_rate !== undefined ? Math.max(0, spawn.emiter_rate) : DEFAULT_EMITER_RATE;

    // Calculamos tiempos de fase para que (idle + charge + cooldown) === emiterRate exacto
    if (this.emiterRate === 0) {
      this.chargeDuration = BASE_CHARGE_DURATION;
      this.cooldownDuration = BASE_COOLDOWN_DURATION;
      this.idleDuration = 0;
    } else if (this.emiterRate < BASE_CHARGE_DURATION + BASE_COOLDOWN_DURATION) {
      this.chargeDuration = this.emiterRate * 0.5;
      this.cooldownDuration = this.emiterRate * 0.5;
      this.idleDuration = 0;
    } else {
      this.chargeDuration = BASE_CHARGE_DURATION;
      this.cooldownDuration = BASE_COOLDOWN_DURATION;
      this.idleDuration = this.emiterRate - this.chargeDuration - this.cooldownDuration;
    }

    this.placement = spawn.placement ?? this.detectTunnelPlacement();
    const defaultForce = this.placement === "top" ? DEFAULT_FORWARD_FORCE_TOP : DEFAULT_FORWARD_FORCE_BOTTOM;
    this.forwardForce = Math.max(0, spawn.forward_force ?? defaultForce);

    const angleDeg = Math.abs(spawn.oscillation_angle ?? 0);
    this.oscillationAngleRad = (angleDeg * Math.PI) / 180;
    this.oscillationSpeed = Math.max(0.1, spawn.oscillation_speed ?? DEFAULT_OSCILLATION_SPEED);

    // Desfase inicial opcional antes del primer ciclo
    this.stateTimer = spawn.fireDelaySeconds ?? 0;
  }

  protected override onHit(hit: ProjectileHitPayload): void {
    if (!this.canDestroy) return;
    super.onHit(hit);
  }

  private detectTunnelPlacement(): "top" | "bottom" {
    const scene = this.deps.scene;
    const forward = this.root.forward.normalizeToNew();
    const origin = this.root.position.add(new Vector3(0, 0.8, 0));

    const hitDown = scene.pickWithRay(new Ray(origin, forward.add(new Vector3(0, -0.5, 0)).normalize(), 8));
    return hitDown && hitDown.hit ? "bottom" : "top";
  }

  private calibrateBarrel(): void {
    if (!this.barrelNode) return;
    this.barrelNode.rotation.x = this.placement === "top" ? 0.22 : -0.72;
  }

  protected override onThink(deltaTime: number, playerPosition: Vector3): void {
    for (let i = this.activeBombs.length - 1; i >= 0; i--) {
      const bomb = this.activeBombs[i];
      if (!bomb.isAlive) {
        this.activeBombs.splice(i, 1);
        continue;
      }
      bomb.update(deltaTime, playerPosition);
    }

    if (this.state === "Depleted" || !this.root.isEnabled()) {
      return;
    }

    if (this.oscillationAngleRad > 0) {
      this.oscillationTime += deltaTime * this.oscillationSpeed;
      this.visual.rotation.y = Math.sin(this.oscillationTime) * this.oscillationAngleRad;
    }

    switch (this.state) {
      case "Calibrating":
        this.calibrateBarrel();
        this.state = "Idle";
        break;

      case "Idle":
        this.stateTimer -= deltaTime;
        if (this.stateTimer <= 0) {
          this.state = "Charging";
          this.stateTimer = this.chargeDuration;
          this.setFlash(true);
        }
        break;

      case "Charging": {
        this.stateTimer -= deltaTime;
        if (this.barrelNode && this.chargeDuration > 0) {
          const progress = 1 - Math.max(0, this.stateTimer / this.chargeDuration);
          this.barrelNode.position.z = 0.1 - progress * 0.22;
        }
        if (this.stateTimer <= 0) {
          this.setFlash(false);
          this.state = "Firing";
        }
        break;
      }

      case "Firing":
        if (this.barrelNode) {
          this.barrelNode.position.z = 0.18;
        }
        this.spawnBomb();
        this.state = "Cooldown";
        this.stateTimer = this.cooldownDuration;
        break;

      case "Cooldown":
        this.stateTimer -= deltaTime;
        if (this.barrelNode) {
          this.barrelNode.position.z = 0.1;
        }
        if (this.stateTimer <= 0) {
          if (this.emiterRate === 0) {
            this.state = "Depleted";
          } else {
            this.state = "Idle";
            this.stateTimer = this.idleDuration;
          }
        }
        break;
    }
  }

  private getRandomBombDiameter(): number {
    if (this.sphereSizeMax <= this.sphereSizeMin) {
      return this.sphereSizeMin;
    }
    return this.sphereSizeMin + Math.random() * (this.sphereSizeMax - this.sphereSizeMin);
  }

  private spawnBomb(): void {
    this.bombCounter += 1;
    this.muzzle.computeWorldMatrix(true);
    const spawnPos = this.muzzle.getAbsolutePosition().clone();

    const muzzleForward = this.muzzle.forward;
    const aimForward = new Vector3(muzzleForward.x, 0, muzzleForward.z);
    if (aimForward.lengthSquared() > 0.0001) {
      aimForward.normalize();
    } else {
      aimForward.copyFrom(this.root.forward).normalize();
    }

    const diameter = this.getRandomBombDiameter();
    const verticalVelocity = this.placement === "top" ? DEFAULT_VERTICAL_VEL_TOP : DEFAULT_VERTICAL_VEL_BOTTOM;

    const initialVelocity = aimForward.scale(this.forwardForce).add(new Vector3(0, verticalVelocity, 0));

    const bomb = new RollingBomb({
      id: `${this.id}_bomb_${this.bombCounter}`,
      scene: this.deps.scene,
      spawnPosition: spawnPos,
      initialVelocity,
      diameter,
      isPlayerMesh: this.deps.isPlayerMesh,
    });

    this.activeBombs.push(bomb);

    EventManager.emit(GameEvents.SomeExplosion, {
      position: spawnPos,
      source: "cannon_shot",
    });
  }

  protected override onPause(): void {
    for (const bomb of this.activeBombs) bomb.pause();
  }

  protected override onResume(): void {
    for (const bomb of this.activeBombs) bomb.resume();
  }

  protected override onGameOver(): void {
    this.disposeActiveBombs();
  }

  protected override onDestroyed(): void {
    this.state = "Destroyed";
    if (this.root && !this.root.isDisposed()) {
      ExplosionFX.spawn(this.root.position);
      shatterDroneParts(this.root.getScene(), this.root);
      EventManager.emit(GameEvents.SomeExplosion, {
        position: this.root.position.clone(),
        source: "bomb_cannon",
      });
    }
    this.disposeActiveBombs();
    super.onDestroyed();
  }

  protected override onDispose(): void {
    this.disposeActiveBombs();
    super.onDispose();
  }

  private disposeActiveBombs(): void {
    for (const bomb of this.activeBombs) bomb.dispose();
    this.activeBombs.length = 0;
  }
}
