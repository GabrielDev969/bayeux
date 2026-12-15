'use client';

import type { PacoteDocsDetalhe } from '@bayeux/core';
import { BadgeCheck, CircleAlert, Trash2, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { Editor } from '@/instrucoes/Editor';
import { formatarData } from '@/lib/utils';
import { ArvoreArquivos, ListaAchados, SeloVerificado } from './Comuns';
import { linguagemArquivoPacote } from './modelos';
import { Carregando } from '@/componentes/Carregando';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/** Pacote instalado: metadados, arquivos (só leitura), verificação com a prova e remoção. */
export function DetalhePacote({ refPacote, aoRemover, versaoLista }: { refPacote: string; aoRemover: () => void; versaoLista: number }) {
  const { cliente } = useApp();
  const [pacote, setPacote] = useState<PacoteDocsDetalhe | null>(null);
  const [atual, setAtual] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [remover, setRemover] = useState(false);
  const [id, versao] = [refPacote.slice(0, refPacote.lastIndexOf('@')), refPacote.slice(refPacote.lastIndexOf('@') + 1)];

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      const p = await cliente.obterPacote(id, versao);
      setPacote(p);
      setAtual((a) => (a && p.conteudo.some((x) => x.caminho === a) ? a : (p.conteudo[0]?.caminho ?? null)));
      setErro(null);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler o pacote.'));
    }
  }, [cliente, id, versao]);

  useEffect(() => {
    void carregar();
  }, [carregar, versaoLista]);

  async function marcar(verificado: boolean) {
    if (!cliente) return;
    try {
      await cliente.marcarVerificado(id, versao, verificado);
      await carregar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível mudar a verificação.'));
    }
  }

  async function decidirPendente(confirmar: boolean) {
    if (!cliente) return;
    try {
      await cliente.decidirVerificacaoPendente(id, versao, confirmar);
      await carregar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível registrar a decisão.'));
    }
  }

  async function confirmarRemocao() {
    if (!cliente) return;
    try {
      await cliente.removerPacote(id, versao);
      setRemover(false);
      aoRemover();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível remover.'));
    }
  }

  if (!pacote) return <div className="px-6 py-6">{erro ? <Aviso>{erro}</Aviso> : <Carregando />}</div>;
  const arquivo = pacote.conteudo.find((a) => a.caminho === atual) ?? null;
  const v = pacote.verificacao;
  const pendente = pacote.verificacao_pendente;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-texto">
            {pacote.ref} <SeloVerificado verificado={pacote.verificado} />
          </h2>
          <p className="truncate text-[12px] text-texto-2">
            cobre {pacote.faixa_compativel}
            {pacote.dependencias.length > 0 ? ` · ${pacote.dependencias.join(', ')}` : ''}
            {pacote.autor ? ` · por ${pacote.autor}` : ''}
            {pacote.licenca ? ` · licença ${pacote.licenca}` : ''} · gerado em {pacote.gerado_em}
          </p>
        </div>
        {pacote.verificado ? (
          <Botao variante="fantasma" tamanho="pequeno" onClick={() => void marcar(false)}>
            <Undo2 strokeWidth={1.5} /> Desfazer verificação
          </Botao>
        ) : (
          <Botao tamanho="pequeno" onClick={() => void marcar(true)}>
            <BadgeCheck strokeWidth={1.5} /> Marcar como revisado
          </Botao>
        )}
        <Botao variante="fantasma" tamanho="icone" aria-label={`Remover ${pacote.ref}`} title="Remover da biblioteca" onClick={() => setRemover(true)}>
          <Trash2 strokeWidth={1.5} />
        </Botao>
      </div>

      <div className="flex flex-col gap-3 px-4 pt-3 text-[13px]">
        {erro && <Aviso>{erro}</Aviso>}
        {!pacote.checksumOk && (
          <div role="status" className="flex items-start gap-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-texto">
            <CircleAlert size={16} strokeWidth={1.5} className="mt-px shrink-0 text-status-aguardando" />
            O conteúdo foi editado fora do app depois de salvo: o checksum do manifesto não confere mais.
          </div>
        )}
        {pendente && (
          <section aria-label="Prova pendente" className="rounded-lg border border-borda bg-superficie-2 px-3 py-2">
            <p className="text-texto">
              O agente diz que o exemplo {pendente.exemplo ?? ''} passou{pendente.tarefa ? ` em ${pendente.tarefa}` : ''}
              <span className="text-texto-2"> · {formatarData(pendente.em)}</span>
            </p>
            {pendente.comando && (
              <details className="mt-1">
                <summary className="cursor-pointer text-texto-2">Prova relatada</summary>
                <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-superficie p-2 font-mono text-[12px] whitespace-pre-wrap text-texto">
                  $ {pendente.comando}
                  {pendente.saida ? `\n${pendente.saida}` : ''}
                </pre>
              </details>
            )}
            <div className="mt-2 flex gap-2">
              <Botao tamanho="pequeno" onClick={() => void decidirPendente(true)}>
                <BadgeCheck strokeWidth={1.5} /> Confirmar
              </Botao>
              <Botao variante="fantasma" tamanho="pequeno" onClick={() => void decidirPendente(false)}>
                Descartar
              </Botao>
            </div>
          </section>
        )}
        {v && (
          <section aria-label="Verificação" className="rounded-lg border border-borda px-3 py-2">
            <p className="text-texto">
              {v.por === 'exemplo'
                ? `Verificado pelo exemplo ${v.exemplo ?? ''}${v.tarefa ? `, na tarefa ${v.tarefa}` : ''}`
                : 'Revisado por você'}
              <span className="text-texto-2"> · {formatarData(v.em)}</span>
            </p>
            {v.comando && (
              <details className="mt-1">
                <summary className="cursor-pointer text-texto-2">Prova</summary>
                <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-superficie-2 p-2 font-mono text-[12px] whitespace-pre-wrap text-texto">
                  $ {v.comando}
                  {v.saida ? `\n${v.saida}` : ''}
                </pre>
              </details>
            )}
          </section>
        )}
        <ListaAchados achados={pacote.achados} titulo={`Trechos suspeitos (${pacote.achados.length})`} />
        {pacote.fontes.length > 0 && (
          <details>
            <summary className="cursor-pointer text-texto-2">
              {pacote.fontes.length} {pacote.fontes.length === 1 ? 'fonte' : 'fontes'}
            </summary>
            <ul className="mt-1 max-h-32 overflow-auto font-mono text-[12px] text-texto-2">
              {pacote.fontes.map((f) => (
                <li key={f} className="truncate">
                  {f}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>

      <div className="flex min-h-0 flex-1 gap-3 px-4 py-3">
        <div className="w-52 shrink-0 overflow-auto">
          <ArvoreArquivos arquivos={pacote.conteudo} atual={atual} achados={pacote.achados} aoEscolher={setAtual} />
        </div>
        <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border border-borda">
          {arquivo && <Editor key={`${pacote.ref}:${arquivo.caminho}:${pacote.atualizadoEm}`} valor={arquivo.conteudo} linguagem={linguagemArquivoPacote(arquivo.caminho)} rotulo={`Conteúdo de ${arquivo.caminho}`} somenteLeitura />}
        </div>
      </div>

      <Dialogo open={remover} onOpenChange={setRemover}>
        <ConteudoDialogo titulo={`Remover ${pacote.ref} da biblioteca?`} descricao="Os projetos que o referenciam passam a mostrar o pacote como ausente; os agentes deixam de achá-lo em buscar_docs.">
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="perigo" onClick={() => void confirmarRemocao()}>
              Remover
            </Botao>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </div>
  );
}
