import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { papelSugerido } from '../src/workspaces/papel';

let pasta: string;

beforeEach(async () => {
  pasta = await mkdtemp(join(tmpdir(), 'bayeux papel '));
});
afterEach(async () => {
  await rm(pasta, { recursive: true, force: true });
});

describe('papelSugerido', () => {
  it('Nest é backend', () => {
    expect(papelSugerido({ nestjs: '11', typescript: '5' }, pasta)).toBe('backend');
  });

  it('Next, React ou Vite são frontend', () => {
    expect(papelSugerido({ next: '16', react: '19' }, pasta)).toBe('frontend');
    expect(papelSugerido({ react: '19', vite: '7' }, pasta)).toBe('frontend');
    expect(papelSugerido({ vite: '7' }, pasta)).toBe('frontend');
  });

  it('sem package.json e com k8s/, ansible/, terraform/, docker-compose ou Jenkinsfile é infra', async () => {
    for (const item of ['k8s', 'ansible', 'terraform']) {
      const p = join(pasta, item + '-repo');
      await mkdir(join(p, item), { recursive: true });
      expect(papelSugerido({}, p)).toBe('infra');
    }
    for (const arquivo of ['docker-compose.yml', 'docker-compose.prod.yaml', 'Jenkinsfile']) {
      const p = join(pasta, arquivo + '-repo');
      await mkdir(p);
      await writeFile(join(p, arquivo), '');
      expect(papelSugerido({}, p)).toBe('infra');
    }
    // Com package.json, não é infra.
    const p = join(pasta, 'com-pacote');
    await mkdir(join(p, 'k8s'), { recursive: true });
    await writeFile(join(p, 'package.json'), '{}');
    expect(papelSugerido({}, p)).toBe('outro');
  });

  it('o resto é outro', () => {
    expect(papelSugerido({ express: '5' }, pasta)).toBe('outro');
    expect(papelSugerido({}, pasta)).toBe('outro');
  });
});
