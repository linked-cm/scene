/**
 * Check scene declarations against the closed SHACL shapes declared beside them
 * (`@linked.cm/scene/declaration-check`).
 *
 * Pure & browser-safe (only imports `n3`, zero `node:*`). Reads the core SHACL
 * subset used by closed declaration files: `sh:targetClass`, `sh:closed`,
 * `sh:ignoredProperties`, `sh:property` with an IRI `sh:path`, `sh:minCount`,
 * `sh:maxCount`, `sh:minInclusive`, `sh:maxInclusive`, `sh:minExclusive`,
 * `sh:maxExclusive`, `sh:lessThanOrEqual`, `sh:datatype`, `sh:nodeKind`,
 * `sh:class` (following `rdfs:subClassOf`), `sh:in`, `sh:node`, `sh:or`, and
 * `sh:xone`. Annotations (`sh:name`, `sh:description`, `sh:order`, `sh:group`,
 * `sh:message`, `sh:defaultValue`) are ignored as constraints.
 *
 * Any other `sh:` constraint parameter, malformed constraint value, or invalid
 * RDF list is refused up front across every shape (even when zero members exist),
 * rather than silently passed.
 */
import { Parser, Store } from 'n3';
import type { Term } from 'n3';

const SH = 'http://www.w3.org/ns/shacl#';
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
const XSD = 'http://www.w3.org/2001/XMLSchema#';

/** One way a declaration does not fit its shape, said in a sentence. */
export interface DeclarationViolation {
  /** The member that does not fit: an IRI, or `_:` for an inline node. */
  readonly focus: string;
  /** The shape it was checked against. */
  readonly shape: string;
  /** The property, when the problem is one property's. */
  readonly path?: string;
  readonly message: string;
  /** `unknown-term`: the member carries a predicate its closed shape does not list. */
  readonly kind?: 'unknown-term';
}

/** Parse Turtle sources into one store, as a declaration and its extensions. */
export function declarationStore(...turtles: readonly string[]): Store {
  const store = new Store();
  for (const turtle of turtles) store.addQuads(new Parser().parse(turtle));
  return store;
}

const SUPPORTED = new Set(
  [
    'targetClass',
    'closed',
    'ignoredProperties',
    'property',
    'path',
    'minCount',
    'maxCount',
    'minInclusive',
    'maxInclusive',
    'minExclusive',
    'maxExclusive',
    'lessThanOrEqual',
    'datatype',
    'nodeKind',
    'class',
    'in',
    'node',
    'or',
    'xone',
    // Annotations (not constraints):
    'name',
    'description',
    'order',
    'group',
    'message',
    'defaultValue',
  ].map((local) => `${SH}${local}`)
);

