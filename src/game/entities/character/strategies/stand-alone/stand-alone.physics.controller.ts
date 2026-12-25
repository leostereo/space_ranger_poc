import type { PhysicsAggregate } from "@babylonjs/core/Physics/v2/physicsAggregate";
import type { Scene } from "@babylonjs/core/scene";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scalar } from "@babylonjs/core/Maths/math.scalar";
import { Ray } from "@babylonjs/core/Culling/ray";
import type { PickingInfo } from "@babylonjs/core/Collisions/pickingInfo";
import {
  CHARACTER_CAPSULE_BOTTOM_POINT,
  CHARACTER_CAPSULE_CROUCH_TOP_POINT,
  CHARACTER_CAPSULE_HEIGHT,
  CHARACTER_CAPSULE_RADIUS,
} from "../../character.constants";
import { PhysicsShapeCapsule } from "@babylonjs/core/Physics/v2/physicsShape";
import type { PhysicsShape } from "@babylonjs/core/Physics/v2/physicsShape";
import type { IPhysicsController } from "../contracts/iphysics-controller";
import type { CharacterInputState } from "../../character.input";
import { OnGroundSubState } from "../../character-fsm/standAlone-fsm/character.fsm.stand-alone.on-ground";
import { OnGroundCrouchedSubState } from "../../character-fsm/standAlone-fsm/character.fsm.stand-alone.on-ground-crouched"; // NUEVO
import { isShieldActive } from "../../utils/combat-rules";
import { FollowCamera } from "@babylonjs/core/Cameras/followCamera";

const WALK_SPEED = 4;
const RUN_SPEED = 7;
const TURN_SPEED = Math.PI; // velocidad máxima de giro (rad/s)
const TURN_SPEED_MIN_FACTOR = 0.2; // un toque corto arranca al 20% de la velocidad máxima: gira muy poco
const TURN_RAMP_SECONDS = 0.4; // tiempo manteniendo la tecla hasta llegar a la velocidad máxima
const AIM_TURN_FACTOR = 0.4; // al disparar, el giro máximo baja a este porcentaje (puntería fina)
const GROUND_FRICTION = 0.8;
const GROUND_RESTITUTION = 0;
const GROUND_RAY_MARGIN = 0.15;
const MIN_WALKABLE_NORMAL_Y = 0.5; // cos(60°): más empinado que esto no se sigue la pendiente
const GROUND_STICK_SPEED = 0.5; // pequeño empuje hacia el suelo para no despegarse en bajadas y cambios de pendiente (0 = apagado)
const GROUND_NORMAL_SMOOTHING = 0.3; // 0 a 1: cuánto sigue la normal nueva (suaviza los saltos entre triángulos)
const UPWARD_VELOCITY_THRESHOLD = 0.5;
const GROUND_COYOTE_TIME_SECONDS = 0.15 // tolerancia si el rayo falla un instante (bordes de triángulos, microrrebotes)
const ROLL_INITIAL_SPEED = 8; // m/s, ajustar a gusto
const ROLL_MAX_DURATION_SECONDS = 1.2; // safety net si notifyLandingRollEnd() nunca llega
const CROUCH_ROLL_SPEED = 10; // NUEVO — ajustar a gusto
const CROUCH_ROLL_DURATION_SECONDS = 2.83;
const JUMP_WINDUP_DAMPING_RATE = 8; // más alto = frena más rápido
const HIT_STUN_DAMPING_RATE = 10; // NUEVO — frena rápido pero no en seco, ajustar a gusto
const DEATH_DAMPING_RATE = 6; // NUEVO — ajustar a gusto
const RUNNING_JUMP_FORWARD_BOOST = 8;    // más alto que antes (6) — más alcance para cruzar el hueco
const WALK_BACKWARD_SPEED = 2; // más lento que WALK_SPEED (4) — retroceder es más cauto que avanzar
const STRAFE_SPEED = 2.2; // más lento que WALK_SPEED (4) — strafe táctico

const JUMP_IMPULSE = 8.5;
const HIGH_JUMP_IMPULSE = 12.5; // Ajustar a gusto (~2.1x más altura que el salto normal)
const JUMP_GRAVITY_FACTOR = 2.2;
const RUNNING_JUMP_VERTICAL_IMPULSE = 5.8;

const CAMERA_BASE_HEIGHT_OFFSET = 3;
const CAMERA_BASE_RADIUS = 10;

const CAMERA_UPHILL_HEIGHT_OFFSET = -2;
const CAMERA_UPHILL_RADIUS = 10;

