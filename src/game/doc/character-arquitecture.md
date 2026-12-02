# Arquitectura del Personaje y Mecánica de Salto (Babylon.js)

Este documento describe la arquitectura actual del controlador de personaje (`CharacterBase`), sus máquinas de estado jerárquicas (HFSM), el patrón Strategy por vehículo y el flujo exacto de la mecánica de salto. Está diseñado como contexto técnico con diagramas compatibles con **Mermaid**.

---

## 1. Arquitectura General y Patrón Strategy

El sistema separa la captura de entrada, la lógica de estados, la simulación física (Havok) y la reproducción de animaciones en capas desacopladas coordinadas por `CharacterBase`.

```mermaid
flowchart TD
    InputHub["InputHub (Teclado / Gamepad)"] --> CharacterInput["CharacterInput (Estado continuo + Triggers)"]
    CharacterBase["CharacterBase (Orquestador Principal)"] --> CharacterInput
    CharacterBase --> CharacterFsm["CharacterFsm (HFSM Raíz)"]
    CharacterBase --> CombatRules["CombatRules (isAiming / isShielding)"]
    CharacterBase --> Health["CharacterHealth (Vidas)"]
    CharacterBase --> AnimEvents["AnimationEvents (Frames clave)"]

    CharacterBase --> Strategy["IVehicleStrategy Activa"]
    Strategy --> StandAlone["StandAloneStrategy"]
    Strategy --> HoverBoard["HoverBoardStrategy"]
    Strategy --> Jetpack["JetpackStrategy"]

    subgraph Controllers ["Controladores por Strategy"]
        IInput["IInputController"]
        IPhysics["IPhysicsController (Havok)"]
        IAnim["IAnimationController"]
        IWeapon["ProjectileWeaponController"]
    end

    StandAlone --> Controllers
    HoverBoard --> Controllers
    Jetpack --> Controllers
    AnimEvents -.->|Notifica frames| CharacterFsm
```

### Responsabilidades Clave
* **`CharacterBase` (`character.base.ts`):** Mantiene la cápsula física (`characterMesh` / `characterAggregate`), la `FollowCamera`, los prefabs de equipo (`weaponRoot`, `shieldRoot`, `thrusterGroup`), los hitboxes (`hitboxStanding`, `hitboxCrouched`) y ejecuta los swaps entre vehículos (`_swapToStandAlone`, `_swapToHoverBoard`, `_swapToJetpack`).
* **`CharacterInput` (`character.input.ts`):** Centraliza la lectura del `InputHub` una vez por frame (`update()`). Expone estados continuos (`input.current`) y triggers de un solo consumo (`consumeJumpRequest()`, `consumeEquipRequest()`, `consumeCrouchRollRequest()`).
* **`BaseFsm<TState>` (`abstract/base-fsm.ts`):** Clase base de todas las máquinas de estado. Soporta transiciones automáticas evaluadas en `tick()` mediante funciones *guard* (`() => boolean`) y transiciones manuales disparadas por eventos (`true`).

---

## 2. Ciclo de Ejecución por Frame (Game Loop)

Existe un desfase intencional de **1 frame** entre la ejecución de la física y la evaluación de transiciones de la FSM: primero corre `activeStrategy.tick(dt)` (que lee el estado actual de la FSM) y luego `fsm.tick()` actualiza los estados para el siguiente frame.

```mermaid
sequenceDiagram
    participant Scene as Babylon Scene
    participant Base as CharacterBase
    participant Input as CharacterInput
    participant Strat as IVehicleStrategy
    participant Phys as PhysicsController
    participant FSM as CharacterFsm
    participant Anim as AnimationController

    Scene->>Base: update(dt)
    Base->>Input: update()
    alt Estado == Dead
        Base->>Phys: tick(dt) (Solo frenado/caída)
    else Personaje Vivo
        Base->>Strat: tick(dt)
        Strat->>Strat: inputController.tick()
        opt Solo en StandAlone
            Strat->>Strat: aimController.update(dt)
        end
        Strat->>Phys: tick(dt)
        Strat->>Anim: tick()
        Strat->>Strat: weaponController.tick(dt)
        Base->>FSM: tick()
        FSM->>FSM: Evalúa guards padre y sub-FSM activa
        Base->>Base: _updateWeaponVisibility() & _updateShield()
    end

    Scene->>Base: onAfterPhysicsObservable
    Base->>Phys: applyVisualRoll() (Rotación visual post-física)
```

