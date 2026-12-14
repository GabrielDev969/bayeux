'use client';

import type { GerarItemBiblioteca, ItemGerado } from '@bayeux/core';
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { obterPonte } from '@/api/ponte';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo } from '@/componentes/ui/dialogo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';

type Tipo = GerarItemBiblioteca['tipo'];
type Fonte = 'link' | 'pdf' | 'texto';

/**
 * Criar item com IA (ajuste da v0.9): o usuário dá um link, um PDF ou um texto e diz o que quer; o
 * daemon lê a fonte, passa o filtro de injeção e o modelo escreve o item. O rascunho abre no editor
 * da biblioteca para revisar antes de criar.
 */
export function DialogoGerarItem({
  aberto,
  contaId,
  tipoInicial,
  aoFechar,
  aoGerar,
}: {
  aberto: boolean;
  contaId: string | undefined;
  tipoInicial: Tipo;
  aoFechar: () => void;
  aoGerar: (item: ItemGerado) => void;
}) {
  const { cliente } = useApp();
  const ponte = obterPonte();
  const [tipo, setTipo] = useState<Tipo>(tipoInicial);
  const [fonte, setFonte] = useState<Fonte>('link');
  const [url, setUrl] = useState('');
  const [pdf, setPdf] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [pedido, setPedido] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const pronto =
    pedido.trim() &&
    (fonte === 'link'
      ? /^https?:\/\/\S+$/.test(url.trim())
      : fonte === 'pdf'
        ? !!pdf
        : texto.trim().length > 0);

  async function gerar() {
    if (!cliente || !pronto) return;
    setOcupado(true);
    setErro(null);
    try {
      const item = await cliente.gerarItem({
        ...(contaId ? { contaId } : {}),
        tipo,
        fonte:
          fonte === 'link'
            ? { tipo: 'link', url: url.trim() }
            : fonte === 'pdf'
              ? { tipo: 'pdf', caminho: pdf! }
              : { tipo: 'texto', texto: texto.trim() },
        pedido: pedido.trim(),
        limitePaginas: 10,
      });
      aoGerar(item);
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível criar o item.');
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Dialogo open={aberto} onOpenChange={(a) => !a && !ocupado && aoFechar()}>
      <ConteudoDialogo
        titulo="Criar com IA a partir de link ou documento"
        descricao="O Bayeux lê a fonte, passa um filtro contra prompt injection e pede ao modelo médio o item no formato do Claude Code. O rascunho abre no editor para você revisar antes de criar."
        className="w-[min(560px,calc(100vw-2rem))]"
      >
        <form
          className="flex flex-col gap-3 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            void gerar();
          }}
        >
          {erro && <Aviso>{erro}</Aviso>}
          <div className="flex items-center justify-between gap-3">
            <span className="text-texto">O que criar</span>
            <Segmentado<Tipo>
              rotulo="Tipo de item"
              valor={tipo}
              aoMudar={setTipo}
              opcoes={[
                { valor: 'skill', rotulo: 'Skill' },
                { valor: 'agente', rotulo: 'Agente' },
                { valor: 'padrao', rotulo: 'Padrão' },
              ]}
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-texto">Fonte</span>
            <Segmentado<Fonte>
              rotulo="Fonte"
              valor={fonte}
              aoMudar={setFonte}
              opcoes={[
                { valor: 'link', rotulo: 'Link' },
                { valor: 'pdf', rotulo: 'PDF' },
                { valor: 'texto', rotulo: 'Texto' },
              ]}
            />
          </div>
          {fonte === 'link' && (
            <div className="flex flex-col gap-1">
              <Rotulo htmlFor="gerar-url">
                Link (página ou documentação; até 10 páginas do mesmo site)
              </Rotulo>
              <Entrada
                id="gerar-url"
                placeholder="https://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
          )}
          {fonte === 'pdf' && (
            <div className="flex items-center gap-2">
              <Botao
                type="button"
                tamanho="pequeno"
                disabled={!ponte?.escolherPdf}
                onClick={() =>
                  void ponte
                    ?.escolherPdf?.('Documento para criar o item')
                    .then((c) => c && setPdf(c))
                }
              >
                Escolher PDF
              </Botao>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-texto-2">
                {pdf ?? (ponte?.escolherPdf ? 'Nenhum arquivo' : 'Disponível no app desktop')}
              </span>
            </div>
          )}
          {fonte === 'texto' && (
            <div className="flex flex-col gap-1">
              <Rotulo htmlFor="gerar-texto">Texto (cole o documento, o guia do time…)</Rotulo>
              <AreaTexto
                id="gerar-texto"
                rows={6}
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                className="text-[13px]"
              />
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Rotulo htmlFor="gerar-pedido">O que você quer</Rotulo>
            <AreaTexto
              id="gerar-pedido"
              rows={3}
              placeholder="ex.: uma skill que sabe o padrão de branch, commit e PR do time, com exemplos"
              value={pedido}
              onChange={(e) => setPedido(e.target.value)}
              className="text-[13px]"
            />
          </div>
          <div className="flex items-center justify-end gap-2">
            {ocupado && (
              <span className="mr-auto text-[12px] text-texto-2">
                Lendo a fonte e escrevendo o item…
              </span>
            )}
            <Botao
              type="button"
              variante="fantasma"
              tamanho="pequeno"
              disabled={ocupado}
              onClick={aoFechar}
            >
              Cancelar
            </Botao>
            <Botao
              type="submit"
              variante="primaria"
              tamanho="pequeno"
              disabled={!pronto || ocupado}
            >
              <Sparkles size={14} strokeWidth={1.5} /> Criar rascunho
            </Botao>
          </div>
        </form>
      </ConteudoDialogo>
    </Dialogo>
  );
}
