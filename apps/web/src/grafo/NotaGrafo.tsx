'use client';

import { ROTULO_DO_TIPO, type Aresta, type ArquivoNo, type NoDetalhe, type NoResumo } from '@bayeux/core';
import { ArrowDownLeft, ArrowUpRight, X } from 'lucide-react';
import { useMemo } from 'react';
import Markdown from 'react-markdown';
import { Botao } from '@/componentes/ui/botao';
import { formatarData } from '@/lib/utils';
import { converterWikilinks, noDoLink, semSecoes, semTituloPrincipal } from './wikilinks';
import { Carregando } from '@/componentes/Carregando';

/** Seções da nota que o painel já mostra de forma estruturada. */
const SECOES_NO_PAINEL = ['Arquivos', 'Depende de'];

const VERBO: Record<Aresta['tipo'], { saida: string; entrada: string }> = {
  importa: { saida: 'importa', entrada: 'importado por' },
  chama: { saida: 'chama', entrada: 'chamado por' },
  renderiza: { saida: 'renderiza', entrada: 'renderizado por' },
  'persiste-em': { saida: 'persiste em', entrada: 'persistido por' },
  'depende-de': { saida: 'depende de', entrada: 'dependência de' },
  'pertence-a': { saida: 'pertence a', entrada: 'contém' },
};

export function localArquivo(arquivo: ArquivoNo): string {
  if (!arquivo.linhas) return arquivo.caminho;
  const [ini, fim] = arquivo.linhas;
  return `${arquivo.caminho}:${ini === fim ? ini : `${ini}-${fim}`}`;
}

function CorTipo({ tipo }: { tipo: NoResumo['tipo'] }) {
  return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: `var(--no-${tipo})` }} />;
}

function Ligacoes({
  titulo,
  icone,
  arestas,
  lado,
  nomes,
  aoSelecionar,
}: {
  titulo: string;
  icone: React.ReactNode;
  arestas: Aresta[];
  lado: 'saida' | 'entrada';
  nomes: Map<string, NoResumo>;
  aoSelecionar: (id: string) => void;
}) {
  if (arestas.length === 0) return null;
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-texto-2 uppercase">
        {icone}
        {titulo} ({arestas.length})
      </h3>
      <ul className="flex flex-col gap-0.5">
        {arestas.map((a) => {
          const outro = lado === 'saida' ? a.destino : a.origem;
          const no = nomes.get(outro);
          return (
            <li key={`${a.origem}>${a.destino}:${a.tipo}`}>
              <button
                type="button"
                onClick={() => aoSelecionar(outro)}
                title={`${a.evidencia.arquivo}:${a.evidencia.linha}`}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[13px] transicao transition-colors hover:bg-superficie-2"
              >
                {no && <CorTipo tipo={no.tipo} />}
                <span className="shrink-0 text-texto-2">{VERBO[a.tipo][lado]}</span>
                <span className="truncate text-texto">{no?.nome ?? outro}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Painel com a nota do nó: arquivos com linhas, ligações e o Markdown gerado. */
export function NotaGrafo({
  detalhe,
  carregando,
  nomes,
  aoSelecionar,
  aoFechar,
}: {
  detalhe: NoDetalhe | null;
  carregando: boolean;
  nomes: Map<string, NoResumo>;
  aoSelecionar: (id: string) => void;
  aoFechar: () => void;
}) {
  const corpo = useMemo(() => (detalhe?.nota ? converterWikilinks(semSecoes(semTituloPrincipal(detalhe.nota.corpo), SECOES_NO_PAINEL)) : ''), [detalhe]);

  if (!detalhe) {
    return carregando ? <Carregando tamanho="bloco" /> : <p className="p-4 text-[13px] text-texto-2">Não foi possível carregar o nó.</p>;
  }
  const { no, nota, saida, entrada } = detalhe;

  return (
    <article aria-label={`Nota de ${no.nome}`} className="flex flex-col gap-4 p-4">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[12px] text-texto-2">
            <CorTipo tipo={no.tipo} />
            {ROTULO_DO_TIPO[no.tipo]}
            {no.desatualizado && (
              <span className="rounded border border-status-revisando px-1 text-[11px] text-texto">desatualizado</span>
            )}
          </p>
          <h2 className="mt-1 text-base font-semibold break-words text-texto">{no.nome}</h2>
          <p className="mt-0.5 font-mono text-[11px] text-texto-2">{no.id}</p>
        </div>
        <Botao variante="fantasma" tamanho="icone" aria-label="Fechar nota" onClick={aoFechar}>
          <X strokeWidth={1.5} />
        </Botao>
      </header>

      <section className="flex flex-col gap-1.5">
        <h3 className="text-[12px] font-medium tracking-wide text-texto-2 uppercase">Arquivos ({no.arquivos.length})</h3>
        <ul aria-label="Arquivos do nó" className="flex flex-col gap-0.5">
          {no.arquivos.map((a) => (
            <li key={localArquivo(a)} className="truncate font-mono text-[12px] text-texto" title={localArquivo(a)}>
              {localArquivo(a)}
            </li>
          ))}
        </ul>
      </section>

      <Ligacoes titulo="Depende de" icone={<ArrowUpRight size={14} strokeWidth={1.5} />} arestas={saida} lado="saida" nomes={nomes} aoSelecionar={aoSelecionar} />
      <Ligacoes titulo="Usado por" icone={<ArrowDownLeft size={14} strokeWidth={1.5} />} arestas={entrada} lado="entrada" nomes={nomes} aoSelecionar={aoSelecionar} />

      {nota ? (
        <section className="flex flex-col gap-1.5 border-t border-borda pt-3">
          <h3 className="text-[12px] font-medium tracking-wide text-texto-2 uppercase">Nota</h3>
          <p className="truncate font-mono text-[11px] text-texto-2" title={nota.caminho}>
            {nota.caminho}
          </p>
          <div className="nota-markdown text-[13px] text-texto">
            <Markdown
              skipHtml
              components={{
                a: ({ href, children }) => {
                  const alvo = noDoLink(href);
                  if (alvo) {
                    return (
                      <button type="button" onClick={() => aoSelecionar(alvo)} className="font-medium text-primaria underline-offset-2 hover:underline">
                        {nomes.get(alvo)?.nome ?? children}
                      </button>
                    );
                  }
                  return <span>{children}</span>;
                },
              }}
            >
              {corpo}
            </Markdown>
          </div>
        </section>
      ) : (
        <p className="text-[13px] text-texto-2">A nota deste nó ainda não foi gravada.</p>
      )}

      <p className="text-[11px] text-texto-2">Atualizado em {formatarData(no.atualizadoEm)}</p>
    </article>
  );
}