---

## 3. Jerarquía de Máquinas de Estado (HFSM)

### 3.1. FSM Raíz (`CharacterFsm`)

Controla el modo de locomoción global del personaje y el estado terminal de muerte.

```mermaid
stateDiagram-v2
    [*] --> StandAlone
    StandAlone --> EquippingJetpack : requestEquipment() en OnAir
    EquippingJetpack --> Jetpack : notifyJetpackReady()
    Jetpack --> StandAlone : !hasFuel() || unequipRequested

    StandAlone --> HoverBoard : notifyBoardReady() (Frame 60)
    HoverBoard --> StandAlone : requestUnequipBoard()

    StandAlone --> Dead : notifyDeath()
    Jetpack --> Dead : notifyDeath()
    HoverBoard --> Dead : notifyDeath()
    Dead --> [*]
```

---

### 3.2. `StandAloneFsm` y Sub-FSMs de Suelo

Cuando `CharacterFsm` está en `StandAlone`, delega la lógica a `StandAloneFsm`, que a su vez gobierna `OnGroundFsm` (de pie) y `OnGroundCrouchedFsm` (agachado).

```mermaid
stateDiagram-v2
    [*] --> OnGround

    state OnGround {
        [*] --> Idle
        Idle --> Walking : forward && !backward
        Idle --> WalkingBackwards : backward && !forward
        Idle --> ShootingStrafeLeft : _canStrafe() && left
        Idle --> ShootingStrafeRight : _canStrafe() && right

        Walking --> Idle : !forward
        Walking --> Running : forward && runHeld
        Walking --> WalkingBackwards : backward && !forward

        WalkingBackwards --> Idle : !backward
        WalkingBackwards --> Walking : forward && !backward

        Running --> Idle : !forward
        Running --> Walking : forward && !runHeld
        Running --> WalkingBackwards : backward && !forward
        Running --> EquippingHoverBoardStart : requestEquipHoverBoard()
        EquippingHoverBoardStart --> Idle : notifyEquipAnimationFrame()

        ShootingStrafeLeft --> Idle : !strafe || !left || forward/back
        ShootingStrafeRight --> Idle : !strafe || !right || forward/back
        ShootingStrafeLeft --> ShootingStrafeRight : _canStrafe() && right
        ShootingStrafeRight --> ShootingStrafeLeft : _canStrafe() && left

        LandingSoft --> Idle : notifyLandingAnimationComplete()
        LandingRoll --> Idle : notifyLandingAnimationComplete()
        LandingCrash --> Idle : notifyLandingAnimationComplete()
    }

    state Crouch {
        [*] --> CrouchIdle
        CrouchIdle --> CrouchWalking : forward && !backward
        CrouchIdle --> CrouchWalkingBackwards : backward && !forward
        CrouchWalking --> CrouchIdle : !forward
        CrouchWalking --> CrouchWalkingBackwards : backward && !forward
        CrouchWalkingBackwards --> CrouchIdle : !backward
        CrouchWalkingBackwards --> CrouchWalking : forward && !backward
    }

    OnGround --> JumpImpulseStart : requestJump() [!Running]
    OnGround --> RunningJumpImpulseStart : requestJump() [Running]
    OnGround --> OnAir : !isGroundDetected() && !landingInProgress
    OnGround --> Crouch : isCrouchHeld() && Idle/Walk/WalkBack
    OnGround --> CrouchRollStart : requestCrouchRoll() [Running]

    JumpImpulseStart --> OnAir : notifyJumpImpulseFrame() (Frame 30)
    RunningJumpImpulseStart --> OnAir : notifyRunningJumpImpulseFrame() (Frame 10)
    OnAir --> OnGround : isGroundDetected()

    Crouch --> OnGround : !isCrouchHeld()
    CrouchRollStart --> OnGround : notifyCrouchRollComplete() (Frame 85)
```

---

### 3.3. `BoardFsm` (`HoverBoard`)

Alterna entre `Hovering` (levitando cerca del suelo) y `Falling` (en el aire tras saltar o perder soporte).