const INTEGER_RE = /^[+-]?\d+$/;
const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;
const FLOAT_RE = /^[+-]?(?:(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)$/;

const INTEGER_BOUNDS: ReadonlyMap<string, readonly [bigint | null, bigint | null]> = new Map([
  [`${XSD}integer`, [null, null]],
  [`${XSD}positiveInteger`, [1n, null]],
  [`${XSD}nonNegativeInteger`, [0n, null]],
  [`${XSD}nonPositiveInteger`, [null, 0n]],
  [`${XSD}negativeInteger`, [null, -1n]],
  [`${XSD}byte`, [-128n, 127n]],
  [`${XSD}short`, [-32768n, 32767n]],
  [`${XSD}int`, [-2147483648n, 2147483647n]],
  [`${XSD}long`, [-9223372036854775808n, 9223372036854775807n]],
]);

const NUMERIC_XSD = new Set([
  ...INTEGER_BOUNDS.keys(),
  `${XSD}decimal`,
  `${XSD}double`,
  `${XSD}float`,
]);

type ExactNumeric =
  | { readonly kind: 'inf'; readonly sign: -1 | 1 }
  | { readonly kind: 'zero' }
  | { readonly kind: 'finite'; readonly neg: boolean; readonly coeff: string; readonly exp: bigint };

/**
 * Parses an exact normalized decimal representation `(sign, significand digits without
 * leading/trailing zeros, base-10 exponent of the most significant digit)` so numeric
 * comparisons never suffer IEEE-754 float64 precision loss or overflow on `1e500`.
 */
function parseExactNumber(term: Term): ExactNumeric | null {
  if (term.termType !== 'Literal') return null;
  const literal = term as Term & { datatype: { value: string }; language: string };
  if (literal.language) return null;
  const dt = literal.datatype.value;
  if (!NUMERIC_XSD.has(dt)) return null;
  const raw = literal.value.trim();
  if (!raw) return null;

  if (INTEGER_BOUNDS.has(dt)) {
    if (!INTEGER_RE.test(raw)) return null;
    const [min, max] = INTEGER_BOUNDS.get(dt)!;
    const bi = BigInt(raw);
    if ((min !== null && bi < min) || (max !== null && bi > max)) return null;
    return normalizeDecimalString(raw);
  }
  if (dt === `${XSD}decimal`) {
    if (!DECIMAL_RE.test(raw)) return null;
    return normalizeDecimalString(raw);
  }
  // xsd:double / xsd:float
  if (raw === 'INF' || raw === '+INF') return { kind: 'inf', sign: 1 };
  if (raw === '-INF') return { kind: 'inf', sign: -1 };
  if (raw === 'NaN') return null;
  if (!FLOAT_RE.test(raw)) return null;
  return normalizeDecimalString(raw);
}

function normalizeDecimalString(raw: string): ExactNumeric | null {
  let s = raw.trim();
  let neg = false;
  if (s.startsWith('-')) {
    neg = true;
    s = s.slice(1);
  } else if (s.startsWith('+')) {
    s = s.slice(1);
  }
  const eIdx = s.search(/[eE]/);
  let mantissa = eIdx >= 0 ? s.slice(0, eIdx) : s;
  let explicitExp = 0n;
  if (eIdx >= 0) {
    try {
      explicitExp = BigInt(s.slice(eIdx + 1));
    } catch {
      return null;
    }
  }
  const dotIdx = mantissa.indexOf('.');
  let fracLen = 0n;
  if (dotIdx >= 0) {
    fracLen = BigInt(mantissa.length - dotIdx - 1);
    mantissa = mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1);
  }
  const strippedLead = mantissa.replace(/^0+/, '');
  if (!strippedLead) return { kind: 'zero' };
  const coeff = strippedLead.replace(/0+$/, '');
  const trimmedTrail = BigInt(strippedLead.length - coeff.length);
  const exp = explicitExp - fracLen + trimmedTrail + BigInt(coeff.length - 1);
  return { kind: 'finite', neg, coeff, exp };
}

