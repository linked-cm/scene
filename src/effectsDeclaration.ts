/**
 * Reads declared scene effects, effect frames, ready looks, and the shared sample scene
 * from `ontologies/scene-effects.ttl` plus any project-owned or package-owned Turtle extensions.
 *
 * Pure & browser-safe (zero `node:*` imports). Zero effect, look, package, or component names
 * stand in this file: everything comes from declarations validated against closed SHACL shapes
 * under `https://linked.cm/shape/scene/`.
 */
import { DataFactory } from 'n3';
import type { Store, Term } from 'n3';
import { checkDeclarations, declarationStore } from './declarationCheck.js';
import { SCENE_EFFECTS_TTL } from './turtle.js';
import { SCENE_NS } from './vocabulary.js';

const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const SH = 'http://www.w3.org/ns/shacl#';
const QUDT = 'http://qudt.org/schema/qudt/';
const SHIPPED_GRAPH = 'https://linked.cm/ont/scene/effects.ttl';

/** The package's shipped Turtle declaration files. */
export const SCENE_TURTLE: readonly string[] = Object.freeze([SCENE_EFFECTS_TTL]);

export type SceneEffectStage = 'depth' | 'light' | 'colour' | 'edges';
export const EFFECT_STAGE_ORDER: Readonly<Record<SceneEffectStage, number>> = Object.freeze(
  Object.assign(Object.create(null) as Record<SceneEffectStage, number>, {
    depth: 0,
    light: 1,
    colour: 2,
    edges: 3,
  }),
);

export type SceneEffectOrigin = 'shipped' | 'project' | 'package';

export interface SceneEffectExtension {
  readonly iri: string;
  readonly turtle: string;
  readonly origin: 'project' | 'package';
  readonly label?: string;
}

export interface SceneEffectPeerRule {
  readonly packageName: string;
  readonly range: string;
}

export interface SceneEffectPropValue {
  readonly prop: string;
  readonly value: string | number | boolean;
  readonly isExpression: boolean;
  readonly valueImport?: string;
  readonly valueImportFrom?: string;
}

export interface SceneEffectFrameDeclaration {
  readonly iri: string;
  readonly label: string;
  readonly description: string;
  readonly componentName: string;
  readonly fromPackage: string;
  readonly requiresPeers: readonly SceneEffectPeerRule[];
  readonly fixedProps: readonly SceneEffectPropValue[];
  readonly trailingComponent?: string;
  readonly trailingFromPackage?: string;
  readonly trailingProps: readonly SceneEffectPropValue[];
  readonly packageReason?: string;
  readonly packagePermission?: string;
}

export interface SceneEffectSettingDeclaration {
  readonly key: string;
  readonly label: string;
  readonly description: string;
  readonly order: number;
  readonly depth: 'simple' | 'advanced';
  readonly theirProp: string;
  readonly targetComponent?: string;
  readonly unit?: string;
  readonly min: number;
  readonly max: number;
  readonly defaultValue: number;
  readonly step: number;
  readonly isStrength: boolean;
  readonly offValue?: number;
}

export interface SceneSubEffectDeclaration {
  readonly order: number;
  readonly componentName: string;
  readonly fromPackage: string;
  readonly fixedProps: readonly SceneEffectPropValue[];
}

export interface SceneEffectDeclaration {
  readonly iri: string;
  readonly order: number;
  readonly label: string;
  readonly description: string;
  readonly stage: SceneEffectStage;
  readonly frameIri: string;
  readonly componentName: string;
  readonly fromPackage: string;
  readonly importKind: 'named' | 'default';
  readonly heavyBudgetMs: number;
  readonly strengthKey: string;
  readonly offValue: number;
  readonly isAnimated: boolean;
  readonly requiresPeers: readonly SceneEffectPeerRule[];
  readonly fixedProps: readonly SceneEffectPropValue[];
  readonly subEffects: readonly SceneSubEffectDeclaration[];
  readonly settings: readonly SceneEffectSettingDeclaration[];
  readonly origin: SceneEffectOrigin;
  readonly sourceGraph: string;
  readonly maker?: string;
  readonly licence?: string;
  readonly packageVersion?: string;
}

export interface SceneLookEntryDeclaration {
  readonly effectIri: string;
  readonly settingKey: string;
  readonly value: number;
}

export interface SceneLookDeclaration {
  readonly iri: string;
  readonly order: number;
  readonly label: string;
  readonly description: string;
  readonly entries: readonly SceneLookEntryDeclaration[];
  readonly origin: SceneEffectOrigin;
  readonly sourceGraph: string;
}

export interface SceneEffectSampleDeclaration {
  readonly iri: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly background: string;
  readonly cameraPosition: readonly [number, number, number];
  readonly cameraFov: number;
}

export interface SceneEffectDeclarationProblem {
  readonly graph: string;
  readonly origin: SceneEffectOrigin;
  readonly focus: string;
  readonly path?: string;
  readonly kind?: 'unknown-term';
  readonly message: string;
}

export interface SceneEffectsDeclaration {
  readonly frames: readonly SceneEffectFrameDeclaration[];
  readonly frameByIri: ReadonlyMap<string, SceneEffectFrameDeclaration>;
  readonly effects: readonly SceneEffectDeclaration[];
  readonly effectByIri: ReadonlyMap<string, SceneEffectDeclaration>;
  readonly looks: readonly SceneLookDeclaration[];
  readonly sample: SceneEffectSampleDeclaration | null;
  readonly problems: readonly SceneEffectDeclarationProblem[];
}

export type SceneEffectAvailability =
  | { readonly status: 'available' }
  | { readonly status: 'missing-package'; readonly packageName: string }
  | { readonly status: 'incompatible-peer'; readonly packageName: string; readonly installedVersion: string; readonly requiredRange: string };