const CAMERA_DOWNHILL_HEIGHT_OFFSET = 3;
const CAMERA_DOWNHILL_RADIUS = 4;

const CAMERA_MAX_SLOPE = 0.52;      // Pendiente de referencia (~27°-33°) donde alcanza los valores límite
const CAMERA_SLOPE_LERP_SPEED = 5.0; // Velocidad de suavizado entre estados

export class StandAlonePhysicsController implements IPhysicsController {
  private _groundDetected = true;
  private _groundGraceRemaining = 0; // cuánto falta para dar por perdido el suelo cuando el rayo falla
  private _groundNormal = Vector3.Up(); // normal del suelo bajo el personaje (suavizada)
  private _ray = new Ray(Vector3.Zero(), Vector3.Down(), 5);
  private _isRolling = false;
  private _rollElapsed = 0;
  private _rollDirection = Vector3.Zero();
  private _rollSpeed = ROLL_INITIAL_SPEED;
  private _rollDuration = ROLL_MAX_DURATION_SECONDS;
  private _lastImpactVerticalSpeed = 0;
  private _lastImpactHorizontalSpeed = 0;
  private _isWindingUpJump = false;
  private _turnHeldSeconds = 0; // cuánto lleva sostenido el giro actual (para la rampa de velocidad)
  private _lastTurnDirection = 0;
  private _isHitStunned = false; // NUEVO
  private _isDead = false; // NUEVO
  private _diedInAir = false; // NUEVO — murió sin tocar el piso: falta avisar el aterrizaje
  private _onDeadLanded: (() => void) | null = null; // NUEVO
  private _standingShape: PhysicsShape;
  private _crouchShape: PhysicsShapeCapsule | null = null;

  constructor(
    private scene: Scene,
    private characterAggregate: PhysicsAggregate,
    private getInput: () => CharacterInputState,
    initialGroundDetected: boolean,
    private getSubState: () => OnGroundSubState | OnGroundCrouchedSubState | "JumpImpulseStart" | "RunningJumpImpulseStart" | "OnAir" | "CrouchRollStart",
  ) {
    this._groundDetected = initialGroundDetected;
    this._standingShape = this.characterAggregate.shape!; // la que creó Babylon desde el mesh
    this._setupFallAndLanding();
  }

  tick(dt: number): void {
    const wasGrounded = this._groundDetected;
    this._updateGroundDetection(dt);
    this._updateFollowCameraSlope(dt);
    if (!wasGrounded && this._groundDetected) {
      const v = this.characterAggregate.body.getLinearVelocity();
      this._lastImpactVerticalSpeed = v.y;
      this._lastImpactHorizontalSpeed = Math.sqrt(v.x ** 2 + v.z ** 2);

      // NUEVO — murió en el aire y recién toca el piso: avisa una sola vez (cambia el clip)
      if (this._isDead && this._diedInAir) {
        this._diedInAir = false;
        this._onDeadLanded?.();
      }
    }

    // NUEVO — muerte: en el aire sigue su trayectoria (cae por gravedad, sin frenar la horizontal);
    // apoyado en el piso frena. En ambos casos corta el giro residual.
    if (this._isDead) {
      if (this._groundDetected) this._applyHorizontalDamping(dt, DEATH_DAMPING_RATE);
      this.characterAggregate.body.setAngularVelocity(Vector3.Zero());
      return;
    }

    // NUEVO — reacción al hit (sólo en suelo): frena la velocidad horizontal y corta el giro residual
    if (this._isHitStunned) {
      this._applyHorizontalDamping(dt, HIT_STUN_DAMPING_RATE);
      this.characterAggregate.body.setAngularVelocity(Vector3.Zero());
      return;
    }

    if (this._isWindingUpJump) {
      this._applyHorizontalDamping(dt, JUMP_WINDUP_DAMPING_RATE); // CAMBIADO — antes _applyJumpWindupDamping(dt)
      return;
    }

    if (this._isRolling) {
      this._tickRoll(dt);
      return;
    }

    // ── desde acá es lo que cambia ──────────────────────────────────────

    const input = this.getInput();
    const subState = this.getSubState();

    if (subState === "ShootingStrafeLeft" || subState === "ShootingStrafeRight") {
      this._applyStrafe(subState === "ShootingStrafeLeft" ? -1 : 1);
      return;
    }

    // NUEVO — bloque del escudo (el que preguntás)
    if (isShieldActive(subState, input)) {
      const strafeDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const canStrafeNow = subState !== "CrouchIdle";
      this._applyShieldMove(input.forward, input.backward, canStrafeNow ? (strafeDir as -1 | 0 | 1) : 0);
      return;
    }

    // flujo normal (sin escudo)
    this._applyTurn(input.left, input.right, dt, input.shoot);
    this._applyMove(input.forward, input.backward, input.cruise);
  }

