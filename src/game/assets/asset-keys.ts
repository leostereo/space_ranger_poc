/** Claves de los assets comunes: kebab-case, en inglés. */
export type TextureAssetKey = "flare";
export type ImageAssetKey = "keymap";
export type MeshAssetKey = "character-model";
export type MaterialAssetKey =
  | "board"
  | "dummy-target"
  | "static-drone-body"
  | "static-drone-accent"
  | "sentinel-drone-accent"
  | "solid-obstacle"
  | "breakable-obstacle"
  | "arena-floor";

export type SoundAssetKey =
  | "block_destroyed_1"
  | "kamikaze_being_hit_1"
  | "kamikaze_explosion_1"
  | "kamikaze_falling_1"
  | "kamikaze_chasing_alarm_1"
  | "player_laser_shoot_1"
  | "projectile_wall_impact_1"
  | "static_drone_explosion_hit_1"
  | "static_drone_laser_shoot_1"
  | "thruster_cruising"
  | "character_gesture_dead_1"
  | "character_gesture_dead_2"
  | "character_gesture_falling_from_jetpack"
  | "character_gesture_jump"
  | "character_gesture_recibe_hit_1"
  | "character_gesture_recibe_hit_2"
  | "character_gesture_recibe_hit_3"
  | "character_gesture_recibe_hit_4"
  | "character_gesture_recibe_hit_5"
  | "character_gesture_recibe_hit_6"
  | "character_gesture_recibe_hit_7"
  | "drone_projectile_hit_1"
  | "drone_projectile_hit_2"
  | "drone_projectile_hit_3"
  | "drone_projectile_hit_4";
