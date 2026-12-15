'use client';

import type { DadosProjetoMd, FormularioProjeto as Formulario } from '@bayeux/core';
import { useEffect, useState, type FormEvent } from 'react';
import { ErroDaemon } from '@/api/cliente';
import { Aviso } from '@/componentes/Aviso';
import { Botao } from '@/componentes/ui/botao';
import { Rotulo } from '@/componentes/ui/campo';
import { useApp } from '@/estado/AppContexto';
import { Carregando } from '@/componentes/Carregando';

const CAMPOS: { campo: keyof Formulario; rotulo: string; dica: string }[] = [
  { campo: 'oQueE', rotulo: 'O que é', dica: 'Em poucas frases, o que o projeto faz.' },
  { campo: 'objetivo', rotulo: 'Objetivo', dica: 'O problema que resolve e o que conta como sucesso.' },
  { campo: 'publico', rotulo: 'Público', dica: 'Quem usa e em que situação.' },
];

/** Formulário do `<pasta de dados>/projeto.md`: o que o código não diz. */
export function FormularioProjeto({ projetoId, pastaDados }: { projetoId: string; pastaDados: string }) {
  const { cliente } = useApp();
  const [dados, setDados] = useState<DadosProjetoMd | null>(null);
  const [form, setForm] = useState<Formulario>({ oQueE: '', objetivo: '', publico: '' });
  const [erro, setErro] = useState<string | null>(null);
  const [salvo, setSalvo] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!cliente) return;
    let ativo = true;
    cliente
      .lerProjetoMd(projetoId)
      .then((d) => {
        if (!ativo) return;
        setDados(d);
        setForm({ oQueE: d.oQueE, objetivo: d.objetivo, publico: d.publico });
      })
      .catch((e: unknown) => ativo && setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível ler o projeto.md.'));
    return () => {
      ativo = false;
    };
  }, [cliente, projetoId]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (!cliente) return;
    setEnviando(true);
    setErro(null);
    try {
      const d = await cliente.gravarProjetoMd(projetoId, form);
      setDados(d);
      setSalvo(true);
    } catch (e) {
      setErro(e instanceof ErroDaemon ? e.message : 'Não foi possível salvar.');
    } finally {
      setEnviando(false);
    }
  }

  if (!dados) return <div className="p-6 text-texto-2">{erro ? <Aviso>{erro}</Aviso> : <Carregando tamanho="bloco" />}</div>;
  const stack = Object.entries(dados.stack);

  return (
    <form onSubmit={(e) => void enviar(e)} className="mx-auto flex max-w-2xl flex-col gap-5 overflow-auto px-6 py-6" aria-label="Descrição do projeto">
      <div>
        <h2 className="text-sm font-semibold text-texto">Descrição do projeto</h2>
        <p className="mt-1 text-[13px] text-texto-2">
          O que o código não diz. Fica em <span className="font-mono">{pastaDados}/projeto.md</span>, que o AGENTS.md cita para a IA.
        </p>
      </div>
      {CAMPOS.map(({ campo, rotulo, dica }) => (
        <div key={campo} className="flex flex-col gap-1.5">
          <Rotulo htmlFor={`projeto-${campo}`}>{rotulo}</Rotulo>
          <textarea
            id={`projeto-${campo}`}
            rows={3}
            value={form[campo]}
            placeholder={dica}
            onChange={(e) => {
              setForm((f) => ({ ...f, [campo]: e.target.value }));
              setSalvo(false);
            }}
            className="w-full resize-y rounded-lg border border-borda bg-superficie px-3 py-2 text-sm text-texto placeholder:text-texto-2 transicao transition-colors focus-visible:border-primaria"
          />
        </div>
      ))}
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-texto">Stack detectada</span>
        {stack.length === 0 ? (
          <p className="text-[13px] text-texto-2">Nenhuma tecnologia conhecida nos package.json.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5" aria-label="Stack detectada">
            {stack.map(([nome, versao]) => (
              <li key={nome} className="rounded-md border border-borda bg-superficie-2 px-2 py-0.5 font-mono text-xs text-texto">
                {nome}@{versao}
              </li>
            ))}
          </ul>
        )}
      </div>
      {erro && <Aviso>{erro}</Aviso>}
      <div className="flex items-center justify-end gap-3">
        {salvo && (
          <span className="text-[13px] text-texto-2" role="status">
            Salvo.
          </span>
        )}
        <Botao type="submit" variante="primaria" disabled={enviando}>
          {enviando ? 'Salvando…' : 'Salvar descrição'}
        </Botao>
      </div>
    </form>
  );
}
