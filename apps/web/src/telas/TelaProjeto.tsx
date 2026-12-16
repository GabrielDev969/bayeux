'use client';

import type { ProjetoDetalhe } from '@bayeux/core';
import { BookText, FolderGit2, ListTodo, Waypoints } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { SeletorConta } from '@/contas/SeletorConta';
import { useApp } from '@/estado/AppContexto';
import { formatarData } from '@/lib/utils';
import { McpsPadrao } from './McpsPadrao';
import { GitDoProjeto } from '@/git/GitDoProjeto';
import { EquipeEVerificacao } from './EquipeEVerificacao';
import { TelaProcesso } from '@/processo/TelaProcesso';
import { Carregando } from '@/componentes/Carregando';
import { SecaoBoard } from '@/quadros/SecaoBoard';
import { useQuadros } from '@/quadros/useQuadros';

export function TelaProjeto({ id, secao }: { id: string; secao?: 'board' | 'processo' }) {
  const { quadros } = useQuadros(id);
  const { cliente, projetos, despacharAbas, ir, contas, focarProjeto } = useApp();
  const [detalhe, setDetalhe] = useState<ProjetoDetalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState(false);
  const resumo = projetos.find((p) => p.id === id);

  // Recarrega quando o projeto muda na lista (eventos do daemon).
  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente
      .obterProjeto(id)
      .then((d) => ativo && (setDetalhe(d), setErro(null)))
      .catch(
        (e: unknown) =>
          ativo &&
          setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível carregar o projeto.'),
      );
    return () => {
      ativo = false;
    };
  }, [cliente, id, resumo?.ultimaAbertura, resumo?.nome]);

  async function mudarVizinhos(ligado: boolean) {
    if (!cliente) return;
    try {
      setDetalhe(await cliente.mudarProjeto(id, { vizinhosLeitura: ligado }));
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mudar os vizinhos.');
    }
  }

  async function remover() {
    if (!cliente) return;
    try {
      await cliente.removerProjeto(id);
      setConfirmando(false);
      despacharAbas({ tipo: 'fecharDoProjeto', projetoId: id });
      ir({ tipo: 'projetos' });
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível remover.');
      setConfirmando(false);
    }
  }

  if (erro && !detalhe) {
    return (
      <div className="mx-auto max-w-3xl px-8 py-10">
        <Aviso>{erro}</Aviso>
      </div>
    );
  }
  if (!detalhe) return <Carregando />;

  const { projeto, manifesto } = detalhe;
  const stack = Object.entries(projeto.stack);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-8 px-8 py-10">
      <header className="flex flex-col gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold break-words text-texto">{projeto.nome}</h1>
          <p className="mt-1 font-mono text-xs break-all text-texto-2" title={projeto.caminho}>
            {projeto.caminho}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Botao variante="primaria" tamanho="pequeno" onClick={() => ir({ tipo: 'grafo' })}>
            <Waypoints strokeWidth={1.5} />
            Ver grafo
          </Botao>
          <Botao tamanho="pequeno" onClick={() => ir({ tipo: 'tarefas' })}>
            <ListTodo strokeWidth={1.5} />
            Tarefas
          </Botao>
          <Botao tamanho="pequeno" onClick={() => ir({ tipo: 'instrucoes' })}>
            <BookText strokeWidth={1.5} />
            Instruções para IA
          </Botao>
          <Botao variante="perigo" tamanho="pequeno" onClick={() => setConfirmando(true)}>
            Remover da lista
          </Botao>
        </div>
      </header>

      {erro && <Aviso>{erro}</Aviso>}

      {detalhe.tipo === 'projeto' && detalhe.workspace && (
        <section aria-label="Workspace" className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 px-3 py-2.5">
          <p className="flex items-start gap-2 text-[13px] text-texto">
            <FolderGit2 size={16} strokeWidth={1.5} className="mt-px shrink-0 text-texto-2" />
            <span>
              Este repositório faz parte do workspace {detalhe.workspace.nome}. Ele foi aberto sozinho porque já tinha a pasta .bayeux de antes; as tarefas
              daqui não veem os outros repositórios.
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-3 pl-6">
            <Botao tamanho="pequeno" variante="primaria" onClick={() => focarProjeto(detalhe.workspace!.id, { tipo: 'workspace' })}>
              Abrir o workspace
            </Botao>
            <label className="flex items-center gap-2 text-[13px] text-texto">
              <input
                type="checkbox"
                checked={!!detalhe.vizinhosLeitura}
                onChange={(e) => void mudarVizinhos(e.target.checked)}
                className="size-3.5 accent-primaria"
              />
              Carregar os vizinhos só para leitura
            </label>
          </div>
          {detalhe.vizinhosLeitura && (
            <p className="pl-6 text-[12px] text-texto-2">
              Nas conversas novas, o agente lê os outros repositórios do workspace com Read, Grep e Glob e não edita arquivos neles. Os comandos
              rodam no isolamento do sistema, que bloqueia qualquer escrita nos vizinhos; se o isolamento não estiver disponível nesta máquina, a
              conversa não começa. Comandos que citam um vizinho são negados, e os que poderiam chegar a eles de forma indireta perguntam a você
              antes.
            </p>
          )}
        </section>
      )}

      {contas && (
        <section className="flex flex-col gap-1">
          <h2 className="text-[13px] font-medium text-texto">Conta do projeto</h2>
          <div className="flex flex-wrap items-center gap-2">
            <SeletorConta
              valor={resumo?.contaId ?? null}
              herdada={{ contaId: contas.padrao, origem: 'A padrão geral' }}
              rotulo="Conta do projeto"
              aoEscolher={(contaId) =>
                void cliente
                  ?.mudarContaProjeto(id, contaId)
                  .catch((e: unknown) =>
                    setErro(
                      e instanceof ErroDaemon ? e.message : 'Não foi possível trocar a conta.',
                    ),
                  )
              }
            />
            <span className="text-xs text-texto-2">
              Vale para as conversas novas; as que já existem continuam na conta em que começaram.
            </span>
          </div>
        </section>
      )}

      <McpsPadrao projetoId={id} />

      <GitDoProjeto projetoId={id} />

      <SecaoBoard projetoId={id} quadros={quadros} rolar={secao === 'board'} />

      <EquipeEVerificacao projetoId={id} />

      <TelaProcesso projetoId={id} rolar={secao === 'processo'} />

      <section className="flex flex-col gap-2">
        <h2 className="text-[13px] font-medium text-texto">Stack detectada</h2>
        {stack.length === 0 ? (
          <p className="text-texto-2">Nenhuma tecnologia conhecida encontrada no package.json.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5" aria-label="Stack detectada">
            {stack.map(([nome, versao]) => (
              <li
                key={nome}
                className="rounded-md border border-borda bg-superficie-2 px-2 py-0.5 font-mono text-xs text-texto"
              >
                {nome}@{versao}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-[13px] font-medium text-texto">Manifesto (.bayeux/bayeux.json)</h2>
        {manifesto ? (
          <pre className="overflow-auto rounded-lg border border-borda bg-superficie-2 p-3 font-mono text-xs leading-relaxed text-texto">
            {JSON.stringify(manifesto, null, 2)}
          </pre>
        ) : (
          <Aviso>
            O arquivo .bayeux/bayeux.json está ausente ou inválido. Abra a pasta de novo para
            recriá-lo.
          </Aviso>
        )}
      </section>

      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-[13px]">
        <dt className="text-texto-2">Aberto pela primeira vez</dt>
        <dd className="text-texto">{formatarData(projeto.criadoEm)}</dd>
        <dt className="text-texto-2">Última abertura</dt>
        <dd className="text-texto">{formatarData(projeto.ultimaAbertura)}</dd>
      </dl>

      <Dialogo open={confirmando} onOpenChange={setConfirmando}>
        <ConteudoDialogo
          titulo="Remover da lista?"
          descricao="O projeto sai da lista de recentes. A pasta e os arquivos continuam onde estão."
        >
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="primaria" onClick={() => void remover()}>
              Remover
            </Botao>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </div>
  );
}
