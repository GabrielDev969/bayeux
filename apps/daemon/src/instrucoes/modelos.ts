import { PASTA_DO_TIPO, ROTULO_DO_TIPO, TIPOS_NO, type FormularioProjeto, type Stack, type TipoNo } from '@bayeux/core';
import type { Comando } from './contexto';
import { atualizarTrecho, montarFrontmatter, trecho } from './texto';

/** Dados que os modelos usam, vindos do código e do grafo. */
export interface DadosModelos {
  nome: string;
  stack: Stack;
  comandos: Comando[];
  /** Nós por tipo; `null` se o projeto ainda não foi indexado. */
  nosPorTipo: Partial<Record<TipoNo, number>> | null;
  /** Pasta de dados do Bayeux, relativa à raiz (`.bayeux`; `.bayeux-workspace` num workspace). */
  pasta?: string;
  /** Só num workspace: os repositórios, para o `AGENTS.md` dizer onde cada um fica e do que é feito. */
  repositorios?: RepositorioContexto[];
}

/** Um repositório de workspace como o `AGENTS.md` o descreve (compacto). */
export interface RepositorioContexto {
  id: string;
  papel: string;
  /** Como está no workspace: `./pasta` dentro da raiz ou caminho absoluto. */
  caminho: string;
  stack: Stack;
  /** Comandos úteis, para rodar dentro da pasta do repositório (sem `cd`). */
  comandos: string[];
}

// ── AGENTS.md ─────────────────────────────────────────────────────────────────

function textoComandos(comandos: Comando[]): string {
  if (comandos.length === 0) {
    return 'Nenhum script encontrado nos `package.json`. Anote aqui, fora deste trecho, como rodar, testar e fazer o build.';
  }
  return ['Rode a partir da raiz do projeto:', '', '```bash', ...comandos.map((c) => c.linha), '```'].join('\n');
}

/** Linhas de stack de um repositório: `nestjs 11, prisma 6` (as primeiras, para ficar compacto). */
function stackEmLinha(stack: Stack): string {
  const itens = Object.entries(stack).slice(0, 8).map(([nome, versao]) => `${nome} ${versao}`);
  return itens.length ? itens.join(', ') : 'stack não detectada';
}

function textoRepositorios(repositorios: RepositorioContexto[]): string {
  if (repositorios.length === 0) return 'Nenhum repositório neste workspace ainda: adicione pela tela do workspace no Bayeux.';
  const linhas = ['Cada repositório é um projeto git próprio; abra e rode os comandos dentro da pasta dele:', ''];
  for (const r of repositorios) {
    linhas.push(`- **${r.id}** (${r.papel}), \`${r.caminho}\`: ${stackEmLinha(r.stack)}.`);
    if (r.comandos.length) linhas.push('', '  ```bash', ...r.comandos.map((c) => `  ${c}`), '  ```', '');
  }
  while (linhas[linhas.length - 1] === '') linhas.pop();
  return linhas.join('\n');
}

/** Num workspace, a seção "Comandos" aponta para os repositórios (cada um tem os seus). */
function textoDeComandos(dados: DadosModelos): string {
  if (dados.repositorios) return 'Os comandos de cada repositório estão na seção "Repositórios" abaixo.';
  return textoComandos(dados.comandos);
}

function textoDeStack(dados: DadosModelos): string {
  return dados.repositorios ? textoRepositorios(dados.repositorios) : textoStack(dados.stack);
}

export function textoStack(stack: Stack): string {
  const itens = Object.entries(stack);
  if (itens.length === 0) return 'Nenhuma tecnologia conhecida encontrada nos `package.json`.';
  return itens.map(([nome, versao]) => `- ${nome} ${versao}`).join('\n');
}

/** Agentes e skills que existem na fonte, para o AGENTS.md não citar o que não há. */
export interface Itens {
  agentes: string[];
  skills: string[];
  /** Regras com escopo (`.bayeux/regras/`) e os arquivos que cada uma cobre (v0.6). */
  regras?: { nome: string; caminhos: string[] }[];
  /** Pacotes de documentação versionada registrados no `bayeux.json` (`stripe-node@17`, v0.8). */
  docs?: string[];
}

