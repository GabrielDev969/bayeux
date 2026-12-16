'use client';

import { travaDoPasso, type ContextoProcesso, type PassoProcesso, type Processo, type ProcessoDoProjeto, type PropostaProcesso as Proposta } from '@bayeux/core';
import { ArrowDown, ArrowUp, Lock, LockOpen, Plus, Trash2, TriangleAlert, Undo2, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Carregando } from '@/componentes/Carregando';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { useQuadros } from '@/quadros/useQuadros';
import { cn } from '@/lib/utils';
import { ConflitosDasSkills } from './ConflitosDasSkills';
import { EditorPasso } from './EditorPasso';
import {
  ROTULO_ACAO,
  ROTULO_PROVA,
  ROTULO_QUEM,
  avisoSemTrava,
  contextoDaTela,
  diagnostico,
  incluirPasso,
  mudarPasso,
  moverPasso,
  tirarPasso,
} from './modelo';
import { PropostaProcesso } from './PropostaProcesso';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

function Etiqueta({ children }: { children: React.ReactNode }) {
  return <span className="rounded-md border border-borda bg-superficie-2 px-1.5 py-0.5 text-[11px] text-texto-2">{children}</span>;
}

function ResumoDoPasso({ processo, passo }: { processo: Processo; passo: PassoProcesso }) {
  const trava = travaDoPasso(processo, passo);
  const Cadeado = trava ? Lock : LockOpen;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className="text-[13px] font-medium text-texto">{passo.nome}</span>
      <Etiqueta>{ROTULO_QUEM[passo.quem]}</Etiqueta>
      {passo.acao && <Etiqueta>{ROTULO_ACAO[passo.acao]}</Etiqueta>}
      {passo.skill && <Etiqueta>skill {passo.skill}</Etiqueta>}
      {passo.agente && <Etiqueta>agente {passo.agente}</Etiqueta>}
      {passo.equipe && <Etiqueta>equipe {passo.equipe}</Etiqueta>}
      {passo.coluna && <Etiqueta>coluna {passo.coluna}</Etiqueta>}
      {passo.colunaAoTerminar && <Etiqueta>ao terminar: {passo.colunaAoTerminar}</Etiqueta>}
      {passo.provas.filter((p) => p !== 'nenhuma').map((p) => (
        <Etiqueta key={p}>prova: {ROTULO_PROVA[p].toLowerCase()}</Etiqueta>
      ))}
      {passo.gatilho && <Etiqueta>espera revisão no PR</Etiqueta>}
      <span className={cn('ml-auto inline-flex items-center gap-1 text-[12px]', trava ? 'text-texto-2' : 'text-texto')}>
        <Cadeado size={13} strokeWidth={1.5} aria-hidden />
        {trava ? 'Trava ligada' : 'Trava desligada'}
      </span>
    </span>
  );
}

interface PropsVisao {
  dados: ProcessoDoProjeto;
  contexto: ContextoProcesso;
  ocupado?: boolean;
  erro?: string | null;
  proposta?: Proposta | null;
  aoSalvar?: (p: Processo) => void;
  aoDesfazer?: () => void;
  aoPropor?: (pedido: string) => void;
  aoAplicarProposta?: () => void;
  aoDescartarProposta?: () => void;
}

