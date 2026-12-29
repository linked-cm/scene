/**
 * Pure IRI constants for `@linked.cm/scene` (`@linked.cm/scene/vocabulary`).
 * Zero imports, zero effect/look/package/component names.
 */

export const SCENE_NS = 'https://linked.cm/ont/scene/';
export const SCENE_SHAPE_NS = 'https://linked.cm/shape/scene/';
export const SCENE_EFFECT_NS = 'https://linked.cm/ont/scene/effect/';
export const SCENE_EFFECT_FRAME_NS = 'https://linked.cm/ont/scene/effect-frame/';
export const SCENE_LOOK_NS = 'https://linked.cm/ont/scene/look/';
export const SCENE_EFFECT_SAMPLE_NS = 'https://linked.cm/ont/scene/effect-sample/';

export const SCENE_SHAPE_IRIS = Object.freeze({
  SceneEffectPeerShape: `${SCENE_SHAPE_NS}SceneEffectPeerShape`,
  SceneEffectPropValueShape: `${SCENE_SHAPE_NS}SceneEffectPropValueShape`,
  SceneEffectFrameShape: `${SCENE_SHAPE_NS}SceneEffectFrameShape`,
  SceneEffectSettingShape: `${SCENE_SHAPE_NS}SceneEffectSettingShape`,
  SceneSubEffectShape: `${SCENE_SHAPE_NS}SceneSubEffectShape`,
  SceneEffectShape: `${SCENE_SHAPE_NS}SceneEffectShape`,
  SceneLookEntryShape: `${SCENE_SHAPE_NS}SceneLookEntryShape`,
  SceneLookShape: `${SCENE_SHAPE_NS}SceneLookShape`,
  SceneEffectSampleShape: `${SCENE_SHAPE_NS}SceneEffectSampleShape`,
});