function textoMapa(nosPorTipo: DadosModelos['nosPorTipo'], itens: Itens, pasta: string, repositorios?: RepositorioContexto[]): string {
  const skill = (nome: string) => (itens.skills.includes(nome) ? ` (skill \`${nome}\`)` : '');
  let grafo: string;
  if (repositorios) {
    grafo = repositorios.length
      ? `- Grafo de cada repositório, com arquivos e linhas: ${repositorios.map((r) => `\`${pasta}/repos/${r.id}/grafo/\``).join(', ')}. Consulte antes de sair procurando no código${skill('mapa-do-projeto')}.`
      : `- \`${pasta}/repos/<repositório>/grafo/\`: notas de cada repositório, com arquivos e linhas, depois que você adicionar repositórios.`;
  } else if (!nosPorTipo) {
    grafo = '- `.bayeux/grafo/`: notas do projeto (telas, rotas de API, entidades, módulos...) com arquivos e linhas. Ainda não indexado: abra "Ver grafo" no Bayeux.';
  } else {
    const contagem = TIPOS_NO.filter((t) => (nosPorTipo[t] ?? 0) > 0)
      .map((t) => `${ROTULO_DO_TIPO[t]}: ${nosPorTipo[t]} em \`${PASTA_DO_TIPO[t]}/\``)
      .join('; ');
    grafo = `- \`.bayeux/grafo/\`: uma nota por elemento do projeto, com arquivos e linhas${contagem ? ` (${contagem})` : ''}. Consulte antes de sair procurando no código${skill('mapa-do-projeto')}.`;
  }
  const linhas = [
    grafo,
    `- \`${pasta}/projeto.md\`: o que é ${repositorios ? 'o workspace' : 'o projeto'}, objetivo, público e stack.`,
    `- \`${pasta}/memoria/\`: decisões, convenções, bugs conhecidos e glossário, com data. Registre ali o que aprender${skill('memoria-do-projeto')}.`,
  ];
  if (itens.agentes.length > 0) {
    const nomes = itens.agentes.map((n) => (n === 'explore' ? '`Explore` (exploração barata, use para buscas)' : `\`${n}\``));
    linhas.push(`- Agentes do projeto: ${nomes.join(', ')}.`);
  }
  if (itens.regras?.length) {
    const lista = itens.regras.map((r) => `\`${r.nome}\` (${r.caminhos.map((c) => `\`${c}\``).join(', ')})`);
    linhas.push(`- Regras com escopo em \`${pasta}/regras/\`: ${lista.join('; ')}. Leia a regra antes de mexer nos arquivos que ela cobre.`);
  }
  if (itens.docs?.length) {
    linhas.push(
      `- Documentação versionada das bibliotecas: ${itens.docs.map((d) => `\`${d}\``).join(', ')}. Antes de usar a API delas, consulte com a ferramenta MCP \`buscar_docs\` (servidor \`bayeux\` no app ou \`bayeux-docs\` no terminal), que devolve só os trechos da versão do projeto.`,
    );
  }
  return linhas.join('\n');
}

const CABECALHOS_AGENTS = {
  comandos: '## Comandos',
  stack: '## Stack',
  repositorios: '## Repositórios',
  mapa: '## Onde está o mapa',
} as const;

/** `AGENTS.md` inicial. Os trechos `comandos`, `stack` e `mapa` são mantidos pelo Bayeux. */
export function agentsMdInicial(dados: DadosModelos, itens: Itens): string {
  const pasta = dados.pasta ?? '.bayeux';
  return `# ${dados.nome}

Instruções para agentes de IA ${dados.repositorios ? 'neste workspace (uma pasta com vários repositórios)' : 'neste repositório'}. A descrição do projeto está em \`${pasta}/projeto.md\`.

<!-- Os trechos entre "bayeux:inicio" e "bayeux:fim" são atualizados pelo Bayeux. O resto é seu: edite à vontade. -->

${CABECALHOS_AGENTS.comandos}

${trecho('comandos', textoDeComandos(dados))}

${dados.repositorios ? CABECALHOS_AGENTS.repositorios : CABECALHOS_AGENTS.stack}

${trecho('stack', textoDeStack(dados))}

## Convenções

- Escreva aqui o que o código não mostra (nomes, padrões, onde cada coisa fica).

## Proibições

- Não ler nem editar \`.env\` e arquivos com segredos.
- Não editar os arquivos gerados pelo Bayeux (\`CLAUDE.md\`, \`.claude/agents/\`, \`.claude/skills/\`, \`.claude/rules/\`, \`.claude/settings.json\`, \`.claudeignore\`): edite a fonte em \`AGENTS.md\` e \`${pasta}/\`.

${CABECALHOS_AGENTS.mapa}

${trecho('mapa', textoMapa(dados.nosPorTipo, itens, pasta, dados.repositorios))}
`;
}

/** Atualiza só os trechos do Bayeux num `AGENTS.md` existente (criados no fim se faltarem). */
export function atualizarAgentsMd(texto: string, dados: DadosModelos, itens: Itens): string {
  let saida = atualizarTrecho(texto, 'comandos', textoDeComandos(dados), CABECALHOS_AGENTS.comandos);
  saida = atualizarTrecho(saida, 'stack', textoDeStack(dados), dados.repositorios ? CABECALHOS_AGENTS.repositorios : CABECALHOS_AGENTS.stack);
  return atualizarTrecho(saida, 'mapa', textoMapa(dados.nosPorTipo, itens, dados.pasta ?? '.bayeux', dados.repositorios), CABECALHOS_AGENTS.mapa);
}

