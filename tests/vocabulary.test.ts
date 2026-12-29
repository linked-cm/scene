/**
 * `ontologies/scene-effects.ttl` agrees with `@linked.cm/scene-ont` and `src/vocabulary.ts`:
 * - every `scene:` class and property used in `ontologies/*.ttl` exists in `@linked.cm/scene-ont`
 *   with both `rdfs:label` and `rdfs:comment`;
 * - all 9 `sh:NodeShape`s live under `https://linked.cm/shape/scene/` and are `sh:closed true`;
 * - `src/*.ts` (excluding generated `src/turtle.ts`) contain zero `node:*` imports and zero
 *   declared effect/look/package/component names.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SCENE_ONTOLOGY_TTL } from '@linked.cm/scene-ont/turtle';
import { declarationStore } from '../src/declarationCheck';
import { SCENE_EFFECTS_TTL } from '../src/turtle';
import { parseSceneEffectsDeclaration } from '../src/effectsDeclaration';
import * as v from '../src/vocabulary';

const ontStore = declarationStore(SCENE_ONTOLOGY_TTL);
const declStore = declarationStore(SCENE_EFFECTS_TTL);
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SH = 'http://www.w3.org/ns/shacl#';

describe('the scene vocabulary and closed shapes agree with @linked.cm/scene-ont', () => {
  it('defines every scene: class and property used in ontologies/*.ttl in @linked.cm/scene-ont with label and definition', () => {
    const defined = new Set(
      [
        ...ontStore.getSubjects(`${RDF}type`, `${RDFS}Class`, null),
        ...ontStore.getSubjects(`${RDF}type`, `${RDF}Property`, null),
      ].map((t) => t.value),
    );
    expect(defined.size).toBe(48);

    const used = new Set<string>();
    for (const q of declStore.getQuads(null, null, null, null)) {
      if (q.predicate.value === `${RDF}type` && q.object.value.startsWith(v.SCENE_NS)) used.add(q.object.value);
      if (
        (q.predicate.value === `${SH}targetClass` || q.predicate.value === `${SH}class` || q.predicate.value === `${SH}path`) &&
        q.object.value.startsWith(v.SCENE_NS)
      ) {
        used.add(q.object.value);
      }
      if (q.predicate.value.startsWith(v.SCENE_NS)) used.add(q.predicate.value);
    }
    expect(used.size).toBe(48);
    for (const iri of used) {
      expect(defined.has(iri), `missing in @linked.cm/scene-ont: ${iri}`).toBe(true);
      expect(ontStore.getObjects(iri, `${RDFS}label`, null).length, `missing label: ${iri}`).toBeGreaterThanOrEqual(1);
      expect(ontStore.getObjects(iri, `${RDFS}comment`, null).length, `missing definition: ${iri}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('places all 9 closed sh:NodeShapes under https://linked.cm/shape/scene/ matching SCENE_SHAPE_IRIS', () => {
    const shapes = declStore.getSubjects(`${RDF}type`, `${SH}NodeShape`, null);
    expect(shapes.map((s) => s.value).sort()).toEqual(Object.values(v.SCENE_SHAPE_IRIS).sort());
    for (const shape of shapes) {
      expect(shape.value.startsWith(v.SCENE_SHAPE_NS), shape.value).toBe(true);
      const closed = declStore.getObjects(shape as never, `${SH}closed`, null)[0];
      expect(closed?.value, `shape not closed: ${shape.value}`).toBe('true');
    }
  });

  it('keeps src/*.ts free of node:* imports and free of declared effect, look, package, or component names', () => {
    const decl = parseSceneEffectsDeclaration();
    const forbidden = new Set<string>();
    for (const f of decl.frames) {
      forbidden.add(f.componentName);
      forbidden.add(f.fromPackage);
      if (f.trailingComponent) forbidden.add(f.trailingComponent);
      for (const p of f.requiresPeers) forbidden.add(p.packageName);
    }
    for (const e of decl.effects) {
      forbidden.add(e.componentName);
      forbidden.add(e.fromPackage);
      for (const sub of e.subEffects) forbidden.add(sub.componentName);
    }
    for (const l of decl.looks) forbidden.add(l.label);

    const srcDir = new URL('../src/', import.meta.url).pathname;
    const files = readdirSync(srcDir).filter((f) => f.endsWith('.ts') && f !== 'turtle.ts');
    expect(files.length).toBeGreaterThanOrEqual(4);
    for (const file of files) {
      const text = readFileSync(join(srcDir, file), 'utf8');
      expect(text, `${file} imports node:*`).not.toMatch(/from\s+['"]node:/);
      for (const token of forbidden) {
        if (token.length < 4) continue;
        expect(text, `${file} hardcodes declared name "${token}"`).not.toContain(token);
      }
    }
  });
});
