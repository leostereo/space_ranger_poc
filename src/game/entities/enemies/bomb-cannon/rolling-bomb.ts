import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Ray } from "@babylonjs/core/Culling/ray";
import { PhysicsAggregate, PhysicsShapeType } from "@babylonjs/core/Physics/v2";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";

import { EventManager, GameEvents, type ProjectileHitPayload } from "@/game/services/event-manager";
import { ExplosionFX } from "@/game/utils/explosion-fx";

const DEFAULT_BOMB_DIAMETER = 0.68;
const BOMB_LIFETIME_SECONDS = 12.0;
const BOMB_DAMAGE = 1;
const MAX_LINEAR_SPEED = 36.0;
const BOMB_GRAVITY_FACTOR = 2.4; // Multiplicador de gravedad para caída pesada


export interface RollingBombOptions {
  readonly id: string;
  readonly scene: Scene;
  readonly spawnPosition: Vector3;
  readonly initialVelocity: Vector3;
  readonly diameter?: number;
  readonly isPlayerMesh: (mesh: AbstractMesh) => boolean;
}

export class RollingBomb {
  private readonly mesh: Mesh;
  private readonly material: StandardMaterial;
  private readonly aggregate: PhysicsAggregate;
  private readonly isPlayerMesh: (mesh: AbstractMesh) => boolean;
  private readonly id: string;
  private readonly radius: number;
  private readonly playerHitRadiusSq: number;

  private lifetime = BOMB_LIFETIME_SECONDS;
  private detonated = false;
  private disposed = false;
  private paused = false;
  private savedLinearVel = Vector3.Zero();
  private savedAngularVel = Vector3.Zero();

  private readonly onProjectileHitBound: (payload: ProjectileHitPayload) => void;

 constructor(options: RollingBombOptions) {
    this.id = options.id;
    this.isPlayerMesh = options.isPlayerMesh;

    const diameter = Math.max(0.15, options.diameter ?? DEFAULT_BOMB_DIAMETER);
    this.radius = diameter * 0.5;
    // Ajustamos el radio de proximidad al jugador proporcionalmente al tamaño de la esfera
    const hitRadius = this.radius + 1.0;
    this.playerHitRadiusSq = hitRadius * hitRadius;

    this.mesh = MeshBuilder.CreateSphere(
      `${options.id}_mesh`,
      { diameter, segments: 12 },
      options.scene,
    );
    this.mesh.position.copyFrom(options.spawnPosition);
    this.mesh.isPickable = true;

    this.material = new StandardMaterial(`${options.id}_mat`, options.scene);
    this.material.diffuseColor = new Color3(0.12, 0.13, 0.16);
    this.material.emissiveColor = new Color3(0.85, 0.25, 0.05);
    this.mesh.material = this.material;

    const sizeRatio = diameter / DEFAULT_BOMB_DIAMETER;
    const mass = Math.max(15.0, 45.0 * Math.pow(sizeRatio, 3));

    this.aggregate = new PhysicsAggregate(
      this.mesh,
      PhysicsShapeType.SPHERE,
      {
        mass,
        restitution: 0.45, // Rebote medio-alto, con caída rápida por gravityFactor = 2.4
        friction: 0.58,    // Equilibrio entre rodar y conservar velocidad al rebotar
      },
      options.scene,
    );

    this.aggregate.body.setGravityFactor(BOMB_GRAVITY_FACTOR);
    this.aggregate.body.setLinearDamping(0.03);  // Menos resistencia al aire al caer
    this.aggregate.body.setAngularDamping(0.12); // Mantiene inercia de rodado
    this.aggregate.body.setLinearVelocity(options.initialVelocity);

    this.onProjectileHitBound = (hit: ProjectileHitPayload) => {
      if (!this.isAlive) return;
      if (hit.mesh === this.mesh) {
        this.detonate(hit.point ?? this.mesh.position);
      }
    };
    EventManager.on(GameEvents.ProjectileHit, this.onProjectileHitBound);
  }