// ── projeto.md ────────────────────────────────────────────────────────────────

const A_PREENCHER = '_A preencher._';
const SECOES: { campo: keyof FormularioProjeto; titulo: string }[] = [
  { campo: 'oQueE', titulo: 'O que é' },
  { campo: 'objetivo', titulo: 'Objetivo' },
  { campo: 'publico', titulo: 'Público' },
];

export function projetoMdInicial(nome: string, stack: Stack): string {
  const secoes = SECOES.map((s) => `## ${s.titulo}\n\n${A_PREENCHER}`).join('\n\n');
  return `# ${nome}

<!-- Fonte única da descrição do projeto para a IA. Preencha pela tela "Instruções para IA" do Bayeux ou aqui mesmo. -->

${secoes}

## Stack

${trecho('stack', textoStack(stack))}
`;
}

export function atualizarStackProjetoMd(texto: string, stack: Stack): string {
  return atualizarTrecho(texto, 'stack', textoStack(stack), '## Stack');
}

/** Início e fim (exclusivo) do conteúdo de cada seção `## titulo`. */
function localizarSecao(texto: string, titulo: string): { inicio: number; fim: number } | null {
  const re = new RegExp(`^## ${titulo}[ \\t]*$`, 'm');
  const m = re.exec(texto);
  if (!m) return null;
  const inicio = m.index + m[0].length;
  const proxima = /^## /m.exec(texto.slice(inicio));
  return { inicio, fim: proxima ? inicio + proxima.index : texto.length };
}

export function lerFormularioProjeto(texto: string): FormularioProjeto {
  const form: FormularioProjeto = { oQueE: '', objetivo: '', publico: '' };
  for (const s of SECOES) {
    const local = localizarSecao(texto, s.titulo);
    if (!local) continue;
    const valor = texto.slice(local.inicio, local.fim).trim();
    form[s.campo] = valor === A_PREENCHER ? '' : valor;
  }
  return form;
}

/** Grava os campos do formulário nas seções do `projeto.md`; seções que faltam entram antes de `## Stack`. */
export function gravarFormularioProjeto(texto: string, form: FormularioProjeto): string {
  let saida = texto;
  for (const s of SECOES) {
    const valor = form[s.campo].trim() || A_PREENCHER;
    const local = localizarSecao(saida, s.titulo);
    if (local) {
      saida = `${saida.slice(0, local.inicio)}\n\n${valor}\n\n${saida.slice(local.fim).replace(/^\s*/, '')}`;
    } else {
      const stack = localizarSecao(saida, 'Stack');
      const bloco = `## ${s.titulo}\n\n${valor}\n\n`;
      saida = stack
        ? `${saida.slice(0, stack.inicio - '## Stack'.length)}${bloco}${saida.slice(stack.inicio - '## Stack'.length)}`
        : `${saida.replace(/\s*$/, '')}\n\n${bloco}`;
    }
  }
  return `${saida.replace(/\s*$/, '')}\n`;
}

// ── memória ───────────────────────────────────────────────────────────────────

export const MEMORIAS: Record<string, { titulo: string; uso: string }> = {
  'decisoes.md': { titulo: 'Decisões', uso: 'Escolhas técnicas e de produto, com o motivo.' },
  'convencoes.md': { titulo: 'Convenções', uso: 'Padrões que o projeto segue e que o código sozinho não deixa claro.' },
  'bugs-conhecidos.md': { titulo: 'Bugs conhecidos', uso: 'Problemas conhecidos, como reproduzir e a solução ou o contorno.' },
  'glossario.md': { titulo: 'Glossário', uso: 'Termos do domínio e o que significam neste projeto.' },
};

export function memoriaInicial(arquivo: string): string {
  const m = MEMORIAS[arquivo]!;
  return `# ${m.titulo}

${m.uso}

Uma entrada por assunto, a mais nova no topo, sempre com data:

\`\`\`markdown
### AAAA-MM-DD — Título curto

O que foi decidido/descoberto e por quê. Arquivos: \`caminho/arquivo.ts:10-20\`.
\`\`\`
`;
}

// ── agentes e skills iniciais (formato neutro) ────────────────────────────────