/** O processo de entrega do projeto: passos, editor, proposta do Bay, avisos e conflitos. Os dados e as gravações vêm de fora. */
export function VisaoProcesso({ dados, contexto, ocupado = false, erro = null, proposta = null, aoSalvar, aoDesfazer, aoPropor, aoAplicarProposta, aoDescartarProposta }: PropsVisao) {
  // `null`: só leitura (o processo padrão, até "Personalizar"). Remonta quando o arquivo muda (a tela troca a `key`).
  const [rascunho, setRascunho] = useState<Processo | null>(dados.padrao ? null : dados.processo);
  const [aberto, setAberto] = useState<string | null>(null);
  const [pedindo, setPedindo] = useState(false);
  const [pedido, setPedido] = useState('');
  const processo = rascunho ?? dados.processo;
  const editando = rascunho !== null;
  const diag = useMemo(() => (rascunho ? diagnostico(rascunho, contexto) : { erros: [], avisos: dados.avisos }), [rascunho, contexto, dados.avisos]);
  const mudou = rascunho !== null && JSON.stringify(rascunho) !== JSON.stringify(dados.processo);
  const aberta = processo.passos.find((p) => p.id === aberto) ?? null;

  const editarPasso = (id: string, mudanca: Partial<PassoProcesso>) => {
    if (!rascunho) return;
    setRascunho(mudarPasso(rascunho, id, mudanca));
    if (mudanca.id && mudanca.id !== id && aberto === id) setAberto(mudanca.id);
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[12px] text-texto-2">
        {dados.padrao
          ? 'Este projeto não tem processo.yaml: vale o processo padrão do Bayeux (equipe, aprovação e publicação), só para leitura.'
          : 'Os passos que cada tarefa percorre até o PR, em .bayeux/processo.yaml. Tarefas que já começaram seguem a cópia de quando começaram.'}
      </p>

      {erro && <Aviso>{erro}</Aviso>}

      {editando && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-[12px] text-texto-2">
            Nome do processo
            <Entrada aria-label="Nome do processo" value={processo.nome} onChange={(e) => setRascunho({ ...processo, nome: e.target.value })} className="h-8 w-60 text-[13px]" />
          </label>
          <label className="flex items-center gap-1.5 pb-1.5 text-[13px] text-texto">
            <input type="checkbox" className="size-3.5 accent-primaria" checked={processo.trava} onChange={(e) => setRascunho({ ...processo, trava: e.target.checked })} />
            Trava de aprovação (nada chega ao GitHub sem o seu sim)
          </label>
          <label className="flex items-center gap-1.5 pb-1.5 text-[13px] text-texto">
            <input type="checkbox" className="size-3.5 accent-primaria" checked={processo.pedidoAceito} onChange={(e) => setRascunho({ ...processo, pedidoAceito: e.target.checked })} />
            Só começa com o pedido aceito
          </label>
        </div>
      )}

      <ol className="flex flex-col gap-1.5" aria-label="Passos do processo">
        {processo.passos.map((passo, i) => {
          const sem = avisoSemTrava(processo, passo);
          const selecionado = aberto === passo.id;
          return (
            <li key={passo.id} data-passo={passo.id} className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie px-3 py-2">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 w-5 shrink-0 text-right font-mono text-[12px] text-texto-2">{i + 1}</span>
                {editando ? (
                  <button type="button" aria-expanded={selecionado} aria-label={`Editar o passo ${passo.nome}`} onClick={() => setAberto(selecionado ? null : passo.id)} className="min-w-0 flex-1 text-left">
                    <ResumoDoPasso processo={processo} passo={passo} />
                  </button>
                ) : (
                  <div className="min-w-0 flex-1">
                    <ResumoDoPasso processo={processo} passo={passo} />
                  </div>
                )}
                {editando && (
                  <span className="flex shrink-0 gap-0.5">
                    <Botao tamanho="icone" variante="fantasma" aria-label={`Subir o passo ${passo.nome}`} disabled={i === 0} onClick={() => setRascunho(moverPasso(processo, passo.id, -1))}>
                      <ArrowUp strokeWidth={1.5} />
                    </Botao>
                    <Botao tamanho="icone" variante="fantasma" aria-label={`Descer o passo ${passo.nome}`} disabled={i === processo.passos.length - 1} onClick={() => setRascunho(moverPasso(processo, passo.id, 1))}>
                      <ArrowDown strokeWidth={1.5} />
                    </Botao>
                    <Botao tamanho="icone" variante="fantasma" aria-label={`Tirar o passo ${passo.nome}`} onClick={() => setRascunho(tirarPasso(processo, passo.id))}>
                      <Trash2 strokeWidth={1.5} />
                    </Botao>
                  </span>
                )}
              </div>
              {sem && (
                <div role="alert" className="flex items-center gap-2 rounded-md border border-status-falhou bg-status-falhou/10 px-2.5 py-1.5 text-[13px] text-texto">
                  <TriangleAlert size={15} strokeWidth={1.5} className="shrink-0 text-status-falhou" aria-hidden />
                  {sem}
                </div>
              )}
              {editando && selecionado && aberta && <EditorPasso processo={processo} passo={aberta} contexto={contexto} aoMudar={(m) => editarPasso(passo.id, m)} />}
            </li>
          );
        })}
      </ol>

      {editando && diag.erros.map((e) => (
        <Aviso key={e}>{e}</Aviso>
      ))}
      {diag.avisos.map((a) => (
        <p key={a} className="flex items-start gap-1.5 text-[12px] text-texto">
          <TriangleAlert size={14} strokeWidth={1.5} className="mt-px shrink-0 text-status-aguardando" aria-hidden />
          {a}
        </p>
      ))}

      <ConflitosDasSkills conflitos={dados.conflitos} />

      {proposta && aoAplicarProposta && aoDescartarProposta && (
        <PropostaProcesso atual={dados.processo} proposta={proposta} ocupado={ocupado} aoAplicar={aoAplicarProposta} aoDescartar={aoDescartarProposta} />
      )}

      <div className="flex flex-wrap items-center gap-2">
        {!editando && (
          <Botao tamanho="pequeno" variante="primaria" onClick={() => setRascunho(dados.processo)}>
            Personalizar
          </Botao>
        )}
        {editando && (
          <>
            <Botao
              tamanho="pequeno"
              onClick={() => {
                const r = incluirPasso(processo);
                setRascunho(r.processo);
                setAberto(r.id);
              }}
            >
              <Plus strokeWidth={1.5} />
              Passo
            </Botao>
            <Botao tamanho="pequeno" variante="primaria" disabled={ocupado || !mudou || diag.erros.length > 0} onClick={() => rascunho && aoSalvar?.(rascunho)}>
              Salvar processo
            </Botao>
          </>
        )}
        <Botao tamanho="pequeno" disabled={ocupado} onClick={() => setPedindo((v) => !v)}>
          <Wand2 strokeWidth={1.5} />
          Montar com o Bay
        </Botao>
        {!dados.padrao && (
          <Botao tamanho="pequeno" variante="fantasma" disabled={ocupado} onClick={aoDesfazer}>
            <Undo2 strokeWidth={1.5} />
            Desfazer
          </Botao>
        )}
      </div>

      {pedindo && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            aoPropor?.(pedido.trim());
          }}
        >
          <AreaTexto aria-label="O que o processo precisa fazer" rows={2} placeholder="O que o processo precisa fazer (opcional): ex. pegar a issue, codar, testar no navegador e abrir o PR em rascunho" value={pedido} onChange={(e) => setPedido(e.target.value)} className="text-[13px]" />
          <div>
            <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={ocupado}>
              Propor processo
            </Botao>
          </div>
        </form>
      )}
    </div>
  );
}

