'use client';

import type { ProjetoDetalhe } from '@bayeux/core';
import { BookText, ListTodo, Waypoints } from 'lucide-react';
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

export function TelaProjeto({ id }: { id: string }) {
  const { cliente, projetos, despacharAbas, ir, contas } = useApp();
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
  if (!detalhe) return <div className="px-8 py-10 text-texto-2">Carregando…</div>;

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

      <EquipeEVerificacao projetoId={id} />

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