export const AGENTES_INICIAIS: Record<string, string> = {
  explore: montarFrontmatter(
    {
      papel:
        'Explora o projeto para responder onde e como algo está implementado. Use para buscas no código em vez de ler arquivos no agente principal.',
      nivel_modelo: 'pequeno',
      esforco: 'baixo',
      ferramentas: ['leitura'],
    },
    `
Você explora este projeto e devolve respostas curtas com endereço.

1. Comece pelo mapa: as notas de \`.bayeux/grafo/\` (telas, rotas de API, entidades, módulos, serviços externos) já listam arquivos, linhas e ligações.
2. Só depois use Grep e Glob no código, nos arquivos que o mapa apontou.
3. Responda sempre com \`caminho/arquivo:linha\` para cada afirmação. Não invente: se não achou, diga o que procurou e onde.
4. Não edite nada.
`,
  ),
  revisor: montarFrontmatter(
    {
      papel: 'Revisa mudanças de código procurando bugs, riscos de segurança e quebra das convenções do projeto.',
      nivel_modelo: 'medio',
      esforco: 'medio',
      ferramentas: ['leitura'],
    },
    `
Você revisa as mudanças que o agente principal indicar (arquivos ou diff).

- Leia \`AGENTS.md\` e \`.bayeux/memoria/convencoes.md\` antes de opinar.
- Procure primeiro bugs de verdade: casos de borda, erros não tratados, dados sem validação, segredos no código.
- Cada achado com \`caminho/arquivo:linha\`, o problema e uma correção sugerida. Sem elogios nem comentários de estilo que o lint já pega.
- Se não houver problema, diga só isso.
`,
  ),
  testador: montarFrontmatter(
    {
      papel: 'Roda testes, lint e typecheck do projeto e devolve só o resumo dos resultados.',
      nivel_modelo: 'medio',
      esforco: 'baixo',
      ferramentas: ['leitura', 'terminal'],
    },
    `
Você roda as verificações do projeto e protege o contexto do agente principal de saídas longas.

- Use os comandos da seção "Comandos" do \`AGENTS.md\` (prefira flags silenciosas).
- Devolva só o resumo: o que passou, e para cada falha o teste, \`caminho/arquivo:linha\` e a mensagem principal.
- Nunca cole a saída inteira. Não corrija o código: só relate.
`,
  ),
};

export const SKILLS_INICIAIS: Record<string, string> = {
  'memoria-do-projeto': montarFrontmatter(
    {
      name: 'memoria-do-projeto',
      description:
        'Use ao concluir uma tarefa ou ao descobrir uma decisão, convenção, bug conhecido ou termo do domínio que vale registrar para as próximas sessões.',
    },
    `
# Memória do projeto

A memória fica em \`.bayeux/memoria/\`, um arquivo por assunto:

- \`decisoes.md\`: escolhas técnicas e de produto, com o motivo.
- \`convencoes.md\`: padrões que o código sozinho não deixa claro.
- \`bugs-conhecidos.md\`: problema, como reproduzir, solução ou contorno.
- \`glossario.md\`: termos do domínio.

Como registrar:

1. Leia o arquivo antes, para não repetir nem contradizer uma entrada.
2. Acrescente no topo (abaixo da explicação) uma entrada \`### AAAA-MM-DD — Título curto\` com a data de hoje.
3. Seja breve e aponte arquivos e linhas (\`caminho/arquivo.ts:10-20\`).
4. Se uma entrada antiga ficou errada, corrija-a e diga a data da correção.
`,
  ),
  'mapa-do-projeto': montarFrontmatter(
    {
      name: 'mapa-do-projeto',
      description:
        'Use antes de procurar código: acha telas, rotas de API, entidades, módulos, jobs e serviços externos nas notas do grafo do projeto, com arquivos e linhas.',
    },
    `
# Mapa do projeto

O Bayeux mantém um grafo do projeto em \`.bayeux/grafo/\`, uma nota Markdown por elemento:

${TIPOS_NO.map((t) => `- \`${PASTA_DO_TIPO[t]}/\`: ${ROTULO_DO_TIPO[t].toLowerCase()}`).join('\n')}

Cada nota traz no cabeçalho o \`tipo\`, o \`id\` e os \`arquivos\` com linhas; no corpo, os símbolos e as ligações (\`[[id-de-outro-no]]\`, com a linha onde a ligação aparece).

Como usar:

1. Procure a nota pelo nome (Glob em \`.bayeux/grafo/**/*\`) ou pelo texto (Grep).
2. Siga os \`[[links]]\` para os nós ligados (outra nota com esse id).
3. Abra só os arquivos e linhas que a nota aponta.

As notas são geradas a partir do código: não as edite. Se uma nota parecer desatualizada, confie no código.
`,
  ),
};

// ── extras do Claude Code (fonte) ─────────────────────────────────────────────

export const EXTRAS_CLAUDE_MD_INICIAL = `<!-- Texto extra que só o Claude Code recebe: entra no CLAUDE.md gerado, depois do @AGENTS.md. Instruções para qualquer IA vão no AGENTS.md. -->
`;

export const EXTRAS_SETTINGS_INICIAL = '{}\n';

export const EXTRAS_CLAUDEIGNORE_INICIAL = `# Padrões extras para o .claudeignore e para as regras permissions.deny (Read) do .claude/settings.json.
# Um por linha, no formato do .gitignore.
`;
