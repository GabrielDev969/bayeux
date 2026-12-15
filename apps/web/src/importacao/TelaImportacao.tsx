'use client';

import type {
  AnaliseImportacao,
  ItemImportacao,
  OrigensImportacao,
  ResultadoImportacao,
  ResultadoTirarGlobais,
  SugestaoImportacao,
} from '@bayeux/core';
import { ChevronLeft, FolderOpen, Import, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { destinosDoItem, escolhasIniciais, explicarIgnorados, resumoDaImportacao, type Escolhas } from './resumo';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

const ROTULO_TIPO = { skill: 'skill', agente: 'agente', regras: 'regras' } as const;

/** Bolinha de status + texto em `text-texto` (as cores de status não têm contraste para texto pequeno). */
function Marca({ children, cor = 'bg-status-aguardando' }: { children: React.ReactNode; cor?: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[12px] text-texto">
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${cor}`} />
      {children}
    </span>
  );
}

function Linhas({ titulo, linhas }: { titulo: string; linhas: { chave: string; texto: React.ReactNode }[] }) {
  if (!linhas.length) return null;
  return (
    <div className="flex flex-col gap-1">
      <h4 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">{titulo}</h4>
      <ul className="flex flex-col gap-1">
        {linhas.map((l) => (
          <li key={l.chave} className="text-[12px] break-words text-texto">
            {l.texto}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Uma linha do esboço: marcar, destino, avisos e "ver" (caminhos fixos, worktree, arquivos pulados, achados). */
function LinhaItem({
  item,
  destino,
  liOsAchados,
  nomeDestinoProjeto,
  aoMudar,
}: {
  item: ItemImportacao;
  destino: SugestaoImportacao;
  liOsAchados: boolean;
  nomeDestinoProjeto: string;
  aoMudar: (parcial: { destino?: SugestaoImportacao; liOsAchados?: boolean }) => void;
}) {
  const destinos = destinosDoItem(item);
  const marcado = destino !== 'ignorar';
  const rotuloDestino: Record<SugestaoImportacao, string> = { workspace: nomeDestinoProjeto, biblioteca: 'biblioteca', ignorar: 'não importar' };
  const sugeridoParaMarcar = item.sugestao !== 'ignorar' && destinos.includes(item.sugestao) ? item.sugestao : 'workspace';
  const temDetalhes = item.caminhosFixos.length + item.criaBranchOuWorktree.length + item.pulados.length + item.achadosInjecao.length > 0;

  return (
    <li className="flex flex-col gap-2 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className="flex min-w-0 items-center gap-2 text-[13px] text-texto">
          <input
            type="checkbox"
            checked={marcado}
            onChange={() => aoMudar({ destino: marcado ? 'ignorar' : sugeridoParaMarcar })}
            className="size-3.5 shrink-0 accent-primaria"
          />
          <span className="truncate font-medium">{item.nome}</span>
          <span className="shrink-0 text-[12px] text-texto-2">{ROTULO_TIPO[item.tipo]}</span>
        </label>
        <label className="flex items-center gap-1 text-[12px] text-texto-2">
          →
          <select
            aria-label={`Destino de ${item.nome}`}
            value={destino}
            onChange={(e) => aoMudar({ destino: e.target.value as SugestaoImportacao })}
            className="h-7 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto"
          >
            {destinos.map((d) => (
              <option key={d} value={d}>
                {rotuloDestino[d]}
              </option>
            ))}
          </select>
        </label>
        {item.caminhosFixos.length > 0 && (
          <Marca>
            {item.caminhosFixos.length} {item.caminhosFixos.length === 1 ? 'caminho fixo' : 'caminhos fixos'}
          </Marca>
        )}
        {item.criaBranchOuWorktree.map((c) => (
          <Marca key={`${c.arquivo}:${c.linha}`}>
            cria branch ou worktree ({c.arquivo === 'SKILL.md' || item.arquivos.length === 1 ? '' : `${c.arquivo}, `}linha {c.linha})
          </Marca>
        ))}
        {item.achadosInjecao.length > 0 && <Marca cor="bg-status-falhou">{item.achadosInjecao.length} trecho(s) suspeito(s)</Marca>}
        {item.pulados.length > 0 && <Marca cor="bg-status-na-fila">{item.pulados.length} arquivo(s) fora</Marca>}
        {item.jaExiste && <Marca cor="bg-status-na-fila">já existe no destino: não é sobrescrito</Marca>}
      </div>
      {item.motivo && <p className="pl-5.5 text-[12px] text-texto-2">Sugestão da IA: {item.motivo}</p>}

      {item.achadosInjecao.length > 0 && marcado && (
        <div role="alert" className="ml-5.5 flex flex-col gap-1.5 rounded-lg border border-borda bg-superficie-2 px-2.5 py-2">
          <p className="flex items-start gap-1.5 text-[12px] text-texto">
            <ShieldAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-falhou" />
            O filtro achou trechos que parecem instruções escondidas para a IA. Leia os trechos em “ver” antes de importar.
          </p>
          <label className="flex items-center gap-2 text-[12px] text-texto">
            <input type="checkbox" checked={liOsAchados} onChange={(e) => aoMudar({ liOsAchados: e.target.checked })} className="size-3.5 accent-primaria" />
            Li e quero importar mesmo assim
          </label>
        </div>
      )}

      {temDetalhes && (
        <details className="ml-5.5 text-[12px]">
          <summary className="cursor-pointer text-texto-2 hover:text-texto">ver</summary>
          <div className="mt-2 flex flex-col gap-3 rounded-lg border border-borda p-2.5">
            <Linhas
              titulo="Caminhos fixos"
              linhas={item.caminhosFixos.map((c) => ({
                chave: `${c.arquivo}:${c.linha}`,
                texto: (
                  <>
                    <span className="text-texto-2">
                      {c.arquivo}:{c.linha}
                    </span>{' '}
                    <code className="font-mono text-[11px]">{c.trecho}</code>
                    {c.sugestao && (
                      <span className="block font-mono text-[11px] text-texto-2">
                        corrigido: <span className="text-texto">{c.sugestao}</span>
                      </span>
                    )}
                  </>
                ),
              }))}
            />
            <Linhas
              titulo="Cria branch ou worktree"
              linhas={item.criaBranchOuWorktree.map((c) => ({
                chave: `${c.arquivo}:${c.linha}`,
                texto: (
                  <>
                    <span className="text-texto-2">
                      {c.arquivo}:{c.linha}
                    </span>{' '}
                    <code className="font-mono text-[11px]">{c.trecho}</code>
                    <span className="block text-texto-2">No Bayeux, a tarefa já tem branch e worktree: este passo pode criar outro.</span>
                  </>
                ),
              }))}
            />
            <Linhas
              titulo="Trechos suspeitos (filtro de injeção)"
              linhas={item.achadosInjecao.map((a) => ({
                chave: `${a.arquivo}:${a.linha}:${a.regra}`,
                texto: (
                  <>
                    <span className="text-texto-2">
                      {a.arquivo}:{a.linha} · {a.regra}
                    </span>{' '}
                    <code className="font-mono text-[11px]">{a.trecho}</code>
                  </>
                ),
              }))}
            />
            <Linhas
              titulo="Arquivos que não entram"
              linhas={item.pulados.map((p) => ({
                chave: p.arquivo,
                texto: (
                  <>
                    <code className="font-mono text-[11px]">{p.arquivo}</code> <span className="text-texto-2">· {p.motivo}</span>
                  </>
                ),
              }))}
            />
          </div>
        </details>
      )}
    </li>
  );
}

/** Depois de importar: o que entrou, o que ficou de fora e a cópia global que continua em `~/.claude`. */
function Resultado({
  resultado,
  analise,
  tirado,
  ocupado,
  aoTirar,
  aoManter,
  mantidas,
}: {
  resultado: ResultadoImportacao;
  analise: AnaliseImportacao;
  tirado: ResultadoTirarGlobais | null;
  ocupado: boolean;
  aoTirar: (caminhos: string[]) => void;
  aoManter: (caminho: string) => void;
  mantidas: Set<string>;
}) {
  const nome = (id: string) => analise.itens.find((i) => i.id === id)?.nome ?? id;
  const ignorados = explicarIgnorados(resultado, analise);
  const jaTirados = new Set(tirado?.movidos.map((m) => m.de) ?? []);
  const globais = resultado.duplicatasGlobais.filter((c) => !jaTirados.has(c) && !mantidas.has(c));
  const g = resultado.geracao;
  return (
    <section aria-label="Resultado da importação" className="flex flex-col gap-3 rounded-lg border border-borda p-3">
      <h2 className="text-[13px] font-medium text-texto">
        {resultado.importados.length === 0
          ? 'Nada foi importado'
          : `${resultado.importados.length} ${resultado.importados.length === 1 ? 'item importado' : 'itens importados'}`}
      </h2>
      <Linhas
        titulo="Importados"
        linhas={resultado.importados.map((i) => ({
          chave: i.id,
          texto: (
            <>
              {nome(i.id)} <span className="text-texto-2">→ {i.destino}</span>{' '}
              <code className="font-mono text-[11px] break-all text-texto-2">{i.caminho}</code>
            </>
          ),
        }))}
      />
      <Linhas
        titulo="Ficaram de fora"
        linhas={ignorados.map((i) => ({
          chave: i.nome,
          texto: (
            <>
              {i.nome} <span className="text-texto-2">· {i.motivo}</span>
            </>
          ),
        }))}
      />
      <Linhas titulo="Avisos" linhas={resultado.avisos.map((a) => ({ chave: a, texto: a }))} />
      {g && (
        <p className="text-[12px] text-texto-2">
          Arquivos do Claude Code gerados de novo: {g.criados.length} criados, {g.atualizados.length} atualizados
          {g.pulados.length ? `, ${g.pulados.length} editados à mão mantidos` : ''}
          {g.erros.length ? `, ${g.erros.length} com erro (${g.erros.map((e) => e.caminho).join(', ')})` : ''}.
        </p>
      )}

      {globais.map((caminho) => (
        <div key={caminho} className="flex flex-wrap items-center gap-2 rounded-md bg-superficie-2 px-2.5 py-2 text-[12px] text-texto">
          <span className="min-w-0 flex-1">
            <code className="font-mono text-[11px] break-all">{caminho}</code> continua na pasta do Claude Code: o agente veria duas com o mesmo nome. Tirar a cópia
            global?
          </span>
          <Botao tamanho="pequeno" disabled={ocupado} onClick={() => aoTirar([caminho])}>
            Tirar
          </Botao>
          <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={() => aoManter(caminho)}>
            Manter
          </Botao>
        </div>
      ))}
      {tirado && (
        <div role="status" className="flex flex-col gap-1 rounded-md border border-borda px-2.5 py-2 text-[12px] text-texto">
          <p>
            Movido para a lixeira do Bayeux (não é a lixeira do sistema):{' '}
            <code className="font-mono text-[11px] break-all">{tirado.lixeira}</code>
          </p>
          <ul className="flex flex-col gap-0.5 text-texto-2">
            {tirado.movidos.map((m) => (
              <li key={m.de} className="break-all">
                {m.de} → {m.para}
                {m.link && <> (era um link: só o link saiu; o original continua em {m.link})</>}
              </li>
            ))}
          </ul>
          <p className="text-texto-2">Para devolver, mova a pasta de volta; o arquivo origem.json da lixeira diz de onde cada item saiu.</p>
        </div>
      )}
    </section>
  );
}

/**
 * Importar skills, agentes e regras de uma pasta (v0.12): a IA sugere o destino de cada item e o usuário
 * confirma item a item. Nada roda e nada é apagado na origem; a cópia global só sai com "Tirar".
 */
export function TelaImportacao({ projetoId }: { projetoId: string }) {
  const { cliente, projetos, ir } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  const [sugeridas, setSugeridas] = useState<OrigensImportacao['origens']>([]);
  const [origem, setOrigem] = useState('');
  const [analise, setAnalise] = useState<AnaliseImportacao | null>(null);
  const [escolhas, setEscolhas] = useState<Escolhas>({});
  const [corrigir, setCorrigir] = useState(false);
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [tirado, setTirado] = useState<ResultadoTirarGlobais | null>(null);
  const [mantidas, setMantidas] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState<'analisar' | 'importar' | 'tirar' | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!cliente) return;
    let vivo = true;
    cliente
      .origensImportacao()
      .then((o) => {
        if (!vivo) return;
        setSugeridas(o.origens);
        // Sugestão padrão: ~/.claude/skills.
        setOrigem((atual) => atual || o.origens[0]?.caminho || '');
      })
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [cliente]);

  async function escolherPasta() {
    const pasta = await obterPonte()?.escolherPasta('Pasta de onde importar (skills, agentes, .claude/)');
    if (pasta) setOrigem(pasta);
  }

  async function analisar() {
    if (!cliente || !origem.trim()) return;
    setOcupado('analisar');
    setErro(null);
    setResultado(null);
    setTirado(null);
    try {
      const a = await cliente.analisarImportacao({ projetoId, origens: [origem.trim()] });
      setAnalise(a);
      setEscolhas(escolhasIniciais(a));
      setCorrigir(false);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler a pasta.'));
    } finally {
      setOcupado(null);
    }
  }

  const resumo = analise ? resumoDaImportacao(analise, escolhas, corrigir) : null;

  async function importar() {
    if (!cliente || !resumo || resumo.itens.length === 0) return;
    setOcupado('importar');
    setErro(null);
    try {
      setResultado(await cliente.aplicarImportacao({ projetoId, itens: resumo.itens, confirmarAchados: resumo.confirmarAchados }));
      setTirado(null);
      setMantidas(new Set());
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível importar.'));
    } finally {
      setOcupado(null);
    }
  }

  async function tirar(caminhos: string[]) {
    if (!cliente) return;
    setOcupado('tirar');
    setErro(null);
    try {
      const r = await cliente.tirarGlobais(caminhos);
      // Várias tiradas seguidas: junta o que já foi para a lixeira (cada uma tem a sua pasta).
      setTirado((antes) => (antes ? { lixeira: r.lixeira, movidos: [...antes.movidos, ...r.movidos] } : r));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível tirar a cópia global.'));
    } finally {
      setOcupado(null);
    }
  }

  const nomeDestinoProjeto = projeto?.tipo === 'workspace' ? 'workspace' : 'projeto';
  const rotuloOrigem = sugeridas.find((s) => s.caminho === origem)?.rotulo ?? origem;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <Botao tamanho="icone" variante="fantasma" className="size-7" aria-label="Voltar às instruções" onClick={() => ir({ tipo: 'instrucoes' })}>
          <ChevronLeft strokeWidth={1.5} />
        </Botao>
        <h1 className="truncate text-sm font-semibold text-texto">Importar skills e regras{projeto ? ` · ${projeto.nome}` : ''}</h1>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-6 py-5">
          <p className="text-[13px] text-texto-2">
            Traga skills, agentes e regras de uma pasta (como ~/.claude/skills, uma pasta .claude/ ou um CLAUDE.md). O Bayeux só lê: nada roda e nada é apagado na
            origem. A IA sugere o destino de cada item e você confirma.
          </p>

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap gap-2">
              <Entrada
                value={origem}
                onChange={(e) => setOrigem(e.target.value)}
                placeholder="/caminho/da/pasta"
                aria-label="Pasta de onde importar"
                className="min-w-64 flex-1 font-mono text-[12px]"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void analisar();
                }}
              />
              <Botao tamanho="pequeno" onClick={() => void escolherPasta()} disabled={!obterPonte()}>
                <FolderOpen strokeWidth={1.5} /> Escolher pasta…
              </Botao>
              <Botao tamanho="pequeno" variante="primaria" onClick={() => void analisar()} disabled={!origem.trim() || ocupado !== null}>
                {ocupado === 'analisar' ? 'Analisando…' : 'Analisar'}
              </Botao>
            </div>
            {sugeridas.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-texto-2">
                Sugestões:
                {sugeridas.map((s) => (
                  <button
                    key={s.caminho}
                    type="button"
                    onClick={() => setOrigem(s.caminho)}
                    className="rounded-md border border-borda px-1.5 py-0.5 font-mono text-[11px] text-texto hover:bg-superficie-2"
                  >
                    {s.rotulo}
                    {s.existe ? '' : ' (não existe)'}
                  </button>
                ))}
              </div>
            )}
          </div>

          {erro && <Aviso>{erro}</Aviso>}

          {analise && (
            <>
              <h2 className="text-[13px] font-medium text-texto">
                Importar de <span className="font-mono text-[12px]">{rotuloOrigem}</span>
              </h2>
              {analise.avisos.length > 0 && (
                <ul className="flex flex-col gap-1" aria-label="Avisos da análise">
                  {analise.avisos.map((a) => (
                    <li key={a} className="flex items-start gap-1.5 text-[12px] text-texto">
                      <TriangleAlert size={13} strokeWidth={1.5} className="mt-px shrink-0 text-texto-2" />
                      {a}
                    </li>
                  ))}
                </ul>
              )}
              {analise.itens.length === 0 ? (
                <p className="text-[13px] text-texto-2">Nenhuma skill, agente ou regra nesta pasta.</p>
              ) : (
                <ul aria-label="Itens encontrados" className="divide-y divide-borda rounded-lg border border-borda">
                  {analise.itens.map((item) => {
                    const e = escolhas[item.id] ?? { destino: 'ignorar' as const, liOsAchados: false };
                    return (
                      <LinhaItem
                        key={item.id}
                        item={item}
                        destino={e.destino}
                        liOsAchados={e.liOsAchados}
                        nomeDestinoProjeto={nomeDestinoProjeto}
                        aoMudar={(parcial) => setEscolhas((atual) => ({ ...atual, [item.id]: { ...e, ...parcial } }))}
                      />
                    );
                  })}
                </ul>
              )}

              {resumo && resumo.comCaminhosFixos > 0 && (
                <label className="flex items-center gap-2 text-[13px] text-texto">
                  <input type="checkbox" checked={corrigir} onChange={(e) => setCorrigir(e.target.checked)} className="size-3.5 accent-primaria" />
                  Corrigir caminhos fixos
                  <span className="text-[12px] text-texto-2">(a versão corrigida de cada linha aparece em “ver”)</span>
                </label>
              )}
              {resumo && resumo.aConfirmar.length > 0 && (
                <p className="text-[12px] text-texto-2">
                  {resumo.aConfirmar.length === 1 ? 'Um item com trechos suspeitos espera' : `${resumo.aConfirmar.length} itens com trechos suspeitos esperam`} o “Li e
                  quero importar mesmo assim”.
                </p>
              )}
              <div>
                <Botao variante="primaria" tamanho="pequeno" onClick={() => void importar()} disabled={!resumo || resumo.itens.length === 0 || ocupado !== null}>
                  <Import strokeWidth={1.5} />
                  {ocupado === 'importar' ? 'Importando…' : (resumo?.rotulo ?? 'Importar')}
                </Botao>
              </div>
            </>
          )}

          {resultado && analise && (
            <Resultado
              resultado={resultado}
              analise={analise}
              tirado={tirado}
              ocupado={ocupado !== null}
              aoTirar={(c) => void tirar(c)}
              aoManter={(c) => setMantidas((m) => new Set(m).add(c))}
              mantidas={mantidas}
            />
          )}
        </div>
      </div>
    </div>
  );
}
