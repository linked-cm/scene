import { describe, expect, it } from 'vitest';
import {
  effectFingerprint,
  evaluateEffectAvailability,
  matchSceneLook,
  parseSceneEffectsDeclaration,
  parseSemver,
  satisfiesPeerRange,
  scaleLookToEffects,
} from '../src/effectsDeclaration';

const RIPPLE_TTL = (fromPkg: string, pkgVersion?: string) => `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
@prefix ex: <https://example.org/effects/> .

ex:ripple a scene:SceneEffect ; sh:order 60 ;
  rdfs:label "Ripple"@en ;
  rdfs:comment "The picture moves like water."@en ;
  scene:effectStage "edges" ;
  scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Ripple" ;
  scene:fromPackage "${fromPkg}" ;
  scene:heavyBudgetMs 10.0 ;
  scene:strengthKey "amount" ;
  scene:offValue 0.0 ;
  scene:isAnimated true ;
  ${pkgVersion ? `scene:packageVersion "${pkgVersion}" ;` : ''}
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "amount" ; rdfs:label "Amount"@en ; rdfs:comment "Wave height."@en ; scene:depth "simple" ; scene:theirProp "amount" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 0.3 ; scene:stepSize 0.05 ; scene:isStrength true ; scene:offValue 0.0 ] .
`;