  private _updateFollowCameraSlope(dt: number): void {
    const cam = this.scene.activeCamera;
    if (!(cam instanceof FollowCamera)) return;

    let slope = 0;
    if (this._groundDetected && this._groundNormal.y >= MIN_WALKABLE_NORMAL_Y) {
      const forward = this.characterAggregate.transformNode.forward;
      // Negativo = cuesta arriba, Positivo = cuesta abajo, 0 = plano
      slope = Vector3.Dot(this._groundNormal, forward);
    }

    let targetHeight = CAMERA_BASE_HEIGHT_OFFSET;
    let targetRadius = CAMERA_BASE_RADIUS;

    if (slope < 0) {
      // Cuesta arriba: heightOffset -> -2, radius -> 10
      const t = Math.min(1, Math.abs(slope) / CAMERA_MAX_SLOPE);
      targetHeight = Scalar.Lerp(CAMERA_BASE_HEIGHT_OFFSET, CAMERA_UPHILL_HEIGHT_OFFSET, t);
      targetRadius = Scalar.Lerp(CAMERA_BASE_RADIUS, CAMERA_UPHILL_RADIUS, t);
    } else if (slope > 0) {
      // Cuesta abajo: heightOffset -> 3, radius -> 4
      const t = Math.min(1, slope / CAMERA_MAX_SLOPE);
      targetHeight = Scalar.Lerp(CAMERA_BASE_HEIGHT_OFFSET, CAMERA_DOWNHILL_HEIGHT_OFFSET, t);
      targetRadius = Scalar.Lerp(CAMERA_BASE_RADIUS, CAMERA_DOWNHILL_RADIUS, t);
    }

    const alpha = Math.min(1, dt * CAMERA_SLOPE_LERP_SPEED);
    cam.heightOffset = Scalar.Lerp(cam.heightOffset, targetHeight, alpha);
    cam.radius = Scalar.Lerp(cam.radius, targetRadius, alpha);
  }

  private _setupFallAndLanding(): void {
    this.characterAggregate.body.setGravityFactor(JUMP_GRAVITY_FACTOR);
    const massProperties = this.characterAggregate.body.getMassProperties();
    if (massProperties.inertia) {
      massProperties.inertia.x = 0;
      massProperties.inertia.z = 0;
      this.characterAggregate.body.setMassProperties(massProperties);
    }

    if (this.characterAggregate.material) {
      this.characterAggregate.material.friction = GROUND_FRICTION;
      this.characterAggregate.material.restitution = GROUND_RESTITUTION;
    }
  }



  /** CAMBIADO — antes _applyJumpWindupDamping: ahora recibe la tasa para reusarlo en windup, hit stun y muerte. */
  private _applyHorizontalDamping(dt: number, rate: number): void {
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    const dampingFactor = Math.exp(-rate * dt);

    this.characterAggregate.body.setLinearVelocity(
      new Vector3(
        currentVelocity.x * dampingFactor,
        currentVelocity.y,
        currentVelocity.z * dampingFactor,
      ),
    );
  }

  /** Decae ROLL_INITIAL_SPEED -> 0 mientras dure el roll, en la dirección capturada al entrar. */
  private _tickRoll(dt: number): void {
    this._rollElapsed += dt;
    const t = Math.min(this._rollElapsed / this._rollDuration, 1); // CAMBIADO
    const currentSpeed = Scalar.Lerp(this._rollSpeed, 0, t); // CAMBIADO
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();

    this.characterAggregate.body.setLinearVelocity(
      new Vector3(
        this._rollDirection.x * currentSpeed,
        currentVelocity.y,
        this._rollDirection.z * currentSpeed,
      ),
    );

    if (t >= 1) {
      this._isRolling = false; // safety net: si el evento de animación nunca llegó
    }
  }

