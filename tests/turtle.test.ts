import { readFileSync } from 'node:fs';
import { SCENE_EFFECTS_TTL } from '../src/turtle';

describe('src/turtle.ts', () => {
  it('matches ontologies/scene-effects.ttl byte-for-byte', () => {
    const disk = readFileSync(new URL('../ontologies/scene-effects.ttl', import.meta.url), 'utf8');
    expect(SCENE_EFFECTS_TTL).toBe(disk);
  });
});
