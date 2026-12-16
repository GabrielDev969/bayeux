'use client';

import { FolderClosed, FolderOpen } from 'lucide-react';
import { Botao } from '@/componentes/ui/botao';
import { useApp } from '@/estado/AppContexto';
import { exigeProjeto, type Pagina } from '@/estado/navegacao';
import { TelaBiblioteca } from '@/biblioteca/TelaBiblioteca';
import { TelaGrafo } from '@/grafo/TelaGrafo';
import { TelaImportacao } from '@/importacao/TelaImportacao';
import { TelaInstrucoes } from '@/instrucoes/TelaInstrucoes';
import { PainelLimites } from '@/limites/PainelLimites';
import { TelaConfiguracoes } from '@/telas/TelaConfiguracoes';
import { TelaProjeto } from '@/telas/TelaProjeto';
import { TelaProjetos } from '@/telas/TelaProjetos';
import { TelaWorkspace } from '@/workspaces/TelaWorkspace';
import { Kanban } from '@/tarefas/Kanban';
import { NovaTarefa } from '@/tarefas/NovaTarefa';
import { TelaTarefa } from '@/tarefas/TelaTarefa';
import { useAcoesProjeto } from './useAcoesProjeto';
import { Carregando } from '@/componentes/Carregando';

const PERGUNTA: Partial<Record<Pagina['tipo'], string>> = {
  'nova-tarefa': 'Para qual projeto é a tarefa?',
  tarefas: 'De qual projeto você quer ver as tarefas?',
  grafo: 'De qual projeto você quer ver o grafo?',
  instrucoes: 'De qual projeto você quer ver as instruções?',
};

/** Página de projeto aberta sem projeto em foco: pergunta qual, e a página segue nele. */
function EscolherProjeto({ pagina }: { pagina: Pagina }) {
  const { projetosVisiveis: projetos, focarProjeto } = useApp();
  const { abrirPasta } = useAcoesProjeto();
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4 px-8 py-10">
      <h1 className="text-xl font-semibold text-texto">
        {PERGUNTA[pagina.tipo] ?? 'Escolha um projeto'}
      </h1>
      {projetos.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <p className="text-texto-2">
            Nenhum projeto aberto ainda. Abra a pasta de um projeto para começar.
          </p>
          <Botao variante="primaria" onClick={() => void abrirPasta()}>
            <FolderOpen strokeWidth={1.5} /> Abrir pasta
          </Botao>
        </div>
      ) : (
        <ul
          aria-label="Escolher projeto"
          className="divide-y divide-borda overflow-hidden rounded-lg border border-borda"
        >
          {projetos.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => focarProjeto(p.id, pagina)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transicao transition-colors hover:bg-superficie-2"
              >
                <FolderClosed size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-texto">{p.nome}</span>
                  <span className="block truncate font-mono text-xs text-texto-2">{p.caminho}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Centro da janela: a aba de agente ativa ou, sem ela, a página escolhida na barra lateral.
 * As páginas de projeto mostram sempre o projeto em foco desta janela.
 */
export function Conteudo({
  aoCriarProjeto,
  aoCriarWorkspace,
}: {
  aoCriarProjeto: () => void;
  aoCriarWorkspace: () => void;
}) {
  const { abas, navegacao, projetoAtivo } = useApp();
  const aba = abas.abas.find((a) => a.id === abas.ativa);

  // Aba de agente: a tarefa no centro e a conversa no painel da direita.
  if (aba) {
    const { projetoId, tarefaId } = aba.destino;
    return <TelaTarefa key={tarefaId} projetoId={projetoId} tarefaId={tarefaId} />;
  }

  const { pagina } = navegacao;
  if (exigeProjeto(pagina) && !projetoAtivo) {
    // Com foco vindo do endereço, a lista ainda pode estar carregando.
    return navegacao.projetoId ? <Carregando /> : <EscolherProjeto pagina={pagina} />;
  }
  const id = projetoAtivo?.id ?? '';

  switch (pagina.tipo) {
    case 'projetos':
      return <TelaProjetos aoCriarProjeto={aoCriarProjeto} aoCriarWorkspace={aoCriarWorkspace} />;
    case 'configuracoes':
      return <TelaConfiguracoes />;
    case 'limites':
      return <PainelLimites />;
    case 'biblioteca':
      return (
        <TelaBiblioteca
          key={pagina.novoPacote ? `docs:${pagina.novoPacote.id}` : (pagina.aba ?? 'itens')}
          abaInicial={pagina.aba}
          novoPacote={pagina.novoPacote}
        />
      );
    case 'projeto':
      return <TelaProjeto key={id} id={id} secao={pagina.secao} />;
    case 'workspace':
      return <TelaWorkspace key={id} id={id} secao={pagina.secao} />;
    case 'grafo':
      return <TelaGrafo key={id} projetoId={id} noInicial={pagina.noId} />;
    case 'instrucoes':
      return <TelaInstrucoes key={id} projetoId={id} />;
    case 'importacao':
      return <TelaImportacao key={id} projetoId={id} />;
    case 'tarefas':
      return <Kanban key={id} projetoId={id} importar={pagina.importar} />;
    case 'nova-tarefa':
      return <NovaTarefa key={id} projetoId={id} />;
    case 'tarefa':
      return (
        <TelaTarefa
          key={pagina.tarefaId}
          projetoId={id}
          tarefaId={pagina.tarefaId}
          enviar={pagina.enviar}
          abaInicial={pagina.aba}
        />
      );
  }
}
