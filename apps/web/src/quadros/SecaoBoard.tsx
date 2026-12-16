'use client';

import {
  PAPEIS_COLUNA,
  ROTULO_PAPEL_COLUNA,
  type CampoBoard,
  type CampoTarefaBoard,
  type ConfigurarBoard,
  type PapelColuna,
  type QuadroBoard,
} from '@bayeux/core';
import { useEffect, useRef, useState } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { EditorColunas } from './EditorColunas';
import { ROTULO_MOMENTO, resumoPermissoes } from './proposta';
import { avisarQuadros } from './useQuadros';

const seletor = 'h-8 rounded-md border border-borda bg-superficie px-2 text-[13px] text-texto';

const CAMPOS: { campo: CampoTarefaBoard; rotulo: string; tipo: CampoBoard['tipo'] }[] = [
  { campo: 'prioridade', rotulo: 'Prioridade', tipo: 'single_select' },
  { campo: 'tamanho', rotulo: 'Tamanho', tipo: 'single_select' },
  { campo: 'pontos', rotulo: 'Pontos', tipo: 'number' },
  { campo: 'inicio', rotulo: 'Início', tipo: 'date' },
  { campo: 'entrega', rotulo: 'Entrega', tipo: 'date' },
  { campo: 'tipoNoBoard', rotulo: 'Tipo no board', tipo: 'single_select' },
];

function configInicial(q: QuadroBoard, proposta: ConfigurarBoard | null): ConfigurarBoard {
  if (proposta) return proposta;
  return {
    papeis: q.colunas.map((c) => ({ colunaId: c.id, papel: c.papel })),
    destinos: q.destinos,
    reserva: q.reserva,
    correspondencia: q.correspondencia,
  };
}

