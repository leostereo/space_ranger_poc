import { BaseFsm, TransitionTable } from "../abstract/base-fsm";
import { StandAloneFsm, type StandAloneSubState } from "./standAlone-fsm/character.fsm.stand-alone";
import { JetpackFsm, type JetpackSubState } from "./jetpack-fsm/character.fsm.jetpack";
import { BoardFsm } from "./board-fsm/board.fsm";
import { OnGroundSubState } from "./standAlone-fsm/character.fsm.stand-alone.on-ground";
import type { HoveringSubState } from "./board-fsm/board.fsm.hovering";
import type { FallingSubState } from "./board-fsm/board.fsm.falling";
import { TransformNode } from "@babylonjs/core";
import { OnGroundCrouchedSubState } from "./standAlone-fsm/character.fsm.stand-alone.on-ground-crouched";

export type CharacterMainState =
  | "StandAlone"
  | "EquippingJetpack"
  | "Jetpack"
  | "HoverBoard"
  | "Dead";

export interface CharacterFsmDeps {
  hasFuel: () => boolean;
  onEnterEquippingJetpack: () => void;
  onEnterStandAlone: () => void;
  isGroundDetected: () => boolean;
  isBoardGroundDetected: () => boolean;
  onEnterOnAir: (isHighJump: boolean) => void; // CAMBIADO
  onUpgradeToHighJump: () => void;
  onEnterRunningJumpOnAir: () => void; 
  isCruiseHeld: () => boolean;
  isShootHeld: () => boolean;
  onEnterShooting: () => void;
  onExitShooting: () => void; 
  isStandAloneForwardHeld: () => boolean;
  isStandAloneBackwardHeld: () => boolean; 
  isRunHeld: () => boolean;
  isLeftHeld: () => boolean;
  isRightHeld: () => boolean;
  isAimingHeld: () => boolean;
  isShieldHeld: () => boolean;
  isCrouchHeld: () => boolean; // NUEVO
  onEnterHoverBoard: () => void;
  /** Threading hacia OnGroundFsmDeps, vía StandAloneFsmDeps — mismo criterio que isMoveHeld/isRunHeld. */
  getVerticalSpeed: () => number;
  getHorizontalSpeed: () => number;
  onEnterLandingRoll: () => void;
  onExitLandingRoll: () => void;
  onEnterJumpWindup: () => void;
  onExitJumpWindup: () => void;
  groundLostElapsed: () => number;
  coyoteTime: number;
  onEnterHovering: () => void;
  onEnterFalling: () => void;
  isJumpSettled: () => boolean;
  onEnterJumping: () => void;
  getForwardSpeed: () => number;
  isForwardHeld: () => boolean;
  isPitchDownHeld: () => boolean;
  isBoostSettled: () => boolean;
  onEnterDiving: () => void;
  onEnterGliderBoost: () => void;
  weaponRoot:TransformNode;
  shieldRoot:TransformNode;
  onEnterCrouch: () => void;
  onExitCrouch: () => void;
  onEnterCrouchRoll: () => void; // NUEVO
  onExitCrouchRoll: () => void;  // NUEVO
  onEnterHitStun: () => void; // NUEVO — freno mientras dura la reacción al hit
  onExitHitStun: () => void;  // NUEVO
  onEnterDead: () => void;    // NUEVO
}

export class CharacterFsm extends BaseFsm<CharacterMainState> {
  protected transitions: TransitionTable<CharacterMainState>;

  readonly standAloneSubFsm: StandAloneFsm;
  readonly jetpackSubFsm: JetpackFsm;
  readonly boardSubFsm: BoardFsm;

  private unequipRequested = false;

