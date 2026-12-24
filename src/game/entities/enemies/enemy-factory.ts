import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

import type { AssetRegistry } from "../../assets/asset-registry";
import type { EnemySpawn, EnemySpawns, EnemyType } from "../../levels/level-definition";
import { DummyTarget } from "./dummy-target";
import type { Enemy } from "./enemy";
import { EnemiesManager } from "./enemies-manager";
import type { NavigationService } from "../../navigation/navigation-service";
import { FlyingSentinelDrone } from "./flying-sentinel/flying-sentinel-drone";
import { SentinelDrone } from "./sentinel/sentinel-drone";
import { StaticDrone } from "./drone/static-drone/static-drone";
import { RaycastDummy } from "./raycast-dummy";
import { DummyKamikazeDrone } from "./dummy-kamikaze-drone/dummy-kamikaze-drone";
import { BombCannon } from "./bomb-cannon/bomb-cannon"
export interface EnemyDeps {
  readonly scene: Scene;
  readonly registry: AssetRegistry;
  /** ¿Esta malla es del jugador (o de su board)? Los enemigos que disparan lo usan para saber si lo alcanzaron. */
  readonly isPlayerMesh: (mesh: AbstractMesh) => boolean;
  /** Puntos navegables para los enemigos que se mueven solos. */
  readonly navigation: NavigationService;
}

type EnemyBuilder = (spawn: EnemySpawn, id: string, deps: EnemyDeps) => Enemy;

/** Un builder por tipo de enemigo. Para agregar uno: crear la clase y registrarla acá. */
const ENEMY_BUILDERS: Readonly<Partial<Record<EnemyType, EnemyBuilder>>> = {
  dummyTarget: (spawn, id, deps) => new DummyTarget(id, spawn.position, deps),
  staticDrone: (spawn, id, deps) => new StaticDrone(id, spawn, deps),
  sentinelDrone: (spawn, id, deps) => new SentinelDrone(id, spawn, deps),
  flyingSentinel: (spawn, id, deps) => new FlyingSentinelDrone(id, spawn, deps),
  raycastDummy: (spawn, id, deps) => new RaycastDummy(id, spawn, deps),
  dummyKamikazeDrone: (spawn, id, deps) => new DummyKamikazeDrone(id, spawn, deps),
  bombCannon: (spawn, id, deps) => new BombCannon(id, spawn, deps),
};

/** Crea todos los enemigos que pide el nivel (por categoría) y los deja registrados en un EnemiesManager. */
export function createEnemiesManager(spawns: EnemySpawns, deps: EnemyDeps): EnemiesManager {
  const manager = new EnemiesManager();
  try {
    for (const [type, entries] of Object.entries(spawns) as [EnemyType, readonly EnemySpawn[] | undefined][]) {
      if (!entries || entries.length === 0) {
        continue;
      }
      const build = ENEMY_BUILDERS[type];
      if (!build) {
        throw new Error(`[createEnemiesManager] there is no builder registered for the enemy "${type}"`);
      }


      entries.forEach((spawn, index) => {
        const enemy = build(spawn, `${type}-${index + 1}`, deps);

        // Asociación del Group ID
        if ((spawn as any).groupId) {
          enemy.groupId = (spawn as any).groupId;
        }

        // 🟢 CORRECCIÓN DE ARRANQUE:
        // Forzamos a que el dron nazca deshabilitado en Babylon si pertenece a un sector de Culling
        const rootNode = (enemy as any).root;
        if (rootNode && enemy.groupId && enemy.groupId === "bridge_zone_1") {
          rootNode.setEnabled(false);

          const debugCone = (enemy as any).debugConeMesh;
          if (debugCone) debugCone.isVisible = false;
        }

        manager.add(enemy);
      });

    }
  } catch (error) {
    manager.dispose(); // no dejar enemigos a medio crear
    throw error;
  }
  return manager;
}