function Configurar({
  projetoId,
  quadro,
  proposta,
  aoFechar,
}: {
  projetoId: string;
  quadro: QuadroBoard;
  proposta: ConfigurarBoard | null;
  aoFechar: () => void;
}) {
  const { cliente } = useApp();
  const [config, setConfig] = useState<ConfigurarBoard>(() => configInicial(quadro, proposta));
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const papelDe = (id: string) =>
    config.papeis.find((p) => p.colunaId === id)?.papel ?? 'esperando';

  async function salvar() {
    if (!cliente) return;
    setSalvando(true);
    try {
      await cliente.configurarBoard(projetoId, quadro.id, config);
      avisarQuadros();
      aoFechar();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar a configuração.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div
      className="flex flex-col gap-3 rounded-lg border border-borda bg-superficie-2 p-3"
      aria-label={`Configurar ${quadro.nome}`}
    >
      <div className="flex flex-col gap-1.5">
        <h4 className="text-[12px] font-medium text-texto-2">O que cada coluna significa</h4>
        {quadro.colunas.map((c) => (
          <label
            key={c.id}
            className="flex items-center justify-between gap-3 text-[13px] text-texto"
          >
            <span>{c.nome}</span>
            <select
              className={seletor}
              value={papelDe(c.id)}
              onChange={(e) =>
                setConfig({
                  ...config,
                  papeis: config.papeis.map((p) =>
                    p.colunaId === c.id ? { ...p, papel: e.target.value as PapelColuna } : p,
                  ),
                })
              }
            >
              {PAPEIS_COLUNA.map((p) => (
                <option key={p} value={p}>
                  {ROTULO_PAPEL_COLUNA[p]}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>

      <div className="flex flex-col gap-1.5">
        <h4 className="text-[12px] font-medium text-texto-2">Quando o Bayeux mexe na tarefa</h4>
        {PAPEIS_COLUNA.map((papel) => (
          <label
            key={papel}
            className="flex items-center justify-between gap-3 text-[13px] text-texto"
          >
            <span>Quando: {ROTULO_MOMENTO[papel]}</span>
            <select
              className={seletor}
              value={config.destinos[papel] ?? ''}
              onChange={(e) =>
                setConfig({
                  ...config,
                  destinos: { ...config.destinos, [papel]: e.target.value || null },
                })
              }
            >
              <option value="">Não mexer</option>
              {quadro.colunas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="flex items-center justify-between gap-3 text-[13px] text-texto">
          <span>Coluna de reserva (quando a coluna some do board)</span>
          <select
            className={seletor}
            value={config.reserva ?? ''}
            onChange={(e) => setConfig({ ...config, reserva: e.target.value || null })}
          >
            <option value="">Nenhuma</option>
            {quadro.colunas.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-1.5">
        <h4 className="text-[12px] font-medium text-texto-2">Campos da tarefa no board</h4>
        {CAMPOS.map(({ campo, rotulo, tipo }) => (
          <label
            key={campo}
            className="flex items-center justify-between gap-3 text-[13px] text-texto"
          >
            <span>{rotulo}</span>
            <select
              className={seletor}
              value={config.correspondencia[campo] ?? ''}
              onChange={(e) => {
                const { [campo]: _tira, ...resto } = config.correspondencia;
                setConfig({
                  ...config,
                  correspondencia: e.target.value ? { ...resto, [campo]: e.target.value } : resto,
                });
              }}
            >
              <option value="">Só no Bayeux</option>
              {quadro.campos
                .filter((f) => f.tipo === tipo)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
            </select>
          </label>
        ))}
      </div>

      {erro && <Aviso>{erro}</Aviso>}
      <div className="flex gap-2">
        <Botao
          tamanho="pequeno"
          variante="primaria"
          carregando={salvando}
          onClick={() => void salvar()}
        >
          {salvando ? 'Salvando…' : 'Salvar configuração'}
        </Botao>
        <Botao tamanho="pequeno" variante="fantasma" disabled={salvando} onClick={aoFechar}>
          Cancelar
        </Botao>
      </div>
    </div>
  );
}

function CartaoBoard({
  projetoId,
  quadro,
  propostaInicial,
  aoDispensarProposta,
}: {
  projetoId: string;
  quadro: QuadroBoard;
  propostaInicial: ConfigurarBoard | null;
  aoDispensarProposta: () => void;
}) {
  const { cliente } = useApp();
  const [configurando, setConfigurando] = useState(false);
  const [propostaBuscada, setProposta] = useState<ConfigurarBoard | null>(null);
  const decidindo = propostaInicial !== null && !configurando;
  const [avisos, setAvisos] = useState<string[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [acao, setAcao] = useState<'configurar' | 'ler' | 'tirar' | null>(null);
  const ocupado = acao !== null;

  async function importarSozinho(ligado: boolean) {
    if (!cliente || ocupado) return;
    try {
      await cliente.configurarIssuesNovas(projetoId, quadro.id, ligado);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível mudar a opção.');
    }
  }

  async function configurarAgora() {
    if (ocupado) return;
    if (cliente && !quadro.configurado && !propostaInicial) {
      setAcao('configurar');
      try {
        const p = await cliente.propostaBoard(projetoId, quadro.id).catch(() => null);
        if (p) setProposta(p);
      } finally {
        setAcao(null);
      }
    }
    setConfigurando(true);
  }

  async function ler() {
    if (!cliente || ocupado) return;
    setAcao('ler');
    try {
      const r = await cliente.lerBoard(projetoId, quadro.id);
      setAvisos(r.avisos);
      setErro(null);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o board.');
    } finally {
      setAcao(null);
    }
  }

  async function tirar() {
    if (!cliente || ocupado) return;
    setAcao('tirar');
    try {
      await cliente.tirarBoard(projetoId, quadro.id);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível tirar o board.');
      setConfirmando(false);
    } finally {
      setAcao(null);
    }
  }

  return (
    <li
      className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie p-3"
      aria-label={quadro.nome}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-medium text-texto">{quadro.nome}</span>
        <span className="rounded-md border border-borda bg-superficie-2 px-1.5 py-0.5 text-[11px] text-texto-2">
          {quadro.configurado ? 'Configurado' : 'Sem configurar'}
        </span>
        {quadro.url && (
          <a
            href={quadro.url}
            target="_blank"
            rel="noreferrer"
            className="text-[12px] text-texto-2 underline underline-offset-2 hover:text-texto"
          >
            {quadro.url}
          </a>
        )}
      </div>
      {quadro.permissoes && (
        <p className="text-[12px] text-texto-2">{resumoPermissoes(quadro.permissoes)}</p>
      )}
      {decidindo && (
        <div
          className="flex flex-col gap-2 rounded-lg border border-borda bg-superficie-2 p-3"
          aria-label="Proposta de configuração"
        >
          <p className="text-[13px] text-texto">O Bayeux leu o board e propõe isto:</p>
          <ul className="flex flex-col gap-0.5 text-[12px] text-texto-2">
            {quadro.colunas.map((c) => (
              <li key={c.id}>
                {c.nome}:{' '}
                {
                  ROTULO_PAPEL_COLUNA[
                    propostaInicial.papeis.find((p) => p.colunaId === c.id)?.papel ?? c.papel
                  ]
                }
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Botao tamanho="pequeno" variante="primaria" onClick={() => setConfigurando(true)}>
              Configurar agora
            </Botao>
            <Botao tamanho="pequeno" variante="fantasma" onClick={aoDispensarProposta}>
              Deixar para depois
            </Botao>
          </div>
        </div>
      )}
      {!quadro.configurado && !configurando && !decidindo && (
        <p className="text-[12px] text-texto-2">
          Enquanto o board não é configurado, o Bayeux só lê; nada é movido nem escrito nele.
        </p>
      )}
      {configurando ? (
        <Configurar
          projetoId={projetoId}
          quadro={quadro}
          proposta={propostaInicial ?? propostaBuscada}
          aoFechar={() => {
            setConfigurando(false);
            aoDispensarProposta();
          }}
        />
      ) : decidindo ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <Botao
            tamanho="pequeno"
            variante={quadro.configurado ? 'secundaria' : 'primaria'}
            carregando={acao === 'configurar'}
            disabled={ocupado}
            onClick={() => void configurarAgora()}
          >
            {quadro.configurado ? 'Mudar a configuração' : 'Configurar agora'}
          </Botao>
          <Botao
            tamanho="pequeno"
            carregando={acao === 'ler'}
            disabled={ocupado}
            onClick={() => void ler()}
          >
            {acao === 'ler' ? 'Lendo o board…' : 'Ler de novo'}
          </Botao>
          {!confirmando ? (
            <Botao
              tamanho="pequeno"
              variante="perigo"
              disabled={ocupado}
              onClick={() => setConfirmando(true)}
            >
              Tirar board
            </Botao>
          ) : (
            <span className="flex flex-wrap items-center gap-2 text-[13px] text-texto">
              Tirar este board? As tarefas e as issues ficam.
              <Botao
                tamanho="pequeno"
                variante="perigo"
                carregando={acao === 'tirar'}
                onClick={() => void tirar()}
              >
                {acao === 'tirar' ? 'Tirando…' : 'Tirar mesmo'}
              </Botao>
              <Botao
                tamanho="pequeno"
                variante="fantasma"
                disabled={ocupado}
                onClick={() => setConfirmando(false)}
              >
                Cancelar
              </Botao>
            </span>
          )}
        </div>
      )}
      <label className="flex items-start gap-2 text-[13px] text-texto-2">
        <input
          type="checkbox"
          className="mt-0.5 accent-primaria"
          checked={quadro.importarNovasSozinho}
          disabled={ocupado}
          onChange={(e) => void importarSozinho(e.target.checked)}
        />
        <span>
          Importar sozinho as issues novas para mim
          <span className="block text-[12px]">
            Elas viram tarefas na fila; o agente só começa quando você mandar (e issue de fora ainda pede aprovação).
          </span>
        </span>
      </label>
      {avisos.map((a) => (
        <Aviso key={a}>{a}</Aviso>
      ))}
      {erro && <Aviso>{erro}</Aviso>}
    </li>
  );
}

/** Seção "Board" do projeto/workspace (v0.13): ligar GitHub Projects, configurar e editar as colunas do Bayeux. */
export function SecaoBoard({
  projetoId,
  quadros,
  rolar,
}: {
  projetoId: string;
  quadros: QuadroBoard[] | null;
  rolar?: boolean;
}) {
  const { cliente } = useApp();
  const raiz = useRef<HTMLElement>(null);
  const [link, setLink] = useState('');
  const [ligando, setLigando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const carregado = quadros !== null;
  const [propostas, setPropostas] = useState<Record<string, ConfigurarBoard>>({});

  useEffect(() => {
    if (rolar && carregado) raiz.current?.scrollIntoView?.({ block: 'start' });
  }, [rolar, carregado]);

  async function ligar() {
    if (!cliente || !link.trim() || ligando) return;
    setLigando(true);
    try {
      const r = await cliente.ligarBoard(projetoId, link.trim());
      const proposta = await cliente.propostaBoard(projetoId, r.quadro.id).catch(() => null);
      if (proposta) setPropostas((p) => ({ ...p, [r.quadro.id]: proposta }));
      setLink('');
      setErro(null);
      avisarQuadros();
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ligar o board.');
    } finally {
      setLigando(false);
    }
  }

  const github = (quadros ?? []).filter((q) => q.tipo === 'github');
  const local = (quadros ?? []).find((q) => q.tipo === 'local');

  return (
    <section ref={raiz} aria-label="Board" className="flex flex-col gap-2">
      <h2 className="text-[13px] font-medium text-texto">Board</h2>
      {github.length > 0 && (
        <ul className="flex flex-col gap-2">
          {github.map((q) => (
            <CartaoBoard
              key={q.id}
              projetoId={projetoId}
              quadro={q}
              propostaInicial={propostas[q.id] ?? null}
              aoDispensarProposta={() =>
                setPropostas((p) => {
                  const { [q.id]: _tira, ...resto } = p;
                  return resto;
                })
              }
            />
          ))}
        </ul>
      )}
      <form
        className="flex flex-col gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          void ligar();
        }}
      >
        <label className="text-[12px] text-texto-2" htmlFor="link-board">
          Link do GitHub Project
        </label>
        <div className="flex gap-2">
          <Entrada
            id="link-board"
            value={link}
            placeholder="https://github.com/orgs/empresa/projects/1"
            onChange={(e) => setLink(e.target.value)}
            disabled={ligando}
            className="text-[13px]"
          />
          <Botao type="submit" tamanho="pequeno" carregando={ligando} disabled={!link.trim()}>
            {ligando ? 'Lendo o board…' : 'Ligar'}
          </Botao>
        </div>
      </form>
      {erro && <Aviso>{erro}</Aviso>}
      {local && <EditorColunas projetoId={projetoId} quadro={local} />}
    </section>
  );
}
