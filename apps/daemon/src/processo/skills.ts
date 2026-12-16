import { open, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { lerTexto, listarPastas } from '../comum/arquivos';
import { pastaClaude } from '../importacao/varredura';
import { separarFrontmatter } from '../instrucoes/texto';
import type { DadosDoProjeto } from '../projetos/dados';

/** Uma skill que o processo pode usar, lida só para consulta (nunca é escrita). */
export interface SkillConhecida {
  nome: string;
  origem: 'projeto' | 'global';
  descricao: string;
  /** Texto do `SKILL.md` (limitado). */
  texto: string;
}

const NOME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_BYTES = 200 * 1024;

function descricaoDe(texto: string): string {
  try {
    const d = separarFrontmatter(texto).dados?.description;
    return typeof d === 'string' ? d.replace(/\s+/g, ' ').trim().slice(0, 1024) : '';
  } catch {
    return '';
  }
}

/** Leitura direta (segue links: a pasta global costuma apontar para um repositório de dotfiles). */
async function lerGlobal(arquivo: string): Promise<string | null> {
  try {
    const info = await stat(arquivo);
    if (!info.isFile()) return null;
    const f = await open(arquivo, 'r');
    try {
      const buf = Buffer.alloc(Math.min(info.size, MAX_BYTES));
      await f.read(buf, 0, buf.length, 0);
      return buf.toString('utf8');
    } finally {
      await f.close();
    }
  } catch {
    return null;
  }
}

/**
 * Skills do projeto (`.claude/skills` da raiz e as fontes em `<dados>/skills`, que cobrem as importadas e as da
 * biblioteca) e as globais de `~/.claude/skills` (`BAYEUX_CLAUDE_HOME` nos testes). Skill do projeto vale mais
 * que a global de mesmo nome.
 */
export async function skillsConhecidas(dados: DadosDoProjeto, claude: string = pastaClaude()): Promise<SkillConhecida[]> {
  const porNome = new Map<string, SkillConhecida>();
  const fontes: { raiz: string; pasta: string }[] = [
    ...(dados.raiz ? [{ raiz: dados.raiz, pasta: '.claude/skills' }] : []),
    { raiz: dados.pasta, pasta: 'skills' },
  ];
  for (const { raiz, pasta } of fontes) {
    for (const nome of (await listarPastas(raiz, pasta).catch(() => [] as string[])).filter((n) => NOME.test(n))) {
      if (porNome.has(nome)) continue;
      const texto = await lerTexto(raiz, `${pasta}/${nome}/SKILL.md`).catch(() => null);
      if (texto !== null) porNome.set(nome, { nome, origem: 'projeto', descricao: descricaoDe(texto), texto: texto.slice(0, MAX_BYTES) });
    }
  }
  const globais = await readdir(join(claude, 'skills')).catch(() => [] as string[]);
  for (const nome of globais.sort().filter((n) => NOME.test(n))) {
    if (porNome.has(nome)) continue;
    const texto = await lerGlobal(join(claude, 'skills', nome, 'SKILL.md'));
    if (texto !== null) porNome.set(nome, { nome, origem: 'global', descricao: descricaoDe(texto), texto });
  }
  return [...porNome.values()].sort((a, b) => a.nome.localeCompare(b.nome));
}
