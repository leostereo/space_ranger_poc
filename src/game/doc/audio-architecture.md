# Arquitectura del Sistema de Audio (`space_ranger_poc`)

Este documento consolida las decisiones de diseño y arquitectura para integrar el sistema de audio en BabylonJS, manteniendo el desacoplamiento con `EventManager`, `AssetLoader` y las estrategias de movimiento del jugador.

---

## 1. Decisiones Clave de Diseño

1. **Instancia Única (`SoundService`):**
   * Se instancia una única vez en la raíz de composición (`Game` en `src/game/game.ts`) y se limpia en `Game.dispose()`.
   * Centraliza el desbloqueo de `Engine.audioEngine` (en `SplashState` / `AssetsLoadingState`), volumen maestro, estado de *mute* y pausa global (`PausedState`).
2. **Selección Round Robin por Evento:**
   * Cada evento o efecto lógico tiene asociado un array de variantes (`SoundAssetKey[]`).
   * Un selector Round Robin mantiene un cursor por grupo (`index = (index + 1) % pool.length`) para rotar las variantes secuencialmente.
   * Esto evita la fatiga auditiva por repetición idónea y aporta polifonía natural cuando un mismo evento ocurre en ráfaga (disparos, explosiones consecutivas).
3. **Sin `attachToMesh` (FollowCam en 3ra Persona):**
   * Debido a que la cámara sigue al jugador desde atrás, usar el *listener* 3D nativo de BabylonJS (asociado a la cámara) distorsionaría las distancias reales respecto al personaje.
   * Toda atenuación espacial se calcula manualmente midiendo la distancia entre el emisor y la posición actual del personaje (`Vector3.Distance`).
4. **Inyección Dinámica del Listener (Posición del Jugador):**
   * Como el personaje se crea en `LevelSetupState` y se destruye al finalizar el nivel, `SoundService` recibe un callback proveedor: `setListenerProvider(() => character.position)` y lo limpia con `clearListenerProvider()` al cerrar `LevelSession`.
5. **Fábrica de Controladores para Propulsión (`ThrusterAudio`):**
   * `JetpackStrategy` y `HoverboardStrategy` no instancian un nuevo `SoundService`, sino que solicitan su propio handle (`soundService.createThrusterAudio(...)`).
   * Cada *Strategy* modula el *pitch* (`playbackRate`) y el volumen en su propio `update(dt)` y destruye el handle en su `dispose()`.

---

## 2. Diagrama de Arquitectura y Dependencias

```mermaid
classDiagram
    class Game {
        +AssetRegistry assets
        +AssetLoader loader
        +EventManager events
        +SoundService soundService
        +dispose()
    }

    class AssetLoader {
        -SOUND_MANIFEST
        +runLoad()
    }

    class AssetRegistry {
        -Map~SoundAssetKey, Sound~ sounds
        +registerSound(key, sound)
        +getSound(key) Sound
        +dispose()
    }

    class SoundService {
        -listenerPositionProvider: () => Vector3
        -Map~string, number~ roundRobinCursors
        +unlockAudio()
        +setListenerProvider(provider)
        +clearListenerProvider()
        +playSfx(keys, options)
        +playSpatialSfx(keys, position, options)
        +createThrusterAudio(key, config) ThrusterAudio
        +playMusic(key, volume)
        +pauseAll()
        +resumeAll()
        +dispose()
    }

    class ThrusterAudio {
        +start()
        +update(dt, throttle, speed)
        +stop()
        +dispose()
    }

    class EventManager {
        +on(event, handler)
        +emit(event, payload)
    }

    class LevelSession {
        +init()
        +dispose()
    }

    class MovementStrategy {
        <<interface>>
        +tick(dt)
        +dispose()
    }

    class JetpackStrategy {
        -ThrusterAudio thrusterAudio
    }

    class HoverboardStrategy {
        -ThrusterAudio thrusterAudio
    }

    Game *-- AssetLoader
    Game *-- AssetRegistry
    Game *-- EventManager
    Game *-- SoundService

    AssetLoader --> AssetRegistry : registra Sound
    SoundService --> AssetRegistry : obtiene variantes
    SoundService --> EventManager : escucha eventos globales
    SoundService ..> ThrusterAudio : crea instancias (Factory)

    LevelSession --> SoundService : registra/limpia getPlayerPosition()
    MovementStrategy <|.. JetpackStrategy
    MovementStrategy <|.. HoverboardStrategy
    JetpackStrategy *-- ThrusterAudio
    HoverboardStrategy *-- ThrusterAudio
```

---

## 3. Flujo de Ejecución por Categoría de Sonido

```mermaid
flowchart TD
    subgraph Categorias ["Categorías de Sonido"]
        C1["1. One-Shot Locales<br/>(Disparos, pasos, UI)"]
        C2["2. Espaciales por Distancia<br/>(Impactos en muros, explosiones, enemigos)"]
        C3["3. Loops Modulados<br/>(Jetpack / Hoverboard Thrusters)"]
        C4["4. Colisiones de Vehículo<br/>(Choque de Jetpack / Hoverboard)"]
        C5["5. BGM y Estado Global<br/>(Música de nivel, Pausa)"]
    end

    EM[("EventManager")]
    STR["Jetpack / Hoverboard Strategy"]
    FSM["GameFsm<br/>(Splash / Playing / Paused)"]
    SS["SoundService"]
    RR["Selector Round Robin<br/>(keys[i], i = (i + 1) % len)"]
    DIST{"¿Distancia <= maxDistance?"}
    AUDIO["BabylonJS Sound Engine"]

    C1 --> EM
    C2 --> EM
    C4 --> EM

    EM -->|PlayerFired / Step| SS
    EM -->|ProjectileHit / EnemyExploded + Vector3| SS
    EM -->|VehicleCollision + intensity| SS

    C3 --> STR
    STR -->|"update(dt, throttle, speed)"| TH["ThrusterAudio Handle"]
    TH --> AUDIO

    C5 --> FSM
    FSM -->|"unlock / pauseAll / playMusic"| SS

    SS -->|One-Shot / Colisión| RR
    RR -->|Siguiente variante| AUDIO
    SS -->|Espacial| DIST
    DIST -->|Sí: calcula volumen cuadrático| RR
    DIST -->|No: Audio Culling| DROP["Descartar reproducción"]
    SS -->|BGM| AUDIO
```

---

## 4. Plan de Implementación por Fases

1. **Fase 1 — Infraestructura de Assets:**
   * Definir `SoundAssetKey` en `src/game/assets/asset-keys.ts` (incluyendo las variantes numeradas por evento).
   * Registrar y liberar instancias `Sound` en `src/game/assets/asset-registry.ts`.
   * Cargar archivos mediante `addBinaryFileTask` en `src/game/assets/asset-loader.ts`.
2. **Fase 2 — Core de `SoundService`, Round Robin y Eventos:**
   * Implementar `SoundService` con selector Round Robin por grupo/evento, gestión de *unlock*, volumen maestro, *mute* y pausa.
   * Implementar el cálculo de atenuación espacial contra `listenerPositionProvider`.
   * Conectar suscripciones en `EventManager` para disparos, impactos, explosiones y colisiones.
   * Integrar el ciclo de vida en `Game`, `AssetsLoadingState`, `PausedState` y `LevelSession`.
3. **Fase 3 — Propulsión Modulada (`ThrusterAudio`):**
   * Crear la clase `ThrusterAudio` y su método fábrica en `SoundService`.
   * Integrar en `JetpackStrategy` y `HoverboardStrategy` (modulación por frame en `tick()` y limpieza en `dispose()`).
