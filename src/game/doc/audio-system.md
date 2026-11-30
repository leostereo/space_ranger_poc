# Documentación Técnica: Sistema de Audio (`space_ranger_poc`)

Este documento resume la arquitectura implementada para el motor de audio en BabylonJS, los problemas técnicos resueltos y el protocolo estándar para sumar nuevos efectos o música en próximas sesiones.

---

## 1. Arquitectura Implementada

### A. Infraestructura de Assets (`src/game/assets/`)
* **`asset-keys.ts`**: Define `SoundAssetKey` con los identificadores exactos de cada archivo en `public/sounds/`.
* **`asset-loader.ts`**:
  * Incluye los side-effects obligatorios para evitar tree-shaking:
    * `@babylonjs/core/Audio/audioSceneComponent`
    * `@babylonjs/core/Audio/audioEngine`
    * `@babylonjs/core/Audio/sound`
  * Carga cada pista mediante `manager.addBinaryFileTask(...)` para integrar el progreso real en `AssetsLoadingState`.
  * **Regla crítica de `ArrayBuffer`:** Antes de instanciar `new Sound(...)`, se clona el buffer (`completedTask.data.slice(0)`) para guardarlo en `AssetRegistry`, evitando el error `DataCloneError: Cannot decode detached ArrayBuffer` al crear instancias dinámicas.
* **`asset-registry.ts`**:
  * Almacena tanto la instancia prototipo (`Map<SoundAssetKey, Sound>`) como una copia intacta del buffer (`Map<SoundAssetKey, ArrayBuffer>`).
  * `getSoundBuffer(key)` devuelve siempre `.slice(0)` para garantizar que cada nuevo consumidor reciba un buffer limpio.

### B. Servicio Centralizado (`src/game/services/sound-service.ts`)
* **Instancia única:** Creada en `Game` (`src/game/game.ts`) y liberada en `Game.dispose()`.
* **Selección Round Robin:** Cada grupo lógico (`SoundGroupKey`) apunta a un array de variantes (`SoundAssetKey[]`). Un cursor rotativo alterna las variantes secuencialmente (`(index + 1) % pool.length`).
* **Atenuación Espacial sin `attachToMesh`:** Debido al uso de `FollowCamera` en 3ra persona, el oyente es el personaje. `LevelSetupState` registra `soundService.setListenerProvider(() => character.position)` y lo limpia vía `scope.register({ dispose: () => soundService.clearListenerProvider() })`. La atenuación usa curva cuadrática `(1 - d / maxDistance)²`.
* **Loops por ID (`LoopStart` / `LoopStop`):** Gestiona sonidos continuos sin atenuación por distancia (alarmas, caída de drones), reutilizando el prototipo si está libre o instanciando desde `ArrayBuffer` si hay múltiples emisores simultáneos.
* **Fábrica de Propulsión (`ThrusterAudio`):** Crea handles dedicados (`createThrusterAudio(...)`) para vehículos (`JetpackStrategy`, `HoverboardStrategy`) que interpolan volumen y `playbackRate` suavemente (`Lerp`) entre estados (`"off"`, `"idle"`, `"accelerating"`, `"boost"`).

### C. Integración con FSM de Juego
* **`Engine`**: Instanciado con `{ audioEngine: true }` (obligatorio en BabylonJS 7.52+/8).
* **`SplashState` y `AssetsLoadingState`**: Ejecutan `soundService.unlockAudio()` en `exit()` tras la interacción del usuario.
* **`LevelSetupState`**: Conecta `setListenerProvider` al crear `character` y lo limpia en el `LevelScope`.
* **`PausedState`**: Ejecuta `pauseAll()` en `enter()` y `resumeAll()` en `exit()` (pausando one-shots, loops activos y thrusters).

---

## 2. Diagrama de Flujo Actual

```mermaid
flowchart TD
    subgraph Assets ["Carga de Assets"]
        AL["AssetLoader<br/>(addBinaryFileTask)"] -->|".slice(0) buffer + Sound"| AR["AssetRegistry"]
    end

    subgraph Triggers ["Disparadores de Audio"]
        EM["EventManager<br/>(ProjectileFired, ProjectileHit,<br/>SomeExplosion, LoopStart/Stop)"]
        JP["JetpackStrategy<br/>(tick / dispose)"]
        HB["HoverboardStrategy<br/>(tick / dispose)"]
        FSM["GameFsm<br/>(Splash / Setup / Paused)"]
    end

    SS["SoundService<br/>(Instancia Única en Game)"]
    RR["Selector Round Robin"]
    TH["ThrusterAudio Handle<br/>(Lerp volumen & pitch)"]
    BJS["BabylonJS AudioEngine"]

    AR --> SS
    EM --> SS
    FSM --> SS

    SS -->|"One-Shots / Espaciales"| RR
    SS -->|"Loops por ID"| BJS
    RR --> BJS

    JP -->|"createThrusterAudio()"| TH
    HB -->|"createThrusterAudio()"| TH
    TH --> BJS
```

