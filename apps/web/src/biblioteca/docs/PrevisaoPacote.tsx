'use client';

import type { ArquivoItem, CriacaoDocs, PacoteDocs } from '@bayeux/core';
import { Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { Editor } from '@/instrucoes/Editor';
import { ArvoreArquivos, ListaAchados } from './Comuns';
import { caminhoNovoValido, emAndamento, linguagemArquivoPacote, progresso, ROTULO_ETAPA } from './modelos';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * Prévia de um pacote que o pesquisador está criando (v0.8): progresso, arquivos com editor, pedir ajuste
 * em linguagem natural, achados do filtro de injeção, salvar (com `verificado: false`) ou descartar.
 */
export function PrevisaoPacote({ criacao, aoSalvar, aoDescartar }: { criacao: CriacaoDocs; aoSalvar: (p: PacoteDocs) => void; aoDescartar: () => void }) {
  const { cliente } = useApp();
  /** Cópia local dos arquivos, editada à mão; volta a seguir o daemon quando ele muda o rascunho. */
  const [arquivos, setArquivos] = useState<ArquivoItem[]>(criacao.arquivos);
  const [sujo, setSujo] = useState(false);
  const [atual, setAtual] = useState<string | null>(criacao.arquivos[0]?.caminho ?? null);
  const [versaoEditor, setVersaoEditor] = useState(0);
  const [pedido, setPedido] = useState('');
  const [soNoAtual, setSoNoAtual] = useState(true);
  const [novo, setNovo] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [confirmar, setConfirmar] = useState<null | 'achados' | 'substituir'>(null);

  // O daemon terminou de gerar ou de ajustar: a prévia passa a mostrar o rascunho novo.
  const assinatura = useMemo(() => criacao.arquivos.map((a) => `${a.caminho}:${a.conteudo.length}`).join('|') + criacao.etapa, [criacao]);
  useEffect(() => {
    if (emAndamento(criacao)) return;
    setArquivos(criacao.arquivos);
    setSujo(false);
    setVersaoEditor((v) => v + 1);
    setAtual((a) => (a && criacao.arquivos.some((x) => x.caminho === a) ? a : (criacao.arquivos[0]?.caminho ?? null)));
  }, [assinatura]);

  if (!cliente) return null;
  const trabalhando = emAndamento(criacao);
  const fracao = progresso(criacao);
  const arquivo = arquivos.find((a) => a.caminho === atual) ?? null;

  async function enviarEdicoes(): Promise<boolean> {
    if (!sujo || !cliente) return true;
    try {
      await cliente.salvarArquivosRascunho(criacao.id, arquivos);
      setSujo(false);
      return true;
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível guardar as edições.'));
      return false;
    }
  }

  async function ajustar() {
    if (!cliente || !pedido.trim()) return;
    setOcupado(true);
    setErro(null);
    try {
      if (!(await enviarEdicoes())) return;
      await cliente.ajustarRascunho(criacao.id, pedido.trim(), soNoAtual && atual ? atual : undefined);
      setPedido('');
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível pedir o ajuste.'));
    } finally {
      setOcupado(false);
    }
  }

  async function salvar(opcoes = { confirmarAchados: false, substituir: false }) {
    if (!cliente) return;
    setOcupado(true);
    setErro(null);
    try {
      if (!(await enviarEdicoes())) return;
      aoSalvar(await cliente.salvarRascunho(criacao.id, opcoes));
    } catch (e) {
      if (e instanceof ErroDaemon && e.statusCode === 409 && /já está instalado/.test(e.message)) setConfirmar('substituir');
      else if (e instanceof ErroDaemon && e.statusCode === 409 && /prompt injection/.test(e.message)) setConfirmar('achados');
      else setErro(mensagem(e, 'Não foi possível salvar o pacote.'));
    } finally {
      setOcupado(false);
    }
  }

  async function descartar() {
    if (!cliente) return;
    try {
      await cliente.descartarCriacao(criacao.id);
      aoDescartar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível descartar.'));
    }
  }

  function remover(caminho: string) {
    setArquivos((lista) => lista.filter((a) => a.caminho !== caminho));
    setSujo(true);
    if (atual === caminho) setAtual(arquivos.find((a) => a.caminho !== caminho)?.caminho ?? null);
  }

  function criarArquivo() {
    if (!novo || !caminhoNovoValido(novo) || arquivos.some((a) => a.caminho === novo)) return;
    setArquivos((lista) => [...lista, { caminho: novo, conteudo: novo.endsWith('.md') ? `# ${novo.replace(/^.*\//, '').replace(/\.md$/, '')}\n\n` : '' }]);
    setAtual(novo);
    setSujo(true);
    setNovo(null);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-semibold text-texto">{criacao.pacote}</h2>
          <p role="status" aria-live="polite" className="truncate text-[12px] text-texto-2">
            {ROTULO_ETAPA[criacao.etapa]} · {criacao.mensagem}
            {criacao.origem ? ` · fonte: ${criacao.origem === 'site' ? 'páginas do site' : criacao.origem}` : ''}
            {criacao.paginas > 0 ? ` · ${criacao.paginas} ${criacao.paginas === 1 ? 'página' : 'páginas'}` : ''}
            {criacao.custoUsd > 0 ? ` · US$ ${criacao.custoUsd.toFixed(2)}` : ''}
          </p>
        </div>
        <Botao variante="fantasma" tamanho="pequeno" onClick={() => void descartar()} disabled={ocupado}>
          Descartar
        </Botao>
        <Botao variante="primaria" tamanho="pequeno" onClick={() => void salvar()} disabled={trabalhando || ocupado || criacao.etapa !== 'previa' || arquivos.length === 0}>
          Salvar na biblioteca
        </Botao>
      </div>

      {trabalhando && (
        <div className="px-4 pt-3" aria-hidden>
          <div className="h-1.5 overflow-hidden rounded-full bg-superficie-2">
            <div className={fracao === null ? 'h-full w-1/3 animate-pulse rounded-full bg-primaria' : 'h-full rounded-full bg-primaria transition-[width]'} style={fracao === null ? undefined : { width: `${Math.round(fracao * 100)}%` }} />
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 px-4 pt-3">
        {criacao.erro && <Aviso>{criacao.erro}</Aviso>}
        {erro && <Aviso>{erro}</Aviso>}
        <ListaAchados achados={criacao.achados} titulo={`Trechos suspeitos no rascunho (${criacao.achados.length})`} />
        {criacao.achados.length === 0 && criacao.achadosFonte.length > 0 && (
          <p className="text-[12px] text-texto-2">
            A fonte tinha {criacao.achadosFonte.length} {criacao.achadosFonte.length === 1 ? 'trecho suspeito' : 'trechos suspeitos'}; nenhum passou para o rascunho.
          </p>
        )}
      </div>

      {criacao.etapa === 'erro' && arquivos.length === 0 ? null : arquivos.length === 0 ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-texto-2">
          <Loader2 size={16} strokeWidth={1.5} className="animate-spin" /> {criacao.mensagem}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 px-4 py-3">
          <div className="flex w-52 shrink-0 flex-col gap-2 overflow-auto">
            <ArvoreArquivos arquivos={arquivos} atual={atual} achados={criacao.achados} aoEscolher={setAtual} />
            {novo === null ? (
              <Botao variante="fantasma" tamanho="pequeno" onClick={() => setNovo('topicos/')} disabled={trabalhando} className="justify-start">
                <Plus strokeWidth={1.5} /> Novo arquivo
              </Botao>
            ) : (
              <form
                className="flex flex-col gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  criarArquivo();
                }}
              >
                <Entrada aria-label="Caminho do arquivo novo" value={novo} onChange={(e) => setNovo(e.target.value)} className="h-8 font-mono text-[12px]" autoFocus />
                <span className="text-[11px] text-texto-2">topicos/nome.md ou exemplos/arquivo.ts</span>
                <div className="flex gap-1">
                  <Botao type="submit" tamanho="pequeno" disabled={!caminhoNovoValido(novo) || arquivos.some((a) => a.caminho === novo)}>
                    Criar
                  </Botao>
                  <Botao variante="fantasma" tamanho="pequeno" onClick={() => setNovo(null)}>
                    Cancelar
                  </Botao>
                </div>
              </form>
            )}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {arquivo ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-texto-2">{arquivo.caminho}</span>
                  {sujo && <span className="text-[12px] text-texto-2">Edições ainda não enviadas</span>}
                  <Botao variante="fantasma" tamanho="icone" aria-label={`Remover ${arquivo.caminho}`} title="Remover arquivo" onClick={() => remover(arquivo.caminho)} disabled={trabalhando}>
                    <Trash2 strokeWidth={1.5} />
                  </Botao>
                </div>
                <div className="min-h-0 flex-1 overflow-hidden rounded-lg border border-borda">
                  <Editor
                    key={`${arquivo.caminho}:${versaoEditor}`}
                    valor={arquivo.conteudo}
                    linguagem={linguagemArquivoPacote(arquivo.caminho)}
                    rotulo={`Conteúdo de ${arquivo.caminho}`}
                    somenteLeitura={trabalhando}
                    aoMudar={(conteudo) => {
                      setArquivos((lista) => lista.map((a) => (a.caminho === arquivo.caminho ? { ...a, conteudo } : a)));
                      setSujo(true);
                    }}
                    aoSalvar={() => void enviarEdicoes()}
                  />
                </div>
              </>
            ) : (
              <p className="text-texto-2">Escolha um arquivo.</p>
            )}

            <form
              aria-label="Pedir ajuste"
              className="flex flex-col gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void ajustar();
              }}
            >
              <AreaTexto
                aria-label="O que ajustar"
                placeholder="Ex.: detalha a verificação de assinatura dos webhooks"
                rows={2}
                value={pedido}
                onChange={(e) => setPedido(e.target.value)}
                disabled={trabalhando}
              />
              <div className="flex items-center gap-3 text-[13px]">
                <label className="flex items-center gap-1.5 text-texto-2">
                  <input type="checkbox" checked={soNoAtual} onChange={(e) => setSoNoAtual(e.target.checked)} disabled={!atual} />
                  Só em {atual ? atual.replace(/^.*\//, '') : 'o arquivo aberto'}
                </label>
                <div className="flex-1" />
                <Botao type="submit" tamanho="pequeno" disabled={trabalhando || ocupado || !pedido.trim()}>
                  {criacao.etapa === 'ajustando' ? <Loader2 strokeWidth={1.5} className="animate-spin" /> : <Sparkles strokeWidth={1.5} />} Pedir ajuste
                </Botao>
              </div>
            </form>
          </div>
        </div>
      )}

      <Dialogo open={confirmar !== null} onOpenChange={(a) => !a && setConfirmar(null)}>
        <ConteudoDialogo
          titulo={confirmar === 'substituir' ? `Substituir ${criacao.pacote}?` : 'Salvar com trechos suspeitos?'}
          descricao={
            confirmar === 'substituir'
              ? 'Já existe um pacote com esse nome e versão na biblioteca. O conteúdo atual será trocado pelo rascunho.'
              : 'O filtro achou trechos que parecem instruções para a IA. Os agentes recebem a documentação como dado, mas o ideal é apagar esses trechos antes.'
          }
        >
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Voltar e revisar</Botao>
            </FecharDialogo>
            <Botao
              variante="perigo"
              onClick={() => {
                const opcoes = confirmar === 'substituir' ? { confirmarAchados: true, substituir: true } : { confirmarAchados: true, substituir: false };
                setConfirmar(null);
                void salvar(opcoes);
              }}
            >
              {confirmar === 'substituir' ? 'Substituir' : 'Salvar mesmo assim'}
            </Botao>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </div>
  );
}