/** Seção "Processo de entrega" do projeto e do workspace, ao lado de "Equipe e verificação". */
export function TelaProcesso({ projetoId, rolar }: { projetoId: string; rolar?: boolean }) {
  const { cliente } = useApp();
  const { quadros } = useQuadros(projetoId);
  const [dados, setDados] = useState<ProcessoDoProjeto | null>(null);
  const [lista, setLista] = useState<{ skills: string[]; agentes: string[]; equipes: string[] }>({ skills: [], agentes: [], equipes: [] });
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [proposta, setProposta] = useState<Proposta | null>(null);
  const raiz = useRef<HTMLElement>(null);
  const jaRolou = useRef(false);
  useEffect(() => {
    if (!rolar) jaRolou.current = false;
    else if (dados && !jaRolou.current) {
      jaRolou.current = true;
      raiz.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [rolar, dados]);

  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente
      .processoDoProjeto(projetoId)
      .then((d) => ativo && setDados(d))
      .catch((e: unknown) => ativo && setErro(mensagem(e, 'Não foi possível carregar o processo.')));
    Promise.all([cliente.agentesDaEquipe(projetoId), cliente.equipeDoProjeto(projetoId)])
      .then(
        ([a, e]) =>
          ativo &&
          setLista({
            skills: a.skills.map((s) => s.id),
            agentes: a.agentes.map((x) => x.id),
            equipes: e.equipes.map((x) => x.id),
          }),
      )
      .catch(() => undefined);
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId]);

  const colunas = useMemo(() => {
    const quadro = (quadros ?? []).find((q) => q.tipo === 'github');
    return quadro ? quadro.colunas.map((c) => c.nome) : null;
  }, [quadros]);
  const contexto = useMemo(() => contextoDaTela({ ...lista, colunas }), [lista, colunas]);

  async function agir(fazer: () => Promise<ProcessoDoProjeto>, padrao: string) {
    setErro(null);
    setOcupado(true);
    try {
      setDados(await fazer());
      setProposta(null);
    } catch (e) {
      setErro(mensagem(e, padrao));
    } finally {
      setOcupado(false);
    }
  }

  async function propor(pedido: string) {
    if (!cliente) return;
    setErro(null);
    setOcupado(true);
    try {
      setProposta(await cliente.proporProcesso(projetoId, pedido || undefined));
    } catch (e) {
      setErro(mensagem(e, 'O Bay não conseguiu propor um processo.'));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section ref={raiz} className="flex flex-col gap-2" aria-label="Processo de entrega">
      <h2 className="text-[13px] font-medium text-texto">Processo de entrega</h2>
      {!dados ? (
        erro ? (
          <Aviso>{erro}</Aviso>
        ) : (
          <Carregando tamanho="bloco" />
        )
      ) : (
        <VisaoProcesso
          key={JSON.stringify([dados.padrao, dados.processo])}
          dados={dados}
          contexto={contexto}
          ocupado={ocupado}
          erro={erro}
          proposta={proposta}
          aoSalvar={(p) => cliente && void agir(() => cliente.gravarProcesso(projetoId, p), 'Não foi possível salvar o processo.')}
          aoDesfazer={() => cliente && void agir(() => cliente.desfazerProcesso(projetoId), 'Não foi possível desfazer.')}
          aoPropor={(pedido) => void propor(pedido)}
          aoAplicarProposta={() => proposta && cliente && void agir(() => cliente.gravarProcesso(projetoId, proposta.processo), 'Não foi possível aplicar a proposta.')}
          aoDescartarProposta={() => setProposta(null)}
        />
      )}
    </section>
  );
}
