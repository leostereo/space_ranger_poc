import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Curve3 } from "@babylonjs/core/Maths/math.path";
import { CreateTube } from "@babylonjs/core/Meshes/Builders/tubeBuilder";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type {
  BombTunnelConfig,
  UnitBuilderFn,
} from "../unit-builder.types";
import type { EnemySpawn } from "../level-definition";

import { createTrackMesh } from "../procedural/track-builder";
import {
  UNIT,
  createJumpBar,
  createDodgePillar,
  createDodgeWall,
  createBreakableBox,
} from "../procedural/obstacle-builder";

const TUBE_WIDTH_SCALE = 1.5;
const TUBE_RADIUS = 8 * TUBE_WIDTH_SCALE; // 12m
const TUBE_AXIS_OFFSET_Y = 4.8 * TUBE_WIDTH_SCALE; // 7.2m
const TUNNEL_CLEAR_HEIGHT = TUBE_RADIUS + TUBE_AXIS_OFFSET_Y - 0.5; // 18.7m
const DEFAULT_CANNON_HEIGHT = TUNNEL_CLEAR_HEIGHT * 0.5; // ~9.35m

const TRACK_WALL_OVERLAP = 0.5;
const TRACK_HALF_WIDTH = TUBE_RADIUS + TRACK_WALL_OVERLAP; // 12.5m (25m de ancho total, sobresale del tubo de radio 12m)
const TRACK_WIDTH = TRACK_HALF_WIDTH * 2;
const TRACK_THICKNESS = 0.4;

const DEFAULT_SLOPE = 0.52; // ~27.5° para que las RollingBomb tomen mucha velocidad
const DEFAULT_CURVE_INTENSITY = 0.30;


export function calculateBombTunnelEndPosition(
  startPosition: Vector3,
  totalLength: number,
  config: BombTunnelConfig
): Vector3 {
  const points = generateControlPoints(startPosition, totalLength, config);
  const spline = Curve3.CreateCatmullRomSpline(points, 16, false);
  const trackPoints = spline.getPoints();
  return trackPoints[trackPoints.length - 1].clone();
}

export function computeCannonSpawnInBombTunnel(
  unitId: string,
  unitLength: number,
  startPosition: Vector3,
  config: BombTunnelConfig
): EnemySpawn | null {
  if (!config.cannon) return null;

  const points = generateControlPoints(startPosition, unitLength, config);
  const spline = Curve3.CreateCatmullRomSpline(points, 16, false);
  const trackPoints = spline.getPoints();

  const c = config.cannon;
  const height = c.height ?? DEFAULT_CANNON_HEIGHT;
  const lateralOffset = c.lateralOffset ?? 0;

  if (c.position === "start") {
    const p0 = trackPoints[2];
    const p1 = trackPoints[3];
    const tangent = p1.subtract(p0).normalize();
    const right = new Vector3(tangent.z, 0, -tangent.x).normalize();

    return {
      position: p0.add(right.scale(lateralOffset)).add(new Vector3(0, height, 0)),
      forward: new Vector3(tangent.x, 0, tangent.z).normalize(),
      groupId: unitId,
      placement: c.placement ?? "top",
      can_destroy: c.can_destroy ?? false,
      sphere_size_min: c.sphere_size_min,
      sphere_size_max: c.sphere_size_max,
      emiter_rate: c.emiter_rate,
      forward_force: c.forward_force,
      oscillation_angle: c.oscillation_angle,
      oscillation_speed: c.oscillation_speed,
      fireDelaySeconds: c.fireDelaySeconds,
    };
  } else {
    const lastIdx = trackPoints.length - 1;
    const pEnd = trackPoints[Math.max(1, lastIdx - 2)];
    const pPrev = trackPoints[Math.max(0, lastIdx - 3)];
    const tangent = pEnd.subtract(pPrev).normalize();
    const right = new Vector3(tangent.z, 0, -tangent.x).normalize();

    return {
      position: pEnd.add(right.scale(lateralOffset)).add(new Vector3(0, height, 0)),
      forward: new Vector3(-tangent.x, 0, -tangent.z).normalize(),
      groupId: unitId,
      placement: c.placement ?? "top",
      can_destroy: c.can_destroy ?? true,
      sphere_size_min: c.sphere_size_min,
      sphere_size_max: c.sphere_size_max,
      emiter_rate: c.emiter_rate,
      forward_force: c.forward_force,
      oscillation_angle: c.oscillation_angle,
      oscillation_speed: c.oscillation_speed,
      fireDelaySeconds: c.fireDelaySeconds,
    };
  }
}

