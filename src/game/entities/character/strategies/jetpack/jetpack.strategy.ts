// src/poc3-jetpack_character_fsm/strategies/jetpack/jetpack.strategy.ts
import type { PhysicsAggregate } from "@babylonjs/core/Physics/v2/physicsAggregate";
import type { CharacterAnimationSet } from "@/game/assets/animations/character-clip-names";
import type { IVehicleStrategy } from "../contracts/ivehicle-strategy";
import type { CharacterFsm } from "../../character-fsm/character.fsm";
import type { CharacterInput } from "../../character.input";
import { JetpackPhysicsController } from "./jetpack.physics.controller";
import { JetpackInputController } from "./jetpack.input.controller";
import { JetpackAnimationController } from "./jetpack.animation.controller";
import { AbstractMesh, Mesh, Scene, TransformNode } from "@babylonjs/core";
import { ProjectileWeaponController } from "../weapon/projectile-weapon.controller";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { SoundService } from "@/game/services/sound-service";

export interface JetpackStrategyResult {
  strategy: IVehicleStrategy;
  physicsController: JetpackPhysicsController;
}

export async function buildJetpackStrategy(
  scene: Scene,
  characterAggregate: PhysicsAggregate,
  input: CharacterInput,
  characterFsm: CharacterFsm,
  characterAnimations: CharacterAnimationSet | null,
  weaponMuzzle: TransformNode,
  thrusterGroup: TransformNode,
  thrusterLeftNozzle: TransformNode,
  thrusterRightNozzle: TransformNode,
  flareTexture: Texture,
  soundService: SoundService,
): Promise<JetpackStrategyResult> {
  const physics = new JetpackPhysicsController(
    scene,
    characterAggregate,
    () => input.current,
    () => characterFsm.jetpackSubFsm.getState(),
    thrusterGroup,
    thrusterLeftNozzle, // CAMBIADO
    thrusterRightNozzle, // CAMBIADO
    flareTexture,
  );
  const inputController = new JetpackInputController(input, characterFsm);
  const animation = new JetpackAnimationController(characterAnimations, characterFsm.jetpackSubFsm);
  const weapon = new ProjectileWeaponController(
    scene,
    weaponMuzzle,
    () => characterFsm.jetpackSubFsm.getState() === "Shooting", // CAMBIADO — el predicado ahora vive acá, no adentro del controller
    [characterAggregate.transformNode as AbstractMesh],
    undefined,
    {
      sourceId: 'player'
    }
  );

  const thrusterAudio = soundService.createThrusterAudio("thruster_cruising");
  thrusterAudio.setState("idle");

  const strategy: IVehicleStrategy = {
    physics,
    input: inputController,
    animation,
    tick(dt: number) {
      inputController.tick();
      physics.tick(dt);
      animation.tick();
      weapon.tick(dt);

      if (characterFsm.getState() === "Dead") {
        thrusterAudio.setState("off");
      } else {
        const cur = input.current;
        const isAscending = Boolean((cur as any).up); // Barra espaciadora (subida vertical)
        const isMoving = cur.forward || cur.backward || cur.left || cur.right || cur.cruise;

        if (isAscending) {
          thrusterAudio.setState("boost");
        } else if (isMoving) {
          thrusterAudio.setState("accelerating");
        } else {
          thrusterAudio.setState("idle");
        }
      }

      thrusterAudio.update(dt);

    },
    dispose() {
      thrusterAudio.dispose();
      physics.dispose();
      inputController.dispose();
      animation.dispose();
      weapon.dispose();
    },
  };

  return { strategy, physicsController: physics };
}