function compareExact(a: ExactNumeric, b: ExactNumeric): -1 | 0 | 1 {
  const rank = (x: ExactNumeric): number => {
    if (x.kind === 'inf') return x.sign * 2;
    if (x.kind === 'zero') return 0;
    return x.neg ? -1 : 1;
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra < rb ? -1 : 1;
  if (a.kind !== 'finite' || b.kind !== 'finite') return 0;
  const sign: 1 | -1 = a.neg ? -1 : 1;
  if (a.exp !== b.exp) return ((a.exp < b.exp ? -1 : 1) * sign) as -1 | 1;
  if (a.coeff === b.coeff) return 0;
  return ((a.coeff < b.coeff ? -1 : 1) * sign) as -1 | 1;
}

/** Check whether a literal conforms to `expected` datatype (including strict XSD lexical & range rules). */
function matchesDatatype(term: Term, expected: string): boolean {
  if (term.termType !== 'Literal') return false;
  const literal = term as Term & { language: string; datatype: { value: string } };
  const actual = literal.language ? `${RDF}langString` : literal.datatype.value;
  if (actual !== expected) return false;
  const raw = literal.value.trim();
  const intBounds = INTEGER_BOUNDS.get(expected);
  if (intBounds) {
    if (!INTEGER_RE.test(raw)) return false;
    const bi = BigInt(raw);
    return (intBounds[0] === null || bi >= intBounds[0]) && (intBounds[1] === null || bi <= intBounds[1]);
  }
  if (expected === `${XSD}decimal`) return DECIMAL_RE.test(raw);
  if (expected === `${XSD}double` || expected === `${XSD}float`) {
    return raw === 'INF' || raw === '+INF' || raw === '-INF' || raw === 'NaN' || FLOAT_RE.test(raw);
  }
  if (expected === `${XSD}boolean`) return literal.value === 'true' || literal.value === 'false' || literal.value === '1' || literal.value === '0';
  return true;
}

function isStrictBooleanLiteral(term: Term): boolean | null {
  if (term.termType !== 'Literal') return null;
  const literal = term as Term & { language: string; datatype: { value: string } };
  if (literal.language || literal.datatype.value !== `${XSD}boolean`) return null;
  if (literal.value === 'true' || literal.value === '1') return true;
  if (literal.value === 'false' || literal.value === '0') return false;
  return null;
}

function parseStrictNonNegativeInt(term: Term): bigint | null {
  if (term.termType !== 'Literal') return null;
  const literal = term as Term & { language: string; datatype: { value: string } };
  if (literal.language || !INTEGER_BOUNDS.has(literal.datatype.value)) return null;
  const raw = literal.value.trim();
  if (!/^\d+$/.test(raw)) return null;
  return BigInt(raw);
}

/**
 * Every member of every class the shapes in `shapes` target, checked against them.
 * With one store for both, pass it twice.
 */
export function checkDeclarations(
  data: Store,
  shapes: Store = data,
  only?: readonly string[]
): readonly DeclarationViolation[] {
  const violations: DeclarationViolation[] = [];
  const objects = (store: Store, subject: Term, predicate: string) =>
    store.getObjects(subject as never, predicate, null);
  const one = (store: Store, subject: Term, predicate: string) =>
    objects(store, subject, predicate)[0];
  const name = (term: Term) =>
    term.termType === 'BlankNode' ? `_:${term.value}` : term.value;

  const readList = (store: Store, head: Term | undefined): { items: Term[]; error?: string } => {
    if (!head) return { items: [], error: 'missing RDF list' };
    if (head.termType === 'NamedNode' && head.value === `${RDF}nil`) return { items: [] };
    if (head.termType !== 'NamedNode' && head.termType !== 'BlankNode') {
      return { items: [], error: `RDF list head "${head.value}" is not a node` };
    }
    const items: Term[] = [];
    const seen = new Set<string>();
    let at: Term = head;
    while (!(at.termType === 'NamedNode' && at.value === `${RDF}nil`)) {
      if (at.termType !== 'NamedNode' && at.termType !== 'BlankNode') {
        return { items, error: `RDF list terminator "${at.value}" is not rdf:nil` };
      }
      const id = name(at);
      if (seen.has(id)) return { items, error: 'contains a cyclic RDF list' };
      seen.add(id);
      const firsts = objects(store, at, `${RDF}first`);
      if (firsts.length !== 1) return { items, error: `RDF list node ${id} must have exactly one rdf:first (has ${firsts.length})` };
      const rests = objects(store, at, `${RDF}rest`);
      if (rests.length !== 1) return { items, error: `RDF list node ${id} must have exactly one rdf:rest (has ${rests.length})` };
      items.push(firsts[0]!);
      at = rests[0]!;
    }
    return { items };
  };

  const isA = (term: Term, cls: string): boolean => {
    const seen = new Set<string>();
    const climb = (c: string): boolean => {
      if (c === cls) return true;
      if (seen.has(c)) return false;
      seen.add(c);
      return data
        .getObjects(c, `${RDFS}subClassOf`, null)
        .some((parent) => (parent.termType === 'NamedNode' || parent.termType === 'BlankNode') && climb(parent.value));
    };
    return objects(data, term, `${RDF}type`).some((type) => (type.termType === 'NamedNode' || type.termType === 'BlankNode') && climb(type.value));
  };

  const nodeKindHolds = (term: Term, kind: string) => {
    const t = term.termType;
    switch (kind) {
      case `${SH}IRI`:
        return t === 'NamedNode';
      case `${SH}BlankNode`:
        return t === 'BlankNode';
      case `${SH}Literal`:
        return t === 'Literal';
      case `${SH}BlankNodeOrIRI`:
        return t === 'BlankNode' || t === 'NamedNode';
      case `${SH}IRIOrLiteral`:
        return t === 'NamedNode' || t === 'Literal';
      case `${SH}BlankNodeOrLiteral`:
        return t === 'BlankNode' || t === 'Literal';
      default:
        return false;
    }
  };

  const unsupported = (shape: Term) =>
    shapes
      .getQuads(shape as never, null, null, null)
      .map(({ predicate }) => predicate.value)
      .filter((p) => p.startsWith(SH) && !SUPPORTED.has(p));

  const against = (
    term: Term,
    shape: Term,
    focus: string,
    shapeName: string,
    path?: string,
    visiting: ReadonlySet<string> = new Set()
  ): DeclarationViolation[] => {
    const visitKey = `${name(term)}\u0000${name(shape)}`;
    if (visiting.has(visitKey)) return [];
    const nextVisiting = new Set(visiting);
    nextVisiting.add(visitKey);
    const out: DeclarationViolation[] = [];
    const say = (message: string, kind?: 'unknown-term') =>
      out.push({ focus, shape: shapeName, ...(path ? { path } : {}), message, ...(kind ? { kind } : {}) });

    const datatype = one(shapes, shape, `${SH}datatype`);
    if (datatype && !matchesDatatype(term, datatype.value))
      say(`must be a ${datatype.value.replace(XSD, 'xsd:').replace(RDF, 'rdf:')}`);

    const checkNumericBound = (
      param: 'minInclusive' | 'maxInclusive' | 'minExclusive' | 'maxExclusive',
      cmp: (c: -1 | 0 | 1) => boolean,
      phrase: string
    ) => {
      const boundTerm = one(shapes, shape, `${SH}${param}`);
      if (!boundTerm) return;
      const bound = parseExactNumber(boundTerm);
      if (!bound) return; // Already reported by auditShape.
      const val = parseExactNumber(term);
      if (!val || !cmp(compareExact(val, bound))) say(`must be ${phrase} ${boundTerm.value}`);
    };
    checkNumericBound('minInclusive', (c) => c >= 0, 'at least');
    checkNumericBound('maxInclusive', (c) => c <= 0, 'at most');
    checkNumericBound('minExclusive', (c) => c > 0, 'greater than');
    checkNumericBound('maxExclusive', (c) => c < 0, 'less than');

    const nodeKind = one(shapes, shape, `${SH}nodeKind`);
    if (nodeKind && !nodeKindHolds(term, nodeKind.value))
      say(`must be a ${nodeKind.value.slice(SH.length)}`);
    for (const cls of objects(shapes, shape, `${SH}class`)) {
      if (cls.termType !== 'NamedNode') continue;
      if (!isA(term, cls.value)) say(`must be a ${cls.value}, and ${name(term)} isn't one`);
    }
    const allowed = one(shapes, shape, `${SH}in`);
    if (allowed) {
      const parsed = readList(shapes, allowed);
      if (!parsed.error && !parsed.items.some((member) => member.equals(term))) {
        say(`${name(term)} isn't one of the allowed values`);
      }
    }
    for (const nested of objects(shapes, shape, `${SH}node`)) {
      const inner = against(term, nested, name(term), nested.value, undefined, nextVisiting);
      if (inner.length) out.push(...inner);
    }
    const alternatives = (parameter: 'or' | 'xone'): boolean[] | null => {
      const head = one(shapes, shape, `${SH}${parameter}`);
      const parsed = readList(shapes, head);
      if (parsed.error) return null; // Already reported by auditShape.
      return parsed.items.map((alternative) => against(term, alternative, focus, shapeName, path, nextVisiting).length === 0);
    };
    if (one(shapes, shape, `${SH}or`)) {
      const alts = alternatives('or');
      if (alts && !alts.some(Boolean)) say('fits none of the allowed forms');
    }
    if (one(shapes, shape, `${SH}xone`)) {
      const alts = alternatives('xone');
      if (alts) {
        const fits = alts.filter(Boolean).length;
        if (fits !== 1) say(fits === 0 ? 'fits none of the allowed forms' : 'fits more than one form, where exactly one is allowed');
      }
    }

    const propShapes = objects(shapes, shape, `${SH}property`);
    const allowedPaths = new Set<string>();
    for (const property of propShapes) {
      const pathTerm = one(shapes, property, `${SH}path`);
      if (!pathTerm || pathTerm.termType !== 'NamedNode') continue;
      const at = pathTerm.value;
      allowedPaths.add(at);
      const values = objects(data, term, at);
      const count = BigInt(values.length);
      const sayAt = (message: string) =>
        out.push({ focus: name(term), shape: shapeName, path: at, message });
      const minTerm = one(shapes, property, `${SH}minCount`);
      const min = minTerm ? parseStrictNonNegativeInt(minTerm) : null;
      const maxTerm = one(shapes, property, `${SH}maxCount`);
      const max = maxTerm ? parseStrictNonNegativeInt(maxTerm) : null;
      if (min !== null && count < min) sayAt(`needs at least ${min.toString()}, and has ${values.length}`);
      if (max !== null && count > max) sayAt(`allows at most ${max.toString()}, and has ${values.length}`);

      for (const other of objects(shapes, property, `${SH}lessThanOrEqual`)) {
        if (other.termType !== 'NamedNode') continue;
        const rhsValues = objects(data, term, other.value);
        for (const lhs of values) {
          for (const rhs of rhsValues) {
            const l = parseExactNumber(lhs);
            const r = parseExactNumber(rhs);
            if (l !== null && r !== null) {
              if (compareExact(l, r) > 0) {
                sayAt(`must be less than or equal to ${other.value} (${lhs.value} > ${rhs.value})`);
              }
            } else if (
              lhs.termType === 'Literal' &&
              rhs.termType === 'Literal' &&
              (lhs as Term & { datatype: { value: string } }).datatype.value === `${XSD}string` &&
              (rhs as Term & { datatype: { value: string } }).datatype.value === `${XSD}string`
            ) {
              if (lhs.value > rhs.value) {
                sayAt(`must be less than or equal to ${other.value} (${lhs.value} > ${rhs.value})`);
              }
            } else {
              sayAt(`cannot compare ${lhs.value} with ${other.value} (${rhs.value})`);
            }
          }
        }
      }
      for (const value of values) out.push(...against(value, property, name(term), shapeName, at, nextVisiting));
    }

    const closedTerm = one(shapes, shape, `${SH}closed`);
    if (closedTerm && isStrictBooleanLiteral(closedTerm) === true) {
      const ignored = new Set<string>();
      for (const head of objects(shapes, shape, `${SH}ignoredProperties`)) {
        const parsed = readList(shapes, head);
        if (!parsed.error) for (const item of parsed.items) ignored.add(item.value);
      }
      const seenUnknown = new Set<string>();
      for (const quad of data.getQuads(term as never, null, null, null)) {
        const pred = quad.predicate.value;
        if (allowedPaths.has(pred) || ignored.has(pred) || seenUnknown.has(pred)) continue;
        seenUnknown.add(pred);
        out.push({
          focus: name(term),
          shape: shapeName,
          path: pred,
          kind: 'unknown-term',
          message: `property ${pred} is not allowed on closed shape ${shapeName}`,
        });
      }
    }

    return out;
  };

  /* Audit unsupported SHACL parameters, malformed lists, bounds, counts, paths, and sh:closed
     across ALL declared shapes up front, even when zero members exist. */
  const checkedShapes = new Set<string>();
  const auditShape = (shape: Term, rootName: string, isPropertyShape = false) => {
    const id = name(shape);
    if (checkedShapes.has(id)) return;
    checkedShapes.add(id);
    const report = (message: string, path?: string) =>
      violations.push({ focus: rootName, shape: rootName, ...(path ? { path } : {}), message });

    for (const parameter of unsupported(shape))
      report(`uses ${parameter.slice(SH.length)}, which this checker cannot read`);

    if (isPropertyShape) {
      const pathTerm = one(shapes, shape, `${SH}path`);
      if (!pathTerm || pathTerm.termType !== 'NamedNode') report('has a property shape whose path is not a single IRI');
    }

    const pathVal = one(shapes, shape, `${SH}path`);
    const pathStr = pathVal && pathVal.termType === 'NamedNode' ? pathVal.value : undefined;

    for (const countParam of ['minCount', 'maxCount'] as const) {
      for (const term of objects(shapes, shape, `${SH}${countParam}`)) {
        if (parseStrictNonNegativeInt(term) === null) {
          report(`has an invalid sh:${countParam} value "${term.value}" (must be a non-negative integer)`, pathStr);
        }
      }
    }
    for (const numParam of ['minInclusive', 'maxInclusive', 'minExclusive', 'maxExclusive'] as const) {
      for (const term of objects(shapes, shape, `${SH}${numParam}`)) {
        if (parseExactNumber(term) === null) {
          report(`has an invalid sh:${numParam} bound "${term.value}"`, pathStr);
        }
      }
    }
    for (const lte of objects(shapes, shape, `${SH}lessThanOrEqual`)) {
      if (lte.termType !== 'NamedNode') report('has a sh:lessThanOrEqual target that is not a single IRI', pathStr);
    }
    for (const closed of objects(shapes, shape, `${SH}closed`)) {
      if (isStrictBooleanLiteral(closed) === null) {
        report(`has an invalid sh:closed value "${closed.value}" (must be xsd:boolean)`);
      }
    }
    for (const head of objects(shapes, shape, `${SH}ignoredProperties`)) {
      const parsed = readList(shapes, head);
      if (parsed.error) report(`sh:ignoredProperties ${parsed.error}`);
    }
    for (const head of objects(shapes, shape, `${SH}in`)) {
      const parsed = readList(shapes, head);
      if (parsed.error) report(`sh:in ${parsed.error}`, pathStr);
    }
    for (const cls of objects(shapes, shape, `${SH}class`)) {
      if (cls.termType !== 'NamedNode') report(`sh:class target "${cls.value}" is not an IRI`, pathStr);
    }
    for (const property of objects(shapes, shape, `${SH}property`)) auditShape(property, rootName, true);
    for (const nested of objects(shapes, shape, `${SH}node`)) auditShape(nested, rootName, false);
    for (const param of ['or', 'xone'] as const) {
      const head = one(shapes, shape, `${SH}${param}`);
      if (head) {
        const parsed = readList(shapes, head);
        if (parsed.error) report(`sh:${param} ${parsed.error}`, pathStr);
        else for (const alt of parsed.items) auditShape(alt, rootName, isPropertyShape);
      }
    }
  };

  for (const shape of shapes.getSubjects(`${RDF}type`, `${SH}NodeShape`, null)) {
    if (only && !only.includes(shape.value)) continue;
    auditShape(shape, shape.value, false);
    for (const target of objects(shapes, shape, `${SH}targetClass`)) {
      for (const member of data.getSubjects(`${RDF}type`, target.value, null))
        violations.push(...against(member, shape, name(member), shape.value));
    }
  }
  return violations;
}