  constructor(private deps: CharacterFsmDeps) {
    super();
    this.state = "StandAlone";

    this.standAloneSubFsm = new StandAloneFsm({
      isGroundDetected: this.deps.isGroundDetected,
      onEnterOnAir: this.deps.onEnterOnAir,
      onUpgradeToHighJump: this.deps.onUpgradeToHighJump, // NUEVO
      isForwardHeld: this.deps.isStandAloneForwardHeld, 
      isBackwardHeld: this.deps.isStandAloneBackwardHeld, 
      isRunHeld: this.deps.isRunHeld,
      isLeftHeld: this.deps.isLeftHeld,     
      isRightHeld: this.deps.isRightHeld,   
      isAimingHeld: this.deps.isAimingHeld,
      isShieldHeld: this.deps.isShieldHeld,
      isCrouchHeld: this.deps.isCrouchHeld, // NUEVO
      getVerticalSpeed: this.deps.getVerticalSpeed,
      getHorizontalSpeed: this.deps.getHorizontalSpeed,
      onEnterLandingRoll: this.deps.onEnterLandingRoll,
      onExitLandingRoll: this.deps.onExitLandingRoll,
      onEnterJumpWindup: this.deps.onEnterJumpWindup,
      onExitJumpWindup: this.deps.onExitJumpWindup,
      onEnterRunningJumpOnAir: this.deps.onEnterRunningJumpOnAir,
      weaponRoot: this.deps.weaponRoot,
      shieldRoot:this.deps.shieldRoot,
      onEnterCrouch: this.deps.onEnterCrouch,
      onExitCrouch: this.deps.onExitCrouch,
      onEnterCrouchRoll: this.deps.onEnterCrouchRoll, // NUEVO
      onExitCrouchRoll: this.deps.onExitCrouchRoll,   // NUEVO
      onEnterHitStun: this.deps.onEnterHitStun,       // NUEVO
      onExitHitStun: this.deps.onExitHitStun,         // NUEVO
    });

    this.jetpackSubFsm = new JetpackFsm({
      isCruiseHeld: this.deps.isCruiseHeld,
      isShootHeld: this.deps.isShootHeld,
      onEnterShooting: this.deps.onEnterShooting,
      onExitShooting: this.deps.onExitShooting,
    });

    this.boardSubFsm = new BoardFsm({
      isGroundDetected: this.deps.isBoardGroundDetected,
      groundLostElapsed: this.deps.groundLostElapsed,
      coyoteTime: this.deps.coyoteTime,
      onEnterHovering: this.deps.onEnterHovering,
      onEnterFalling: this.deps.onEnterFalling,
      isJumpSettled: this.deps.isJumpSettled,
      onEnterJumping: this.deps.onEnterJumping,
      getForwardSpeed: this.deps.getForwardSpeed,
      isForwardHeld: this.deps.isForwardHeld,
      isPitchDownHeld: this.deps.isPitchDownHeld,
      isBoostSettled: this.deps.isBoostSettled,
      onEnterDiving: this.deps.onEnterDiving,
      onEnterGliderBoost: this.deps.onEnterGliderBoost,
    });

    this.transitions = {
      StandAlone: {
        EquippingJetpack: true,
        HoverBoard: true, // vía notifyBoardReady(), manual — mismo patrón que Jetpack
        Dead: true,       // NUEVO — vía notifyDeath(), manual
      },
      EquippingJetpack: {
        Jetpack: true,
      },
      Jetpack: {
        StandAlone: () => !this.deps.hasFuel() || this.unequipRequested,
        Dead: true, // NUEVO — vía notifyDeath(), manual
      },
      HoverBoard: {
        StandAlone: true, // vía requestUnequipBoard(), manual — mismo criterio que requestUnequipJetpack
        Dead: true,       // NUEVO — vía notifyDeath(), manual
      },
      Dead: {}, // NUEVO — terminal
    };
  }

  public override tick(): void {
    super.tick();

    if (this.state === "StandAlone") {
      this.standAloneSubFsm.tick();
    } else if (this.state === "Jetpack") {
      this.jetpackSubFsm.tick();
    } else if (this.state === "HoverBoard") {
      this.boardSubFsm.tick();
    }
  }

  /**
   * Único punto de entrada para el input de "equipar" (Ctrl). Decide internamente si
   * corresponde equipar jetpack, board, o ninguno — el input controller no sabe nada
   * de esta lógica, sólo pide "equipment" en general.
   */
  requestEquipment(): void {
    if (this.state !== "StandAlone") return;
    if (this.standAloneSubFsm.isHitStunned()) return; // NUEVO

    if (this.standAloneSubFsm.getState() === "OnAir") {
      this.setState("EquippingJetpack");
      return;
    }

    // antes saltaba directo a "EquippingBoard"; ahora delega al bridge del sub-FSM,
    // que recién dispara el swap real cuando termina la animación.
    this.standAloneSubFsm.onGroundSubFsm.requestEquipHoverBoard();
  }

