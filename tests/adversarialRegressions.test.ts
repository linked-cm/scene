import { describe, expect, it } from 'vitest';
import { checkDeclarations, declarationStore } from '../src/declarationCheck';
import {
  EFFECT_STAGE_ORDER,
  effectFingerprint,
  evaluateEffectAvailability,
  matchSceneLook,
  parseSceneEffectsDeclaration,
  satisfiesPeerRange,
  scaleLookToEffects,
  sceneEffectsDeclaration,
} from '../src/effectsDeclaration';

describe('adversarial regressions (paired negative + positive controls)', () => {
  it('declarationCheck enforces sh:closed, sh:minExclusive, sh:lessThanOrEqual, and upfront unsupported audit', () => {
    const shapeTtl = `@prefix ex: <https://example.org/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:ItemShape a sh:NodeShape ;
  sh:targetClass ex:Item ;
  sh:closed true ;
  sh:ignoredProperties ( rdf:type ) ;
  sh:property [ sh:path ex:step ; sh:datatype xsd:decimal ; sh:minExclusive 0 ; sh:minCount 1 ; sh:maxCount 1 ] ;
  sh:property [ sh:path ex:lo ; sh:datatype xsd:decimal ; sh:minCount 1 ; sh:maxCount 1 ; sh:lessThanOrEqual ex:hi ] ;
  sh:property [ sh:path ex:hi ; sh:datatype xsd:decimal ; sh:minCount 1 ; sh:maxCount 1 ] .
`;
    const badData = `@prefix ex: <https://example.org/> .
ex:bad a ex:Item ; ex:step 0.0 ; ex:lo 5.0 ; ex:hi 2.0 ; ex:extra "no" .
`;
    const goodData = `@prefix ex: <https://example.org/> .
ex:good a ex:Item ; ex:step 0.1 ; ex:lo 1.0 ; ex:hi 2.0 .
`;
    const shapes = declarationStore(shapeTtl);
    const badViolations = checkDeclarations(declarationStore(badData), shapes);
    expect(badViolations.some((v) => v.path === 'https://example.org/step' && v.message.includes('greater than 0'))).toBe(true);
    expect(badViolations.some((v) => v.path === 'https://example.org/lo' && v.message.includes('less than or equal'))).toBe(true);
    expect(badViolations.some((v) => v.kind === 'unknown-term' && v.path === 'https://example.org/extra')).toBe(true);
    expect(checkDeclarations(declarationStore(goodData), shapes)).toEqual([]);

    // Unsupported parameter caught up front even with zero instances.
    const unsupportedShape = `@prefix ex: <https://example.org/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
ex:BadShape a sh:NodeShape ; sh:targetClass ex:Nothing ; sh:pattern "^a$" .
`;
    const up = checkDeclarations(declarationStore(''), declarationStore(unsupportedShape));
    expect(up.some((v) => v.message.includes('uses pattern'))).toBe(true);
  });

  it('declarationCheck blocks numeric precision loss, bad lexical forms, literal subClassOf, and malformed lists/shapes', () => {
    // Exact arbitrary-precision comparison & strict lexical datatypes
    const shapeTtl = `@prefix ex: <https://example.org/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:NumShape a sh:NodeShape ;
  sh:targetClass ex:Num ;
  sh:property [ sh:path ex:lo ; sh:lessThanOrEqual ex:hi ] ;
  sh:property [ sh:path ex:hi ] ;
  sh:property [ sh:path ex:big ; sh:minInclusive 9007199254740993 ] ;
  sh:property [ sh:path ex:hexInt ; sh:datatype xsd:integer ] ;
  sh:property [ sh:path ex:posInt ; sh:datatype xsd:positiveInteger ] ;
  sh:property [ sh:path ex:b ; sh:datatype xsd:byte ] ;
  sh:property [ sh:path ex:d ; sh:datatype xsd:double ] .
`;
    const bad = `@prefix ex: <https://example.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:n1 a ex:Num ; ex:lo "10" ; ex:hi 2 ; ex:big 9007199254740992 ;
  ex:hexInt "0x10"^^xsd:integer ; ex:posInt "-5"^^xsd:positiveInteger ;
  ex:b "99999"^^xsd:byte ; ex:d "0x10"^^xsd:double .
ex:n2 a ex:Num ; ex:lo "1e500"^^xsd:double ; ex:hi 2.0 .
ex:n3 a ex:Num ; ex:lo 9007199254740993 ; ex:hi 9007199254740992 .
`;
    const good = `@prefix ex: <https://example.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:ok a ex:Num ; ex:lo 2 ; ex:hi 10.0 ; ex:big 9007199254740993 ;
  ex:hexInt 16 ; ex:posInt "5"^^xsd:positiveInteger ;
  ex:b "127"^^xsd:byte ; ex:d "1.5e2"^^xsd:double .
`;
    const shapes = declarationStore(shapeTtl);
    const bv = checkDeclarations(declarationStore(bad), shapes);
    expect(bv.some((v) => v.focus === 'https://example.org/n1' && v.path === 'https://example.org/lo')).toBe(true);
    expect(bv.some((v) => v.focus === 'https://example.org/n2' && v.path === 'https://example.org/lo')).toBe(true);
    expect(bv.some((v) => v.focus === 'https://example.org/n3' && v.path === 'https://example.org/lo')).toBe(true);
    expect(bv.some((v) => v.path === 'https://example.org/big')).toBe(true);
    expect(bv.some((v) => v.path === 'https://example.org/hexInt')).toBe(true);
    expect(bv.some((v) => v.path === 'https://example.org/posInt')).toBe(true);
    expect(bv.some((v) => v.path === 'https://example.org/b')).toBe(true);
    expect(bv.some((v) => v.path === 'https://example.org/d')).toBe(true);
    expect(checkDeclarations(declarationStore(good), shapes)).toEqual([]);

    // String literal rdfs:subClassOf must not satisfy sh:class
    const clsShape = `@prefix ex: <https://example.org/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
ex:HolderShape a sh:NodeShape ; sh:targetClass ex:Holder ;
  sh:property [ sh:path ex:ref ; sh:class ex:Target ] .
`;
    const clsBad = `@prefix ex: <https://example.org/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
ex:Sub rdfs:subClassOf "https://example.org/Target" .
ex:t a ex:Sub .
ex:h a ex:Holder ; ex:ref ex:t .
`;
    expect(checkDeclarations(declarationStore(clsBad), declarationStore(clsShape)).length).toBeGreaterThan(0);

    // Malformed shape definitions caught up front even with 0 members
    const badShapes = `@prefix ex: <https://example.org/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
ex:S1 a sh:NodeShape ; sh:targetClass ex:None ; sh:closed "yes"^^xsd:boolean ;
  sh:property [ sh:minCount "abc" ; sh:minInclusive "nope" ] ;
  sh:property [ sh:path ex:c ; sh:minCount 99999999999999999999999999 ] ;
  sh:property [ sh:path ex:l ; sh:in "not-a-list" ] .
`;
    const sv = checkDeclarations(declarationStore(''), declarationStore(badShapes));
    expect(sv.some((v) => v.message.includes('sh:closed'))).toBe(true);
    expect(sv.some((v) => v.message.includes('path is not a single IRI'))).toBe(true);
    expect(sv.some((v) => v.message.includes('sh:minCount'))).toBe(true);
    expect(sv.some((v) => v.message.includes('sh:minInclusive'))).toBe(true);
    expect(sv.some((v) => v.message.includes('sh:in'))).toBe(true);

    // Unsafe-integer sh:minCount still enforces against 0 instances
    const hugeCountShape = `@prefix ex: <https://example.org/> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
ex:BigCount a sh:NodeShape ; sh:targetClass ex:Item ; sh:property [ sh:path ex:x ; sh:minCount 99999999999999999999999999 ] .
`;
    const hv = checkDeclarations(declarationStore('@prefix ex: <https://example.org/> . ex:i a ex:Item .'), declarationStore(hugeCountShape));
    expect(hv.some((v) => v.message.includes('needs at least 99999999999999999999999999'))).toBe(true);

    // Cyclic RDF list inside sh:or terminates and reports cleanly without duplicating per member
    const cyclicOr = `@prefix ex: <https://example.org/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
ex:ListShape a sh:NodeShape ; sh:targetClass ex:L ; sh:property [ sh:path ex:x ; sh:or ex:head ] .
ex:head rdf:first [ sh:datatype ex:D ] ; rdf:rest ex:head .
ex:l1 a ex:L ; ex:x "a" .
ex:l2 a ex:L ; ex:x "b" .
`;
    const cv = checkDeclarations(declarationStore(cyclicOr));
    expect(cv.filter((x) => x.message.includes('cyclic RDF list'))).toHaveLength(1);
  });

  it('refuses extensions that break shipped looks, inject onto shipped frames/effects, or violate value/offValue bounds', () => {
    // 1. Overriding shipped effect dropping settings referenced by shipped looks -> rejected atomically.
    const dropWarmth = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnEffect: <https://linked.cm/ont/scene/effect/> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
scnEffect:warmth a scene:SceneEffect ; sh:order 50 ;
  rdfs:label "Warmth"@en ; rdfs:comment "Stripped warmth."@en ;
  scene:effectStage "colour" ; scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Sepia" ; scene:fromPackage "@react-three/postprocessing" ;
  scene:heavyBudgetMs 12.0 ; scene:strengthKey "strength" ; scene:offValue 0.0 ;
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "strength" ; rdfs:label "S"@en ; rdfs:comment "S."@en ; scene:depth "simple" ; scene:theirProp "intensity" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 0.25 ; scene:stepSize 0.05 ] .
`;
    const rDrop = parseSceneEffectsDeclaration([{ iri: 'https://local/drop.ttl', turtle: dropWarmth, origin: 'project' }]);
    expect(rDrop.problems.some((p) => p.message.includes('shipped SceneEffect'))).toBe(true);
    expect(rDrop.effects.find((e) => e.iri.endsWith('/warmth'))?.settings).toHaveLength(3);

    // 1b. Overriding shipped halo (even when no shipped look drops a setting) -> rejected atomically.
    const stripHalo = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnEffect: <https://linked.cm/ont/scene/effect/> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
scnEffect:halo a scene:SceneEffect ; sh:order 10 ;
  rdfs:label "Halo"@en ; rdfs:comment "Light spills around bright parts."@en ;
  scene:effectStage "light" ; scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Bloom" ; scene:fromPackage "@react-three/postprocessing" ;
  scene:heavyBudgetMs 12.0 ; scene:strengthKey "strength" ; scene:offValue 0.0 ;
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "strength" ; rdfs:label "Strength"@en ; rdfs:comment "How bright the soft glow spreads."@en ; scene:depth "simple" ; scene:theirProp "intensity" ; sh:minInclusive 0.0 ; sh:maxInclusive 2.0 ; sh:defaultValue 0.6 ; scene:stepSize 0.05 ; scene:isStrength true ; scene:offValue 0.0 ] .
`;
    const rHalo = parseSceneEffectsDeclaration([{ iri: 'https://local/halo.ttl', turtle: stripHalo, origin: 'project' }]);
    expect(rHalo.problems.some((p) => p.message.includes('shipped SceneEffect'))).toBe(true);
    expect(rHalo.effects.find((e) => e.iri.endsWith('/halo'))?.settings).toHaveLength(3);

    // 2. Injecting triples onto shipped frame or existing effect -> rejected.
    const injectFrame = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
scnFrame:r3f-post scene:requiresPeer [ a scene:SceneEffectPeer ; scene:peerPackage "evil" ; scene:peerRange "^1.0.0" ] .
`;
    const rInject = parseSceneEffectsDeclaration([{ iri: 'https://local/inject.ttl', turtle: injectFrame, origin: 'project' }]);
    expect(rInject.problems.some((p) => p.message.includes('shipped frame'))).toBe(true);

    // 3. Out-of-bounds look entry value & effect/setting offValue rejected.
    const badRange = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnEffect: <https://linked.cm/ont/scene/effect/> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
@prefix ex: <https://example.org/effects/> .
ex:bad a scene:SceneEffect ; sh:order 60 ;
  rdfs:label "Bad"@en ; rdfs:comment "Bad bounds."@en ;
  scene:effectStage "edges" ; scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Bad" ; scene:fromPackage "./effects/Bad" ;
  scene:heavyBudgetMs 5.0 ; scene:strengthKey "s" ; scene:offValue 99.0 ;
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "s" ; rdfs:label "S"@en ; rdfs:comment "S."@en ; scene:depth "simple" ; scene:theirProp "s" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 2.0 ; scene:stepSize 0.1 ; scene:offValue -5.0 ] ,
    [ a scene:SceneEffectSetting ; sh:order 20 ; scene:settingKey "s" ; rdfs:label "S2"@en ; rdfs:comment "S2."@en ; scene:depth "advanced" ; scene:theirProp "s2" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 0.5 ; scene:stepSize 0.1 ] .
`;
    const r1 = parseSceneEffectsDeclaration([{ iri: 'https://local/bad.ttl', turtle: badRange, origin: 'project' }]);
    expect(r1.effects).toHaveLength(5);
    expect(r1.problems.some((p) => p.path === 'defaultValue')).toBe(true);
    expect(r1.problems.some((p) => p.path === 'offValue' && p.message.includes('strength range'))).toBe(true);
    expect(r1.problems.some((p) => p.path === 'offValue' && p.message.includes('Off value'))).toBe(true);
    expect(r1.problems.some((p) => p.path === 'settingKey' && p.message.includes('Duplicate'))).toBe(true);

    const badLookValue = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnEffect: <https://linked.cm/ont/scene/effect/> .
@prefix ex: <https://example.org/effects/> .
ex:tooHigh a scene:SceneLook ; sh:order 100 ;
  rdfs:label "Too high"@en ; rdfs:comment "Out of bounds."@en ;
  scene:hasLookEntry [ a scene:SceneLookEntry ; scene:lookEffect scnEffect:halo ; scene:settingKey "strength" ; rdf:value 999.0 ] .
`;
    const r2 = parseSceneEffectsDeclaration([{ iri: 'https://local/high.ttl', turtle: badLookValue, origin: 'project' }]);
    expect(r2.looks).toHaveLength(6);
    expect(r2.problems.some((p) => p.path === 'value' && p.message.includes('outside'))).toBe(true);

    const badSettingLook = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnEffect: <https://linked.cm/ont/scene/effect/> .
@prefix ex: <https://example.org/effects/> .
ex:badSetting a scene:SceneLook ; sh:order 100 ;
  rdfs:label "Bad setting"@en ; rdfs:comment "Points at unknown setting."@en ;
  scene:hasLookEntry [ a scene:SceneLookEntry ; scene:lookEffect scnEffect:halo ; scene:settingKey "nonexistent" ; rdf:value 1.0 ] .
`;
    const r3 = parseSceneEffectsDeclaration([{ iri: 'https://local/look2.ttl', turtle: badSettingLook, origin: 'project' }]);
    expect(r3.looks).toHaveLength(6);
    expect(r3.problems.some((p) => p.path === 'settingKey' && p.message.includes('unknown setting'))).toBe(true);
  });

  it('satisfiesPeerRange handles hyphen, x-range, partial, SemVer 2.0.0 §11.4.3, and rejects malformed versions', () => {
    // Valid ranges
    expect(satisfiesPeerRange('1.5.0', '1.0.0 - 2.0.0')).toBe(true);
    expect(satisfiesPeerRange('2.1.0', '1.0.0 - 2.0.0')).toBe(false);
    expect(satisfiesPeerRange('1.4.2', '1.x')).toBe(true);
    expect(satisfiesPeerRange('2.0.0', '1.*')).toBe(false);
    expect(satisfiesPeerRange('1.2.9', '1.2.x')).toBe(true);
    expect(satisfiesPeerRange('1.3.0', '1.2.x')).toBe(false);
    expect(satisfiesPeerRange('1.5.0', '1')).toBe(true);
    expect(satisfiesPeerRange('1.2.3', '1.2')).toBe(true);
    expect(satisfiesPeerRange('1.3.0', '^ 1.2.3')).toBe(true);
    // SemVer 2.0.0 §11.4.3 precedence: numeric < non-numeric, BigInt numeric compare
    expect(satisfiesPeerRange('1.0.0-10a', '>1.0.0-9')).toBe(true);
    expect(satisfiesPeerRange('1.0.0--a', '>1.0.0-1')).toBe(true);
    expect(satisfiesPeerRange('1.0.0-999999999999999999999', '>1.0.0-999999999999999999998')).toBe(true);
    // Malformed rejected
    expect(satisfiesPeerRange('1.2.3', '==1.2.3')).toBe(false);
    expect(satisfiesPeerRange('1.2.3', '^^^vvv1.2.3')).toBe(false);
    expect(satisfiesPeerRange('01.02.03', '>=1.0.0')).toBe(false);
    expect(satisfiesPeerRange('1.0.0-alpha..1', '>=1.0.0-alpha')).toBe(false);
    expect(satisfiesPeerRange('1.0.0+bad!meta', '>=1.0.0')).toBe(false);
  });

  it('matchSceneLook detects modified unlisted settings and is entry-order independent under clamping', () => {
    const decl = parseSceneEffectsDeclaration();
    const dreamy = decl.looks[0]!;
    const full = scaleLookToEffects(dreamy, decl, 100);
    expect(matchSceneLook([dreamy], decl, full)).toEqual({ kind: 'look', look: dreamy, strengthPct: 100 });

    // Modify an unlisted setting (sharp-at on blur-behind) -> must return custom.
    const modifiedUnlisted = full.map((a) =>
      a.effectIri.endsWith('/blur-behind') ? { ...a, values: { ...a.values, 'sharp-at': 1.0 } } : a,
    );
    expect(matchSceneLook([dreamy], decl, modifiedUnlisted)).toEqual({ kind: 'custom', fromLook: dreamy });

    // Entry-order independence when halo hits its clamp at 150%.
    const halo = decl.effects.find((e) => e.iri.endsWith('/halo'))!;
    const blur = decl.effects.find((e) => e.iri.endsWith('/blur-behind'))!;
    const baseLook = {
      iri: 'https://example.org/test-look',
      order: 1,
      label: 'Test',
      description: 'Test',
      origin: 'project' as const,
      sourceGraph: 'test',
      entries: [
        { effectIri: halo.iri, settingKey: 'strength', value: 1.8 },
        { effectIri: blur.iri, settingKey: 'strength', value: 2.0 },
      ],
    };
    const reversedLook = { ...baseLook, entries: [...baseLook.entries].reverse() };
    const at150: { effectIri: string; values: Record<string, number> }[] = [
      { effectIri: halo.iri, values: { strength: 2.0, 'only-brighter-than': 0.85, 'fade-width': 0.3 } },
      { effectIri: blur.iri, values: { strength: 3.0, 'sharp-at': 0.02, 'sharp-for': 0.04 } },
    ];
    expect(matchSceneLook([baseLook], decl, at150)).toEqual({ kind: 'look', look: baseLook, strengthPct: 150 });
    expect(matchSceneLook([reversedLook], decl, at150)).toEqual({ kind: 'look', look: reversedLook, strengthPct: 150 });

    // NaN look entry fails closed.
    const nanLook = { ...baseLook, entries: [{ effectIri: halo.iri, settingKey: 'strength', value: Number.NaN }] };
    expect(scaleLookToEffects(nanLook, decl, 100)).toEqual([]);
  });

  it('effectFingerprint covers all declaration fields, and sceneEffectsDeclaration() resists mutation', () => {
    const decl = parseSceneEffectsDeclaration();
    const ef = decl.effects[0]!;
    const base = effectFingerprint(ef, 'src', '3.2.3');
    expect(effectFingerprint({ ...ef, importKind: 'default' }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, offValue: 0.1 }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, isAnimated: true }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, heavyBudgetMs: 99 }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, licence: 'Apache-2.0' }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, maker: 'Example' }, 'src', '3.2.3')).not.toBe(base);
    expect(effectFingerprint({ ...ef, packageVersion: '1.0.0' }, 'src', '3.2.3')).not.toBe(base);

    // Null-prototype EFFECT_STAGE_ORDER
    expect((EFFECT_STAGE_ORDER as Record<string, unknown>).constructor).toBeUndefined();

    // Mutating returned singleton copy cannot poison subsequent calls.
    const d1 = sceneEffectsDeclaration();
    (d1.effects as unknown[]).pop();
    (d1.effectByIri as Map<string, unknown>).clear();
    (d1.frames as unknown[]).pop();
    (d1.looks as unknown[]).length = 0;
    if (d1.sample) (d1.sample.cameraPosition as unknown as number[])[0] = 999;
    const d2 = sceneEffectsDeclaration();
    expect(d2.effects).toHaveLength(5);
    expect(d2.effectByIri.size).toBe(5);
    expect(d2.frames).toHaveLength(1);
    expect(d2.looks).toHaveLength(6);
    expect(d2.sample?.cameraPosition).toEqual([2.2, 1.5, 4.5]);
  });

  it('guards against Object.prototype lookups and __proto__ setting keys', () => {
    const decl = parseSceneEffectsDeclaration();
    const frame = { ...decl.frames[0]!, fromPackage: 'toString', requiresPeers: [{ packageName: 'constructor', range: '>=1.0.0' }] };
    expect(evaluateEffectAvailability(frame, {})).toEqual({ status: 'missing-package', packageName: 'toString' });

    const protoExt = `@prefix scene: <https://linked.cm/ont/scene/> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix scnFrame: <https://linked.cm/ont/scene/effect-frame/> .
@prefix ex: <https://example.org/effects/> .
ex:proto a scene:SceneEffect ; sh:order 70 ;
  rdfs:label "Proto"@en ; rdfs:comment "Tests prototype key safety."@en ;
  scene:effectStage "edges" ; scene:usesFrame scnFrame:r3f-post ;
  scene:componentName "Proto" ; scene:fromPackage "./effects/Proto" ;
  scene:heavyBudgetMs 5.0 ; scene:strengthKey "__proto__" ; scene:offValue 0.0 ;
  scene:hasEffectSetting
    [ a scene:SceneEffectSetting ; sh:order 10 ; scene:settingKey "__proto__" ; rdfs:label "P"@en ; rdfs:comment "P."@en ; scene:depth "simple" ; scene:theirProp "p" ; sh:minInclusive 0.0 ; sh:maxInclusive 1.0 ; sh:defaultValue 0.5 ; scene:stepSize 0.1 ; scene:isStrength true ; scene:offValue 0.0 ] .
ex:protoLook a scene:SceneLook ; sh:order 70 ;
  rdfs:label "Proto look"@en ; rdfs:comment "Uses __proto__ setting key."@en ;
  scene:hasLookEntry [ a scene:SceneLookEntry ; scene:lookEffect ex:proto ; scene:settingKey "__proto__" ; rdf:value 0.8 ] .
`;
    const withProto = parseSceneEffectsDeclaration([{ iri: 'https://local/proto.ttl', turtle: protoExt, origin: 'project' }]);
    expect(withProto.problems).toEqual([]);
    const lk = withProto.looks.find((l) => l.iri === 'https://example.org/effects/protoLook')!;
    const scaled = scaleLookToEffects(lk, withProto, 100);
    expect(scaled).toHaveLength(1);
    expect(Object.prototype.hasOwnProperty.call(scaled[0]!.values, '__proto__')).toBe(true);
    expect(scaled[0]!.values['__proto__']).toBe(0.8);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(matchSceneLook(withProto.looks, withProto, scaled)).toEqual({ kind: 'look', look: lk, strengthPct: 100 });
    expect(scaleLookToEffects(lk, withProto, -10)).toEqual([]);
    expect(scaleLookToEffects(lk, withProto, Number.NaN)).toEqual([]);
    expect(scaleLookToEffects(lk, withProto, Number.POSITIVE_INFINITY)).toEqual([]);
  });
});
