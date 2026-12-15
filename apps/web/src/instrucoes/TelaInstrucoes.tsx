'use client';

import type { ArquivoInstrucao, Comparacao, ConteudoArquivo, Evento, ListaInstrucoes, PreviaAssumir, PreviaSemArquivos, RelatorioGeracao } from '@bayeux/core';
import { BookText, Import, Plus, RefreshCw, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { PontoStatus } from '@/componentes/PontoStatus';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { BibliotecaNoProjeto } from '@/biblioteca/BibliotecaNoProjeto';
import { DocsNoProjeto } from '@/biblioteca/docs/DocsNoProjeto';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { DialogoNovoItem, type TipoItem } from './DialogoNovoItem';
import { Editor } from './Editor';
import { FormularioProjeto } from './FormularioProjeto';
import {
  ROTULO_ESTADO,
  ROTULO_GRUPO,
  agruparArquivos,
  linguagemDe,
  modeloNovaRegra,
  modeloNovaSkill,
  modeloNovoAgente,
  nomeNaLista,
  resumirRelatorio,
  statusDoArquivo,
} from './modelos';
import { Carregando } from '@/componentes/Carregando';


const NOVO_DO_GRUPO = {
  agentes: { tipo: 'agente', rotulo: 'Novo agente' },
  skills: { tipo: 'skill', rotulo: 'Nova skill' },
  regras: { tipo: 'regra', rotulo: 'Nova regra' },
} as const;

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

export function TelaInstrucoes({ projetoId }: { projetoId: string }) {
  const { cliente, projetos, ouvirEventos, ir } = useApp();
  const projeto = projetos.find((p) => p.id === projetoId);
  /** Pasta de dados do Bayeux no projeto (vem da API; `.bayeux` num projeto comum). */
  const [pastaDados, setPastaDados] = useState('.bayeux');
  const PROJETO_MD = `${pastaDados}/projeto.md`;
  useEffect(() => {
    if (!cliente) return;
    let vivo = true;
    cliente.obterProjeto(projetoId).then((d) => vivo && setPastaDados(d.pastaDados), () => undefined);
    return () => {
      vivo = false;
    };
  }, [cliente, projetoId]);
  const [lista, setLista] = useState<ListaInstrucoes | null>(null);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [arquivo, setArquivo] = useState<ConteudoArquivo | null>(null);
  const [versao, setVersao] = useState(0);
  const [comparacao, setComparacao] = useState<Comparacao | null>(null);
  const [rascunhos, setRascunhos] = useState<Record<string, string>>({});
  const [relatorio, setRelatorio] = useState<RelatorioGeracao | null>(null);
  const [previaAssumir, setPreviaAssumir] = useState<PreviaAssumir | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [novoItem, setNovoItem] = useState<TipoItem | null>(null);
  /** Prévia aberta de "não gerar arquivos" (o que sai e o que fica). */
  const [previaSem, setPreviaSem] = useState<PreviaSemArquivos | null>(null);
  const rascunhosRef = useRef(rascunhos);
  rascunhosRef.current = rascunhos;
  const arquivoRef = useRef(arquivo);
  arquivoRef.current = arquivo;

  const carregarLista = useCallback(async () => {
    if (!cliente) return;
    try {
      setLista(await cliente.listarInstrucoes(projetoId));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível listar as instruções.'));
    }
  }, [cliente, projetoId]);

  const carregarArquivo = useCallback(
    async (caminho: string) => {
      if (!cliente || caminho === PROJETO_MD) return;
      try {
        const lido = await cliente.lerArquivoInstrucao(projetoId, caminho);
        const anterior = arquivoRef.current;
        setArquivo(lido);
        // Só recria o editor quando o conteúdo mudou (não perde o cursor ao voltar para a janela).
        if (anterior?.caminho !== lido.caminho || anterior.conteudo !== lido.conteudo || anterior.estado !== lido.estado) setVersao((v) => v + 1);
        setComparacao(
          lido.papel === 'gerado' && lido.estado === 'editado-a-mao' ? await cliente.compararInstrucao(projetoId, caminho) : null,
        );
      } catch (e) {
        setArquivo(null);
        setErro(mensagem(e, 'Não foi possível abrir o arquivo.'));
      }
    },
    [cliente, projetoId],
  );

  useEffect(() => {
    void carregarLista();
  }, [carregarLista]);

  // Mudanças feitas pelo Bayeux (eventos) ou fora dele (ao voltar para a janela).
  useEffect(() => {
    const recarregar = () => {
      void carregarLista();
      if (selecionado && rascunhosRef.current[selecionado] === undefined) void carregarArquivo(selecionado);
    };
    const parar = ouvirEventos((evento: Evento) => {
      if (evento.tipo === 'instrucoes.atualizadas' && evento.projetoId === projetoId) recarregar();
    });
    window.addEventListener('focus', recarregar);
    return () => {
      parar();
      window.removeEventListener('focus', recarregar);
    };
  }, [ouvirEventos, projetoId, carregarLista, carregarArquivo, selecionado]);

  // Primeiro arquivo selecionado: AGENTS.md.
  useEffect(() => {
    if (!selecionado && lista?.gerado && lista.arquivos.some((a) => a.caminho === 'AGENTS.md')) setSelecionado('AGENTS.md');
  }, [lista, selecionado]);

  useEffect(() => {
    setComparacao(null);
    if (selecionado) void carregarArquivo(selecionado);
    else setArquivo(null);
  }, [selecionado, carregarArquivo]);

  async function executar<T>(acao: () => Promise<T>, erroPadrao: string): Promise<T | undefined> {
    setOcupado(true);
    setErro(null);
    try {
      return await acao();
    } catch (e) {
      setErro(mensagem(e, erroPadrao));
      return undefined;
    } finally {
      setOcupado(false);
    }
  }

  async function gerar(sobrescrever?: string[]) {
    if (!cliente) return;
    const r = await executar(() => cliente.gerarInstrucoes(projetoId, sobrescrever), 'Não foi possível gerar as instruções.');
    if (!r) return;
    setRelatorio(r);
    await carregarLista();
    if (selecionado) await carregarArquivo(selecionado);
  }

  async function mudarGeracao(ligado: boolean) {
    if (!cliente) return;
    if (!ligado) {
      const previa = await executar(() => cliente.previaSemArquivos(projetoId), 'Não foi possível montar a prévia.');
      if (previa) setPreviaSem(previa);
      return;
    }
    await aplicarGeracao(true);
  }

  async function aplicarGeracao(ligado: boolean) {
    if (!cliente) return;
    setPreviaSem(null);
    const r = await executar(() => cliente.mudarGerarArquivos(projetoId, ligado), 'Não foi possível mudar a opção.');
    if (!r) return;
    setRelatorio(r);
    await carregarLista();
  }

  async function salvar() {
    if (!cliente || !arquivo || arquivo.papel !== 'fonte') return;
    const conteudo = rascunhos[arquivo.caminho];
    if (conteudo === undefined) return;
    const r = await executar(() => cliente.salvarArquivoInstrucao(projetoId, arquivo.caminho, conteudo), 'Não foi possível salvar.');
    if (!r) return;
    setRascunhos(({ [arquivo.caminho]: _, ...resto }) => resto);
    setArquivo(r.arquivo);
    if (r.relatorio) setRelatorio(r.relatorio);
    await carregarLista();
  }

  async function trazerParaFonte(caminho: string) {
    if (!cliente) return;
    const r = await executar(() => cliente.trazerParaFonte(projetoId, caminho), 'Não foi possível trazer para a fonte.');
    if (!r) return;
    setRelatorio(r);
    await carregarLista();
    await carregarArquivo(caminho);
  }

  async function pedirAssumir(caminho: string) {
    if (!cliente) return;
    const p = await executar(() => cliente.previaAssumir(projetoId, caminho), 'Não foi possível montar a prévia.');
    if (p) setPreviaAssumir(p);
  }

  async function assumir(caminho: string) {
    if (!cliente) return;
    setPreviaAssumir(null);
    const r = await executar(() => cliente.assumirArquivo(projetoId, caminho), 'Não foi possível assumir o arquivo.');
    if (!r) return;
    setRelatorio(r);
    await carregarLista();
    await carregarArquivo(caminho);
  }

  async function criarItem(tipo: TipoItem, nome: string) {
    if (!cliente) return;
    const caminho =
      tipo === 'agente' ? `${pastaDados}/agentes/${nome}.md` : tipo === 'regra' ? `${pastaDados}/regras/${nome}.md` : `${pastaDados}/skills/${nome}/SKILL.md`;
    const conteudo = tipo === 'agente' ? modeloNovoAgente() : tipo === 'regra' ? modeloNovaRegra() : modeloNovaSkill(nome);
    const r = await cliente.salvarArquivoInstrucao(projetoId, caminho, conteudo);
    if (r.relatorio) setRelatorio(r.relatorio);
    await carregarLista();
    setSelecionado(caminho);
  }

  const titulo = `Instruções para IA${projeto ? ` · ${projeto.nome}` : ''}`;
  const pendentes = lista?.arquivos.filter((a) => a.estado === 'editado-a-mao' || a.estado === 'fonte-mudou' || a.erro).length ?? 0;
  const existentes = (tipo: 'agentes' | 'skills' | 'regras') => lista?.arquivos.filter((a) => a.grupo === tipo).map((a) => nomeNaLista(a, pastaDados)) ?? [];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <h1 className="mr-2 truncate text-sm font-semibold text-texto">{titulo}</h1>
        <div className="flex-1" />
        {lista?.gerado && (
          <span className="text-[12px] text-texto-2" aria-live="polite">
            {pendentes === 0 ? 'Tudo em dia' : `${pendentes} arquivo${pendentes > 1 ? 's' : ''} pedindo atenção`}
          </span>
        )}
        {lista?.gerado && (
          <Segmentado<'sim' | 'nao'>
            rotulo="Arquivos do Claude Code no projeto"
            valor={lista.gerarArquivos ? 'sim' : 'nao'}
            aoMudar={(v) => void mudarGeracao(v === 'sim')}
            opcoes={[
              { valor: 'sim', rotulo: 'Gerar .claude/' },
              { valor: 'nao', rotulo: 'Só AGENTS.md' },
            ]}
          />
        )}
        {lista?.gerado && (
          <Botao tamanho="pequeno" onClick={() => void gerar()} disabled={ocupado || !cliente}>
            <RefreshCw strokeWidth={1.5} className={cn(ocupado && 'animate-spin')} />
            Regenerar
          </Botao>
        )}
        <Botao tamanho="pequeno" onClick={() => ir({ tipo: 'importacao' })}>
          <Import strokeWidth={1.5} />
          Importar skills e regras
        </Botao>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}

      {lista && <BibliotecaNoProjeto projetoId={projetoId} gerado={lista.gerado} pastaDados={pastaDados} />}
      {lista && <DocsNoProjeto projetoId={projetoId} />}

      {lista && !lista.gerarArquivos && (
        <p className="mx-4 mt-3 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto-2">
          Sem arquivos do Claude Code no projeto: as conversas do app recebem os agentes e as skills na hora. O Claude Code do terminal só vê o
          AGENTS.md (pelo CLAUDE.md).
        </p>
      )}

      <Dialogo open={!!previaSem} onOpenChange={(v) => !v && setPreviaSem(null)}>
        <ConteudoDialogo
          titulo="Parar de gerar arquivos do Claude Code?"
          descricao={`No projeto ficam só o AGENTS.md e o CLAUDE.md que o importa. Agentes e skills continuam em ${pastaDados}/ e vão às conversas do app na hora.`}
          className="w-[min(560px,calc(100vw-2rem))]"
        >
          {previaSem && (
            <div className="flex flex-col gap-3 text-[13px]">
              <div>
                <p className="font-medium text-texto">Saem do projeto ({previaSem.remover.length})</p>
                <ul className="mt-1 max-h-48 overflow-auto font-mono text-xs text-texto-2" aria-label="Arquivos que saem">
                  {previaSem.remover.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
              {previaSem.manter.length > 0 && (
                <div>
                  <p className="font-medium text-texto">Ficam, porque foram editados à mão ({previaSem.manter.length})</p>
                  <ul className="mt-1 font-mono text-xs text-texto-2">
                    {previaSem.manter.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex justify-end gap-2">
                <FecharDialogo asChild>
                  <Botao variante="fantasma">Cancelar</Botao>
                </FecharDialogo>
                <Botao variante="primaria" disabled={ocupado} onClick={() => void aplicarGeracao(false)}>
                  Parar de gerar
                </Botao>
              </div>
            </div>
          )}
        </ConteudoDialogo>
      </Dialogo>

      <Dialogo open={!!previaAssumir} onOpenChange={(v) => !v && setPreviaAssumir(null)}>
        <ConteudoDialogo
          titulo="Deixar o Bayeux cuidar deste arquivo?"
          descricao={`O conteúdo vai para a fonte em ${pastaDados}/ e o Bayeux passa a gerar o arquivo. À esquerda do diff, o que está no disco; à direita, o que o Bayeux vai gerar.`}
          className="w-[min(860px,calc(100vw-2rem))]"
        >
          {previaAssumir && (
            <div className="flex flex-col gap-3 text-[13px]">
              <p className="font-mono text-xs text-texto-2">
                {previaAssumir.caminho}
                {previaAssumir.caminhoGerado !== previaAssumir.caminho && ` → ${previaAssumir.caminhoGerado} (o original sai)`}
              </p>
              <div className="h-80 overflow-hidden rounded-lg border border-borda">
                <Editor
                  valor={previaAssumir.gerado}
                  original={previaAssumir.atual}
                  linguagem={linguagemDe(previaAssumir.caminhoGerado)}
                  rotulo={`Diferença de ${previaAssumir.caminho}`}
                  somenteLeitura
                />
              </div>
              <div className="flex justify-end gap-2">
                <FecharDialogo asChild>
                  <Botao tamanho="pequeno">Cancelar</Botao>
                </FecharDialogo>
                <Botao variante="primaria" tamanho="pequeno" onClick={() => void assumir(previaAssumir.caminho)} disabled={ocupado}>
                  Deixar o Bayeux cuidar
                </Botao>
              </div>
            </div>
          )}
        </ConteudoDialogo>
      </Dialogo>

      {relatorio && (
        <div role="status" aria-label="Resultado da geração" className="mx-4 mt-3 flex items-start gap-3 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
          <div className="min-w-0 flex-1">
            <p>{resumirRelatorio(relatorio)}</p>
            {relatorio.importados.length > 0 && (
              <ul className="mt-1 text-texto-2">
                {relatorio.importados.map((i) => (
                  <li key={i.de} className="truncate font-mono text-xs">
                    {i.de} → {i.para}
                  </li>
                ))}
              </ul>
            )}
            {relatorio.preservados.length > 0 && (
              <div className="mt-1 text-texto-2">
                <p className="text-xs">Mantidos como você deixou:</p>
                <ul aria-label="Mantidos como você deixou">
                  {relatorio.preservados.map((c) => (
                    <li key={c} className="truncate font-mono text-xs">
                      {c}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {relatorio.erros.length > 0 && (
              <ul className="mt-1">
                {relatorio.erros.map((e) => (
                  <li key={e.caminho} className="text-xs">
                    <span className="font-mono">{e.caminho}</span>: {e.mensagem}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Botao variante="fantasma" tamanho="icone" aria-label="Fechar resultado" onClick={() => setRelatorio(null)}>
            <X strokeWidth={1.5} />
          </Botao>
        </div>
      )}

      {!lista ? (
        <Carregando />
      ) : !lista.gerado ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
          <BookText size={28} strokeWidth={1.5} className="text-texto-2" />
          <p className="max-w-md text-texto-2">
            Gere o AGENTS.md, o CLAUDE.md, os agentes e as skills para o Claude Code usar este projeto, inclusive no terminal.
            Arquivos que já existirem são trazidos para a fonte, sem perder nada.
          </p>
          <Botao variante="primaria" onClick={() => void gerar()} disabled={ocupado || !cliente}>
            {ocupado ? 'Gerando…' : 'Gerar instruções'}
          </Botao>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="Arquivos de instruções" className="w-64 shrink-0 overflow-auto border-r border-borda px-2 py-3">
            {agruparArquivos(lista.arquivos).map(([grupo, arquivos]) => (
              <div key={grupo} className="mb-3">
                <div className="flex items-center justify-between px-2 pb-1">
                  <h2 className="text-[11px] font-medium tracking-wide text-texto-2 uppercase">{ROTULO_GRUPO[grupo]}</h2>
                  {(grupo === 'agentes' || grupo === 'skills' || grupo === 'regras') && (
                    <Botao
                      variante="fantasma"
                      tamanho="icone"
                      className="size-6"
                      aria-label={NOVO_DO_GRUPO[grupo].rotulo}
                      title={NOVO_DO_GRUPO[grupo].rotulo}
                      onClick={() => setNovoItem(NOVO_DO_GRUPO[grupo].tipo)}
                    >
                      <Plus strokeWidth={1.5} />
                    </Botao>
                  )}
                </div>
                <ul>
                  {arquivos.map((a) => (
                    <ItemLista
                      key={a.caminho}
                      arquivo={a}
                      pastaDados={pastaDados}
                      ativo={a.caminho === selecionado}
                      sujo={rascunhos[a.caminho] !== undefined}
                      aoEscolher={() => setSelecionado(a.caminho)}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </nav>

          <section className="flex min-w-0 flex-1 flex-col" aria-label="Arquivo aberto">
            {selecionado === PROJETO_MD ? (
              <FormularioProjeto key={projetoId} projetoId={projetoId} pastaDados={pastaDados} />
            ) : arquivo && arquivo.caminho === selecionado ? (
              <PainelArquivo
                key={`${arquivo.caminho}:${versao}`}
                arquivo={arquivo}
                pastaDados={pastaDados}
                comparacao={comparacao}
                rascunho={rascunhos[arquivo.caminho]}
                ocupado={ocupado}
                aoMudar={(v) => setRascunhos((r) => ({ ...r, [arquivo.caminho]: v }))}
                aoSalvar={() => void salvar()}
                aoTrazer={() => void trazerParaFonte(arquivo.caminho)}
                aoDescartar={() => void gerar([arquivo.caminho])}
                aoAssumir={() => void pedirAssumir(arquivo.caminho)}
                aoGerar={() => void gerar()}
              />
            ) : (
              <p className="px-6 py-6 text-texto-2">Escolha um arquivo na lista.</p>
            )}
          </section>
        </div>
      )}

      <DialogoNovoItem
        tipo={novoItem}
        existentes={existentes(novoItem === 'skill' ? 'skills' : novoItem === 'regra' ? 'regras' : 'agentes')}
        pastaDados={pastaDados}
        aoFechar={() => setNovoItem(null)}
        aoCriar={criarItem}
      />
    </div>
  );
}

function ItemLista({ arquivo, ativo, sujo, pastaDados, aoEscolher }: { arquivo: ArquivoInstrucao; ativo: boolean; sujo: boolean; pastaDados: string; aoEscolher: () => void }) {
  const status = statusDoArquivo(arquivo);
  return (
    <li>
      <button
        type="button"
        onClick={aoEscolher}
        aria-current={ativo ? 'true' : undefined}
        title={arquivo.caminho}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[13px] transicao transition-colors',
          ativo ? 'bg-azul-claro text-item-ativo-texto' : 'text-texto hover:bg-superficie-2',
          arquivo.grupo === 'gerados' && 'font-mono text-xs',
        )}
      >
        <span className="min-w-0 flex-1 truncate">{nomeNaLista(arquivo, pastaDados)}</span>
        {sujo && <span className="text-texto-2" aria-label="Não salvo" title="Não salvo">•</span>}
        {status && <PontoStatus status={status} className="ml-auto" />}
        {status && <span className="sr-only">{arquivo.erro ? `Erro: ${arquivo.erro}` : ROTULO_ESTADO[arquivo.estado]}</span>}
      </button>
    </li>
  );
}

interface PropsPainel {
  arquivo: ConteudoArquivo;
  pastaDados: string;
  comparacao: Comparacao | null;
  rascunho: string | undefined;
  ocupado: boolean;
  aoMudar: (v: string) => void;
  aoSalvar: () => void;
  aoTrazer: () => void;
  aoDescartar: () => void;
  aoGerar: () => void;
  aoAssumir: () => void;
}

function PainelArquivo({ arquivo, pastaDados, comparacao, rascunho, ocupado, aoMudar, aoSalvar, aoTrazer, aoDescartar, aoGerar, aoAssumir }: PropsPainel) {
  const fonte = arquivo.papel === 'fonte';
  const editadoAMao = arquivo.papel === 'gerado' && arquivo.estado === 'editado-a-mao';
  const deFora = arquivo.papel === 'gerado' && (arquivo.estado === 'de-fora' || arquivo.emTrecho === true);
  const mostrarDiff = editadoAMao && comparacao !== null && comparacao.esperado !== null && comparacao.atual !== null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <span className="truncate font-mono text-xs text-texto" title={arquivo.caminho}>
          {arquivo.caminho}
        </span>
        <span className="rounded-md border border-borda bg-superficie-2 px-1.5 py-px text-[11px] text-texto-2">{fonte ? 'Fonte' : 'Gerado'}</span>
        {arquivo.estado !== 'ok' && <span className="text-[12px] text-texto-2">{ROTULO_ESTADO[arquivo.estado]}</span>}
        <div className="flex-1" />
        {fonte && (
          <Botao variante="primaria" tamanho="pequeno" onClick={aoSalvar} disabled={rascunho === undefined || ocupado}>
            Salvar
          </Botao>
        )}
      </div>

      {arquivo.erro && (
        <div className="px-4 pt-3">
          <Aviso>Esta fonte tem um erro e ficou de fora da geração: {arquivo.erro}</Aviso>
        </div>
      )}

      {!fonte && !editadoAMao && !deFora && (
        <p className="px-4 pt-3 text-[13px] text-texto-2">
          Gerado pelo Bayeux a partir da fonte. Para mudar, edite a fonte; edições feitas aqui fora são detectadas.
          {arquivo.estado === 'fonte-mudou' && (
            <Botao tamanho="pequeno" className="ml-2" onClick={aoGerar} disabled={ocupado}>
              Gerar de novo
            </Botao>
          )}
        </p>
      )}

      {deFora && (
        <section aria-label="Arquivo seu" className="mx-4 mt-3 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
          <p>
            {arquivo.emTrecho
              ? 'Este arquivo já existia antes do Bayeux: o texto é seu e o Bayeux só mantém o trecho entre os marcadores no fim. '
              : 'Este arquivo já existia antes do Bayeux e fica exatamente como está: o Bayeux não o reescreve nem o apaga. '}
            O Claude Code continua lendo-o do projeto. Se quiser que o Bayeux o mantenha, ele copia o conteúdo para a fonte em {pastaDados}/ e
            passa a gerá-lo; você vê a diferença antes de confirmar.
          </p>
          <div className="flex gap-2">
            <Botao variante="primaria" tamanho="pequeno" onClick={aoAssumir} disabled={ocupado}>
              Deixar o Bayeux cuidar deste arquivo
            </Botao>
          </div>
        </section>
      )}

      {editadoAMao && (
        <section aria-label="Edição feita à mão" className="mx-4 mt-3 flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto">
          <p>
            Este arquivo gerado foi editado fora do Bayeux e não será sobrescrito. A comparação abaixo marca as linhas que o Bayeux
            geraria (removidas) e as da sua edição (acrescentadas). Traga a edição para a fonte para mantê-la, ou descarte-a.
          </p>
          <div className="flex gap-2">
            <Botao variante="primaria" tamanho="pequeno" onClick={aoTrazer} disabled={ocupado}>
              Trazer para a fonte
            </Botao>
            <Botao tamanho="pequeno" onClick={aoDescartar} disabled={ocupado}>
              Descartar minha edição
            </Botao>
          </div>
        </section>
      )}

      <div className="min-h-0 flex-1 pt-1">
        {arquivo.conteudo === null ? (
          <p className="px-4 py-3 text-[13px] text-texto-2">O arquivo não está no disco. Gere de novo para recriá-lo.</p>
        ) : (
          <Editor
            valor={mostrarDiff ? comparacao.atual! : (rascunho ?? arquivo.conteudo)}
            original={mostrarDiff ? comparacao.esperado! : undefined}
            linguagem={linguagemDe(arquivo.caminho)}
            rotulo={`Conteúdo de ${arquivo.caminho}`}
            somenteLeitura={!fonte}
            aoMudar={fonte ? aoMudar : undefined}
            aoSalvar={fonte ? aoSalvar : undefined}
          />
        )}
      </div>
    </>
  );
}