  /** Llamado por el AnimationEvent del clip de equip al llegar al frame clave — dispara el swap real. */
  notifyBoardReady(): void {
    if (this.state === "StandAlone") {
      this.setState("HoverBoard");
    }
  }

  notifyJetpackReady(): void {
    if (this.state === "EquippingJetpack") {
      this.setState("Jetpack");
    }
  }

  requestUnequipJetpack(): void {
    if (this.state === "Jetpack") {
      this.unequipRequested = true;
    }
  }

  requestUnequipBoard(): void {
    if (this.state === "HoverBoard" && !this.boardSubFsm.isHitStunned()) { // CAMBIADO — sin desequipar durante la reacción al hit
      this.setState("StandAlone");
    }
  }

  /** NUEVO — StandAlone (suelo y OnAir), HoverBoard (Hovering/Cruising*) y Jetpack. Falling del board: diferido. */
  canReceiveHit(): boolean {
    if (this.state === "StandAlone") return this.standAloneSubFsm.canReceiveHit();
    if (this.state === "HoverBoard") return this.boardSubFsm.canReceiveHit();
    if (this.state === "Jetpack") return this.jetpackSubFsm.canReceiveHit();
    return false;
  }

  /** NUEVO — Hit: sin cambio de estado, sólo reacción (animación + freno). */
  notifyHit(): void {
    if (this.state === "StandAlone") this.standAloneSubFsm.notifyHit();
    else if (this.state === "HoverBoard") this.boardSubFsm.notifyHit();
  }

  /** NUEVO — Muerte: estado único y global; el sub-FSM activo avisa para que elija el clip. */
  notifyDeath(): void {
    if (this.state === "Dead") return;
    if (this.state === "StandAlone") this.standAloneSubFsm.notifyDeath();
    else if (this.state === "HoverBoard") this.boardSubFsm.notifyDeath();
    else if (this.state === "Jetpack") this.jetpackSubFsm.notifyDeath();
    this.setState("Dead");
  }

  getActiveSubState(): StandAloneSubState | OnGroundSubState | OnGroundCrouchedSubState | JetpackSubState | HoveringSubState | FallingSubState | "Loading" {
    if (this.state === "StandAlone") return this.standAloneSubFsm.getActiveSubState();
    if (this.state === "Jetpack") return this.jetpackSubFsm.getState();
    if (this.state === "HoverBoard") return this.boardSubFsm.getActiveSubState();
    return "Loading";
  }

  /** Ruta completa de estados para debug/HUD — ej. ["StandAlone","OnGround","Running"],
   * ["HoverBoard","Falling","Dropping"], ["Jetpack","Cruising"]. */
  getStatePath(): string[] {
    if (this.state === "StandAlone") {
      const mid = this.standAloneSubFsm.getState(); // ahora puede ser "Crouch" también
      if (mid === "OnGround") {
        return [this.state, mid, this.standAloneSubFsm.onGroundSubFsm.getState()];
      }
      if (mid === "Crouch") { // NUEVO
        return [this.state, mid, this.standAloneSubFsm.onGroundCrouchedSubFsm.getState()];
      }
      return [this.state, mid];
    }

    if (this.state === "Jetpack") {
      return [this.state, this.jetpackSubFsm.getState()];
    }

    if (this.state === "HoverBoard") {
      const mid = this.boardSubFsm.getState(); // "Hovering" | "Falling"
      return [this.state, mid, this.boardSubFsm.getActiveSubState()];
    }

    return [this.state]; // EquippingJetpack, Dead u otro estado sin hijos
  }

  protected onEnter(state: CharacterMainState): void {
    if (state === "EquippingJetpack") this.deps.onEnterEquippingJetpack();
    if (state === "HoverBoard") this.deps.onEnterHoverBoard(); // ← reemplaza onEnterEquippingBoard
    if (state === "StandAlone") {
      this.deps.onEnterStandAlone();
      this.unequipRequested = false;
    }
    if (state === "Dead") this.deps.onEnterDead(); // NUEVO
  }

  protected onExit(_state: CharacterMainState): void { }

  dispose(): void {
    this.standAloneSubFsm.dispose();
    this.jetpackSubFsm.dispose();
    this.boardSubFsm.dispose();
  }
}