```mermaid
stateDiagram-v2
    [*] --> Hovering

    state Hovering {
        [*] --> CruisingIdle
        CruisingIdle --> CruisingFast : forwardSpeed > 10
        CruisingFast --> CruisingIdle : forwardSpeed < 8
        CruisingFast --> CruisingVeryFast : forwardSpeed > 25
        CruisingVeryFast --> CruisingFast : forwardSpeed < 22

        CruisingIdle --> JumpImpulseStart : requestJump()
        CruisingFast --> JumpImpulseStart : requestJump()
        CruisingVeryFast --> JumpImpulseStart : requestJump()

        JumpImpulseStart --> Jumping : notifyJumpImpulseFrame() (Frame 30)
        Jumping --> CruisingIdle : isJumpSettled()
        Jumping --> CruisingFast : isJumpSettled() && speed > 10
        Jumping --> CruisingVeryFast : isJumpSettled() && speed > 25
    }

    state Falling {
        [*] --> Dropping
        Dropping --> Gliding : forwardHeld && !pitchDown
        Dropping --> Diving : pitchDownHeld
        Dropping --> GliderBoost : requestBoost()

        Gliding --> Dropping : !forwardHeld
        Gliding --> Diving : pitchDownHeld
        Gliding --> GliderBoost : requestBoost()

        Diving --> Gliding : !pitchDown && forwardHeld
        Diving --> Dropping : !pitchDown && !forwardHeld
        Diving --> GliderBoost : requestBoost()

        GliderBoost --> GliderBoost : requestBoost()
        GliderBoost --> Diving : isBoostSettled() && pitchDown
        GliderBoost --> Gliding : isBoostSettled() && !pitchDown && forward
        GliderBoost --> Dropping : isBoostSettled() && !pitchDown && !forward
    }

    Hovering --> Falling : !isGroundDetected() && groundLost >= 0.15s
    Falling --> Hovering : isGroundDetected()
```

---

### 3.4. `JetpackFsm`

```mermaid
stateDiagram-v2
    [*] --> On
    On --> Cruising : isCruiseHeld()
    On --> Shooting : isShootHeld() && !isCruiseHeld()
    Cruising --> On : !isCruiseHeld()
    Shooting --> On : !isShootHeld() && !isCruiseHeld()
    Shooting --> Cruising : isCruiseHeld()
```

---

## 4. Detalle de la Mecánica de Salto Actual

### 4.1. Flujo de Salto en `StandAlone`

Actualmente existen **dos variantes de salto** en `StandAlone`, ambas sincronizadas mediante `AnimationEvent` sobre los clips de animación:

```mermaid
sequenceDiagram
    participant Input as StandAloneInputController
    participant FSM as StandAloneFsm
    participant Anim as StandAloneAnimationController
    participant Base as CharacterBase (AnimationEvent)
    participant Phys as StandAlonePhysicsController

    Input->>FSM: requestJump()
    alt Sub-estado == Running
        FSM->>FSM: setState("RunningJumpImpulseStart")
        FSM->>Anim: Reproduce "jump_while_running"
        Note over Phys: Mantiene velocidad de carrera
        Base->>FSM: Frame 10 -> notifyRunningJumpImpulseFrame()
        FSM->>FSM: setState("OnAir") (cameFromRunningJump = true)
        FSM->>Phys: applyRunningJumpImpulse() (vx+8, vy=4, vz+8)
    else Otros estados en OnGround (Idle, Walking, etc.)
        FSM->>FSM: setState("JumpImpulseStart")
        FSM->>Phys: notifyJumpWindupStart() (Frena horizontal)
        FSM->>Anim: Reproduce "jump"
        Base->>FSM: Frame 30 -> notifyJumpImpulseFrame()
        FSM->>Phys: notifyJumpWindupEnd()
        FSM->>FSM: setState("OnAir")
        FSM->>Phys: applyJumpImpulse() (vy = 10)
        FSM->>Anim: Cambia a "falling_idle"
    end

    Note over Phys: En OnAir: _updateGroundDetection() ignora suelo si vy > 0.5
    Phys-->>FSM: isGroundDetected() == true
    FSM->>FSM: setState("OnGround")
    alt cameFromRunningJump == true
        FSM->>FSM: Retoma "Running" directo (sin landing clip)
    else Salto normal o caída
        FSM->>FSM: onGroundSubFsm.notifyLanding()
        Note over FSM: vy <= -10 -> LandingCrash | ratio > 3 -> LandingRoll | resto -> LandingSoft
    end
```

