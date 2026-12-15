'use client';

import {
  NOME_ITEM,
  ROTULO_TIPO_ITEM,
  type ArquivoItem,
  type Conta,
  type ItemGerado,
  type MetadadosItem,
  type PerfilStack,
  type SubirVersao,
  type TipoItem,
  type VersoesItem,
} from '@bayeux/core';
import { History, Trash2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { Segmentado } from '@/componentes/ui/segmentado';
import { useApp } from '@/estado/AppContexto';
import { ChatAssistente } from '@/equipes/ChatAssistente';
import { EditorEquipe } from '@/equipes/EditorEquipe';
import { Editor } from '@/instrucoes/Editor';
import { cn } from '@/lib/utils';
import { ChipsLinguagem } from './ChipsLinguagem';
import {
  ARQUIVO_PRINCIPAL,
  DESCRICAO_TIPO,
  ORDEM_TIPOS,
  lerLista,
  linguagemDoEditor,
  metadadosVazios,
  modeloDoTipo,
} from './modelos';
import { Carregando } from '@/componentes/Carregando';

export type SelecaoItem =
  { novo: TipoItem; gerado?: ItemGerado } | { tipo: TipoItem; id: string; perfil: string | null };

interface Props {
  selecao: SelecaoItem;
  contaId: string;
  perfis: PerfilStack[];
  /** Contas para onde o item pode ser copiado (só com a biblioteca separada). */
  outrasContas: Conta[];
  aoSalvar: (selecao: SelecaoItem) => void;
  aoRemover: () => void;
}

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);

function Campo({ rotulo, id, children }: { rotulo: string; id?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      {id ? (
        <Rotulo htmlFor={id}>{rotulo}</Rotulo>
      ) : (
        <span className="text-[13px] font-medium text-texto">{rotulo}</span>
      )}
      {children}
    </div>
  );
}