  /**
   * Giro con rampa: arranca lento y acelera mientras se mantiene la tecla, así un toque corto da un ajuste fino
   * y mantener apretado sigue girando rápido. Al disparar el máximo baja (puntería fina).
   */
  private _applyTurn(left: boolean, right: boolean, dt: number, aiming: boolean): void {
    const turnDir = (right ? 1 : 0) - (left ? 1 : 0);

    if (turnDir === 0 || turnDir !== this._lastTurnDirection) {
      this._turnHeldSeconds = 0; // soltó o cambió de sentido: vuelve a arrancar lento
    }
    this._lastTurnDirection = turnDir;
    if (turnDir !== 0) {
      this._turnHeldSeconds += dt;
    }

    const ramp = Math.min(this._turnHeldSeconds / TURN_RAMP_SECONDS, 1);
    const maxSpeed = aiming ? TURN_SPEED * AIM_TURN_FACTOR : TURN_SPEED;
    const speed = Scalar.Lerp(maxSpeed * TURN_SPEED_MIN_FACTOR, maxSpeed, ramp);

    this.characterAggregate.body.setAngularVelocity(new Vector3(0, turnDir * speed, 0));
  }

  private _applyMove(forward: boolean, backward: boolean, cruise: boolean): void {
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    const verticalVelocity = this._groundDetected ? 0 : currentVelocity.y;

    if (!forward && !backward) {
      if (!this._groundDetected) return;
      this.characterAggregate.body.setLinearVelocity(new Vector3(0, verticalVelocity, 0));
      return;
    }

    const dirSign = (forward ? 1 : 0) - (backward ? 1 : 0);
    const facing = this.characterAggregate.transformNode.forward.scale(dirSign);

    // NUEVO: retroceder siempre va a WALK_BACKWARD_SPEED, sin importar Shift — no existe
    // "correr hacia atrás". Si ambas se sostienen a la vez, dirSign da 0 (se cancelan),
    // así que esta rama no importa en ese caso — no hay desplazamiento de todas formas.
    const isMovingBackwardOnly = backward && !forward;
    const speed = isMovingBackwardOnly ? WALK_BACKWARD_SPEED : (cruise ? RUN_SPEED : WALK_SPEED);

    const velocityX = facing.x * speed;
    const velocityZ = facing.z * speed;
    this.characterAggregate.body.setLinearVelocity(
      this._groundDetected
        ? this._followGround(velocityX, velocityZ)
        : new Vector3(velocityX, verticalVelocity, velocityZ),
    );
  }

    /** Movimiento con escudo: adelante/atrás y strafe se pueden combinar (diagonal). El escudo no gira. */
  private _applyShieldMove(forward: boolean, backward: boolean, strafeDir: -1 | 0 | 1): void {
    this.characterAggregate.body.setAngularVelocity(Vector3.Zero());
    const dirSign = (forward ? 1 : 0) - (backward ? 1 : 0);

    // Un solo eje (o quieto): se usan los caminos que ya existían.
    if (strafeDir === 0) {
      this._applyMove(forward, backward, false);
      return;
    }
    if (dirSign === 0) {
      this._applyStrafe(strafeDir as -1 | 1);
      return;
    }

    // Diagonal: suma de las dos componentes, sin pasar la velocidad del eje más rápido.
    const node = this.characterAggregate.transformNode;
    const forwardSpeed = dirSign > 0 ? WALK_SPEED : WALK_BACKWARD_SPEED;
    const velocity = node.forward.scale(dirSign * forwardSpeed).add(node.right.scale(strafeDir * STRAFE_SPEED));
    velocity.y = 0;
    const maxSpeed = Math.max(forwardSpeed, STRAFE_SPEED);
    if (velocity.length() > maxSpeed) {
      velocity.scaleInPlace(maxSpeed / velocity.length());
    }

    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    this.characterAggregate.body.setLinearVelocity(
      this._groundDetected
        ? this._followGround(velocity.x, velocity.z)
        : new Vector3(velocity.x, currentVelocity.y, velocity.z),
    );
  }

  /** Traslada lateralmente sin tocar la rotación — dirSign: -1 = izquierda, 1 = derecha.
 * Usa el `right` del transform, no un giro, así el personaje sigue mirando al frente
 * mientras se desplaza de costado (a diferencia de _applyTurn, que rota el modelo). */
  private _applyStrafe(dirSign: -1 | 1): void {
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    const verticalVelocity = this._groundDetected ? 0 : currentVelocity.y;
    const right = this.characterAggregate.transformNode.right.scale(dirSign);

    this.characterAggregate.body.setAngularVelocity(Vector3.Zero()); // NUEVO — sin esto, el giro residual de _applyTurn() sigue girando indefinidamente
    const strafeX = right.x * STRAFE_SPEED;
    const strafeZ = right.z * STRAFE_SPEED;
    this.characterAggregate.body.setLinearVelocity(
      this._groundDetected
        ? this._followGround(strafeX, strafeZ)
        : new Vector3(strafeX, verticalVelocity, strafeZ),
    );
  }

