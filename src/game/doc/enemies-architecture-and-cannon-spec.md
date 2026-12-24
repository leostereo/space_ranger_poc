# Arquitectura de Enemigos y Especificación: Cañón Lanzabombas (`space_ranger_poc`)

Este documento sirve como contexto técnico para implementar e integrar nuevos enemigos en **Babylon.js + Havok**, manteniendo la arquitectura desacoplada basada en `DroneBase`, máquinas de estado finitas (FSM), `EventManager`, `EnemyFactory` y `level-definition.ts`.

---

## 1. Arquitectura Base de Enemigos

Todos los enemigos comparten un ciclo de vida y contratos comunes para integrarse con `EnemiesManager`, `LevelStrategy` y el sistema de combate del jugador (`CharacterBase`).

```mermaid
classDiagram
    class DroneBase {
        #id: string
        #root: TransformNode
        #muzzle?: TransformNode
        +update(deltaTime: number, playerPosition: Vector3)
        #onThink(deltaTime: number, playerPosition: Vector3)*
        #ownsMesh(mesh: AbstractMesh): boolean
        #destroy()
        #onDestroyed()
        #onDispose()
    }

    class StaticDrone {
        -fsm: StaticDroneFsm
        -calibratePositionAndForward()
        -canSeePlayer()
        #onThink()
    }

    class DummyKamikazeDrone {
        -fsm: KamikazeFsm
        -smokeTrail: ParticleSystem
        #onThink()
        #onDestroyed()
    }

    class BombCannon {
        -fsm: BombCannonFsm
        -placement: "top" | "bottom"
        -fireTimer: number
        -spawnBomb()
        #onThink()
    }

    DroneBase <|-- StaticDrone
    DroneBase <|-- DummyKamikazeDrone
    DroneBase <|-- BombCannon
```

### Reglas Estructurales Clave
1. **Propulsión de Posición (`Push`):** `EnemiesManager` propaga en cada frame `update(deltaTime, playerPosition)` hacia cada enemigo activo, delegando la lógica de IA en `onThink(deltaTime, playerPosition)`.
2. **Desacoplamiento por Eventos (`EventManager`):**
   * **Daño al jugador:** Los enemigos que impactan físicamente (como `DummyKamikazeDrone` o las bombas) emiten `GameEvents.KamikazeImpact` pasando `{ hitMesh, damage }`. `CharacterBase` escucha este evento, verifica si golpeó el escudo (`shieldPanel`) y descuenta vida o dispara `PlayerDied`.
   * **Recepción de disparos:** Los proyectiles del jugador (`ProjectileWeaponController`) emiten `GameEvents.ProjectileHit` con `{ mesh, point, direction, damage, sourceId }`. El enemigo verifica si `this.ownsMesh(hit.mesh)` para recibir daño o detonar.
   * **Audio y FX:** Las explosiones disparan `ExplosionFX.spawn(position)` y `EventManager.emit(GameEvents.SomeExplosion, { position, source })`.
3. **Destrucción de Alto Rendimiento (`shatterDroneParts`):**
   * Para evitar picos de CPU en Havok, **no se crean `PhysicsAggregate` por cada escombro**.
   * En `onDestroyed()` (siempre **antes** de `super.onDestroyed()`), se llama a `shatterDroneParts(scene, this.root)`. Este helper desparenta los `childMeshes`, captura su transform mundial, limpia `rotationQuaternion = null` y simula balística ligera + gravedad + encogimiento en un único `onBeforeRenderObservable` compartido que se auto-elimina al terminar (`~0.8s`).
   * **Importante:** Al destruir escombros se usa `mesh.dispose(false, false)` para no liberar materiales compartidos entre instancias.

---

## 2. Especificación del Nuevo Enemigo: Cañón Lanzabombas

### Concepto General
Un emplazamiento fijo (`BombCannon`) que dispara bombas esféricas físicas (`RollingBomb`). Las bombas caen y rebotan por gravedad a lo largo de un túnel inclinado o vertical hasta impactar al jugador, ser destruidas en el aire/suelo por disparos, o agotar su tiempo de vida.

### Modos de Ubicación (`placement`)
El cañón debe soportar dos configuraciones según su posición respecto al túnel:

| Modo | Ubicación | Comportamiento de Disparo | Trayectoria de la Bomba |
| :--- | :--- | :--- | :--- |
| **`top`** | Comienzo superior del túnel (que baja hacia el jugador) | Expulsa la bomba hacia adelante/abajo con velocidad inicial moderada. | Cae por gravedad (`gravityFactor >= 1`), rebotando contra el suelo y paredes laterales mientras desciende por el túnel. |
| **`bottom`** | Final inferior del túnel (disparando hacia arriba/adelante) | Lanza la bomba con un impulso parabólico ascendente hacia el interior del túnel. | Sube describiendo un arco, golpea el techo o suelo superior del túnel y luego rueda/rebota hacia abajo por gravedad. |

---

## 3. Flujo de Estados y Ciclo de Vida

### A. Máquina de Estados del Cañón (`BombCannonFsm`)

```mermaid
stateDiagram-v2
    [*] --> Calibrating
    Calibrating --> Idle : Orientación y modo ("top" | "bottom") listos
    Idle --> Charging : Jugador en rango / intervalo cumplido
    Charging --> Firing : Frame/tiempo de disparo alcanzado
    Firing --> Cooldown : Bomba instanciada en muzzle
    Cooldown --> Idle : Cooldown completado
    
    Idle --> Destroyed : HP <= 0
    Charging --> Destroyed : HP <= 0
    Firing --> Destroyed : HP <= 0
    Cooldown --> Destroyed : HP <= 0
    Destroyed --> [*] : ExplosionFX + shatterDroneParts
```

