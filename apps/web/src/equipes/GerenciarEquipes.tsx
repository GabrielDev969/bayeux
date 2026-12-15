'use client';

import {
  MODELOS_EQUIPE,
  type AgentesDoProjeto,
  type EquipeDoProjeto,
  type ModeloEquipe,
  type PropostaAssistente,
} from '@bayeux/core';
import { Pencil, Plus, RotateCcw, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';
import { ChatAssistente } from './ChatAssistente';
import { EditorAgente } from './EditorAgente';
import { EditorEquipe } from './EditorEquipe';
import { AGENTE_NOVO, lerAgente, lerEquipe } from './modelo';
import { Carregando } from '@/componentes/Carregando';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const campo =
  'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto placeholder:text-texto-2';

type Edicao =
  | { tipo: 'equipe'; id: string; texto: string }
  | { tipo: 'agente'; id: string; texto: string; novo: boolean };

const ROTULO_ORIGEM = {
  embutido: 'embutido',
  projeto: 'do projeto',
  personalizado: 'personalizado',
} as const;

/**
 * Equipes e agentes do projeto (ajuste da v0.10): criar a partir de um modelo, editar no formulário ou
 * no YAML, com o chat "Montar com IA" ao lado; agentes embutidos à vista, com "Personalizar" e "Voltar
 * ao padrão".
 */
export function GerenciarEquipes({
  projetoId,
  equipes,
  aoMudarEquipes,
}: {
  projetoId: string;
  equipes: EquipeDoProjeto;
  aoMudarEquipes: (e: EquipeDoProjeto) => void;
}) {
  const { cliente } = useApp();
  const [agentes, setAgentes] = useState<AgentesDoProjeto | null>(null);
  const [edicao, setEdicao] = useState<Edicao | null>(null);
  const [criando, setCriando] = useState<'equipe' | 'agente' | null>(null);
  const [novoId, setNovoId] = useState('');
  const [modelo, setModelo] = useState<ModeloEquipe>('padrao');
  const [apagar, setApagar] = useState<{
    tipo: 'equipe' | 'agente';
    id: string;
    rotulo: string;
  } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroEdicao, setErroEdicao] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente
      .agentesDaEquipe(projetoId)
      .then((a) => ativo && setAgentes(a))
      .catch(
        (e: unknown) => ativo && setErro(mensagem(e, 'Não foi possível carregar os agentes.')),
      );
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId]);

  async function recarregar() {
    if (!cliente) return;
    const [e, a] = await Promise.all([
      cliente.equipeDoProjeto(projetoId),
      cliente.agentesDaEquipe(projetoId),
    ]);
    aoMudarEquipes(e);
    setAgentes(a);
    return { e, a };
  }

  async function criar() {
    if (!cliente || !criando) return;
    const id = novoId.trim();
    setErro(null);
    try {
      if (criando === 'equipe') {
        const e = await cliente.criarEquipe(projetoId, { id, modelo });
        aoMudarEquipes(e);
        setEdicao({ tipo: 'equipe', id, texto: e.equipes.find((x) => x.id === id)?.yaml ?? '' });
      } else {
        if (agentes?.agentes.some((a) => a.id === id))
          throw new Error(`Já existe o agente "${id}".`);
        setEdicao({ tipo: 'agente', id, texto: AGENTE_NOVO, novo: true });
      }
      setCriando(null);
      setNovoId('');
    } catch (e) {
      setErro(e instanceof Error ? e.message : mensagem(e, 'Não foi possível criar.'));
    }
  }

  async function salvar() {
    if (!cliente || !edicao) return;
    setSalvando(true);
    setErroEdicao(null);
    try {
      if (edicao.tipo === 'equipe')
        aoMudarEquipes(await cliente.salvarEquipe(projetoId, edicao.id, { yaml: edicao.texto }));
      else setAgentes(await cliente.salvarAgenteEquipe(projetoId, edicao.id, edicao.texto));
      setEdicao(null);
    } catch (e) {
      setErroEdicao(mensagem(e, 'Não foi possível salvar.'));
    } finally {
      setSalvando(false);
    }
  }

  async function acaoAgente(id: string, acao: 'personalizar' | 'apagar') {
    if (!cliente) return;
    setErro(null);
    try {
      const a =
        acao === 'personalizar'
          ? await cliente.personalizarAgente(projetoId, id)
          : await cliente.apagarAgenteEquipe(projetoId, id);
      setAgentes(a);
      if (acao === 'personalizar') {
        const ag = a.agentes.find((x) => x.id === id);
        if (ag) setEdicao({ tipo: 'agente', id, texto: ag.texto, novo: false });
      }
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível mudar o agente.'));
    }
  }

  async function confirmarApagar() {
    if (!cliente || !apagar) return;
    setErro(null);
    try {
      if (apagar.tipo === 'equipe')
        aoMudarEquipes(await cliente.apagarEquipe(projetoId, apagar.id));
      else setAgentes(await cliente.apagarAgenteEquipe(projetoId, apagar.id));
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível apagar.'));
    } finally {
      setApagar(null);
    }
  }

  /** Depois de aplicar pelo chat: recarrega e, se for o item em edição, mostra o que foi gravado. */
  async function aoGravar(p: PropostaAssistente) {
    const r = await recarregar();
    if (!r || !edicao || p.tipo !== edicao.tipo || p.id !== edicao.id) return;
    const texto =
      p.tipo === 'equipe'
        ? r.e.equipes.find((x) => x.id === p.id)?.yaml
        : r.a.agentes.find((x) => x.id === p.id)?.texto;
    if (texto !== undefined)
      setEdicao({
        ...edicao,
        texto,
        ...(edicao.tipo === 'agente' ? { novo: false } : {}),
      } as Edicao);
  }

  const listaAgentes = agentes?.agentes.map((a) => ({ id: a.id, papel: a.papel }));
  const errosEdicao = edicao
    ? edicao.tipo === 'equipe'
      ? lerEquipe(
          edicao.texto,
          listaAgentes?.map((a) => a.id),
        ).erros
      : lerAgente(edicao.texto).erros
    : [];

  return (
    <div className="flex flex-col gap-3">
      {erro && <Aviso>{erro}</Aviso>}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] text-texto">Equipes do projeto</h3>
          <Botao
            tamanho="pequeno"
            variante="secundaria"
            className="ml-auto"
            onClick={() => setCriando('equipe')}
          >
            <Plus strokeWidth={1.5} />
            Nova equipe
          </Botao>
        </div>
        {equipes.equipes.length === 0 ? (
          <p className="text-xs text-texto-2">Nenhuma ainda: as tarefas usam a padrão do Bayeux.</p>
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Equipes do projeto">
            {equipes.equipes.map((x) => (
              <li
                key={x.id}
                className="flex items-center gap-2 text-[13px]"
                data-testid={`equipe-${x.id}`}
              >
                <span className="font-mono text-texto">{x.id}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-texto-2">
                  {x.equipe
                    ? x.equipe.etapas.map((e) => e.nome).join(' → ')
                    : `com erros: ${x.erros.join(' ')}`}
                </span>
                <Botao
                  tamanho="icone"
                  variante="fantasma"
                  aria-label={`Editar a equipe ${x.id}`}
                  onClick={() => setEdicao({ tipo: 'equipe', id: x.id, texto: x.yaml })}
                >
                  <Pencil strokeWidth={1.5} />
                </Botao>
                <Botao
                  tamanho="icone"
                  variante="fantasma"
                  aria-label={`Apagar a equipe ${x.id}`}
                  disabled={equipes.padrao === x.id}
                  title={equipes.padrao === x.id ? 'É a padrão do projeto' : undefined}
                  onClick={() =>
                    setApagar({ tipo: 'equipe', id: x.id, rotulo: `a equipe ${x.id}` })
                  }
                >
                  <Trash2 strokeWidth={1.5} />
                </Botao>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <h3 className="text-[13px] text-texto">Agentes</h3>
          <Botao
            tamanho="pequeno"
            variante="secundaria"
            className="ml-auto"
            onClick={() => setCriando('agente')}
          >
            <UserPlus strokeWidth={1.5} />
            Novo agente
          </Botao>
        </div>
        {!agentes ? (
          <Carregando tamanho="bloco" />
        ) : (
          <ul className="flex flex-col gap-1" aria-label="Agentes das equipes">
            {agentes.agentes.map((a) => (
              <li
                key={a.id}
                className="flex items-center gap-2 text-[13px]"
                data-testid={`agente-${a.id}`}
              >
                <span className="font-mono text-texto">{a.id}</span>
                <span className="rounded border border-borda px-1 text-[11px] text-texto-2">
                  {ROTULO_ORIGEM[a.origem]}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-texto-2" title={a.papel}>
                  {a.erro ? `arquivo com erro: ${a.erro}` : a.papel}
                  {' · '}
                  {a.modelo ?? 'segue a complexidade'}
                  {a.usadoEm.length ? ` · em ${a.usadoEm.join(', ')}` : ''}
                </span>
                {a.origem === 'embutido' ? (
                  <Botao
                    tamanho="pequeno"
                    variante="fantasma"
                    onClick={() => void acaoAgente(a.id, 'personalizar')}
                  >
                    Personalizar
                  </Botao>
                ) : (
                  <>
                    <Botao
                      tamanho="icone"
                      variante="fantasma"
                      aria-label={`Editar o agente ${a.id}`}
                      onClick={() =>
                        setEdicao({ tipo: 'agente', id: a.id, texto: a.texto, novo: false })
                      }
                    >
                      <Pencil strokeWidth={1.5} />
                    </Botao>
                    {a.origem === 'personalizado' ? (
                      <Botao
                        tamanho="pequeno"
                        variante="fantasma"
                        onClick={() => void acaoAgente(a.id, 'apagar')}
                      >
                        <RotateCcw strokeWidth={1.5} />
                        Voltar ao padrão
                      </Botao>
                    ) : (
                      <Botao
                        tamanho="icone"
                        variante="fantasma"
                        aria-label={`Apagar o agente ${a.id}`}
                        onClick={() =>
                          setApagar({ tipo: 'agente', id: a.id, rotulo: `o agente ${a.id}` })
                        }
                      >
                        <Trash2 strokeWidth={1.5} />
                      </Botao>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <Dialogo open={criando !== null} onOpenChange={(v) => !v && setCriando(null)}>
        <ConteudoDialogo
          titulo={criando === 'equipe' ? 'Nova equipe' : 'Novo agente'}
          descricao="Use letras minúsculas, números e hífens. Depois você edita no formulário ou pede à IA."
        >
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void criar();
            }}
          >
            <input
              aria-label={criando === 'equipe' ? 'Id da equipe' : 'Id do agente'}
              placeholder={criando === 'equipe' ? 'ex.: com-ux' : 'ex.: revisor-ux'}
              value={novoId}
              onChange={(e) => setNovoId(e.target.value.toLowerCase())}
              className={`${campo} font-mono`}
              autoFocus
            />
            {criando === 'equipe' && (
              <fieldset className="flex flex-col gap-1 text-[13px] text-texto">
                <legend className="mb-1 text-xs text-texto-2">Começar de</legend>
                {Object.entries(MODELOS_EQUIPE).map(([id, m]) => (
                  <label key={id} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="modelo-equipe"
                      checked={modelo === id}
                      onChange={() => setModelo(id as ModeloEquipe)}
                    />
                    {m.rotulo}
                    <span className="text-xs text-texto-2">{m.descricao}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex justify-end gap-2">
              <FecharDialogo asChild>
                <Botao variante="fantasma">Cancelar</Botao>
              </FecharDialogo>
              <Botao type="submit" variante="primaria" disabled={!ID.test(novoId.trim())}>
                Criar
              </Botao>
            </div>
          </form>
        </ConteudoDialogo>
      </Dialogo>

      <Dialogo
        open={edicao !== null}
        onOpenChange={(v) => !v && (setEdicao(null), setErroEdicao(null))}
      >
        {edicao && (
          <ConteudoDialogo
            titulo={edicao.tipo === 'equipe' ? `Equipe ${edicao.id}` : `Agente ${edicao.id}`}
            descricao={
              edicao.tipo === 'equipe'
                ? `Fica em .bayeux/equipes/${edicao.id}.yaml.`
                : `Fica em .bayeux/agentes/${edicao.id}.md e vira .claude/agents/${edicao.id}.md.`
            }
            className="flex h-[min(820px,calc(100vh-2rem))] w-[min(1180px,calc(100vw-2rem))] flex-col"
          >
            <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <div className="flex min-h-0 flex-col gap-2">
                {edicao.tipo === 'equipe' ? (
                  <EditorEquipe
                    texto={edicao.texto}
                    aoMudar={(texto) => setEdicao({ ...edicao, texto })}
                    agentes={listaAgentes}
                  />
                ) : (
                  <EditorAgente
                    texto={edicao.texto}
                    aoMudar={(texto) => setEdicao({ ...edicao, texto })}
                    catalogo={agentes ?? undefined}
                  />
                )}
              </div>
              <ChatAssistente
                key={`${edicao.tipo}:${edicao.id}`}
                escopo={edicao.tipo}
                destino="projeto"
                projetoId={projetoId}
                alvo={edicao.tipo === 'agente' && edicao.novo ? undefined : edicao.id}
                rascunho={() => edicao.texto}
                aoUsarNoEditor={(p) => setEdicao({ ...edicao, texto: p.texto })}
                aoGravar={(p) => void aoGravar(p)}
              />
            </div>
            {erroEdicao && (
              <div className="mt-2">
                <Aviso>{erroEdicao}</Aviso>
              </div>
            )}
            <div className="mt-3 flex justify-end gap-2">
              <FecharDialogo asChild>
                <Botao variante="fantasma">Fechar</Botao>
              </FecharDialogo>
              <Botao
                variante="primaria"
                disabled={salvando || errosEdicao.length > 0}
                onClick={() => void salvar()}
              >
                Salvar
              </Botao>
            </div>
          </ConteudoDialogo>
        )}
      </Dialogo>

      <Dialogo open={apagar !== null} onOpenChange={(v) => !v && setApagar(null)}>
        <ConteudoDialogo
          titulo={`Apagar ${apagar?.rotulo ?? ''}?`}
          descricao="O arquivo sai do projeto. Tarefas que já rodaram não mudam."
        >
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="perigo" onClick={() => void confirmarApagar()}>
              Apagar
            </Botao>
          </div>
        </ConteudoDialogo>
      </Dialogo>
    </div>
  );
}