  /** Suma un boost horizontal extra en la dirección hacia donde mira el personaje,
   * ENCIMA de la velocidad de carrera que ya trae (no la pisa como applyJumpImpulse). */
  applyRunningJumpImpulse(): void {
    this._groundDetected = false; // salto explícito
    this._groundGraceRemaining = 0;
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    const forward = this.characterAggregate.transformNode.forward;

    this.characterAggregate.body.setLinearVelocity(
      new Vector3(
        currentVelocity.x + forward.x * RUNNING_JUMP_FORWARD_BOOST,
        RUNNING_JUMP_VERTICAL_IMPULSE,
        currentVelocity.z + forward.z * RUNNING_JUMP_FORWARD_BOOST,
      ),
    );
  }

  /** Normal de la cara del suelo (mirando hacia arriba), suavizada entre frames. */
  private _updateGroundNormal(hit: PickingInfo): void {
    // Normal de la cara: las de los vértices se promedian en los bordes de la malla y quedan inclinadas.
    const normal = hit.getNormal(true, false);
    if (!normal) {
      return;
    }
    if (normal.y < 0) {
      normal.scaleInPlace(-1); // algunas mallas tienen las caras al revés
    }
    Vector3.LerpToRef(this._groundNormal, normal, GROUND_NORMAL_SMOOTHING, this._groundNormal);
    this._groundNormal.normalize();
  }

  /**
   * Velocidad apoyado: conserva la componente horizontal y suma la vertical que deja el movimiento
   * sobre el plano del suelo (en una bajada es negativa, así el personaje acompaña la pendiente).
   */
  private _followGround(horizontalX: number, horizontalZ: number): Vector3 {
    const normal = this._groundNormal;
    if (normal.y < MIN_WALKABLE_NORMAL_Y) {
      return new Vector3(horizontalX, 0, horizontalZ);
    }
    const slopeY = -(normal.x * horizontalX + normal.z * horizontalZ) / normal.y;
    return new Vector3(horizontalX, slopeY - GROUND_STICK_SPEED, horizontalZ);
  }

  isGroundDetected(): boolean {
    return this._groundDetected;
  }

  applyJumpImpulse(isHighJump = false): void {
    if (!this._groundDetected) {
      return;
    }
    this._groundDetected = false;
    this._groundGraceRemaining = 0;
    const impulse = isHighJump ? HIGH_JUMP_IMPULSE : JUMP_IMPULSE;
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    this.characterAggregate.body.setLinearVelocity(
      new Vector3(currentVelocity.x, impulse, currentVelocity.z),
    );
  }

  /** Refuerza el salto si el segundo toque de Espacio llegó apenas entró a OnAir. */
  upgradeToHighJump(): void {
    if (this._groundDetected) return;
    const boostDelta = HIGH_JUMP_IMPULSE - JUMP_IMPULSE;
    const currentVelocity = this.characterAggregate.body.getLinearVelocity();
    this.characterAggregate.body.setLinearVelocity(
      new Vector3(currentVelocity.x, currentVelocity.y + boostDelta, currentVelocity.z),
    );
  }


  /** Llamado cuando OnGroundFsm.notifyLanding() decide LandingRoll. */
  notifyLandingRollStart(): void {
    const velocity = this.characterAggregate.body.getLinearVelocity();
    const horizontal = new Vector3(velocity.x, 0, velocity.z);

    this._rollDirection = horizontal.lengthSquared() > 0.0001
      ? horizontal.normalize()
      : this.characterAggregate.transformNode.forward.clone();

    this._rollSpeed = ROLL_INITIAL_SPEED; // NUEVO
    this._rollDuration = ROLL_MAX_DURATION_SECONDS; // NUEVO
    this._isRolling = true;
    this._rollElapsed = 0;
  }

  /** Llamado cuando el AnimationEvent de landing-roll llega al frame final. */
  notifyLandingRollEnd(): void {
    this._isRolling = false;
  }

  notifyCrouchRollStart(): void { // NUEVO
    this._rollDirection = this.characterAggregate.transformNode.forward.clone();
    this._rollSpeed = CROUCH_ROLL_SPEED;
    this._rollDuration = CROUCH_ROLL_DURATION_SECONDS;
    this._isRolling = true;
    this._rollElapsed = 0;
  }