function generateControlPoints(
  startPosition: Vector3,
  totalLength: number,
  config: BombTunnelConfig
): Vector3[] {
  const controlPoints: Vector3[] = [startPosition.clone()];
  let lastPoint = startPosition.clone();

  const baseSlope = config.defaultSlope ?? DEFAULT_SLOPE;
  const baseCurve = config.defaultCurveIntensity ?? DEFAULT_CURVE_INTENSITY;

  const totalCount = Math.max(
    1,
    config.segments.reduce((acc, s) => acc + (s.count ?? 1), 0)
  );
  const segLen = totalLength / totalCount;

  for (const seg of config.segments) {
    const count = seg.count ?? 1;
    const slope = seg.slope ?? baseSlope;
    const curve = seg.curveIntensity ?? baseCurve;

    for (let i = 0; i < count; i++) {
      let dx = 0;
      let dy = 0;

      if (seg.type.includes("up")) dy = segLen * slope;
      if (seg.type.includes("down")) dy = -segLen * slope;
      if (seg.type.includes("right")) dx = segLen * curve;
      if (seg.type.includes("left")) dx = -segLen * curve;

      lastPoint = lastPoint.add(new Vector3(dx, dy, segLen));
      controlPoints.push(lastPoint.clone());
    }
  }

  return controlPoints;
}

