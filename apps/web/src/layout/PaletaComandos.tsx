'use client';

import { EVENTO_BAY } from '@/bay/Bay';
import { ROTULO_DO_TIPO, type NoResumo } from '@bayeux/core';
import { Search } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PontoStatus } from '@/componentes/PontoStatus';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { filtrarComandos, type Comando } from './comandos';
import { useAcoesProjeto } from './useAcoesProjeto';

const MAX_NOS = 8;

/**
 * Paleta de comandos (Cmd/Ctrl+K): abrir projeto, criar tarefa, gerar prompt, trocar de aba e buscar no grafo.
 * As ações e a busca valem para o projeto em foco nesta janela.
 * Setas escolhem, Enter executa, Esc fecha.
 */
export function PaletaComandos({ aberta, aoMudarAberta }: { aberta: boolean; aoMudarAberta: (aberta: boolean) => void }) {
  const { cliente, projetos, projetoAtivo: projeto, abas, ir, focarProjeto, novaJanela, despacharAbas } = useApp();
  const { abrirPasta } = useAcoesProjeto();
  const [termo, setTermo] = useState('');
  const [indice, setIndice] = useState(0);
  const [nos, setNos] = useState<NoResumo[]>([]);
  const idLista = useId();
  const lista = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (!aberta) {
      setTermo('');
      setNos([]);
    }
  }, [aberta]);

  // Busca no grafo do projeto atual enquanto digita.
  useEffect(() => {
    const q = termo.trim();
    if (!aberta || !cliente || !projeto || q.length < 2) {
      setNos([]);
      return;
    }
    let ativo = true;
    const espera = setTimeout(() => {
      cliente
        .buscarNos(projeto.id, q)
        .then((r) => ativo && setNos(r.slice(0, MAX_NOS)))
        .catch(() => ativo && setNos([]));
    }, 150);
    return () => {
      ativo = false;
      clearTimeout(espera);
    };
  }, [aberta, cliente, projeto, termo]);

  const comandos = useMemo<Comando[]>(() => {
    const lista: Comando[] = [];
    // Sem projeto em foco, "Criar tarefa" pergunta o projeto.
    const novaTarefa = () => ir({ tipo: 'nova-tarefa' });
    lista.push(
      { id: 'nova-tarefa', grupo: 'Ações', rotulo: 'Criar tarefa', detalhe: projeto?.nome, palavras: 'nova tarefa pedido', executar: novaTarefa },
      { id: 'gerar-prompt', grupo: 'Ações', rotulo: 'Gerar prompt', detalhe: projeto?.nome, palavras: 'formulario pedido', executar: novaTarefa },
    );
    if (projeto) {
      lista.push(
        { id: 'tarefas', grupo: 'Ações', rotulo: 'Ver tarefas', detalhe: projeto.nome, palavras: 'kanban quadro', executar: () => ir({ tipo: 'tarefas' }) },
        { id: 'grafo', grupo: 'Ações', rotulo: 'Ver grafo', detalhe: projeto.nome, palavras: 'mapa', executar: () => ir({ tipo: 'grafo' }) },
        { id: 'instrucoes', grupo: 'Ações', rotulo: 'Ver instruções para IA', detalhe: projeto.nome, palavras: 'claude md skills', executar: () => ir({ tipo: 'instrucoes' }) },
      );
    }
    lista.push(
      { id: 'bay', grupo: 'Ações', rotulo: 'Falar com o Bay', palavras: 'assistente voz conversa hoje pendencias', detalhe: 'Cmd/Ctrl+J', executar: () => window.dispatchEvent(new CustomEvent(EVENTO_BAY, { detail: 'abrir' })) },
      { id: 'abrir-pasta', grupo: 'Projetos', rotulo: 'Abrir pasta…', palavras: 'abrir projeto', executar: () => void abrirPasta() },
      { id: 'todos', grupo: 'Projetos', rotulo: 'Todos os projetos', palavras: 'lista', executar: () => ir({ tipo: 'projetos' }) },
      { id: 'biblioteca', grupo: 'Projetos', rotulo: 'Biblioteca', palavras: 'agentes skills padrões equipes reaproveitar', executar: () => ir({ tipo: 'biblioteca' }) },
      { id: 'biblioteca-docs', grupo: 'Projetos', rotulo: 'Documentação versionada', palavras: 'docs pacotes biblioteca llms.txt pdf versão', executar: () => ir({ tipo: 'biblioteca', aba: 'docs' }) },
    );
    for (const p of projetos) {
      if (p.id === projeto?.id) continue;
      lista.push({ id: `projeto:${p.id}`, grupo: 'Projetos', rotulo: `Focar em ${p.nome}`, detalhe: p.caminho, palavras: 'abrir projeto trocar', executar: () => focarProjeto(p.id) });
    }
    lista.push({ id: 'nova-janela', grupo: 'Janelas', rotulo: 'Nova janela', palavras: 'janela', executar: () => novaJanela() });
    for (const p of projetos) {
      if (p.id === projeto?.id) continue;
      lista.push({ id: `janela:${p.id}`, grupo: 'Janelas', rotulo: `Abrir ${p.nome} em nova janela`, detalhe: p.caminho, palavras: 'janela projeto', executar: () => novaJanela(p.id) });
    }
    for (const a of abas.abas) {
      if (a.id === abas.ativa) continue;
      lista.push({
        id: `aba:${a.id}`,
        grupo: 'Agentes',
        rotulo: `Ir para ${a.titulo}`,
        palavras: 'trocar aba agente',
        executar: () => despacharAbas({ tipo: 'ativar', id: a.id }),
      });
    }
    return lista;
  }, [projeto, projetos, abas, ir, focarProjeto, novaJanela, abrirPasta, despacharAbas]);

  const visiveis = useMemo(() => {
    const filtrados = filtrarComandos(comandos, termo);
    if (!projeto) return filtrados;
    const doGrafo: Comando[] = nos.map((no) => ({
      id: `no:${no.id}`,
      grupo: 'Grafo',
      rotulo: no.nome,
      detalhe: ROTULO_DO_TIPO[no.tipo],
      executar: () => ir({ tipo: 'grafo', noId: no.id }),
    }));
    return [...filtrados, ...doGrafo];
  }, [comandos, termo, nos, projeto, ir]);

  useEffect(() => setIndice(0), [termo, nos]);

  useEffect(() => {
    lista.current?.querySelector(`[data-indice="${indice}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [indice]);

  function executar(c: Comando | undefined) {
    if (!c) return;
    aoMudarAberta(false);
    c.executar();
  }

  return (
    <Dialog.Root open={aberta} onOpenChange={aoMudarAberta}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-[15vh] left-1/2 z-50 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-lg border border-borda bg-superficie text-texto shadow-lg data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          <Dialog.Title className="sr-only">Paleta de comandos</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-borda px-3">
            <Search size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
            <input
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={idLista}
              aria-activedescendant={visiveis[indice] ? `${idLista}-${indice}` : undefined}
              aria-label="Comando ou busca no grafo"
              placeholder={projeto ? `Comando ou busca no grafo de ${projeto.nome}…` : 'Comando…'}
              value={termo}
              onChange={(e) => setTermo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setIndice((i) => Math.min(i + 1, visiveis.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setIndice((i) => Math.max(i - 1, 0));
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  executar(visiveis[indice]);
                }
              }}
              className="h-11 flex-1 bg-transparent text-sm text-texto outline-none placeholder:text-texto-2"
            />
          </div>
          <ul ref={lista} id={idLista} role="listbox" aria-label="Comandos" className="max-h-80 overflow-y-auto p-1">
            {visiveis.length === 0 && <li className="px-3 py-3 text-[13px] text-texto-2">Nada encontrado.</li>}
            {visiveis.map((c, i) => {
              const novoGrupo = i === 0 || visiveis[i - 1]!.grupo !== c.grupo;
              const aba = c.id.startsWith('aba:') ? abas.abas.find((a) => `aba:${a.id}` === c.id) : undefined;
              return (
                <li key={c.id} role="presentation">
                  {novoGrupo && <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-texto-2 uppercase">{c.grupo}</div>}
                  <div
                    id={`${idLista}-${i}`}
                    role="option"
                    aria-selected={i === indice}
                    data-indice={i}
                    onMouseMove={() => setIndice(i)}
                    onClick={() => executar(c)}
                    className={cn(
                      'flex h-8 cursor-default items-center gap-2 rounded-md px-2.5 text-[13px]',
                      i === indice ? 'bg-azul-claro text-item-ativo-texto' : 'text-texto',
                    )}
                  >
                    {aba?.status && <PontoStatus status={aba.status} />}
                    <span className="truncate">{c.rotulo}</span>
                    {c.detalhe && <span className="ml-auto truncate pl-3 text-[12px] text-texto-2">{c.detalhe}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