### B. Ciclo de Vida de la Bomba Esférica (`RollingBomb`)

```mermaid
flowchart TD
    A[Spawn en Muzzle del Cañón] --> B[Crear Sphere Mesh + PhysicsAggregate SPHERE]
    B --> C[Aplicar Impulso Inicial según modo top/bottom]
    C --> D{Tick por Frame}
    
    D --> E{¿Recibió ProjectileHit?}
    E -- Sí --> X[Detonar en el lugar]
    
    D --> F{¿Colisión / Raycast con Player o Shield?}
    F -- Sí --> G[Emitir KamikazeImpact]
    G --> X
    
    D --> H{¿Lifetime agotado?}
    H -- Sí --> X
    
    D -- No continúa --> D
    
    X --> Y[ExplosionFX.spawn + SomeExplosion]
    Y --> Z[Dispose PhysicsAggregate y Mesh inmediatamente]
```

---

## 4. Requisitos Técnicos y de Rendimiento para la Implementación

1. **Física de la Bomba (Havok):**
   * Usar `PhysicsShapeType.SPHERE` con `restitution` alto (`0.5` a `0.7`) y `friction` baja (`0.1` a `0.2`) para que ruede y rebote de forma fluida por las rampas y paredes del túnel sin quedarse trabada.
   * Aplicar un ligero *angular damping* o límite de velocidad máxima para evitar que los rebotes se descontrolen en túneles estrechos.
   * **Limpieza inmediata:** Al detonar, disponer primero `physicsAggregate.dispose()` y luego `mesh.dispose()` en el mismo tick para mantener libre el motor de física.
2. **Detección de Impacto de la Bomba:**
   * **Contra disparos del jugador:** Registrar la malla de la bomba en el sistema de blancos (`isPickable = true` o vía `isExtraTarget`) y escuchar `GameEvents.ProjectileHit`. Al recibir 1 impacto, detona inmediatamente en `hit.point` o en su posición actual.
   * **Contra el jugador / escudo:** Usar detección de proximidad (`Vector3.DistanceSquared`) o raycast/overlap en cada tick contra la posición del jugador y la malla del escudo. Si toca `shieldPanel`, detona sin hacer daño (`KamikazeImpact` maneja el filtro de escudo en `CharacterBase`).
3. **Autodetección o Configuración del Cañón:**
   * Permitir definir `placement: "top" | "bottom"` desde `EnemySpawn` (o deducirlo con un raycast hacia adelante/abajo en `Calibrating` para medir la pendiente del túnel).
   * Incluir un feedback visual previo al disparo (por ejemplo, brillo emisivo en la boca del cañón o retroceso corto del tubo) para que el jugador pueda anticipar la salida de la bomba.

---

## 5. Integración en el Juego y `level-definition.ts`

Para que el nuevo enemigo exista dentro del flujo oficial del juego, se deben conectar **4 piezas clave** de la arquitectura del nivel:

```mermaid
flowchart LR
    LD[level-definition.ts\nEnemyType + EnemySpawn] --> LS[LevelStrategy / Loader]
    LS --> EM[EnemiesManager]
    EM --> EF[EnemyFactory.create]
    EF --> BC[new BombCannon]
    BC --> SCOPE[LevelScope.register\nCleanup automático]
```

### 1. Contratos en `level-definition.ts`
* **Registrar el tipo de enemigo:** Agregar `"bombCannon"` a la unión de tipos `EnemyType` (junto a `"staticDrone"` y `"kamikazeDrone"`).
* **Extender `EnemySpawn` (si aplica):** Agregar propiedades opcionales específicas para configurar cada instancia desde el mapa o nivel, por ejemplo:
  * `placement?: "top" | "bottom"` (posición respecto al túnel).
  * `fireInterval?: number` (cadencia entre disparos en segundos).
  * `launchForce?: number` (fuerza de eyección de la bomba).
  * `direction?: Vector3` o `rotationY?: number` (orientación inicial del cañón).
* **Declarar en el array `enemies` del nivel:**
  ```ts
  enemies: [
    {
      id: "cannon_tunnel_top_01",
      type: "bombCannon",
      position: new Vector3(0, 12, -45),
      placement: "top",
      fireInterval: 2.5,
    },
    {
      id: "cannon_tunnel_bottom_01",
      type: "bombCannon",
      position: new Vector3(0, 2, -80),
      placement: "bottom",
      fireInterval: 3.0,
    },
  ]
  ```

### 2. Fábrica de Enemigos (`enemy-factory.ts`)
* Agregar el `case "bombCannon":` en el `switch (spawn.type)` de `EnemyFactory` retornando `new BombCannon(spawn.id, spawn, deps)`.
* Asegurarse de que `EnemyDeps` provea el `scene`, `assetRegistry` (para materiales/texturas), `soundService` y referencias de consulta al jugador.

### 3. Gestión de Sub-entidades (`RollingBomb`) y `LevelScope`
* **Propiedad de las bombas:** `BombCannon` mantiene una lista interna (`activeBombs: RollingBomb[]`) que actualiza dentro de su `onThink(deltaTime, playerPosition)`.
* **Limpieza ante cambio de nivel, pausa o muerte (`dispose`):**
  * Todo enemigo creado se registra en el `LevelScope` (`scope.register(...)`).
  * Cuando `BombCannon.dispose()` (o `onDispose()`) sea invocado al reiniciar o salir del nivel, **debe recorrer `activeBombs` y llamar a `bomb.dispose()`** (liberando tanto el `PhysicsAggregate` de Havok como el `Mesh` de cada bomba en vuelo) para evitar fugas de memoria o cuerpos físicos huérfanos en la escena.
* **Estado de Pausa / Muerte del Jugador:**