/** Criar ou editar um item da biblioteca: metadados (`bayeux.item.json`) e o arquivo principal. Salvar publica uma nova versão. */
export function PainelItem({ selecao, contaId, perfis, outrasContas, aoSalvar, aoRemover }: Props) {
  const { cliente } = useApp();
  const novo = 'novo' in selecao;
  const [tipo, setTipo] = useState<TipoItem>(novo ? selecao.novo : selecao.tipo);
  const gerado = novo ? (selecao.gerado ?? null) : null;
  const [meta, setMeta] = useState<MetadadosItem | null>(
    novo
      ? {
          ...metadadosVazios(selecao.novo),
          ...(gerado ? { id: gerado.id, descricao: gerado.descricao } : {}),
        }
      : null,
  );
  const [perfil, setPerfil] = useState<string | null>(novo ? null : selecao.perfil);
  const [conteudo, setConteudo] = useState<string | null>(
    novo ? (gerado?.conteudo ?? modeloDoTipo(selecao.novo, '')) : null,
  );
  /** Outros arquivos da skill (scripts, exemplos): vão junto sem mudança. */
  const [extras, setExtras] = useState<ArquivoItem[]>([]);
  const [editado, setEditado] = useState(!!gerado);
  const [versaoEditor, setVersaoEditor] = useState(0);
  const [frameworks, setFrameworks] = useState('');
  const [tags, setTags] = useState('');
  const [subir, setSubir] = useState<SubirVersao>('patch');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [versoes, setVersoes] = useState<VersoesItem | null>(null);
  const [confirmarRemocao, setConfirmarRemocao] = useState(false);
  const [copiarPara, setCopiarPara] = useState('');
  const [feito, setFeito] = useState<string | null>(null);

  useEffect(() => {
    if (novo || !cliente) return;
    cliente
      .obterItemBiblioteca(selecao.tipo, selecao.id, contaId, selecao.perfil)
      .then((d) => {
        const { arquivos, perfil: p, atualizadoEm: _a, ...m } = d;
        setMeta(m);
        setPerfil(p);
        setFrameworks(m.frameworks.join(', '));
        setTags(m.tags.join(', '));
        setConteudo(arquivos.find((a) => a.caminho === ARQUIVO_PRINCIPAL[m.tipo])?.conteudo ?? '');
        setExtras(arquivos.filter((a) => a.caminho !== ARQUIVO_PRINCIPAL[m.tipo]));
        setVersaoEditor((v) => v + 1);
      })
      .catch((e: unknown) => setErro(mensagem(e, 'Não foi possível abrir o item.')));
    // A seleção é fixa neste painel (a tela troca a `key`).
  }, [cliente, contaId]);

  if (!meta || conteudo === null) {
    return erro ? (
      <div className="p-4">
        <Aviso>{erro}</Aviso>
      </div>
    ) : (
      <Carregando />
    );
  }

  const mudar = (parcial: Partial<MetadadosItem>) => setMeta({ ...meta, ...parcial });

  /** No item novo, o modelo acompanha o tipo e o id enquanto o texto não foi mexido. */
  function trocarModelo(t: TipoItem, id: string) {
    if (!editado) {
      setConteudo(modeloDoTipo(t, id));
      setVersaoEditor((v) => v + 1);
    }
  }

  function metadadosFinais(): MetadadosItem {
    return {
      ...meta!,
      tipo,
      frameworks: lerLista(frameworks),
      tags: lerLista(tags),
      noPerfil: tipo === 'agente' || tipo === 'skill' ? meta!.noPerfil : false,
    };
  }

  async function salvar() {
    if (!cliente) return;
    const m = metadadosFinais();
    if (novo && !NOME_ITEM.test(m.id))
      return setErro('Dê um id com letras minúsculas, números e hífens (ex.: revisor-js).');
    const arquivos = [{ caminho: ARQUIVO_PRINCIPAL[tipo], conteudo: conteudo! }, ...extras];
    setOcupado(true);
    setErro(null);
    setFeito(null);
    try {
      if (novo) {
        const criado = await cliente.criarItemBiblioteca({
          contaId,
          ...(perfil ? { perfil } : {}),
          metadados: m,
          arquivos,
        });
        aoSalvar({ tipo: criado.tipo, id: criado.id, perfil: criado.perfil });
      } else {
        const { id: _i, tipo: _t, versao: _v, ...resto } = m;
        const nova = await cliente.novaVersaoItem(tipo, m.id, {
          contaId,
          ...(perfil ? { perfil } : {}),
          subir,
          metadados: resto,
          arquivos,
        });
        setMeta({ ...m, versao: nova.versao });
        setEditado(false);
        setVersoes(null);
        setFeito(
          `Publicado na versão ${nova.versao}. Os projetos que usam o item recebem o aviso de atualização.`,
        );
        aoSalvar({ tipo, id: m.id, perfil });
      }
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível salvar.'));
    } finally {
      setOcupado(false);
    }
  }

  async function remover() {
    if (!cliente) return;
    setConfirmarRemocao(false);
    try {
      await cliente.removerItemBiblioteca(tipo, meta!.id, contaId, perfil);
      aoRemover();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível remover.'));
    }
  }

  async function copiar() {
    if (!cliente || !copiarPara) return;
    try {
      await cliente.copiarItemBiblioteca(tipo, meta!.id, contaId, copiarPara, perfil);
      setFeito(`${meta!.id} copiado para a outra conta.`);
      setCopiarPara('');
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível copiar.'));
    }
  }

  async function verVersoes() {
    if (!cliente) return;
    try {
      setVersoes(await cliente.versoesItem(tipo, meta!.id, contaId, perfil));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível ler o histórico.'));
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-borda px-4 py-2">
        <span className="truncate text-sm font-medium text-texto">
          {novo ? `Novo ${ROTULO_TIPO_ITEM[tipo].toLowerCase()}` : meta.id}
        </span>
        {!novo && (
          <span className="rounded-md border border-borda bg-superficie-2 px-1.5 py-px font-mono text-[11px] text-texto-2">
            {meta.versao}
          </span>
        )}
        {!novo && (
          <span className="text-[12px] text-texto-2">
            {ROTULO_TIPO_ITEM[tipo]}
            {perfil ? ` · perfil ${perfil}` : ' · global'}
          </span>
        )}
        <div className="flex-1" />
        {!novo && (
          <>
            <Botao variante="fantasma" tamanho="pequeno" onClick={() => void verVersoes()}>
              <History strokeWidth={1.5} /> Histórico
            </Botao>
            <Botao variante="perigo" tamanho="pequeno" onClick={() => setConfirmarRemocao(true)}>
              <Trash2 strokeWidth={1.5} /> Remover
            </Botao>
            <Segmentado<SubirVersao>
              rotulo="Tipo da nova versão"
              valor={subir}
              aoMudar={setSubir}
              opcoes={[
                { valor: 'patch', rotulo: 'Correção' },
                { valor: 'minor', rotulo: 'Melhoria' },
                { valor: 'major', rotulo: 'Grande' },
              ]}
            />
          </>
        )}
        <Botao
          variante="primaria"
          tamanho="pequeno"
          onClick={() => void salvar()}
          disabled={ocupado}
        >
          {novo ? 'Criar' : 'Publicar nova versão'}
        </Botao>
      </div>

      {erro && (
        <div className="px-4 pt-3">
          <Aviso>{erro}</Aviso>
        </div>
      )}
      <p
        role="status"
        aria-live="polite"
        className={cn('px-4 pt-2 text-[13px] text-texto-2', !feito && 'sr-only')}
      >
        {feito ?? ''}
      </p>

      <div className="flex min-h-0 flex-1 flex-col">
        <form
          aria-label="Metadados do item"
          onSubmit={(e) => e.preventDefault()}
          className="grid max-h-[45%] shrink-0 grid-cols-[repeat(auto-fill,minmax(240px,1fr))] content-start gap-x-4 gap-y-3 overflow-auto border-b border-borda px-4 py-3"
        >
          {novo && (
            <Campo rotulo="Tipo">
              <select
                aria-label="Tipo do item"
                value={tipo}
                onChange={(e) => {
                  const t = e.target.value as TipoItem;
                  setTipo(t);
                  trocarModelo(t, meta.id);
                }}
                className="h-9 rounded-lg border border-borda bg-superficie px-2 text-sm text-texto"
              >
                {ORDEM_TIPOS.map((t) => (
                  <option key={t} value={t}>
                    {ROTULO_TIPO_ITEM[t]}
                  </option>
                ))}
              </select>
              <span className="text-[12px] text-texto-2">{DESCRICAO_TIPO[tipo]}</span>
            </Campo>
          )}
          {novo && (
            <Campo rotulo="Id" id="id-item">
              <Entrada
                id="id-item"
                value={meta.id}
                placeholder="revisor-js"
                onChange={(e) => {
                  mudar({ id: e.target.value });
                  trocarModelo(tipo, e.target.value);
                }}
              />
            </Campo>
          )}
          {novo && perfis.length > 0 && (
            <Campo rotulo="Nível">
              <select
                aria-label="Nível do item"
                value={perfil ?? ''}
                onChange={(e) => setPerfil(e.target.value || null)}
                className="h-9 rounded-lg border border-borda bg-superficie px-2 text-sm text-texto"
              >
                <option value="">Global</option>
                {perfis.map((p) => (
                  <option key={p.nome} value={p.nome}>
                    Perfil {p.nome}
                  </option>
                ))}
              </select>
            </Campo>
          )}
          <Campo rotulo="Descrição" id="descricao-item">
            <Entrada
              id="descricao-item"
              value={meta.descricao}
              onChange={(e) => mudar({ descricao: e.target.value })}
              placeholder="O que o item faz"
            />
          </Campo>
          <Campo rotulo="Linguagens">
            <ChipsLinguagem
              rotulo="Linguagens do item"
              valor={meta.linguagens}
              aoMudar={(linguagens) => mudar({ linguagens })}
            />
            <span className="text-[12px] text-texto-2">
              Só aparece como sugestão em projetos dessas linguagens. Nenhuma marcada: qualquer
              projeto.
            </span>
          </Campo>
          <Campo rotulo="Frameworks" id="frameworks-item">
            <Entrada
              id="frameworks-item"
              value={frameworks}
              onChange={(e) => setFrameworks(e.target.value)}
              placeholder="next, nestjs"
            />
            <span className="text-[12px] text-texto-2">Ordenam as sugestões; não filtram.</span>
          </Campo>
          {tipo === 'agente' && (
            <Campo rotulo="Papel" id="papel-item">
              <Entrada
                id="papel-item"
                value={meta.papel ?? ''}
                onChange={(e) => mudar({ papel: e.target.value || undefined })}
                placeholder="revisor"
              />
            </Campo>
          )}
          <Campo rotulo="Tags" id="tags-item">
            <Entrada
              id="tags-item"
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="revisão, segurança"
            />
          </Campo>
          <Campo rotulo="Autor" id="autor-item">
            <Entrada
              id="autor-item"
              value={meta.autor ?? ''}
              onChange={(e) => mudar({ autor: e.target.value || undefined })}
            />
          </Campo>
          {(tipo === 'agente' || tipo === 'skill') && (
            <label className="flex items-start gap-2 text-[13px] text-texto">
              <input
                type="checkbox"
                className="mt-0.5 accent-[var(--primaria)]"
                checked={meta.noPerfil}
                onChange={(e) => mudar({ noPerfil: e.target.checked })}
              />
              <span>
                Instalar no perfil das contas
                <span className="block text-[12px] text-texto-2">
                  Copia para o Claude Code de cada conta, valendo em todos os projetos dela.
                </span>
              </span>
            </label>
          )}
          {!novo && outrasContas.length > 0 && (
            <Campo rotulo="Copiar para outra conta">
              <div className="flex gap-2">
                <select
                  aria-label="Conta de destino"
                  value={copiarPara}
                  onChange={(e) => setCopiarPara(e.target.value)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-borda bg-superficie px-2 text-[13px] text-texto"
                >
                  <option value="">Escolha a conta</option>
                  {outrasContas.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
                <Botao tamanho="pequeno" disabled={!copiarPara} onClick={() => void copiar()}>
                  Copiar
                </Botao>
              </div>
            </Campo>
          )}
          {extras.length > 0 && (
            <Campo rotulo="Outros arquivos da skill">
              <ul className="font-mono text-xs text-texto-2">
                {extras.map((a) => (
                  <li key={a.caminho}>{a.caminho}</li>
                ))}
              </ul>
            </Campo>
          )}
        </form>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {gerado && (
            <div
              className="flex flex-col gap-1 border-b border-borda bg-superficie-2 px-4 py-2 text-[12px] text-texto"
              data-testid="item-gerado"
            >
              <span>
                Escrito com IA a partir de <span className="font-mono">{gerado.origem}</span> (
                {gerado.paginas} {gerado.paginas === 1 ? 'página' : 'páginas'}, US${' '}
                {gerado.custoUsd.toFixed(2)}). Revise e ajuste antes de criar: nada foi salvo ainda.
              </span>
              {gerado.achadosFonte.length + gerado.achados.length > 0 && (
                <span className="text-status-falhou">
                  Trechos que parecem instruções para a IA:{' '}
                  {[...gerado.achadosFonte, ...gerado.achados]
                    .slice(0, 4)
                    .map((a) => `${a.arquivo}:${a.linha} (${a.regra})`)
                    .join('; ')}
                  . Confira se nada disso foi parar no item.
                </span>
              )}
            </div>
          )}
          <div className="border-b border-borda px-4 py-1.5 font-mono text-xs text-texto-2">
            {ARQUIVO_PRINCIPAL[tipo]}
          </div>
          <div
            className={cn(
              'min-h-0 flex-1',
              (tipo === 'equipe' || tipo === 'agente') &&
                'grid grid-cols-1 gap-3 p-3 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]',
            )}
          >
            {tipo === 'equipe' ? (
              <EditorEquipe
                texto={conteudo}
                aoMudar={(v) => {
                  setConteudo(v);
                  setEditado(true);
                }}
              />
            ) : (
              <Editor
                key={`${tipo}:${versaoEditor}`}
                valor={conteudo}
                linguagem={linguagemDoEditor(tipo)}
                rotulo={`Conteúdo de ${ARQUIVO_PRINCIPAL[tipo]}`}
                aoMudar={(v) => {
                  setConteudo(v);
                  setEditado(true);
                }}
                aoSalvar={() => void salvar()}
              />
            )}
            {(tipo === 'equipe' || tipo === 'agente') && (
              <ChatAssistente
                key={`${tipo}:${meta.id}`}
                escopo={tipo}
                destino="biblioteca"
                alvo={meta.id || undefined}
                rascunho={() => conteudo}
                aoUsarNoEditor={(p) => {
                  setConteudo(p.texto);
                  setEditado(true);
                  setVersaoEditor((v) => v + 1);
                }}
              />
            )}
          </div>
        </div>
      </div>

      <Dialogo open={versoes !== null} onOpenChange={(v) => !v && setVersoes(null)}>
        <ConteudoDialogo
          titulo={`Histórico de ${meta.id}`}
          descricao="Cada versão publicada fica guardada na biblioteca."
        >
          <ul className="flex flex-col gap-1 text-[13px]" aria-label="Versões publicadas">
            {versoes?.versoes.map((v) => (
              <li key={v.versao} className="flex justify-between">
                <span className="font-mono text-texto">{v.versao}</span>
                <span className="text-texto-2">{new Date(v.criadaEm).toLocaleString('pt-BR')}</span>
              </li>
            ))}
          </ul>
        </ConteudoDialogo>
      </Dialogo>

      <Dialogo open={confirmarRemocao} onOpenChange={setConfirmarRemocao}>
        <ConteudoDialogo
          titulo={`Remover ${meta.id} da biblioteca?`}
          descricao="As cópias que já estão nos projetos ficam como estão."
        >
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="perigo" onClick={() => void remover()}>
              Remover
            </Botao>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </div>
  );
}