### 4.2. Constantes y Parámetros Clave del Salto

| Archivo | Constante / Propiedad | Valor Actual | Rol en la Mecánica |
| :--- | :--- | :--- | :--- |
| `character.base.ts` | `JUMP_IMPULSE_FRAME` | `30` | Frame del clip `jump` que dispara el impulso vertical (compartido con `HoverBoard`). |
| `character.base.ts` | `RUNNING_JUMP_IMPULSE_FRAME` | `10` | Frame del clip `jump_while_running` que dispara el impulso de salto en carrera. |
| `stand-alone.physics.controller.ts` | `JUMP_IMPULSE` | `10` | Velocidad vertical (`vy`) asignada al ejecutar el salto normal. |
| `stand-alone.physics.controller.ts` | `JUMP_WINDUP_DAMPING_RATE` | `8` | Tasa de frenado horizontal durante `JumpImpulseStart` antes del despegue. |
| `stand-alone.physics.controller.ts` | `RUNNING_JUMP_VERTICAL_IMPULSE` | `4` | Velocidad vertical (`vy`) del salto corriendo (trayectoria más baja). |
| `stand-alone.physics.controller.ts` | `RUNNING_JUMP_FORWARD_BOOST` | `8` | Impulso horizontal adicional sumado al `forward` actual en salto corriendo. |
| `stand-alone.physics.controller.ts` | `UPWARD_VELOCITY_THRESHOLD` | `0.5` | Umbral de `vy` por encima del cual el raycast no marca `groundDetected = true`. |
| `stand-alone.physics.controller.ts` | `GROUND_COYOTE_TIME_SECONDS` | `0.15` | Tiempo de gracia al perder contacto con el suelo en bordes o cambios de pendiente. |
| `stand-alone.physics.controller.ts` | `_applyMove()` en `OnAir` | `if (!forward && !backward) return;` | En el aire mantiene inercia si no hay teclas, o sobreescribe velocidad horizontal con `WALK_SPEED` / `RUN_SPEED` si se presionan W/S. |
| `character.fsm.stand-alone.on-ground.ts` | `LANDING_CRASH_VERTICAL_THRESHOLD` | `-10` | Velocidad vertical (`vy`) de impacto que dispara `LandingCrash`. |
| `character.fsm.stand-alone.on-ground.ts` | `LANDING_ROLL_RATIO_THRESHOLD` | `3` | Ratio `horizontalSpeed / abs(verticalSpeed)` que dispara `LandingRoll`. |
| `hover-board.physics.controller.ts` | `BOOST.impulse` | `10` | Multiplicador de masa (`BOARD_MASS * 10`) para el impulso de salto en `HoverBoard`. |
| `hover-board.physics.controller.ts` | `BOOST.jumpSettleDuration` | `0.3` | Tiempo (en segundos) que `BoardFsmHovering` permanece en `Jumping` antes de volver a `Cruising*`. |

### 4.3. Observaciones Importantes para Modificar el Salto
1. **Control aéreo en `StandAlone`:** Actualmente, en `StandAlonePhysicsController.tick()`, cuando `subState === "OnAir"`, el controlador sigue ejecutando `_applyTurn()` y `_applyMove()` normalmente. Si el jugador presiona `W` o `S` en el aire, `_applyMove` asigna instantáneamente velocidad horizontal completa (`WALK_SPEED` o `RUN_SPEED`), y si suelta las teclas, conserva la velocidad horizontal previa sin rozamiento aéreo.
2. **Acoplamiento con `AnimationEvent`:** Tanto el salto normal de `StandAlone` como el salto de `HoverBoard` escuchan el mismo `JUMP_IMPULSE_FRAME` (`30`) sobre `characterAnimations.jump`. Cualquier cambio en ese clip o frame afecta a ambos modos si no se desacoplan.
3. **Salto desde agachado (`Crouch`):** Actualmente `StandAloneFsm.requestJump()` exige `this.state === "OnGround"`, por lo que no se puede saltar estando en `Crouch` o `CrouchRollStart`.
