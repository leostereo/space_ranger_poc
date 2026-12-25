import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

import type { CannonPlatformConfig, UnitBuilderFn } from "../unit-builder.types";
import type { EnemySpawn } from "../level-definition";

// Constantes alineadas con parametric-path.builder.ts
const TUBE_WIDTH_SCALE = 1.5;
const TUBE_RADIUS = 8 * TUBE_WIDTH_SCALE; // 12
const TUBE_AXIS_OFFSET_Y = 4.8 * TUBE_WIDTH_SCALE; // 7.2
const TUNNEL_CLEAR_HEIGHT = TUBE_RADIUS + TUBE_AXIS_OFFSET_Y - 0.5; // 18.7m
const DEFAULT_CANNON_HEIGHT = TUNNEL_CLEAR_HEIGHT * 0.5; // ~9.35m (mitad del alto del túnel)

const TRACK_WALL_OVERLAP = 0.15;
const TRACK_HALF_WIDTH = Math.sqrt(TUBE_RADIUS ** 2 - TUBE_AXIS_OFFSET_Y ** 2) + TRACK_WALL_OVERLAP;
const DEFAULT_WIDTH = TRACK_HALF_WIDTH * 2; // ~19.5m (mismo ancho que el parametric_path)
const PLATFORM_THICKNESS = 0.6;

/** Helper puro reutilizable tanto en el builder como en createPreCalculatedSpawns */
export function computeCannonSpawnOnPlatform(
  unitId: string,
  unitLength: number,
  currentPosition: Vector3,
  forwardDirection: Vector3,
  config?: CannonPlatformConfig,
): EnemySpawn {
  const ratio = Math.max(0.05, Math.min(0.95, config?.longitudinalRatio ?? 0.5));
  const lateralOffset = config?.lateralOffset ?? 0;
  const aimAtPlayer = config?.aimAtPlayer ?? true;
  const pedestalHeight = config?.height ?? DEFAULT_CANNON_HEIGHT;

  const spawnPos = currentPosition
    .add(forwardDirection.scale(unitLength * ratio))
    .add(new Vector3(lateralOffset, pedestalHeight, 0));

  const forward = aimAtPlayer ? forwardDirection.scale(-1) : forwardDirection.clone();

  return {
    position: spawnPos,
    forward,
    groupId: unitId,
    placement: config?.placement ?? "top",
    can_destroy: config?.can_destroy ?? true,
    sphere_size_min: config?.sphere_size_min,
    sphere_size_max: config?.sphere_size_max,
    emiter_rate: config?.emiter_rate,
    forward_force: config?.forward_force,
    oscillation_angle: config?.oscillation_angle,
    oscillation_speed: config?.oscillation_speed,
    fireDelaySeconds: config?.fireDelaySeconds,
  };
}

export const buildCannonPlatform: UnitBuilderFn = (
  scene,
  unit,
  currentPosition,
  forwardDirection,
  registry,
) => {
  const config = unit.cannonConfig;
  const width = config?.width ?? DEFAULT_WIDTH;
  const pedestalHeight = config?.height ?? DEFAULT_CANNON_HEIGHT;
  const halfLengthVector = forwardDirection.scale(unit.length * 0.5);
  const centerPosition = currentPosition.add(halfLengthVector);

  const floorMaterial = registry.getMaterial("static-drone-body");
  const pedestalMaterial = registry.getMaterial("sentinel-drone-accent");

  const meshes: Mesh[] = [];

  // 1. Plataforma principal (mismo ancho y rasante Y que el parametric_path)
  const floor = MeshBuilder.CreateBox(
    `${unit.id}-floor`,
    { width, height: PLATFORM_THICKNESS, depth: unit.length },
    scene,
  );
  floor.position.copyFrom(centerPosition);
  floor.position.y -= PLATFORM_THICKNESS * 0.5;
  floor.material = floorMaterial;
  floor.checkCollisions = true;
  meshes.push(floor);

  // 2. Columna / pedestal hasta la mitad del alto del túnel (9.35m)
  const cannonSpawn = computeCannonSpawnOnPlatform(
    unit.id,
    unit.length,
    currentPosition,
    forwardDirection,
    config,
  );

  const pedestal = MeshBuilder.CreateBox(
    `${unit.id}-pedestal`,
    { width: 2.4, height: pedestalHeight, depth: 2.4 },
    scene,
  );
  pedestal.position.set(
    cannonSpawn.position.x,
    currentPosition.y + pedestalHeight * 0.5,
    cannonSpawn.position.z,
  );
  pedestal.material = pedestalMaterial;
  pedestal.checkCollisions = true;
  meshes.push(pedestal);

  return {
    centerPosition,
    meshes,
    enemySpawns: [cannonSpawn],
    nextPosition: currentPosition.add(forwardDirection.scale(unit.length)),
  };
};