  get isAlive(): boolean {
    return !this.detonated && !this.disposed;
  }

  update(deltaTime: number, playerPosition: Vector3): void {
    if (!this.isAlive || this.paused) return;

    this.lifetime -= deltaTime;
    if (this.lifetime <= 0) {
      this.detonate(this.mesh.position);
      return;
    }

    // Limitar velocidad máxima en túneles estrechos para evitar tunneling
    const vel = this.aggregate.body.getLinearVelocity();
    const speedSq = vel.lengthSquared();
    if (speedSq > MAX_LINEAR_SPEED * MAX_LINEAR_SPEED) {
      const clamped = vel.normalizeToNew().scale(MAX_LINEAR_SPEED);
      this.aggregate.body.setLinearVelocity(clamped);
    }

    // Pulso visual de mecha
    const pulse = 0.5 + 0.5 * Math.sin(this.lifetime * 14);
    this.material.emissiveColor.set(0.65 + pulse * 0.35, 0.15 + pulse * 0.2, 0.02);

    // 1. Verificar impacto contra escudo o jugador mediante raycast corto en dirección de movimiento
    if (speedSq > 0.05) {
      const dir = vel.normalizeToNew();
      const ray = new Ray(this.mesh.position, dir, this.radius + 0.35);
      const hit = this.mesh.getScene().pickWithRay(ray, (m) => {
        if (m === this.mesh) return false;
        const name = m.name.toLowerCase();
        if (name.includes("shield") && m.isEnabled() && m.isVisible) return true;
        return this.isPlayerMesh(m);
      });

      if (hit && hit.hit && hit.pickedMesh) {
        this.emitPlayerImpact(hit.pickedMesh, dir);
        this.detonate(hit.pickedPoint ?? this.mesh.position);
        return;
      }
    }

    // 2. Fallback por proximidad directa al centro del jugador
    if (Vector3.DistanceSquared(this.mesh.position, playerPosition) <= this.playerHitRadiusSq) {
      const dir = playerPosition.subtract(this.mesh.position).normalize();
      this.emitPlayerImpact(this.mesh, dir);
      this.detonate(this.mesh.position);
    }
  }

  private emitPlayerImpact(hitMesh: AbstractMesh, direction: Vector3): void {
    EventManager.emit(GameEvents.KamikazeImpact, {
      damage: BOMB_DAMAGE,
      direction,
      sourceId: this.id,
      position: this.mesh.position.clone(),
      hitMesh,
    });
  }

  pause(): void {
    if (this.paused || !this.isAlive) return;
    this.paused = true;
    this.savedLinearVel.copyFrom(this.aggregate.body.getLinearVelocity());
    this.savedAngularVel.copyFrom(this.aggregate.body.getAngularVelocity());
    this.aggregate.body.setLinearVelocity(Vector3.Zero());
    this.aggregate.body.setAngularVelocity(Vector3.Zero());
    this.aggregate.body.setGravityFactor(0);
  }

  resume(): void {
    if (!this.paused || !this.isAlive) return;
    this.paused = false;
    this.aggregate.body.setGravityFactor(BOMB_GRAVITY_FACTOR);
    this.aggregate.body.setLinearVelocity(this.savedLinearVel);
    this.aggregate.body.setAngularVelocity(this.savedAngularVel);
  }

  detonate(position: Vector3): void {
    if (!this.isAlive) return;
    this.detonated = true;

    const explosionPos = position.clone();
    ExplosionFX.spawn(explosionPos);
    EventManager.emit(GameEvents.SomeExplosion, {
      position: explosionPos,
      source: "bomb_cannon",
    });

    this.dispose();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    EventManager.off(GameEvents.ProjectileHit, this.onProjectileHitBound);
    this.aggregate.dispose();
    this.mesh.dispose(false, false);
    this.material.dispose();
  }
}