describe('effectsDeclaration', () => {
  it('loads shipped frame, 5 effects in strict stage order, 6 looks, and shared sample scene', () => {
    const decl = parseSceneEffectsDeclaration();
    expect(decl.problems).toEqual([]);
    expect(decl.frames).toHaveLength(1);
    expect(decl.effects).toHaveLength(5);
    expect(decl.looks).toHaveLength(6);
    expect(decl.sample).not.toBeNull();
    expect(decl.sample?.cameraPosition).toEqual([2.2, 1.5, 4.5]);
    expect(decl.effects.map((e) => e.stage)).toEqual(['depth', 'light', 'light', 'colour', 'edges']);
  });

  it('adds a custom project or package effect solely from Turtle data, and removing it removes everything', () => {
    const withRipple = parseSceneEffectsDeclaration([
      { iri: 'https://local.project/effects/ripple.ttl', turtle: RIPPLE_TTL('./effects/Ripple'), origin: 'project' },
    ]);
    expect(withRipple.problems).toEqual([]);
    expect(withRipple.effects).toHaveLength(6);
    const ripple = withRipple.effectByIri.get('https://example.org/effects/ripple');
    expect(ripple?.label).toBe('Ripple');
    expect(ripple?.origin).toBe('project');
    expect(ripple?.isAnimated).toBe(true);

    const asPackage = parseSceneEffectsDeclaration([
      { iri: 'https://linked.cm/pkg-decl/@linked.cm/ripple/effects.ttl', turtle: RIPPLE_TTL('@linked.cm/ripple', '0.1.0'), origin: 'package' },
    ]);
    expect(asPackage.problems).toEqual([]);
    const pkgRipple = asPackage.effectByIri.get('https://example.org/effects/ripple')!;
    expect(pkgRipple.label).toBe(ripple!.label);
    expect(pkgRipple.settings).toEqual(ripple!.settings);
    expect(pkgRipple.fromPackage).toBe('@linked.cm/ripple');

    const withoutRipple = parseSceneEffectsDeclaration();
    expect(withoutRipple.effectByIri.has('https://example.org/effects/ripple')).toBe(false);
    expect(withoutRipple.effects).toHaveLength(5);
  });

  it('reports plain-word missing-field and unknown-term errors without throwing or dropping valid effects', () => {
    const broken = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
@prefix ex: <https://example.org/effects/> .
ex:broken a scene:SceneEffect ; sh:order 90 ;
  rdfs:label "Broken"@en ;
  scene:effectStage "edges" ;
  scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Broken" ;
  scene:fromPackage "./effects/Broken" ;
  scene:heavyBudgetMs 10.0 ;
  scene:strengthKey "amount" ;
  scene:offValue 0.0 ;
  scene:unknownField "oops" ;
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "amount" ; rdfs:label "Amount"@en ; rdfs:comment "Amount."@en ; scene:depth "simple" ; scene:theirProp "amount" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 0.3 ; scene:stepSize 0.05 ] .
`;
    const decl = parseSceneEffectsDeclaration([{ iri: 'https://local.project/broken.ttl', turtle: broken, origin: 'project' }]);
    expect(decl.effects).toHaveLength(5);
    expect(decl.problems.length).toBeGreaterThan(0);
    expect(decl.problems.some((p) => p.path?.endsWith('#comment') && p.message.includes('needs at least 1'))).toBe(true);
    expect(decl.problems.some((p) => p.kind === 'unknown-term' && p.path?.endsWith('/unknownField'))).toBe(true);
  });

  it('evaluates peer compatibility purely from declared ranges', () => {
    expect(satisfiesPeerRange('0.187.0', '>=0.156.0 <0.188.0')).toBe(true);
    expect(satisfiesPeerRange('0.188.0', '>=0.156.0 <0.188.0')).toBe(false);
    expect(satisfiesPeerRange('19.3.1', '^19.0.0')).toBe(true);
    expect(satisfiesPeerRange('18.3.1', '^19.0.0')).toBe(false);
    expect(satisfiesPeerRange('10.0.0-alpha.1', '>=9.7.0')).toBe(false);
    expect(satisfiesPeerRange('0.188.0-rc.1', '>=0.156.0 <0.188.0')).toBe(false);
    expect(satisfiesPeerRange('0.188.0-rc.2', '>=0.188.0-rc.1 <0.189.0')).toBe(true);
    expect(satisfiesPeerRange('1.5.0', '~1')).toBe(true);
    expect(satisfiesPeerRange('2.0.0', '~1')).toBe(false);
    expect(satisfiesPeerRange('1.0.0', '')).toBe(false);
    expect(parseSemver('999999999999999999999.0.0')).toBeNull();
    expect(satisfiesPeerRange('999999999999999999999.0.0', '>=999999999999999999998.0.0')).toBe(true);
    expect(satisfiesPeerRange('999999999999999999998.0.0', '>=999999999999999999999.0.0')).toBe(false);

    const decl = parseSceneEffectsDeclaration();
    const frame = decl.frames[0]!;
    expect(evaluateEffectAvailability(frame, { react: '19.3.1', '@react-three/fiber': '9.8.2', three: '0.187.0' })).toEqual({
      status: 'missing-package',
      packageName: frame.fromPackage,
    });
    expect(
      evaluateEffectAvailability(frame, {
        react: '19.3.1',
        '@react-three/fiber': '9.8.2',
        three: '0.187.0',
        postprocessing: '6.39.6',
        [frame.fromPackage]: '3.2.3',
      }),
    ).toEqual({ status: 'available' });
    expect(
      evaluateEffectAvailability(frame, {
        react: '19.3.1',
        '@react-three/fiber': '9.8.2',
        three: '0.188.0',
        postprocessing: '6.39.6',
        [frame.fromPackage]: '3.2.3',
      }),
    ).toEqual({
      status: 'incompatible-peer',
      packageName: 'three',
      installedVersion: '0.188.0',
      requiredRange: '>=0.156.0 <0.188.0',
    });
  });

  it('fingerprints changes when declaration, component source, or package version changes', () => {
    const decl = parseSceneEffectsDeclaration();
    const ef = decl.effects[0]!;
    const fp1 = effectFingerprint(ef, 'export function A(){}', '3.2.3');
    expect(fp1).toBe(effectFingerprint(ef, 'export function A(){}', '3.2.3'));
    expect(fp1).not.toBe(effectFingerprint(ef, 'export function A(){return 1}', '3.2.3'));
    expect(fp1).not.toBe(effectFingerprint(ef, 'export function A(){}', '3.2.4'));
  });

  it('matches ready looks at scaled strengths and falls back to custom', () => {
    const decl = parseSceneEffectsDeclaration();
    const firstLook = decl.looks[0]!;
    const full = scaleLookToEffects(firstLook, decl, 100);
    expect(matchSceneLook(decl.looks, decl, full)).toEqual({ kind: 'look', look: firstLook, strengthPct: 100 });
    const half = scaleLookToEffects(firstLook, decl, 50);
    expect(matchSceneLook(decl.looks, decl, half)).toEqual({ kind: 'look', look: firstLook, strengthPct: 50 });
    expect(matchSceneLook(decl.looks, decl, scaleLookToEffects(firstLook, decl, 0))).toEqual({ kind: 'none' });

    const tweaked = full.map((a, idx) =>
      idx === 0 ? { ...a, values: { ...a.values, [Object.keys(a.values)[0]!]: 1.99 } } : a,
    );
    const m = matchSceneLook(decl.looks, decl, tweaked);
    expect(m.kind).toBe('custom');
    if (m.kind === 'custom') expect(m.fromLook?.iri).toBe(firstLook.iri);
  });
});
