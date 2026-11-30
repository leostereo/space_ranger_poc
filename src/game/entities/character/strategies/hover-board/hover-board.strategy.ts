// src/poc4-.../strategies/hover-board/hover-board.strategy.ts
import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { PhysicsAggregate } from "@babylonjs/core/Physics/v2/physicsAggregate";
import type { IVehicleStrategy } from "../contracts/ivehicle-strategy";
import type { CharacterFsm } from "../../character-fsm/character.fsm";
import type { CharacterInput } from "../../character.input";
import { HoverBoardPhysicsController } from "./hover-board.physics.controller";
import { HoverBoardInputAdapter } from "./hover-board.input.adapter";
import { HoverBoardInputController } from "./hover-board.input.controller";
import { HoverBoardAnimationController } from "./hover-board.animation.controller";
import type { CharacterAnimationSet } from "@/game/assets/animations/character-clip-names";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { ProjectileWeaponController } from "../weapon/projectile-weapon.controller";
import type { CombatRules } from "../../utils/combat-rules";
import type { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { SoundService } from "@/game/services/sound-service";

export interface HoverBoardStrategyResult {
    strategy: IVehicleStrategy;
    physicsController: HoverBoardPhysicsController;
}

export async function buildHoverBoardStrategy(
    scene: Scene,
    boardMesh: Mesh,
    boardAggregate: PhysicsAggregate,
    input: CharacterInput,
    characterFsm: CharacterFsm,
    characterAnimations: CharacterAnimationSet | null,
    characterMesh: AbstractMesh,
    weaponMuzzle: TransformNode,
    combat: CombatRules,
    flareTexture: Texture,
    soundService: SoundService
): Promise<HoverBoardStrategyResult> {
    const inputAdapter = new HoverBoardInputAdapter(input);

    const physics = new HoverBoardPhysicsController(
        scene,
        boardMesh,
        boardAggregate,
        () => inputAdapter.current,
        characterFsm.boardSubFsm,
        flareTexture,
    );
    const inputController = new HoverBoardInputController(input, characterFsm);
    const animation = new HoverBoardAnimationController(
        characterAnimations,
        characterFsm.boardSubFsm,
        combat.isAiming,
        combat.isShielding,
        // NUEVO
    );
    // NUEVO — sin restricción de sub-estado: dispara en cualquier momento que se
    // sostenga "/", sin importar Hovering/Falling/Jumping/Diving. La dirección la
    // resuelve el muzzle solo (sigue el forward del characterMesh, que a su vez sigue
    // al boardMesh vía parenting) — no hace falta lógica de apuntado acá.
    const weapon = new ProjectileWeaponController(
        scene,
        weaponMuzzle,
        combat.isAiming, // CAMBIADO
        [boardMesh as AbstractMesh, characterMesh],
        undefined,
        {
            sourceId: "player", // O el ID de tu personaje
            // 🟢 AQUÍ PASAMOS TU FUNCIÓN OPTIMIZADA BAJO DEMANDA:
            getEmitterVelocity: () => boardAggregate.body.getLinearVelocity()
        }
    );

    const thrusterAudio = soundService.createThrusterAudio("thruster_cruising", {
        presets: {
            idle: { volume: 0.22, playbackRate: 0.78 },
            accelerating: { volume: 0.75, playbackRate: 1.2 },
        },
    });
    thrusterAudio.setState("idle");

    const strategy: IVehicleStrategy = {
        physics,
        input: inputController,
        animation,
        tick(dt: number) {
            inputController.tick();
            physics.tick(dt);
            animation.tick(); // NUEVO — antes faltaba, era inofensivo porque tick() era no-op
            weapon.tick(dt);
            if (characterFsm.getState() === "Dead") {
                thrusterAudio.setState("off");
            } else {
                const cur = input.current;
                const isMoving = cur.forward || cur.backward || cur.left || cur.right;

                thrusterAudio.setState(isMoving ? "accelerating" : "idle");
            }

            thrusterAudio.update(dt);
        },

        dispose() {
            thrusterAudio.dispose()
            physics.dispose();
            inputController.dispose();
            animation.dispose();
            weapon.dispose();
        },
    };

    return { strategy, physicsController: physics };
}