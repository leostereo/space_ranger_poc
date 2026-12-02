# Documentación Técnica: Sistema de Audio (`space_ranger_poc`)

Este documento resume la arquitectura implementada para el motor de audio en BabylonJS, los problemas técnicos resueltos y el protocolo estándar para sumar nuevos efectos o música en próximas sesiones.

---

## 1. Arquitectura Implementada

### A. Infraestructura de Assets (`src/game/assets/`)
* **`asset-keys.ts`**: Define `SoundAssetKey` con los identificadores exactos de cada archivo en `public/sounds/` (soporta `.mp3` y `.wav`).
* **`asset-loader.ts`**:
  * Define `SOUND_MANIFEST` utilizando `${BASE}sounds/<archivo>` para compatibilidad con el `BASE_URL` de Vite.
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
* **Fábrica de Propulsión (`ThrusterAudio`):** Crea handles dedicados (`createThrusterAudio(...)`) para vehículos (`JetpackStrategy`, `HoverboardStrategy`) que interpolan volumen y `playbackRate` suavemente (`Lerp`) entre estados (`"off"`, `"idle"`, `"accelerating"`, `"boost"`). `SoundService` rastrea las instancias activas en `this.thrusters` para sincronizar `pause()`, `resume()`, `setGlobalMix()` y `dispose()` al morir el jugador.

### C. Grupos de Audio Registrados (`SOUND_GROUPS`)
* **Entorno y Proyectiles (Espaciales):**
  * `block_destroyed` (1 variante)
  * `projectile_wall_impact` (1 variante)
  * `kamikaze_being_hit` (1 variante)
  * `kamikaze_explosion` (1 variante)
  * `drone_projectile_hit` (4 variantes en Round Robin, activado cuando `ProjectileHit` impacta meshes con `"drone"` o `"sentinel"`)
  * `static_drone_explosion_hit` (1 variante)
  * `static_drone_laser_shoot` (1 variante)
* **Loops Continuos:**
  * `kamikaze_falling` (1 variante)
  * `kamikaze_chasing_alarm` (1 variante)
* **Protagonista y Vehículos (2D sin atenuación):**
  * `player_laser_shoot` (1 variante)
  * `character_jump` (1 variante `.wav`, disparado por `GameEvents.PlayerJumped` desde `CharacterFsm.requestJump()`)
  * `character_receive_hit` (7 variantes en Round Robin, disparado por `GameEvents.PlayerDamaged`)
  * `character_falling_jetpack` (1 variante, disparado por `GameEvents.PlayerDied` con `standing: "air"` en `notifyDeath()`)
  * `character_dead` (2 variantes en Round Robin, disparado por `GameEvents.PlayerDied` con `standing: "ground" | "impact"` o `undefined`, incluyendo `notifyDeadLanding()`)
  * `thruster_cruising` (instanciado vía `createThrusterAudio()`)

### D. Integración con FSM de Juego y Personaje
* **`Engine`**: Instanciado con `{ audioEngine: true }` (obligatorio en BabylonJS 7.52+/8).
* **`SplashState` y `AssetsLoadingState`**: Ejecutan `soundService.unlockAudio()` en `exit()` tras la interacción del usuario.
* **`LevelSetupState`**: Conecta `setListenerProvider` al crear `character` y lo limpia en el `LevelScope`.
* **`PausedState`**: Ejecuta `pauseAll()` en `enter()` y `resumeAll()` en `exit()`, pausando prototipos base, `activeLoops` dinámicos y `thrusters` activos.
* **`CharacterFsm` / `GameOver`**:
  * `requestJump()` emite `GameEvents.PlayerJumped`.
  * `PlayerDied` extiende su payload con `standing?: "ground" | "air" | "impact"` para diferenciar caída en jetpack (`"air"`) del impacto contra el piso (`"impact"`) o muerte en tierra (`"ground"`), y libera (`dispose()`) todos los `ThrusterAudio` activos al morir.

---

## 2. Diagrama de Flujo Actual

```mermaid
flowchart TD
    subgraph Assets ["Carga de Assets"]
        AL["AssetLoader<br/>(addBinaryFileTask)"] -->|".slice(0) buffer + Sound"| AR["AssetRegistry"]
    end

    subgraph Triggers ["Disparadores de Audio"]
        EM["EventManager<br/>(ProjectileFired/Hit, SomeExplosion,<br/>PlayerJumped/Damaged/Died, LoopStart/Stop)"]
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

    SS -->|"One-Shots 2D / Espaciales"| RR
    SS -->|"Loops por ID"| BJS
    SS -.->|"pause / resume / dispose"| TH
    RR --> BJS

    JP -->|"createThrusterAudio()"| TH
    HB -->|"createThrusterAudio()"| TH
    TH --> BJS
```

