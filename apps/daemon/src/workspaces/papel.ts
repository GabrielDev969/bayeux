import type { PapelRepositorio, Stack } from '@bayeux/core';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PASTAS_INFRA = ['k8s', 'ansible', 'terraform'];

/** Arquivos na raiz do repositório que indicam infraestrutura. */
function temArquivoDeInfra(caminho: string): boolean {
  let nomes: string[];
  try {
    nomes = readdirSync(caminho);
  } catch {
    return false;
  }
  return nomes.some(
    (n) => PASTAS_INFRA.includes(n) || n.startsWith('docker-compose') || n === 'Jenkinsfile',
  );
}

/**
 * Papel sugerido para um repositório do workspace (o usuário pode trocar): Nest é backend; Next, React
 * ou Vite são frontend; sem `package.json` e com k8s, ansible, terraform, docker-compose ou Jenkinsfile é infra.
 */
export function papelSugerido(stack: Stack, caminho: string): PapelRepositorio {
  if (stack.nestjs) return 'backend';
  if (stack.next || stack.react || stack.vite) return 'frontend';
  if (!existsSync(join(caminho, 'package.json')) && temArquivoDeInfra(caminho)) return 'infra';
  return 'outro';
}