  /** Llamado al salir de CrouchRollStart (por notifyCrouchRollComplete() vía animación). */
  notifyCrouchRollEnd(): void { // NUEVO
    this._isRolling = false;
  }

  private _updateGroundDetection(dt: number): void {
    const rayLength = CHARACTER_CAPSULE_HEIGHT / 2 + GROUND_RAY_MARGIN;

    const origin = this.characterAggregate.transformNode.getAbsolutePosition();
    this._ray.origin.set(origin.x, origin.y, origin.z);
    this._ray.length = rayLength;

    const hit = this.scene.pickWithRay(
      this._ray,
      (mesh) => mesh.isPickable &&
        mesh !== this.characterAggregate.transformNode
        && mesh.name !== 'playerCapsule'
    );

    const verticalVelocity = this.characterAggregate.body.getLinearVelocity().y;
    const isMovingUpward = verticalVelocity > UPWARD_VELOCITY_THRESHOLD;

    //console.log(hit?.distance, hit?.pickedMesh?.name, hit?.hit, verticalVelocity, isMovingUpward)
    const rayHit = !!(hit && hit.hit);
    if (hit && rayHit) {
      this._updateGroundNormal(hit);
    }

    if (this._groundDetected) {
      // Apoyado: sigue apoyado mientras el rayo toque el suelo, aunque suba (rampas).
      // Si el rayo falla un instante se tolera GROUND_COYOTE_TIME_SECONDS antes de darlo por perdido.
      if (rayHit) {
        this._groundGraceRemaining = GROUND_COYOTE_TIME_SECONDS;
      } else {
        this._groundGraceRemaining -= dt;
        if (this._groundGraceRemaining <= 0) {
          this._groundDetected = false;
        }
      }
      return;
    }

    // En el aire: toca el piso solo si el rayo lo ve y no está subiendo (si no, es el tramo ascendente de un salto).
    if (rayHit && !isMovingUpward) {
      this._groundDetected = true;
      this._groundGraceRemaining = GROUND_COYOTE_TIME_SECONDS;
    }
  }

  /** Llamado al entrar a Crouch (StandAloneFsm.onEnter). */
  notifyCrouchEnter(): void {
    this._crouchShape ??= this._buildCrouchShape();
    this._applyShape(this._crouchShape);
  }

  notifyCrouchExit(): void {
    this._applyShape(this._standingShape);
  }

  private _buildCrouchShape(): PhysicsShapeCapsule {
    const shape = new PhysicsShapeCapsule(
      new Vector3(0, CHARACTER_CAPSULE_BOTTOM_POINT, 0),
      new Vector3(0, CHARACTER_CAPSULE_CROUCH_TOP_POINT, 0),
      CHARACTER_CAPSULE_RADIUS,
      this.scene,
    );
    // La forma nueva no hereda el material del aggregate.
    shape.material = { friction: GROUND_FRICTION, restitution: GROUND_RESTITUTION };
    return shape;
  }

  private _applyShape(shape: PhysicsShape): void {
    const body = this.characterAggregate.body;
    body.shape = shape; // directo al body: no dispone la forma anterior, así reuso las dos
    // Por precaución: mantener sin inercia en X/Z (el personaje solo gira en Y).
    const mp = body.getMassProperties();
    if (mp.inertia) {
      mp.inertia.x = 0;
      mp.inertia.z = 0;
      body.setMassProperties(mp);
    }
  }

  getLastImpactVerticalSpeed(): number {
    return this._lastImpactVerticalSpeed;
  }

  getLastImpactHorizontalSpeed(): number {
    return this._lastImpactHorizontalSpeed;
  }

  notifyJumpWindupStart(): void {
    this._isWindingUpJump = true;
  }

  notifyJumpWindupEnd(): void {
    this._isWindingUpJump = false;
  }

  /** NUEVO — empieza el stun de la reacción al hit (freno horizontal). */
  notifyHitStunStart(): void {
    this._isHitStunned = true;
  }

  /** NUEVO — termina el stun, vuelve el control normal. */
  notifyHitStunEnd(): void {
    this._isHitStunned = false;
  }

  /**
   * NUEVO — muerte: frena y ya no responde al input.
   * Si muere en el aire (sin piso detectado), llama a onLanded una sola vez cuando toque el piso.
   */
  notifyDead(onLanded?: () => void): void {
    this._isDead = true;
    this._diedInAir = !this._groundDetected;
    this._onDeadLanded = onLanded ?? null;
  }

  dispose(): void {
    this._crouchShape?.dispose();
    this._crouchShape = null;
  }
}