import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";

export interface BombCannonModel {
  root: TransformNode;
  visual: TransformNode;
  barrel: TransformNode;
  muzzle: TransformNode;
  meshes: AbstractMesh[];
}

export function buildBombCannonModel(
  scene: Scene,
  id: string,
  materials: { body: Material; accent: Material },
  position: Vector3,
  forward: Vector3,
  _pitchToForward: boolean,
): BombCannonModel {
  const root = new TransformNode(`${id}_root`, scene);
  root.position.copyFrom(position);

  const flatForward = new Vector3(forward.x, 0, forward.z);
  if (flatForward.lengthSquared() > 0.0001) {
    root.lookAt(position.add(flatForward.normalize()));
  }

  const visual = new TransformNode(`${id}_visual`, scene);
  visual.parent = root;

  const meshes: AbstractMesh[] = [];

  // Base anclada al suelo
  const base = MeshBuilder.CreateCylinder(
    `${id}_base`,
    { height: 0.35, diameterTop: 1.1, diameterBottom: 1.35, tessellation: 12 },
    scene,
  );
  base.position.y = 0.175;
  base.material = materials.body;
  base.parent = visual;
  meshes.push(base);

  // Torreta giratoria / soporte del tubo
  const turret = MeshBuilder.CreateBox(
    `${id}_turret`,
    { width: 0.85, height: 0.55, depth: 0.85 },
    scene,
  );
  turret.position.y = 0.55;
  turret.material = materials.body;
  turret.parent = visual;
  meshes.push(turret);

  // Pivote del cañón (se inclina según placement "top" o "bottom")
  const barrel = new TransformNode(`${id}_barrel`, scene);
  barrel.position.set(0, 0.72, 0.1);
  barrel.parent = visual;

  const tube = MeshBuilder.CreateCylinder(
    `${id}_tube`,
    { height: 1.25, diameter: 0.58, tessellation: 14 },
    scene,
  );
  tube.rotation.x = Math.PI / 2;
  tube.position.z = 0.45;
  tube.material = materials.accent;
  tube.parent = barrel;
  meshes.push(tube);

  const ring = MeshBuilder.CreateTorus(
    `${id}_muzzle_ring`,
    { diameter: 0.62, thickness: 0.08, tessellation: 14 },
    scene,
  );
  ring.position.z = 1.05;
  ring.material = materials.body;
  ring.parent = barrel;
  meshes.push(ring);

  // Punto de salida de la bomba
  const muzzle = new TransformNode(`${id}_muzzle`, scene);
  muzzle.position.set(0, 0, 1.25);
  muzzle.parent = barrel;

  for (const m of meshes) {
    m.isPickable = true;
    m.checkCollisions = true;
  }

  return { root, visual, barrel, muzzle, meshes: meshes as any };
}
