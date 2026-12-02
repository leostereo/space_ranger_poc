import { TransformNode } from "@babylonjs/core";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";

interface DebrisPiece {
  mesh: AbstractMesh;
  velocity: Vector3;
  angularVelocity: Vector3;
  initialScale: Vector3;
  elapsed: number;
  duration: number;
}

const GRAVITY = 22;
const MIN_SPEED = 5;
const MAX_SPEED = 11;
const MIN_DURATION = 0.55;
const MAX_DURATION = 0.85;

// Estado único por escena: cero overhead si no hay drones explotando
const activeDebrisByScene = new WeakMap<Scene, DebrisPiece[]>();
const activeObserverByScene = new WeakMap<Scene, Observer<Scene>>();

export function shatterDroneParts(scene: Scene, root: TransformNode): void {
  const center = root.getAbsolutePosition().clone();
  const childMeshes = root.getChildMeshes(false); // TransformNode también devuelve AbstractMesh[]
  if (childMeshes.length === 0) return;

  let list = activeDebrisByScene.get(scene);
  if (!list) {
    list = [];
    activeDebrisByScene.set(scene, list);
  }

  for (const mesh of childMeshes) {
    if (mesh.isDisposed() || !mesh.isEnabled()) continue;

    // Capturar transform mundial antes de desparentar
    mesh.computeWorldMatrix(true);
    const worldPos = mesh.getAbsolutePosition().clone();
    const worldScale = mesh.absoluteScaling.clone();

    mesh.setParent(null);
    mesh.position.copyFrom(worldPos);
    mesh.scaling.copyFrom(worldScale);
    mesh.isPickable = false;
    mesh.checkCollisions = false;

    // Dirección radial desde el centro del dron + componente ascendente
    const dir = worldPos.subtract(center);
    if (dir.lengthSquared() < 0.0001) {
      dir.set(Math.random() - 0.5, 0.5, Math.random() - 0.5);
    }
    dir.normalize();
    dir.y = Math.abs(dir.y) * 0.6 + 0.45;
    dir.normalize();

    const speed = MIN_SPEED + Math.random() * (MAX_SPEED - MIN_SPEED);

    list.push({
      mesh,
      velocity: dir.scale(speed),
      angularVelocity: new Vector3(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
      ),
      initialScale: worldScale,
      elapsed: 0,
      duration: MIN_DURATION + Math.random() * (MAX_DURATION - MIN_DURATION),
    });
  }

  // Registrar el loop solo si no estaba corriendo
  if (!activeObserverByScene.has(scene) && list.length > 0) {
    const observer = scene.onBeforeRenderObservable.add(() => {
      const dt = Math.min(scene.getEngine().getDeltaTime() * 0.001, 0.05);
      const pieces = activeDebrisByScene.get(scene);
      if (!pieces) return;

      for (let i = pieces.length - 1; i >= 0; i--) {
        const p = pieces[i];
        p.elapsed += dt;

        if (p.elapsed >= p.duration || p.mesh.isDisposed()) {
          if (!p.mesh.isDisposed()) {
            // false, false = libera el mesh pero conserva materiales compartidos
            p.mesh.dispose(false, false);
          }
          pieces.splice(i, 1);
          continue;
        }

        // Balística y giro
        p.velocity.y -= GRAVITY * dt;
        p.mesh.position.addInPlaceFromFloats(
          p.velocity.x * dt,
          p.velocity.y * dt,
          p.velocity.z * dt,
        );
        p.mesh.rotation.addInPlaceFromFloats(
          p.angularVelocity.x * dt,
          p.angularVelocity.y * dt,
          p.angularVelocity.z * dt,
        );

        // Encogimiento suave en el último 40% de vida para desaparecer limpio
        const lifeRatio = p.elapsed / p.duration;
        if (lifeRatio > 0.6) {
          const shrink = 1 - (lifeRatio - 0.6) / 0.4;
          p.mesh.scaling.copyFrom(p.initialScale).scaleInPlace(Math.max(0, shrink));
        }
      }

      // Auto-limpieza: cuando no quedan piezas, se elimina el observer
      if (pieces.length === 0) {
        scene.onBeforeRenderObservable.remove(observer);
        activeObserverByScene.delete(scene);
      }
    });

    activeObserverByScene.set(scene, observer);
  }
}