---

## 3. Lecciones Aprendidas (Trampas Evitadas)

1. **`audioEngine: true` en el constructor de `Engine`:** Sin esta opción, `Engine.audioEngine` es `undefined` y ningún sonido se reproduce.
2. **No interferir con eventos de combate existentes:** `PlayerShooted` y `KamikazeImpact` pertenecen a la lógica de daño del jugador. Los efectos de sonido usan eventos propios (`ProjectileFired`, `SomeExplosion`, `LoopStart`, `LoopStop`, `PlayerJumped`) o escuchan `ProjectileHit`, `PlayerDamaged` y `PlayerDied` en modo solo lectura.
3. **`prototype.clone()` falla con `ArrayBuffer`:** Al cargar sonidos desde memoria (`addBinaryFileTask`), nunca usar `sound.clone()`. Siempre instanciar `new Sound(...)` pasando una copia `.slice(0)` del `ArrayBuffer` almacenado en `AssetRegistry`.
4. **Limpieza del `listenerProvider` en `LevelScope`, no en `LevelSetupState.exit()`:** `LevelSetupState.exit()` corre al entrar a `PlayingState`; limpiarlo ahí anularía la atenuación espacial durante toda la partida.
5. **Control explícito de `ThrusterAudio` y `activeLoops` en `pauseAll()` y `PlayerDied`:** Recorrer solo `SOUND_GROUPS` en `pauseAll()`/`resumeAll()` deja sonando las instancias dinámicas (`ThrusterAudio` y loops paralelos). Además, al emitir `PlayerDied` es necesario hacer `dispose()` de todos los thrusters activos para que el motor del vehículo no quede encendido durante la caída ni en `GameOver`.

---

## 4. Guía Rápida: Cómo Agregar Nuevos Sonidos

### Caso 1: Agregar una variante a un grupo existente (ej. `player_laser_shoot_2.mp3`)
1. Guardar el archivo en `public/sounds/player_laser_shoot_2.mp3`.
2. Agregar `"player_laser_shoot_2"` a `SoundAssetKey` en `src/game/assets/asset-keys.ts`.
3. Agregar `"player_laser_shoot_2": `${BASE}sounds/player_laser_shoot_2.mp3`` en `SOUND_MANIFEST` (`src/game/assets/asset-loader.ts`).
4. Sumar `"player_laser_shoot_2"` al array correspondiente en `SOUND_GROUPS` (`src/game/services/sound-service.ts`). El Round Robin lo rotará automáticamente.

### Caso 2: Agregar un efecto nuevo (One-Shot o Espacial)
1. Registrar la clave y ruta en `asset-keys.ts`, `asset-loader.ts` y `SOUND_GROUPS` en `sound-service.ts`.
2. Si requiere un evento nuevo, agregarlo en `GameEvents` y `GameEventMap` en `src/game/services/event-manager.ts`.
3. Suscribirlo en `SoundService.bindGameEvents()` llamando a `playGroupSfx(...)` (2D) o `playSpatialGroupSfx(...)` (atenuado por distancia al jugador).

### Caso 3: Agregar un Loop continuo (ej. alarma, motor, escudo)
1. Registrar el audio en `asset-keys.ts`, `asset-loader.ts` y `SOUND_GROUPS`.
2. Emitir `GameEvents.LoopStart` con `{ id: "id_unico", group: "nombre_grupo", volume: 0.85 }`.
3. Emitir `GameEvents.LoopStop` con `{ id: "id_unico" }` al salir del estado y en `dispose()`.

---

## 5. Próximos Pasos Pendientes para Futuras Sesiones

* **Sonidos de movimiento del personaje (`CharacterBase`):** Pasos en `StandAlone`, aterrizaje (`normal_landing` / `crash_landing`) y activación de escudo.
* **Sonidos de colisión de vehículos:** Conectar golpes físicos de `JetpackStrategy` y `HoverboardStrategy` contra obstáculos/suelo con umbral mínimo de impacto y cooldown.
* **Explosión del `StaticDrone`:** Verificar emisión de `SomeExplosion` (`source: "static_drone"`) al ser destruido.
* **Música de fondo (`BGM`):** Reproducción en loop por nivel con *ducking* de volumen durante `PausedState`.