---

## 3. Lecciones Aprendidas (Trampas Evitadas)

1. **`audioEngine: true` en el constructor de `Engine`:** Sin esta opción, `Engine.audioEngine` es `undefined` y ningún sonido se reproduce.
2. **No interferir con eventos de combate existentes:** `PlayerShooted` y `KamikazeImpact` pertenecen a la lógica de daño del jugador. Los efectos de sonido usan eventos propios (`ProjectileFired`, `SomeExplosion`, `LoopStart`, `LoopStop`) o escuchan `ProjectileHit` en modo solo lectura.
3. **`prototype.clone()` falla con `ArrayBuffer`:** Al cargar sonidos desde memoria (`addBinaryFileTask`), nunca usar `sound.clone()`. Siempre instanciar `new Sound(...)` pasando una copia `.slice(0)` del `ArrayBuffer` almacenado en `AssetRegistry`.
4. **Limpieza del `listenerProvider` en `LevelScope`, no en `LevelSetupState.exit()`:** `LevelSetupState.exit()` corre al entrar a `PlayingState`; limpiarlo ahí anularía la atenuación espacial durante toda la partida.

---

## 4. Guía Rápida: Cómo Agregar Nuevos Sonidos

### Caso 1: Agregar una variante a un grupo existente (ej. `player_laser_shoot_2.mp3`)
1. Guardar el archivo en `public/sounds/player_laser_shoot_2.mp3`.
2. Agregar `"player_laser_shoot_2"` a `SoundAssetKey` en `src/game/assets/asset-keys.ts`.
3. Agregar `"player_laser_shoot_2": "/sounds/player_laser_shoot_2.mp3"` en `SOUND_MANIFEST` (`src/game/assets/asset-loader.ts`).
4. Sumar `"player_laser_shoot_2"` al array `player_laser_shoot` en `SOUND_GROUPS` (`src/game/services/sound-service.ts`). El Round Robin lo rotará automáticamente.

### Caso 2: Agregar un efecto nuevo (One-Shot o Espacial)
1. Registrar la clave y ruta en `asset-keys.ts`, `asset-loader.ts` y `SOUND_GROUPS` en `sound-service.ts`.
2. Si requiere un evento nuevo, agregarlo al final de `GameEvents` y `GameEventMap` en `src/game/services/event-manager.ts` usando `GenericSoundPayload` (`{ position: Vector3; source?: string }`).
3. Suscribirlo en `SoundService.bindGameEvents()` llamando a `playGroupSfx(...)` (2D) o `playSpatialGroupSfx(...)` (atenuado por distancia al jugador).

### Caso 3: Agregar un Loop continuo (ej. alarma, motor, escudo)
1. Registrar el audio en `asset-keys.ts`, `asset-loader.ts` y `SOUND_GROUPS`.
2. Emitir `GameEvents.LoopStart` con `{ id: "id_unico", group: "nombre_grupo", volume: 0.85 }`.
3. Emitir `GameEvents.LoopStop` con `{ id: "id_unico" }` al salir del estado y en `dispose()`.

---

## 5. Próximos Pasos Pendientes para Futuras Sesiones

* **Sonidos de colisión de vehículos:** Conectar golpes físicos de `JetpackStrategy` y `HoverboardStrategy` contra obstáculos/suelo con umbral mínimo de impacto y cooldown.
* **Sonidos del personaje (`CharacterBase`):** Pasos en `StandAlone`, salto, aterrizaje (`normal_landing` / `crash_landing`), activación de escudo y daño recibido (`PlayerDamaged` / `PlayerDied`).
* **Sonidos del `StaticDrone`:** Emisión de `SomeExplosion` (`source: "static_drone"`) al ser destruido.
* **Música de fondo (`BGM`):** Reproducción en loop por nivel con *ducking* de volumen durante `PausedState`.