export interface SceneActiveEffect {
  readonly effectIri: string;
  readonly values: Readonly<Record<string, number>>;
}

export type SceneLookMatch =
  | { readonly kind: 'none' }
  | { readonly kind: 'look'; readonly look: SceneLookDeclaration; readonly strengthPct: number }
  | { readonly kind: 'custom'; readonly fromLook: SceneLookDeclaration | null };

export class SceneEffectsDeclarationError extends Error {
  constructor(message: string) {
    super(`scene-effects.ttl: ${message}`);
    this.name = 'SceneEffectsDeclarationError';
  }
}

const isRelativeModule = (spec: string): boolean => spec.startsWith('./') || spec.startsWith('../');
const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);
const setOwn = <T>(obj: Record<string, T>, key: string, value: T): void => {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
};

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Map) return value;
  for (const key of Reflect.ownKeys(value as object)) {
    const child = (value as Record<PropertyKey, unknown>)[key];
    if (child && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

const all = (store: Store, s: Term, p: string): Term[] => store.getObjects(s as never, p, null);
const one = (store: Store, s: Term, p: string): Term | undefined => all(store, s, p)[0];
const str = (store: Store, s: Term, p: string): string => one(store, s, p)?.value ?? '';
const num = (store: Store, s: Term, p: string): number => Number(one(store, s, p)?.value ?? 0);
const optNum = (store: Store, s: Term, p: string): number | undefined => {
  const t = one(store, s, p);
  if (!t) return undefined;
  const n = Number(t.value);
  return Number.isFinite(n) ? n : undefined;
};
const optStr = (store: Store, s: Term, p: string): string | undefined => {
  const t = one(store, s, p);
  return t ? t.value : undefined;
};
const bool = (store: Store, s: Term, p: string): boolean => {
  const v = one(store, s, p)?.value;
  return v === 'true' || v === '1';
};

const plainLiteral = (term: Term): string | number | boolean => {
  if (term.termType !== 'Literal') return term.value;
  const dt = (term as Term & { datatype: { value: string } }).datatype.value;
  if (dt.endsWith('#boolean')) return term.value === 'true' || term.value === '1';
  if (dt.endsWith('#integer') || dt.endsWith('#decimal') || dt.endsWith('#double') || dt.endsWith('#float')) {
    return Number(term.value);
  }
  return term.value;
};

function readPeers(store: Store, node: Term): SceneEffectPeerRule[] {
  return all(store, node, `${SCENE_NS}requiresPeer`).map((p) => ({
    packageName: str(store, p, `${SCENE_NS}peerPackage`),
    range: str(store, p, `${SCENE_NS}peerRange`),
  }));
}

function readPropValues(store: Store, node: Term, predicate: string): SceneEffectPropValue[] {
  return all(store, node, predicate).map((pv) => {
    const valTerm = one(store, pv, `${RDF}value`);
    const imp = optStr(store, pv, `${SCENE_NS}valueImport`);
    const impFrom = optStr(store, pv, `${SCENE_NS}valueImportFrom`);
    return {
      prop: str(store, pv, `${SCENE_NS}theirProp`),
      value: valTerm ? plainLiteral(valTerm) : '',
      isExpression: bool(store, pv, `${SCENE_NS}valueIsExpression`),
      ...(imp ? { valueImport: imp } : {}),
      ...(impFrom ? { valueImportFrom: impFrom } : {}),
    };
  });
}

function readFrames(store: Store): SceneEffectFrameDeclaration[] {
  return store.getSubjects(`${RDF}type`, `${SCENE_NS}SceneEffectFrame`, null).map((node) => {
    const tc = optStr(store, node, `${SCENE_NS}trailingComponent`);
    const tp = optStr(store, node, `${SCENE_NS}trailingFromPackage`);
    const packageReason = optStr(store, node, `${SCENE_NS}packageReason`);
    const packagePermission = optStr(store, node, `${SCENE_NS}packagePermission`);
    return {
      iri: node.value,
      label: str(store, node, `${RDFS}label`),
      description: str(store, node, `${RDFS}comment`),
      componentName: str(store, node, `${SCENE_NS}componentName`),
      fromPackage: str(store, node, `${SCENE_NS}fromPackage`),
      requiresPeers: readPeers(store, node),
      fixedProps: readPropValues(store, node, `${SCENE_NS}fixedProp`),
      ...(tc ? { trailingComponent: tc } : {}),
      ...(tp ? { trailingFromPackage: tp } : {}),
      trailingProps: readPropValues(store, node, `${SCENE_NS}trailingProp`),
      ...(packageReason ? { packageReason } : {}),
      ...(packagePermission ? { packagePermission } : {}),
    };
  });
}

function readEffectsFromStore(store: Store, origin: SceneEffectOrigin, sourceGraph: string): SceneEffectDeclaration[] {
  return store.getSubjects(`${RDF}type`, `${SCENE_NS}SceneEffect`, null).map((node) => {
    const settings: SceneEffectSettingDeclaration[] = all(store, node, `${SCENE_NS}hasEffectSetting`)
      .map((sn) => {
        const targetComponent = optStr(store, sn, `${SCENE_NS}targetComponent`);
        const unit = optStr(store, sn, `${QUDT}hasUnit`);
        const offValue = optNum(store, sn, `${SCENE_NS}offValue`);
        return {
          key: str(store, sn, `${SCENE_NS}settingKey`),
          label: str(store, sn, `${RDFS}label`),
          description: str(store, sn, `${RDFS}comment`),
          order: num(store, sn, `${SH}order`),
          depth: (str(store, sn, `${SCENE_NS}depth`) === 'simple' ? 'simple' : 'advanced') as 'simple' | 'advanced',
          theirProp: str(store, sn, `${SCENE_NS}theirProp`),
          ...(targetComponent ? { targetComponent } : {}),
          ...(unit ? { unit } : {}),
          min: num(store, sn, `${SH}minInclusive`),
          max: num(store, sn, `${SH}maxInclusive`),
          defaultValue: num(store, sn, `${SH}defaultValue`),
          step: num(store, sn, `${SCENE_NS}stepSize`),
          isStrength: bool(store, sn, `${SCENE_NS}isStrength`),
          ...(offValue !== undefined ? { offValue } : {}),
        };
      })
      .sort((a, b) => a.order - b.order);

    const subEffects: SceneSubEffectDeclaration[] = all(store, node, `${SCENE_NS}subEffect`)
      .map((sub) => ({
        order: num(store, sub, `${SH}order`),
        componentName: str(store, sub, `${SCENE_NS}componentName`),
        fromPackage: str(store, sub, `${SCENE_NS}fromPackage`),
        fixedProps: readPropValues(store, sub, `${SCENE_NS}fixedProp`),
      }))
      .sort((a, b) => a.order - b.order);

    const maker = optStr(store, node, `${SCENE_NS}maker`);
    const licence = optStr(store, node, `${SCENE_NS}licence`);
    const packageVersion = optStr(store, node, `${SCENE_NS}packageVersion`);

    return {
      iri: node.value,
      order: num(store, node, `${SH}order`),
      label: str(store, node, `${RDFS}label`),
      description: str(store, node, `${RDFS}comment`),
      stage: str(store, node, `${SCENE_NS}effectStage`) as SceneEffectStage,
      frameIri: str(store, node, `${SCENE_NS}usesFrame`),
      componentName: str(store, node, `${SCENE_NS}componentName`),
      fromPackage: str(store, node, `${SCENE_NS}fromPackage`),
      importKind: str(store, node, `${SCENE_NS}importKind`) === 'default' ? 'default' : 'named',
      heavyBudgetMs: num(store, node, `${SCENE_NS}heavyBudgetMs`),
      strengthKey: str(store, node, `${SCENE_NS}strengthKey`),
      offValue: num(store, node, `${SCENE_NS}offValue`),
      isAnimated: bool(store, node, `${SCENE_NS}isAnimated`),
      requiresPeers: readPeers(store, node),
      fixedProps: readPropValues(store, node, `${SCENE_NS}fixedProp`),
      subEffects,
      settings,
      origin,
      sourceGraph,
      ...(maker ? { maker } : {}),
      ...(licence ? { licence } : {}),
      ...(packageVersion ? { packageVersion } : {}),
    };
  });
}

function readLooksFromStore(store: Store, origin: SceneEffectOrigin, sourceGraph: string): SceneLookDeclaration[] {
  return store.getSubjects(`${RDF}type`, `${SCENE_NS}SceneLook`, null).map((node) => ({
    iri: node.value,
    order: num(store, node, `${SH}order`),
    label: str(store, node, `${RDFS}label`),
    description: str(store, node, `${RDFS}comment`),
    entries: all(store, node, `${SCENE_NS}hasLookEntry`).map((en) => ({
      effectIri: str(store, en, `${SCENE_NS}lookEffect`),
      settingKey: str(store, en, `${SCENE_NS}settingKey`),
      value: num(store, en, `${RDF}value`),
    })),
    origin,
    sourceGraph,
  }));
}

function readSample(store: Store): SceneEffectSampleDeclaration | null {
  const node = store.getSubjects(`${RDF}type`, `${SCENE_NS}SceneEffectSample`, null)[0];
  if (!node) return null;
  const rawPos = str(store, node, `${SCENE_NS}sampleCameraPosition`).split(',');
  if (rawPos.length !== 3 || rawPos.some((s) => !s.trim())) {
    throw new SceneEffectsDeclarationError(`sampleCameraPosition must have 3 comma-separated numbers, got "${rawPos.join(',')}"`);
  }
  const coords = rawPos.map((s) => Number(s.trim()));
  if (coords.some((n) => !Number.isFinite(n))) {
    throw new SceneEffectsDeclarationError('sampleCameraPosition contains a non-finite coordinate');
  }
  return {
    iri: node.value,
    label: str(store, node, `${RDFS}label`),
    width: num(store, node, `${SCENE_NS}sampleWidth`),
    height: num(store, node, `${SCENE_NS}sampleHeight`),
    background: str(store, node, `${SCENE_NS}sampleBackground`),
    cameraPosition: [coords[0]!, coords[1]!, coords[2]!],
    cameraFov: num(store, node, `${SCENE_NS}sampleCameraFov`),
  };
}

function formatFocus(store: Store, focus: string): string {
  if (!focus.startsWith('_:')) return focus;
  const blankId = focus.slice(2);
  if (!blankId) return focus;
  const label = store.getObjects(DataFactory.blankNode(blankId) as never, `${RDFS}label`, null)[0];
  return label?.value ?? focus;
}

function validateLookEntries(
  look: SceneLookDeclaration,
  effectMap: ReadonlyMap<string, SceneEffectDeclaration>,
  graph: string,
  origin: SceneEffectOrigin,
): SceneEffectDeclarationProblem[] {
  const problems: SceneEffectDeclarationProblem[] = [];
  const seen = new Set<string>();
  for (const entry of look.entries) {
    const key = `${entry.effectIri}\u0000${entry.settingKey}`;
    if (seen.has(key)) {
      problems.push({
        graph,
        origin,
        focus: look.label || look.iri,
        path: 'settingKey',
        message: `Duplicate look entry for "${entry.settingKey}" on ${entry.effectIri}.`,
      });
      continue;
    }
    seen.add(key);
    const target = effectMap.get(entry.effectIri);
    if (!target) {
      problems.push({
        graph,
        origin,
        focus: look.label || look.iri,
        path: 'lookEffect',
        message: `Unknown look effect: ${entry.effectIri}`,
      });
      continue;
    }
    const setting = target.settings.find((s) => s.key === entry.settingKey);
    if (!setting) {
      problems.push({
        graph,
        origin,
        focus: look.label || look.iri,
        path: 'settingKey',
        message: `Look entry references unknown setting "${entry.settingKey}" on ${entry.effectIri}.`,
      });
      continue;
    }
    if (!Number.isFinite(entry.value) || entry.value < setting.min || entry.value > setting.max) {
      problems.push({
        graph,
        origin,
        focus: look.label || look.iri,
        path: 'value',
        message: `Look entry value ${entry.value} for "${entry.settingKey}" is outside [${setting.min}, ${setting.max}].`,
      });
    }
  }
  return problems;
}

function validateEffectDomain(
  ef: SceneEffectDeclaration,
  frameByIri: ReadonlyMap<string, SceneEffectFrameDeclaration>,
  graph: string,
  origin: SceneEffectOrigin,
): SceneEffectDeclarationProblem[] {
  const problems: SceneEffectDeclarationProblem[] = [];
  if (!frameByIri.has(ef.frameIri)) {
    problems.push({ graph, origin, focus: ef.label || ef.iri, path: 'usesFrame', message: `Unknown effect frame: ${ef.frameIri}` });
  }
  const strength = ef.settings.find((s) => s.key === ef.strengthKey);
  if (!strength) {
    problems.push({
      graph,
      origin,
      focus: ef.label || ef.iri,
      path: 'strengthKey',
      message: `Strength setting "${ef.strengthKey}" is not declared in hasEffectSetting.`,
    });
  } else if (!Number.isFinite(ef.offValue) || ef.offValue < strength.min || ef.offValue > strength.max) {
    problems.push({
      graph,
      origin,
      focus: ef.label || ef.iri,
      path: 'offValue',
      message: `Effect offValue ${ef.offValue} is outside strength range [${strength.min}, ${strength.max}].`,
    });
  }
  const seenKeys = new Set<string>();
  for (const s of ef.settings) {
    if (seenKeys.has(s.key)) {
      problems.push({ graph, origin, focus: ef.label || ef.iri, path: 'settingKey', message: `Duplicate setting key "${s.key}".` });
    }
    seenKeys.add(s.key);
    if (!Number.isFinite(s.defaultValue) || s.defaultValue < s.min || s.defaultValue > s.max) {
      problems.push({
        graph,
        origin,
        focus: ef.label || ef.iri,
        path: 'defaultValue',
        message: `Default value ${s.defaultValue} for "${s.key}" is outside [${s.min}, ${s.max}].`,
      });
    }
    if (s.offValue !== undefined && (!Number.isFinite(s.offValue) || s.offValue < s.min || s.offValue > s.max)) {
      problems.push({
        graph,
        origin,
        focus: ef.label || ef.iri,
        path: 'offValue',
        message: `Off value ${s.offValue} for "${s.key}" is outside [${s.min}, ${s.max}].`,
      });
    }
  }
  return problems;
}

/**
 * Parses shipped `ontologies/scene-effects.ttl` plus optional project/package extensions.
 * Shipped validation errors throw; extension errors are collected as plain-word problems
 * atomically so valid effects and looks continue working unchanged.
 */
export function parseSceneEffectsDeclaration(extensions: readonly SceneEffectExtension[] = []): SceneEffectsDeclaration {
  const shapesStore = declarationStore(SCENE_EFFECTS_TTL);
  const shippedProblems = checkDeclarations(shapesStore, shapesStore);
  if (shippedProblems.length) {
    throw new SceneEffectsDeclarationError(
      shippedProblems.map((p) => `${formatFocus(shapesStore, p.focus)}${p.path ? ` ${p.path}` : ''} ${p.message}`).join('; '),
    );
  }

  const frames = readFrames(shapesStore);
  const frameByIri = new Map(frames.map((f) => [f.iri, f]));
  const effects: SceneEffectDeclaration[] = readEffectsFromStore(shapesStore, 'shipped', SHIPPED_GRAPH);
  const looks: SceneLookDeclaration[] = readLooksFromStore(shapesStore, 'shipped', SHIPPED_GRAPH);
  const sample = readSample(shapesStore);
  const problems: SceneEffectDeclarationProblem[] = [];

  for (const ef of effects) {
    const errs = validateEffectDomain(ef, frameByIri, SHIPPED_GRAPH, 'shipped');
    if (errs.length) throw new SceneEffectsDeclarationError(errs.map((e) => `${e.focus} ${e.path ?? ''}: ${e.message}`).join('; '));
  }
  const shippedEffectMap = new Map(effects.map((e) => [e.iri, e]));
  for (const lk of looks) {
    const errs = validateLookEntries(lk, shippedEffectMap, SHIPPED_GRAPH, 'shipped');
    if (errs.length) throw new SceneEffectsDeclarationError(errs.map((e) => `${e.focus} ${e.path ?? ''}: ${e.message}`).join('; '));
  }

  const shippedFrameIris = new Set(frames.map((f) => f.iri));
  const shippedSampleIris = new Set(sample ? [sample.iri] : []);
  const shippedEffectIris = new Set(effects.map((e) => e.iri));
  const shippedLookIris = new Set(looks.map((l) => l.iri));

  for (const ext of extensions) {
    let extStore: Store;
    try {
      extStore = declarationStore(ext.turtle);
    } catch (err) {
      problems.push({
        graph: ext.iri,
        origin: ext.origin,
        focus: ext.label ?? ext.iri,
        message: `Could not parse Turtle: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    const extEffects = readEffectsFromStore(extStore, ext.origin, ext.iri);
    const extLooks = readLooksFromStore(extStore, ext.origin, ext.iri);
    const redeclaredEffects = new Set(extEffects.map((e) => e.iri));
    const redeclaredLooks = new Set(extLooks.map((l) => l.iri));
    const knownEffects = new Set(effects.map((e) => e.iri));
    const knownLooks = new Set(looks.map((l) => l.iri));

    const boundaryProblems: SceneEffectDeclarationProblem[] = [];
    if (extStore.getSubjects(`${RDF}type`, `${SCENE_NS}SceneEffectFrame`, null).length > 0) {
      boundaryProblems.push({
        graph: ext.iri,
        origin: ext.origin,
        focus: ext.label ?? ext.iri,
        message: 'Extensions cannot declare or override a SceneEffectFrame.',
      });
    }
    if (extStore.getSubjects(`${RDF}type`, `${SCENE_NS}SceneEffectSample`, null).length > 0) {
      boundaryProblems.push({
        graph: ext.iri,
        origin: ext.origin,
        focus: ext.label ?? ext.iri,
        message: 'Extensions cannot declare or override a SceneEffectSample.',
      });
    }
    for (const q of extStore.getQuads(null, null, null, null)) {
      if (q.subject.termType !== 'NamedNode') continue;
      const subj = q.subject.value;
      if (shippedFrameIris.has(subj) || shippedSampleIris.has(subj)) {
        boundaryProblems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: subj,
          path: q.predicate.value,
          message: 'Extensions cannot add or alter triples on a shipped frame or sample scene.',
        });
      } else if (shippedEffectIris.has(subj)) {
        boundaryProblems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: subj,
          path: q.predicate.value,
          message: 'Extensions cannot override or alter a shipped SceneEffect. Declare a new effect IRI instead.',
        });
      } else if (shippedLookIris.has(subj)) {
        boundaryProblems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: subj,
          path: q.predicate.value,
          message: 'Extensions cannot override or alter a shipped SceneLook. Declare a new look IRI instead.',
        });
      } else if (knownEffects.has(subj) && !redeclaredEffects.has(subj)) {
        boundaryProblems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: subj,
          path: q.predicate.value,
          message: 'Extensions cannot patch an existing SceneEffect without redeclaring the full effect.',
        });
      } else if (knownLooks.has(subj) && !redeclaredLooks.has(subj)) {
        boundaryProblems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: subj,
          path: q.predicate.value,
          message: 'Extensions cannot patch an existing SceneLook without redeclaring the full look.',
        });
      }
    }
    if (boundaryProblems.length) {
      problems.push(...boundaryProblems);
      continue;
    }

    let union: Store;
    try {
      union = declarationStore(SCENE_EFFECTS_TTL, ext.turtle);
    } catch (err) {
      problems.push({
        graph: ext.iri,
        origin: ext.origin,
        focus: ext.label ?? ext.iri,
        message: `Could not combine declaration with shipped shapes: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    const extProblems = checkDeclarations(union, shapesStore);
    if (extProblems.length) {
      for (const p of extProblems) {
        problems.push({
          graph: ext.iri,
          origin: ext.origin,
          focus: formatFocus(union, p.focus),
          ...(p.path ? { path: p.path } : {}),
          ...(p.kind ? { kind: p.kind } : {}),
          message: p.message,
        });
      }
      continue;
    }

    const domainProblems: SceneEffectDeclarationProblem[] = [];
    for (const ef of extEffects) {
      domainProblems.push(...validateEffectDomain(ef, frameByIri, ext.iri, ext.origin));
    }
    const candidateEffects = new Map(effects.map((e) => [e.iri, e]));
    for (const ef of extEffects) candidateEffects.set(ef.iri, ef);

    const candidateLooks = new Map(looks.map((l) => [l.iri, l]));
    for (const lk of extLooks) candidateLooks.set(lk.iri, lk);

    for (const lk of candidateLooks.values()) {
      domainProblems.push(...validateLookEntries(lk, candidateEffects, ext.iri, ext.origin));
    }
    if (domainProblems.length) {
      problems.push(...domainProblems);
      continue;
    }

    for (const ef of extEffects) {
      const idx = effects.findIndex((x) => x.iri === ef.iri);
      if (idx >= 0) effects[idx] = ef;
      else effects.push(ef);
    }
    for (const lk of extLooks) {
      const idx = looks.findIndex((x) => x.iri === lk.iri);
      if (idx >= 0) looks[idx] = lk;
      else looks.push(lk);
    }
  }

  const orderedEffects = sortEffectsByStage(effects);
  const effectByIri = new Map(orderedEffects.map((e) => [e.iri, e]));
  const orderedLooks = [...looks].sort((a, b) => a.order - b.order);

  return {
    frames: deepFreeze(frames),
    frameByIri,
    effects: deepFreeze(orderedEffects),
    effectByIri,
    looks: deepFreeze(orderedLooks),
    sample: sample ? deepFreeze(sample) : null,
    problems: deepFreeze(problems),
  };
}

/** Strict pipeline stage order (`depth` -> `light` -> `colour` -> `edges`), then declared order. */
export function sortEffectsByStage(effects: readonly SceneEffectDeclaration[]): SceneEffectDeclaration[] {
  return [...effects].sort((a, b) => {
    const stageDiff = EFFECT_STAGE_ORDER[a.stage] - EFFECT_STAGE_ORDER[b.stage];
    if (stageDiff !== 0) return stageDiff;
    if (a.order !== b.order) return a.order - b.order;
    return a.iri.localeCompare(b.iri);
  });
}

/* ── SemVer 2.0.0 & npm range matching (zero hardcoded library/version checks) ── */

interface ParsedSemver {
  readonly major: bigint;
  readonly minor: bigint;
  readonly patch: bigint;
  readonly prerelease: readonly string[];
}

const BUILD_META_RE = /^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/;
const PRERELEASE_ID_RE = /^(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)$/;
const NUMERIC_ID_RE = /^(?:0|[1-9]\d*)$/;

function parseVersionCore(raw: string): ParsedSemver | null {
  let s = raw.trim();
  if (s.startsWith('v')) s = s.slice(1);
  else if (s.startsWith('=')) s = s.slice(1);
  const plusIdx = s.indexOf('+');
  if (plusIdx >= 0) {
    const meta = s.slice(plusIdx + 1);
    if (!meta || !BUILD_META_RE.test(meta)) return null;
    s = s.slice(0, plusIdx);
  }
  const match = /^(0|[1-9]\d*)(?:\.(0|[1-9]\d*))?(?:\.(0|[1-9]\d*))?(?:-([0-9A-Za-z.-]+))?$/.exec(s);
  if (!match) return null;
  if (match[2] === undefined && match[4] !== undefined) return null;
  if (match[3] === undefined && match[4] !== undefined) return null;
  const prerelease = match[4] ? match[4].split('.') : [];
  if (prerelease.some((id) => !PRERELEASE_ID_RE.test(id))) return null;
  return {
    major: BigInt(match[1]!),
    minor: BigInt(match[2] ?? '0'),
    patch: BigInt(match[3] ?? '0'),
    prerelease,
  };
}

export function parseSemver(raw: string): { major: number; minor: number; patch: number; prerelease: readonly string[] } | null {
  const parsed = parseVersionCore(raw);
  if (!parsed) return null;
  if (parsed.major > BigInt(Number.MAX_SAFE_INTEGER) || parsed.minor > BigInt(Number.MAX_SAFE_INTEGER) || parsed.patch > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return {
    major: Number(parsed.major),
    minor: Number(parsed.minor),
    patch: Number(parsed.patch),
    prerelease: parsed.prerelease,
  };
}

function cmpSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  if (!a.prerelease.length && !b.prerelease.length) return 0;
  if (!a.prerelease.length) return 1;
  if (!b.prerelease.length) return -1;
  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const xNum = NUMERIC_ID_RE.test(x);
    const yNum = NUMERIC_ID_RE.test(y);
    if (xNum && yNum) {
      const xb = BigInt(x);
      const yb = BigInt(y);
      if (xb !== yb) return xb < yb ? -1 : 1;
    } else if (xNum !== yNum) {
      return xNum ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

const isWildcard = (part: string | undefined): boolean => part === undefined || part === '*' || part === 'x' || part === 'X';

function expandPartial(raw: string): string[] | null {
  const s = raw.trim().replace(/^v(?=\d)/, '');
  const match = /^(0|[1-9]\d*|[*xX])(?:\.(0|[1-9]\d*|[*xX]))?(?:\.(0|[1-9]\d*|[*xX]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(s);
  if (!match) return null;
  const [, maj, min, pat, pre] = match;
  if (pre && isWildcard(pat)) return null;
  if (isWildcard(maj)) return ['*'];
  if (isWildcard(min)) {
    const M = BigInt(maj!);
    return [`>=${M}.0.0`, `<${M + 1n}.0.0`];
  }
  if (isWildcard(pat)) {
    const M = BigInt(maj!);
    const m = BigInt(min!);
    return [`>=${M}.${m}.0`, `<${M}.${m + 1n}.0`];
  }
  return [`=${s}`];
}

function expandComparatorGroup(group: string): string[] | null {
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(group.trim());
  if (hyphen) {
    const lhsExp = expandPartial(hyphen[1]!);
    const rhsExp = expandPartial(hyphen[2]!);
    if (!lhsExp || !rhsExp) return null;
    const lo = lhsExp[0] === '*' ? '>=0.0.0' : lhsExp[0]!.startsWith('=') ? `>=${lhsExp[0]!.slice(1)}` : lhsExp[0]!;
    if (rhsExp[0] === '*') return [lo];
    if (rhsExp.length === 2 && rhsExp[1]!.startsWith('<')) return [lo, rhsExp[1]!];
    const hi = rhsExp[0]!.startsWith('=') ? `<=${rhsExp[0]!.slice(1)}` : rhsExp[0]!;
    return [lo, hi];
  }

  const normalized = group.trim().replace(/(>=|<=|>|<|\^|~|=)\s+/g, '$1');
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  if (!rawTokens.length) return null;

  const out: string[] = [];
  for (const tok of rawTokens) {
    if (/^(>=|<=|>|<|\^|~|=)/.test(tok)) {
      out.push(tok);
    } else {
      const exp = expandPartial(tok);
      if (!exp) return null;
      out.push(...exp);
    }
  }
  return out;
}

function satisfiesComparator(ver: ParsedSemver, token: string): boolean {
  const t = token.trim();
  if (!t || t === '*') return true;
  if (t.startsWith('>=')) {
    const rhs = parseVersionCore(t.slice(2));
    return rhs ? cmpSemver(ver, rhs) >= 0 : false;
  }
  if (t.startsWith('>')) {
    const rhs = parseVersionCore(t.slice(1));
    return rhs ? cmpSemver(ver, rhs) > 0 : false;
  }
  if (t.startsWith('<=')) {
    const rhs = parseVersionCore(t.slice(2));
    return rhs ? cmpSemver(ver, rhs) <= 0 : false;
  }
  if (t.startsWith('<')) {
    const rhs = parseVersionCore(t.slice(1));
    return rhs ? cmpSemver(ver, rhs) < 0 : false;
  }
  if (t.startsWith('^')) {
    const rest = t.slice(1);
    if (/^[\^~>=<]/.test(rest)) return false;
    const rhs = parseVersionCore(rest);
    if (!rhs) return false;
    if (cmpSemver(ver, rhs) < 0) return false;
    if (rhs.major > 0n) return ver.major === rhs.major;
    if (rhs.minor > 0n) return ver.major === 0n && ver.minor === rhs.minor;
    return ver.major === 0n && ver.minor === 0n && ver.patch === rhs.patch;
  }
  if (t.startsWith('~')) {
    const rest = t.slice(1);
    if (/^[\^~>=<]/.test(rest)) return false;
    const rhs = parseVersionCore(rest);
    if (!rhs) return false;
    if (cmpSemver(ver, rhs) < 0) return false;
    const hasMinor = /^\d+\.\d+/.test(rest.replace(/^v(?=\d)/, ''));
    return hasMinor ? ver.major === rhs.major && ver.minor === rhs.minor : ver.major === rhs.major;
  }
  if (t.startsWith('=')) {
    const rest = t.slice(1);
    if (/^[\^~>=<]/.test(rest)) return false;
    const rhs = parseVersionCore(rest);
    return rhs ? cmpSemver(ver, rhs) === 0 : false;
  }
  const rhs = parseVersionCore(t);
  return rhs ? cmpSemver(ver, rhs) === 0 : false;
}

/** Checks whether an installed version satisfies an npm-style semver range string (incl. prerelease gate). */
export function satisfiesPeerRange(installedVersion: string, range: string): boolean {
  const ver = parseVersionCore(installedVersion);
  if (!ver) return false;
  if (!range.trim()) return false;
  const orGroups = range.split('||').map((s) => s.trim()).filter(Boolean);
  if (!orGroups.length) return false;
  return orGroups.some((group) => {
    const tokens = expandComparatorGroup(group);
    if (!tokens || !tokens.length) return false;
    if (ver.prerelease.length > 0) {
      const tupleAllowed = tokens.some((tok) => {
        const rhs = parseVersionCore(tok.replace(/^(>=|<=|>|<|\^|~|=)/, ''));
        return Boolean(
          rhs
            && rhs.prerelease.length > 0
            && rhs.major === ver.major
            && rhs.minor === ver.minor
            && rhs.patch === ver.patch,
        );
      });
      if (!tupleAllowed) return false;
    }
    return tokens.every((tok) => satisfiesComparator(ver, tok));
  });
}

/** Evaluates frame/effect compatibility solely from declared packages and peer ranges. */
export function evaluateEffectAvailability(
  frame: SceneEffectFrameDeclaration | undefined,
  installedPackages: Readonly<Record<string, string>>,
  effect?: SceneEffectDeclaration,
): SceneEffectAvailability {
  if (!frame) return { status: 'missing-package', packageName: '' };
  if (!hasOwn(installedPackages, frame.fromPackage)) {
    return { status: 'missing-package', packageName: frame.fromPackage };
  }
  const checks: SceneEffectPeerRule[] = [...frame.requiresPeers, ...(effect?.requiresPeers ?? [])];
  if (effect && !isRelativeModule(effect.fromPackage) && !hasOwn(installedPackages, effect.fromPackage)) {
    return { status: 'missing-package', packageName: effect.fromPackage };
  }
  for (const rule of checks) {
    const actual = hasOwn(installedPackages, rule.packageName) ? installedPackages[rule.packageName] : undefined;
    if (!actual) return { status: 'missing-package', packageName: rule.packageName };
    if (!satisfiesPeerRange(actual, rule.range)) {
      return { status: 'incompatible-peer', packageName: rule.packageName, installedVersion: actual, requiredRange: rule.range };
    }
  }
  return { status: 'available' };
}

/** Deterministic content fingerprint covering every declaration field, component source, and package version. */
export function effectFingerprint(
  effect: SceneEffectDeclaration,
  componentSource: string,
  packageVersion: string,
): string {
  const payload = JSON.stringify({
    iri: effect.iri,
    order: effect.order,
    stage: effect.stage,
    frameIri: effect.frameIri,
    componentName: effect.componentName,
    fromPackage: effect.fromPackage,
    importKind: effect.importKind,
    heavyBudgetMs: effect.heavyBudgetMs,
    strengthKey: effect.strengthKey,
    offValue: effect.offValue,
    isAnimated: effect.isAnimated,
    requiresPeers: effect.requiresPeers,
    fixedProps: effect.fixedProps,
    subEffects: effect.subEffects,
    settings: effect.settings,
    maker: effect.maker ?? null,
    licence: effect.licence ?? null,
    declaredPackageVersion: effect.packageVersion ?? null,
    packageVersion,
    componentSource,
  });
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Expands a ready look at `strengthPct` (> 0) into concrete effect settings scaled around each setting's off value. */
export function scaleLookToEffects(
  look: SceneLookDeclaration,
  decl: SceneEffectsDeclaration,
  strengthPct: number,
): SceneActiveEffect[] {
  if (!Number.isFinite(strengthPct) || strengthPct <= 0) return [];
  const factor = strengthPct / 100;
  const byEffect = new Map<string, Record<string, number>>();
  for (const entry of look.entries) {
    if (!Number.isFinite(entry.value)) return [];
    const effect = decl.effectByIri.get(entry.effectIri);
    if (!effect) continue;
    let bag = byEffect.get(effect.iri);
    if (!bag) {
      bag = Object.create(null) as Record<string, number>;
      byEffect.set(effect.iri, bag);
    }
    const setting = effect.settings.find((s) => s.key === entry.settingKey);
    if (!setting) continue;
    const baseOff = setting.offValue ?? (setting.min <= 0 && setting.max >= 0 ? 0 : setting.defaultValue);
    const scaled = baseOff + (entry.value - baseOff) * factor;
    const clamped = Math.max(setting.min, Math.min(setting.max, Number(scaled.toFixed(4))));
    setOwn(bag, setting.key, clamped);
  }
  const active: SceneActiveEffect[] = [];
  for (const effect of decl.effects) {
    const values = byEffect.get(effect.iri);
    if (!values) continue;
    const full: Record<string, number> = Object.create(null) as Record<string, number>;
    for (const s of effect.settings) {
      setOwn(full, s.key, hasOwn(values, s.key) ? values[s.key]! : s.defaultValue);
    }
    active.push({ effectIri: effect.iri, values: full });
  }
  return active;
}

/** Matches active effect values against declared looks; checks both listed and unlisted settings and is entry-order independent. */
export function matchSceneLook(
  looks: readonly SceneLookDeclaration[],
  decl: SceneEffectsDeclaration,
  active: readonly SceneActiveEffect[],
): SceneLookMatch {
  if (!active.length) return { kind: 'none' };
  const activeMap = new Map(active.map((a) => [a.effectIri, a.values]));
  let closestCustom: SceneLookDeclaration | null = null;
  let closestCount = -1;

  for (const look of looks) {
    const lookEffects = new Set(look.entries.map((e) => e.effectIri));
    const sameEffectSet = lookEffects.size === activeMap.size && [...lookEffects].every((id) => activeMap.has(id));
    if (!sameEffectSet) {
      const overlap = [...lookEffects].filter((id) => activeMap.has(id)).length;
      if (overlap > 0 && overlap === lookEffects.size && overlap > closestCount) {
        closestCount = overlap;
        closestCustom = look;
      }
      continue;
    }

    const candidates: number[] = [];
    const fallbackCandidates: number[] = [];
    const listedKeysByEffect = new Map<string, Set<string>>();

    for (const entry of look.entries) {
      let keys = listedKeysByEffect.get(entry.effectIri);
      if (!keys) {
        keys = new Set<string>();
        listedKeysByEffect.set(entry.effectIri, keys);
      }
      keys.add(entry.settingKey);

      const effect = decl.effectByIri.get(entry.effectIri);
      const setting = effect?.settings.find((s) => s.key === entry.settingKey);
      if (!effect || !setting || !Number.isFinite(entry.value)) continue;
      const baseOff = setting.offValue ?? (setting.min <= 0 && setting.max >= 0 ? 0 : setting.defaultValue);
      const targetDelta = entry.value - baseOff;
      if (Math.abs(targetDelta) < 1e-4) continue;
      const bag = activeMap.get(effect.iri);
      const actual = bag && hasOwn(bag, setting.key) ? bag[setting.key] : undefined;
      if (actual === undefined || !Number.isFinite(actual)) continue;
      const f = (actual - baseOff) / targetDelta;
      if (!Number.isFinite(f) || f <= 0 || f > 2.5) continue;
      const atClamp = Math.abs(actual - setting.min) < 1e-6 || Math.abs(actual - setting.max) < 1e-6;
      if (atClamp) fallbackCandidates.push(f);
      else candidates.push(f);
    }

    const factorsToTry = candidates.length ? candidates : fallbackCandidates.length ? fallbackCandidates : [1];
    const checkFactor = (factor: number): boolean => {
      if (!Number.isFinite(factor) || factor <= 0 || factor > 2.5) return false;
      for (const entry of look.entries) {
        const effect = decl.effectByIri.get(entry.effectIri);
        const setting = effect?.settings.find((s) => s.key === entry.settingKey);
        if (!effect || !setting || !Number.isFinite(entry.value)) return false;
        const baseOff = setting.offValue ?? (setting.min <= 0 && setting.max >= 0 ? 0 : setting.defaultValue);
        const expected = Math.max(setting.min, Math.min(setting.max, baseOff + (entry.value - baseOff) * factor));
        const bag = activeMap.get(effect.iri);
        const actual = bag && hasOwn(bag, setting.key) ? bag[setting.key]! : setting.defaultValue;
        const tol = Math.max(0.015, (setting.max - setting.min) * 0.025);
        if (!Number.isFinite(actual) || Math.abs(actual - expected) > tol) return false;
      }
      for (const effectIri of lookEffects) {
        const effect = decl.effectByIri.get(effectIri);
        if (!effect) return false;
        const listed = listedKeysByEffect.get(effectIri) ?? new Set<string>();
        const bag = activeMap.get(effectIri);
        if (!bag) continue;
        for (const setting of effect.settings) {
          if (listed.has(setting.key)) continue;
          if (!hasOwn(bag, setting.key)) continue;
          const actual = bag[setting.key]!;
          const tol = Math.max(0.015, (setting.max - setting.min) * 0.025);
          if (!Number.isFinite(actual) || Math.abs(actual - setting.defaultValue) > tol) return false;
        }
      }
      return true;
    };

    const matchedFactor = factorsToTry.find(checkFactor);
    if (matchedFactor !== undefined) {
      return { kind: 'look', look, strengthPct: Math.round(matchedFactor * 100) };
    }
    if (lookEffects.size > closestCount) {
      closestCount = lookEffects.size;
      closestCustom = look;
    }
  }
  return { kind: 'custom', fromLook: closestCustom };
}

let cachedShipped: SceneEffectsDeclaration | undefined;
/** Shipped effects declarations, parsed once and returned as an isolated view so callers cannot poison the cache. */
export function sceneEffectsDeclaration(): SceneEffectsDeclaration {
  cachedShipped ??= parseSceneEffectsDeclaration();
  return {
    frames: [...cachedShipped.frames],
    frameByIri: new Map(cachedShipped.frameByIri),
    effects: [...cachedShipped.effects],
    effectByIri: new Map(cachedShipped.effectByIri),
    looks: [...cachedShipped.looks],
    sample: cachedShipped.sample ? { ...cachedShipped.sample, cameraPosition: [...cachedShipped.sample.cameraPosition] } : null,
    problems: [...cachedShipped.problems],
  };
}
