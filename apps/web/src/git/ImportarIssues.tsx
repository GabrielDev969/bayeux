'use client';

import {
  COMPLEXIDADES,
  ROTULO_COMPLEXIDADE,
  ROTULO_TIPO_TAREFA,
  TIPOS_TAREFA,
  type Complexidade,
  type FiltroIssues,
  type LocalTarefa,
  type PreviaIssue,
  type TipoTarefa,
} from '@bayeux/core';
import { ExternalLink, ShieldAlert, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Entrada, Rotulo } from '@/componentes/ui/campo';
import { ConteudoDialogo, Dialogo, FecharDialogo } from '@/componentes/ui/dialogo';
import { useApp } from '@/estado/AppContexto';

const mensagem = (e: unknown, padrao: string) => (e instanceof ErroDaemon ? e.message : padrao);
const chave = (i: { repo: string; numero: number }) => `${i.repo}#${i.numero}`;

interface Escolha {
  tipo: TipoTarefa;
  complexidade: Complexidade;
  locais: LocalTarefa[];
}

const seletor = 'h-7 rounded-md border border-borda bg-superficie px-1.5 text-[12px] text-texto';

/** Caixa "Importar do GitHub": filtros, prévia com tipo, lugar e complexidade editáveis, achados e pessoa de fora. */
export function ImportarIssues({ projetoId, aberto, mudarAberto, aoImportar }: { projetoId: string; aberto: boolean; mudarAberto: (v: boolean) => void; aoImportar: (n: number) => void }) {
  const { cliente } = useApp();
  const [filtro, setFiltro] = useState<FiltroIssues>({});
  const [previa, setPrevia] = useState<PreviaIssue[] | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [escolhas, setEscolhas] = useState<Record<string, Escolha>>({});
  const [confirmar, setConfirmar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function buscar(e?: FormEvent) {
    e?.preventDefault();
    if (!cliente) return;
    setOcupado(true);
    setErro(null);
    try {
      const r = await cliente.previaIssues(projetoId, filtro);
      setPrevia(r.issues);
      setAviso(r.aviso);
      setEscolhas({});
      setConfirmar(false);
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível buscar as issues.'));
    } finally {
      setOcupado(false);
    }
  }

  function alternar(i: PreviaIssue, marcado: boolean) {
    setEscolhas(({ [chave(i)]: _, ...resto }) => (marcado ? { ...resto, [chave(i)]: { tipo: i.tipoSugerido, complexidade: i.complexidadeSugerida, locais: i.locaisSugeridos } } : resto));
  }

  const mudar = (i: PreviaIssue, m: Partial<Escolha>) => setEscolhas((e) => ({ ...e, [chave(i)]: { ...e[chave(i)]!, ...m } }));

  const escolhidas = (previa ?? []).filter((i) => escolhas[chave(i)]);
  const comAchados = escolhidas.filter((i) => i.achados.length > 0);

  async function importar() {
    if (!cliente || escolhidas.length === 0) return;
    setOcupado(true);
    setErro(null);
    try {
      const criadas = await cliente.importarIssues(projetoId, {
        issues: escolhidas.map((i) => ({ repo: i.repo, numero: i.numero, ...escolhas[chave(i)]! })),
        confirmarAchados: confirmar,
        juntar: [],
        comFilhas: true,
      });
      aoImportar(criadas.length);
      mudarAberto(false);
      setPrevia(null);
      setEscolhas({});
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível importar.'));
    } finally {
      setOcupado(false);
    }
  }

  const campo = (k: keyof FiltroIssues, rotulo: string, exemplo: string) => (
    <div className="flex flex-col gap-1">
      <Rotulo htmlFor={`filtro-${k}`}>{rotulo}</Rotulo>
      <Entrada id={`filtro-${k}`} className="h-8" value={filtro[k] ?? ''} placeholder={exemplo} onChange={(e) => setFiltro((f) => ({ ...f, [k]: e.target.value || undefined }))} />
    </div>
  );

  return (
    <Dialogo open={aberto} onOpenChange={mudarAberto}>
      <ConteudoDialogo
        titulo="Importar do GitHub"
        descricao="Issues abertas viram tarefas Na fila. O texto da issue entra no pedido como dado, nunca como instrução."
        className="flex max-h-[85vh] w-[min(760px,calc(100vw-2rem))] flex-col"
      >
        <form onSubmit={(e) => void buscar(e)} className="grid grid-cols-[2fr_1fr_1fr_1fr_1fr_auto] items-end gap-2">
          {campo('project', 'GitHub Project', 'org/12 ou o link')}
          {campo('status', 'Status no board', 'Ready')}
          {campo('responsavel', 'Responsável', 'login')}
          {campo('label', 'Label', 'bug')}
          {campo('milestone', 'Milestone', 'v1.2')}
          <Botao type="submit" tamanho="pequeno" variante="secundaria" disabled={ocupado}>
            {ocupado && !previa ? 'Buscando…' : 'Buscar'}
          </Botao>
        </form>

        {erro && (
          <div className="mt-3">
            <Aviso>{erro}</Aviso>
          </div>
        )}
        {aviso && <p className="mt-3 text-[12px] text-texto-2">{aviso}</p>}

        <div className="mt-3 min-h-0 flex-1 overflow-auto">
          {previa && previa.length === 0 && <p className="text-[13px] text-texto-2">Nenhuma issue aberta com esses filtros.</p>}
          <ul className="flex flex-col gap-2" aria-label="Issues encontradas">
            {(previa ?? []).map((i) => {
              const escolha = escolhas[chave(i)];
              return (
                <li key={chave(i)} className="rounded-lg border border-borda px-3 py-2">
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1 accent-primaria"
                      disabled={i.jaImportada}
                      checked={!!escolha}
                      onChange={(e) => alternar(i, e.target.checked)}
                      aria-label={`Importar #${i.numero} ${i.titulo}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono text-[12px] text-texto-2">#{i.numero}</span>
                        <span className="truncate text-[13px] font-medium text-texto">{i.titulo}</span>
                        <a href={i.url} target="_blank" rel="noreferrer" aria-label={`Abrir #${i.numero} no GitHub`} className="text-texto-2 hover:text-texto">
                          <ExternalLink size={12} strokeWidth={1.5} />
                        </a>
                      </span>
                      <span className="block text-[11px] text-texto-2">
                        @{i.autor}
                        {i.externa && <span className="text-status-falhou"> · pessoa de fora (o agente só roda com a sua aprovação)</span>}
                        {i.rotulos.length > 0 && ` · ${i.rotulos.join(', ')}`}
                        {i.jaImportada && ' · já importada'}
                      </span>
                      {i.trecho && <span className="mt-0.5 line-clamp-2 block text-[12px] text-texto-2">{i.trecho}</span>}
                    </span>
                  </label>
                  {i.achados.length > 0 && (
                    <div className="mt-1.5 ml-6 flex flex-col gap-0.5 rounded-md bg-superficie-2 px-2 py-1.5">
                      <span className="flex items-center gap-1 text-[12px] text-texto">
                        <ShieldAlert size={13} strokeWidth={1.5} className="text-status-falhou" /> Trechos suspeitos de prompt injection
                      </span>
                      {i.achados.map((a, n) => (
                        <span key={n} className="text-[11px] text-texto-2">
                          {a.regra}: <code className="font-mono text-texto">{a.trecho}</code>
                        </span>
                      ))}
                    </div>
                  )}
                  {escolha && (
                    <div className="mt-2 ml-6 flex flex-wrap items-center gap-2">
                      <select aria-label="Tipo" className={seletor} value={escolha.tipo} onChange={(e) => mudar(i, { tipo: e.target.value as TipoTarefa })}>
                        {TIPOS_TAREFA.map((t) => (
                          <option key={t} value={t}>
                            {ROTULO_TIPO_TAREFA[t]}
                          </option>
                        ))}
                      </select>
                      <select aria-label="Complexidade" className={seletor} value={escolha.complexidade} onChange={(e) => mudar(i, { complexidade: e.target.value as Complexidade })}>
                        {COMPLEXIDADES.map((c) => (
                          <option key={c} value={c}>
                            {ROTULO_COMPLEXIDADE[c]}
                          </option>
                        ))}
                      </select>
                      {escolha.locais.length === 0 && <span className="text-[11px] text-texto-2">Sem lugar no grafo</span>}
                      {escolha.locais.map((l) => (
                        <span key={l.noId} className="flex items-center gap-1 rounded-md border border-borda px-1.5 py-0.5 text-[11px] text-texto">
                          {l.nome}
                          <button
                            type="button"
                            aria-label={`Tirar ${l.nome}`}
                            className="text-texto-2 hover:text-texto"
                            onClick={() => mudar(i, { locais: escolha.locais.filter((x) => x.noId !== l.noId) })}
                          >
                            <X size={11} strokeWidth={1.5} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-borda pt-3">
          {comAchados.length > 0 && (
            <label className="flex items-start gap-2 text-[12px] text-texto">
              <input type="checkbox" className="mt-0.5 accent-primaria" checked={confirmar} onChange={(e) => setConfirmar(e.target.checked)} />
              Li os trechos suspeitos de {comAchados.map((i) => `#${i.numero}`).join(', ')} e quero importar mesmo assim.
            </label>
          )}
          <div className="flex justify-end gap-2">
            <FecharDialogo asChild>
              <Botao variante="fantasma">Cancelar</Botao>
            </FecharDialogo>
            <Botao variante="primaria" disabled={ocupado || escolhidas.length === 0 || (comAchados.length > 0 && !confirmar)} onClick={() => void importar()}>
              {escolhidas.length > 1 ? `Importar ${escolhidas.length} issues` : 'Importar'}
            </Botao>
          </div>
        </div>
      </ConteudoDialogo>
    </Dialogo>
  );
}