export const buildBombTunnel: UnitBuilderFn = (
  scene,
  unit,
  currentPosition,
  _forwardDirection,
  registry
) => {
  const config = unit.bombTunnelConfig;
  if (!config) {
    throw new Error(`[BombTunnel] Falta bombTunnelConfig en la unidad ${unit.id}`);
  }

  const meshes: Mesh[] = [];
  const enemySpawns: EnemySpawn[] = [];

  // 1. GENERACIÓN DE LA CURVA 3D
  const controlPoints = generateControlPoints(currentPosition, unit.length, config);
  const spline = Curve3.CreateCatmullRomSpline(controlPoints, 16, false);
  const trackPoints = spline.getPoints();

  const nextPosition = trackPoints[trackPoints.length - 1].clone();
  const centerPosition = trackPoints[Math.floor(trackPoints.length / 2)].clone();

  // 2. MATERIALES DESDE ASSET REGISTRY
  const floorMat = registry.getMaterial(config.floorMaterialKey ?? "static-drone-body");
  const tubeMat = registry.getMaterial(config.tubeMaterialKey ?? "sentinel-drone-accent");


  // 3. CONSTRUCCIÓN DEL SUELO
  const floorMesh = createTrackMesh(scene, `${unit.id}-track`, trackPoints, {
    halfWidth: TRACK_HALF_WIDTH,
    thickness: TRACK_THICKNESS,
  });
  floorMesh.material = floorMat;
  floorMesh.checkCollisions = true;
  meshes.push(floorMesh);

  // 4. CONSTRUCCIÓN DEL TÚNEL SIEMPRE CERRADO
  const tubePath = trackPoints
    .filter((_, index) => index % 4 === 0 || index === trackPoints.length - 1)
    .map((point) => new Vector3(point.x, point.y + TUBE_AXIS_OFFSET_Y, point.z));

  const tubeMesh = CreateTube(
    `${unit.id}-tube`,
    {
      path: tubePath,
      radius: TUBE_RADIUS,
      tessellation: 14,
      sideOrientation: Mesh.BACKSIDE,
      cap: Mesh.NO_CAP,
      updatable: false,
    },
    scene
  );

  tubeMesh.material = tubeMat;
  tubeMesh.checkCollisions = true;
  meshes.push(tubeMesh);

  tubeMesh.checkCollisions = true;
  meshes.push(tubeMesh);

  // 5. OBSTÁCULOS OPCIONALES (para frenar/desviar al jugador en subida o bajada)
  const dodgeCount = config.dodgeCount ?? 0;
  const jumpCount = config.jumpCount ?? 0;
  const breakableCount = config.breakableCount ?? 0;
  const hitsRequired = config.breakableHitsRequired ?? 3;
  const totalObstacles = dodgeCount + jumpCount + breakableCount;

  const carriles = [-3.2, 0, 3.2];
  let obstacleSlot = 1;

  const getTransformAtSlot = (
    slot: number,
    lateralX: number
  ): { position: Vector3; headingY: number } | null => {
    if (totalObstacles === 0 || slot > totalObstacles) return null;
    const fraction = slot / (totalObstacles + 1);
    const pointIndex = Math.min(
      trackPoints.length - 2,
      Math.max(1, Math.floor(fraction * (trackPoints.length - 1)))
    );

    const point = trackPoints[pointIndex];
    const nextPoint = trackPoints[pointIndex + 1];
    const tangent = nextPoint.subtract(point).normalize();
    const headingY = Math.atan2(tangent.x, tangent.z);
    const rightVector = new Vector3(Math.cos(headingY), 0, -Math.sin(headingY)).normalize();
    return {
      position: point.add(rightVector.scale(lateralX)),
      headingY,
    };
  };

  for (let i = 0; i < jumpCount; i++) {
    const transform = getTransformAtSlot(obstacleSlot++, 0);
    if (!transform) break;
    meshes.push(
      createJumpBar(scene, registry, {
        name: `${unit.id}-jump-${i}`,
        position: transform.position,
        headingY: transform.headingY,
        trackWidth: TRACK_WIDTH,
      })
    );
  }

  for (let i = 0; i < dodgeCount; i++) {
    const carril = carriles[i % carriles.length];
    if (i % 2 === 0) {
      const transform = getTransformAtSlot(obstacleSlot++, carril);
      if (!transform) break;
      meshes.push(
        createDodgePillar(scene, registry, {
          name: `${unit.id}-pillar-${i}`,
          position: transform.position,
          headingY: transform.headingY,
          widthUnits: 10,
          depthUnits: 10,
        })
      );
    } else {
      const wallWidthUnits = Math.round((TRACK_WIDTH * 0.55) / UNIT);
      const wallWidth = wallWidthUnits * UNIT;
      const side = carril < 0 ? -1 : 1;
      const lateralX = side * (TRACK_HALF_WIDTH - wallWidth / 2);
      const transform = getTransformAtSlot(obstacleSlot++, lateralX);
      if (!transform) break;
      meshes.push(
        createDodgeWall(scene, registry, {
          name: `${unit.id}-wall-${i}`,
          position: transform.position,
          headingY: transform.headingY,
          widthUnits: wallWidthUnits,
          depthUnits: 5,
        })
      );
    }
  }

  for (let i = 0; i < breakableCount; i++) {
    const carril = carriles[(i + 1) % carriles.length];
    const transform = getTransformAtSlot(obstacleSlot++, carril);
    if (!transform) break;
    meshes.push(
      createBreakableBox(scene, registry, {
        name: `${unit.id}-breakable-${i}`,
        position: transform.position,
        headingY: transform.headingY,
        widthUnits: 10,
        depthUnits: 10,
        hitsRequired,
      })
    );
  }

  // 6. SPAWN INTEGRADO DEL BOMBCANNON (Inicio para persecución en bajada, o Final para subida)
  const cannonSpawn = computeCannonSpawnInBombTunnel(unit.id, unit.length, currentPosition, config);
  if (cannonSpawn) {
    enemySpawns.push(cannonSpawn);
  }

  return {
    meshes,
    enemySpawns,
    centerPosition,
    nextPosition,
  };
};
