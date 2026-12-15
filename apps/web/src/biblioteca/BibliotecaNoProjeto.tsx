'use client';

import {
  ROTULO_TIPO_ITEM,
  type BibliotecaDoProjeto,
  type DiffBiblioteca,
  type Evento,
  type TipoItem,
} from '@bayeux/core';
import { ArrowUpCircle, Library } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { cn } from '@/lib/utils';
import { rotuloLinguagens, textoOrigem } from './modelos';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

/**
 * A biblioteca dentro do projeto (v0.7): o que ela sugere pela stack, o que já foi adicionado (com aviso
 * de versão nova e diff) e os itens que o projeto tem por conta própria. Fica na tela de instruções.
 */
export function BibliotecaNoProjeto({ projetoId, gerado, pastaDados }: { projetoId: string; gerado: boolean; pastaDados: string }) {
  const { cliente, ouvirEventos, ir } = useApp();
  const [estado, setEstado] = useState<BibliotecaDoProjeto | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffBiblioteca | null>(null);
  /** Última ação concluída, para leitores de tela e para quem olha a lista. */
  const [feito, setFeito] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    if (!cliente) return;
    try {
      setEstado(await cliente.bibliotecaDoProjeto(projetoId));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler a biblioteca.'));
    }
  }, [cliente, projetoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(
    () =>
      ouvirEventos((evento: Evento) => {
        if (
          evento.tipo === 'biblioteca.atualizada' ||
          (evento.tipo === 'projeto.biblioteca' && evento.projetoId === projetoId)
        )
          void carregar();
      }),
    [ouvirEventos, projetoId, carregar],
  );

  async function acao(chave: string, fazer: () => Promise<BibliotecaDoProjeto>, sucesso: string) {
    setOcupado(chave);
    setErro(null);
    setFeito(null);
    try {
      setEstado(await fazer());
      setFeito(sucesso);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível concluir.'));
    } finally {
      setOcupado(null);
    }
  }

  async function verDiff(tipo: TipoItem, id: string) {
    if (!cliente) return;
    try {
      setDiff(await cliente.diffDaBiblioteca(projetoId, tipo, id));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível montar o diff.'));
    }
  }

  if (!estado || !cliente) return null;
  const atualizacoes = estado.instalados.filter((i) => i.atualizacao).length;
  const sugestoes = estado.sugestoes.length;
  const resumo = [
    sugestoes > 0 && `${sugestoes} ${sugestoes === 1 ? 'sugestão' : 'sugestões'}`,
    atualizacoes > 0 && `${atualizacoes} ${atualizacoes === 1 ? 'versão nova' : 'versões novas'}`,
    estado.instalados.length > 0 &&
      `${estado.instalados.length} ${estado.instalados.length === 1 ? 'adicionado' : 'adicionados'}`,
  ].filter(Boolean);

  return (
    <>
      <div
        role="status"
        aria-label="Biblioteca neste projeto"
        className="mx-4 mt-3 flex items-center gap-3 rounded-lg border border-borda bg-superficie-2 px-3 py-2 text-[13px] text-texto"
      >
        <Library size={16} strokeWidth={1.5} className="shrink-0 text-texto-2" />
        <span className="min-w-0 flex-1">
          Da biblioteca: {resumo.length > 0 ? resumo.join(' · ') : 'nada para este projeto ainda'}
          <span className="text-texto-2"> · stack {rotuloLinguagens(estado.linguagens)}</span>
        </span>
        {atualizacoes > 0 && (
          <ArrowUpCircle
            size={16}
            strokeWidth={1.5}
            className="text-primaria"
            aria-label="Há versões novas"
          />
        )}
        <Botao tamanho="pequeno" onClick={() => setAberto(true)}>
          Ver biblioteca
        </Botao>
      </div>

      <Dialogo open={aberto} onOpenChange={setAberto}>
        <ConteudoDialogo
          titulo="Biblioteca neste projeto"
          descricao={`Itens que combinam com a stack (${rotuloLinguagens(estado.linguagens)}). Cada um é copiado com versão para .bayeux/ e registrado no bayeux.json.`}
          className="w-[min(640px,calc(100vw-2rem))]"
        >
          <div className="flex max-h-[65vh] flex-col gap-4 overflow-auto text-[13px]">
            {erro && <Aviso>{erro}</Aviso>}
            <p role="status" aria-live="polite" className={cn('text-texto-2', !feito && 'sr-only')}>
              {feito ?? ''}
            </p>
            {!gerado && (
              <p className="text-texto-2">
                As instruções ainda não foram geradas: o item vai para {pastaDados}/ e entra no .claude/
                quando você gerar.
              </p>
            )}

            <section aria-label="Sugestões da biblioteca">
              <h3 className="mb-1 font-medium text-texto">Sugestões</h3>
              {estado.sugestoes.length === 0 ? (
                <p className="text-texto-2">
                  Nada novo para sugerir.{' '}
                  <button
                    type="button"
                    className="text-primaria underline"
                    onClick={() => ir({ tipo: 'biblioteca' })}
                  >
                    Abrir a biblioteca
                  </button>
                </p>
              ) : (
                <ul className="divide-y divide-borda rounded-lg border border-borda">
                  {estado.sugestoes.map((s) => (
                    <li key={`${s.tipo}:${s.id}`} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-texto">
                          {s.id}{' '}
                          <span className="font-mono text-[11px] text-texto-2">{s.versao}</span>
                        </div>
                        <div className="truncate text-[12px] text-texto-2">
                          {ROTULO_TIPO_ITEM[s.tipo]} · {textoOrigem(s.origem)}
                          {s.descricao ? ` · ${s.descricao}` : ''}
                        </div>
                      </div>
                      <Botao
                        variante="primaria"
                        tamanho="pequeno"
                        aria-label={`Adicionar ${s.id}`}
                        disabled={ocupado !== null}
                        onClick={() =>
                          void acao(
                            `add:${s.tipo}:${s.id}`,
                            () => cliente.adicionarDaBiblioteca(projetoId, s.tipo, s.id),
                            `${s.id} adicionado ao projeto.`,
                          )
                        }
                      >
                        Adicionar
                      </Botao>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {estado.instalados.length > 0 && (
              <section aria-label="Itens adicionados da biblioteca">
                <h3 className="mb-1 font-medium text-texto">Adicionados</h3>
                <ul className="divide-y divide-borda rounded-lg border border-borda">
                  {estado.instalados.map((i) => (
                    <li key={`${i.tipo}:${i.id}`} className="flex items-center gap-3 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className={cn('text-texto', i.ausente && 'text-texto-2')}>
                          {i.id}{' '}
                          <span className="font-mono text-[11px] text-texto-2">
                            {i.versaoInstalada}
                          </span>
                          {i.atualizacao && (
                            <span className="ml-2 text-[12px] text-primaria">
                              versão {i.versaoDisponivel} disponível
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[12px] text-texto-2">
                          {ROTULO_TIPO_ITEM[i.tipo]} · {textoOrigem(i.origem)}
                          {i.editadoNoProjeto ? ' · editado no projeto' : ''}
                          {i.ausente ? ' · a cópia sumiu do projeto' : ''}
                          {i.versaoDisponivel === null ? ' · saiu da biblioteca' : ''}
                        </div>
                      </div>
                      {i.atualizacao && (
                        <Botao tamanho="pequeno" onClick={() => void verDiff(i.tipo, i.id)}>
                          Ver mudanças
                        </Botao>
                      )}
                      <Botao
                        variante="fantasma"
                        tamanho="pequeno"
                        aria-label={`Tirar ${i.id} do projeto`}
                        disabled={ocupado !== null}
                        onClick={() =>
                          void acao(
                            `rm:${i.tipo}:${i.id}`,
                            () => cliente.removerDaBiblioteca(projetoId, i.tipo, i.id),
                            `${i.id} saiu do projeto.`,
                          )
                        }
                      >
                        Tirar
                      </Botao>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {estado.proprios.length > 0 && (
              <section aria-label="Itens próprios do projeto">
                <h3 className="mb-1 font-medium text-texto">O projeto já tem o seu</h3>
                <p className="mb-1 text-texto-2">
                  Estes nomes existem na biblioteca, mas o item do projeto vale e não é trocado.
                </p>
                <ul className="font-mono text-xs text-texto-2">
                  {estado.proprios.map((p) => (
                    <li key={`${p.tipo}:${p.id}`}>{p.caminho}</li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </ConteudoDialogo>
      </Dialogo>

      <Dialogo open={diff !== null} onOpenChange={(v) => !v && setDiff(null)}>
        <ConteudoDialogo
          titulo={diff ? `${diff.id}: ${diff.de} → ${diff.para}` : 'Mudanças'}
          descricao="Linhas que saem (−) e que entram (+) na cópia do projeto."
          className="w-[min(760px,calc(100vw-2rem))]"
        >
          {diff && (
            <div className="flex flex-col gap-3 text-[13px]">
              {diff.editadoNoProjeto && (
                <Aviso>
                  A cópia deste projeto foi editada. Aplicar troca a edição pela versão da
                  biblioteca.
                </Aviso>
              )}
              <div
                className="max-h-[55vh] overflow-auto rounded-lg border border-borda bg-superficie font-mono text-xs"
                aria-label="Diff"
              >
                {diff.arquivos.length === 0 && (
                  <p className="p-3 text-texto-2">O conteúdo é o mesmo; muda só a versão.</p>
                )}
                {diff.arquivos.map((a) => (
                  <div key={a.caminho}>
                    <div className="border-b border-borda bg-superficie-2 px-3 py-1 text-texto-2">
                      {a.caminho}
                    </div>
                    {a.linhas.map((l, n) => (
                      <div
                        key={n}
                        className={cn(
                          'px-3 whitespace-pre-wrap',
                          l.tipo === 'adicionada' &&
                            'bg-[color-mix(in_srgb,var(--status-pronto)_15%,transparent)] text-texto',
                          l.tipo === 'removida' &&
                            'bg-[color-mix(in_srgb,var(--status-falhou)_15%,transparent)] text-texto',
                          l.tipo === 'igual' && 'text-texto-2',
                        )}
                      >
                        {l.tipo === 'adicionada' ? '+ ' : l.tipo === 'removida' ? '− ' : '  '}
                        {l.texto}
                      </div>
                    ))}
                    {a.cortado && <p className="px-3 py-1 text-texto-2">… diff cortado.</p>}
                  </div>
                ))}
              </div>
              <div className="flex justify-end gap-2">
                <FecharDialogo asChild>
                  <Botao variante="fantasma">Agora não</Botao>
                </FecharDialogo>
                <Botao
                  variante="primaria"
                  disabled={ocupado !== null}
                  onClick={() => {
                    const { tipo, id, para } = diff;
                    setDiff(null);
                    void acao(
                      `up:${tipo}:${id}`,
                      () => cliente.atualizarDaBiblioteca(projetoId, tipo, id),
                      `${id} atualizado para ${para}.`,
                    );
                  }}
                >
                  Aplicar {diff.para}
                </Botao>
              </div>
            </div>
          )}
        </ConteudoDialogo>
      </Dialogo>
    </>
  );
}
