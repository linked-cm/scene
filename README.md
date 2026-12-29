# @linked.cm/scene

Declared 3D scene effects as Linked data. Its ontology vocabulary lives in `@linked.cm/scene-ont` (`https://linked.cm/ont/scene/`); its closed SHACL shapes live under `https://linked.cm/shape/scene/`.

Staged in `linked-cm` (npm scope `@linked.cm`). Scope covers the proven scene effects contract: one effect frame, five effects in strict stage order (`depth` -> `light` -> `colour` -> `edges`), six ready looks, and the shared offscreen sample scene.

## What is in it

| Import | What |
|---|---|
| `@linked.cm/scene` | Core exports: vocabulary constants, closed SHACL declaration checker, scene effects declaration reader/validator/matcher, and embedded Turtle. |
| `@linked.cm/scene/vocabulary` | Pure IRI constants with zero imports (`SCENE_NS`, `SCENE_SHAPE_NS`, `SCENE_SHAPE_IRIS`). |
| `@linked.cm/scene/declaration-check` | Pure browser-safe closed SHACL subset checker (`checkDeclarations`, `declarationStore`). |
| `@linked.cm/scene/effects` | Pure browser-safe declaration reader (`parseSceneEffectsDeclaration`, `sceneEffectsDeclaration`, `satisfiesPeerRange`, `evaluateEffectAvailability`, `effectFingerprint`, `scaleLookToEffects`, `matchSceneLook`, `sortEffectsByStage`). |
| `@linked.cm/scene/ontologies/*` | Source Turtle declarations (`ontologies/scene-effects.ttl`). |

## Rules it keeps

- **Zero effect, look, package, or component names in TypeScript.** Everything comes from Turtle validated against closed shapes.
- **Closed shapes refuse unknown fields and invalid bounds.** Extensions return plain-word problems without throwing or dropping valid effects.
- **Looks are matched from active values, never saved as names.**
- **Before publishing:** replace the local `file:../scene-ont` dependency with the published `@linked.cm/scene-ont` semver range and commit `package-lock.json`.

## Scripts

```sh
npm run generate          # writes src/turtle.ts from ontologies/*.ttl
npm run build             # checks src/turtle.ts and compiles lib/esm/
npm run typecheck         # TypeScript check across src/ and tests/
npm test                  # Vitest suite
npm run check:pack        # verifies packed manifest entrypoints + LICENSE + README
npm run check:boundaries  # verifies dependencies and import hygiene (no fetch/timers)
```
