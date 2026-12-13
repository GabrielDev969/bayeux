'use client';

import { descreverRegra, type ItemEscolha, type Pergunta, type RespostaPergunta } from '@bayeux/core';
import { Check, CircleHelp, ShieldQuestion, X } from 'lucide-react';
import { useId, useState } from 'react';
import { Botao } from '@/componentes/ui/botao';
import { AreaTexto, Entrada } from '@/componentes/ui/campo';
import { cn } from '@/lib/utils';

type Responder = (resposta: RespostaPergunta) => Promise<void>;

function Resumo({ pergunta }: { pergunta: Pergunta }) {
  const r = pergunta.resposta;
  if (!r) return null;
  let texto: string;
  if (r.tipo === 'permissao') {
    texto =
      r.decisao === 'negar' ? `Negado${r.motivo ? `: ${r.motivo}` : ''}` : r.decisao === 'permitir-sempre' ? 'Permitido sempre nesta tarefa' : 'Permitido';
  } else if (r.tipo === 'escolha') {
    texto = Object.values(r.respostas).join(' · ');
  } else {
    texto = r.texto;
  }
  return (
    <p className="flex items-start gap-1.5 text-[12px] text-texto-2">
      {r.tipo === 'permissao' && r.decisao === 'negar' ? (
        <X size={14} strokeWidth={1.5} className="mt-px shrink-0" />
      ) : (
        <Check size={14} strokeWidth={1.5} className="mt-px shrink-0" />
      )}
      <span className="min-w-0 break-words">Você respondeu: {texto}</span>
    </p>
  );
}

function Permissao({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [motivo, setMotivo] = useState('');
  const [negando, setNegando] = useState(false);
  if (c.tipo !== 'permissao') return null;
  return (
    <>
      <p className="text-[13px] text-texto">
        O agente quer usar <strong className="font-medium">{c.ferramenta}</strong>:
      </p>
      <pre className="overflow-x-auto rounded-md bg-superficie-2 px-2 py-1.5 font-mono text-[12px] whitespace-pre-wrap break-all text-texto">{c.resumo}</pre>
      {c.motivo && <p className="text-[12px] text-texto-2">{c.motivo}</p>}
      {aberta &&
        (negando ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void responder({ tipo: 'permissao', decisao: 'negar', motivo: motivo.trim() });
            }}
          >
            <Entrada
              autoFocus
              aria-label="Motivo (opcional)"
              placeholder="Motivo para o agente (opcional)"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              className="h-8 text-[13px]"
            />
            <div className="flex gap-2">
              <Botao type="submit" tamanho="pequeno" variante="perigo">
                Negar
              </Botao>
              <Botao tamanho="pequeno" variante="fantasma" onClick={() => setNegando(false)}>
                Voltar
              </Botao>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Botao tamanho="pequeno" variante="primaria" onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir', motivo: '' })}>
              Permitir
            </Botao>
            {c.podeLembrar && c.regra && (
              <Botao
                tamanho="pequeno"
                title={`Não pergunta de novo nesta tarefa para: ${descreverRegra(c.regra)}`}
                onClick={() => void responder({ tipo: 'permissao', decisao: 'permitir-sempre', motivo: '' })}
              >
                Permitir sempre nesta tarefa
              </Botao>
            )}
            <Botao tamanho="pequeno" variante="fantasma" onClick={() => setNegando(true)}>
              Negar
            </Botao>
          </div>
        ))}
      {aberta && c.podeLembrar && c.regra && (
        <p className="text-[11px] text-texto-2">
          “Sempre” vale para <code className="font-mono">{descreverRegra(c.regra)}</code>.
        </p>
      )}
    </>
  );
}

function ItemDeEscolha({ item, valor, aoMudar }: { item: ItemEscolha; valor: string[]; aoMudar: (v: string[]) => void }) {
  const nome = useId();
  const [outra, setOutra] = useState('');
  const alternar = (rotulo: string) => {
    if (!item.multipla) return aoMudar([rotulo]);
    aoMudar(valor.includes(rotulo) ? valor.filter((v) => v !== rotulo) : [...valor, rotulo]);
  };
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1 text-[13px] text-texto">
        {item.titulo && <span className="mr-1.5 rounded bg-superficie-2 px-1.5 py-0.5 text-[11px] text-texto-2">{item.titulo}</span>}
        {item.pergunta}
      </legend>
      {item.opcoes.map((o) => (
        <label key={o.rotulo} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-0.5 text-[13px] hover:bg-superficie-2">
          <input
            type={item.multipla ? 'checkbox' : 'radio'}
            name={nome}
            checked={valor.includes(o.rotulo)}
            onChange={() => alternar(o.rotulo)}
            className="mt-1 accent-[var(--primaria)]"
          />
          <span>
            <span className="text-texto">{o.rotulo}</span>
            {o.descricao && <span className="block text-[12px] text-texto-2">{o.descricao}</span>}
          </span>
        </label>
      ))}
      <Entrada
        aria-label={`Outra resposta para: ${item.pergunta}`}
        placeholder="Outra resposta…"
        value={outra}
        onChange={(e) => {
          setOutra(e.target.value);
          aoMudar(e.target.value.trim() ? [e.target.value.trim()] : []);
        }}
        className="h-8 text-[13px]"
      />
    </fieldset>
  );
}

function Escolha({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [valores, setValores] = useState<Record<string, string[]>>({});
  if (c.tipo !== 'escolha') return null;
  if (!aberta) {
    return (
      <ul className="flex flex-col gap-0.5 text-[13px] text-texto">
        {c.itens.map((i) => (
          <li key={i.pergunta}>{i.pergunta}</li>
        ))}
      </ul>
    );
  }
  const completo = c.itens.every((i) => (valores[i.pergunta] ?? []).length > 0);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!completo) return;
        const respostas = Object.fromEntries(c.itens.map((i) => [i.pergunta, (valores[i.pergunta] ?? []).join(', ')]));
        void responder({ tipo: 'escolha', respostas });
      }}
    >
      {c.itens.map((item) => (
        <ItemDeEscolha
          key={item.pergunta}
          item={item}
          valor={valores[item.pergunta] ?? []}
          aoMudar={(v) => setValores((atual) => ({ ...atual, [item.pergunta]: v }))}
        />
      ))}
      <div>
        <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={!completo}>
          Responder
        </Botao>
      </div>
    </form>
  );
}

function Ajuda({ pergunta, aberta, responder }: { pergunta: Pergunta; aberta: boolean; responder: Responder }) {
  const c = pergunta.conteudo;
  const [texto, setTexto] = useState('');
  if (c.tipo !== 'ajuda') return null;
  return (
    <>
      <p className="text-[13px] whitespace-pre-wrap text-texto">{c.texto}</p>
      {aberta && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (texto.trim()) void responder({ tipo: 'ajuda', texto: texto.trim() });
          }}
        >
          <AreaTexto
            aria-label="Sua resposta"
            placeholder="Sua resposta…"
            rows={2}
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && texto.trim()) {
                e.preventDefault();
                void responder({ tipo: 'ajuda', texto: texto.trim() });
              }
            }}
            className="text-[13px]"
          />
          <div>
            <Botao type="submit" tamanho="pequeno" variante="primaria" disabled={!texto.trim()}>
              Responder
            </Botao>
          </div>
        </form>
      )}
    </>
  );
}

/** Cartão de pergunta ou pedido de permissão do agente, com a resposta pelo app. */
export function CartaoPergunta({ pergunta, responder }: { pergunta: Pergunta; responder: Responder }) {
  const [enviando, setEnviando] = useState(false);
  const aberta = pergunta.estado !== 'respondida' && !enviando;
  const pendente = pergunta.estado === 'pendente';
  const enviar: Responder = async (r) => {
    setEnviando(true);
    try {
      await responder(r);
    } finally {
      setEnviando(false);
    }
  };
  const Icone = pergunta.conteudo.tipo === 'permissao' ? ShieldQuestion : CircleHelp;
  const titulo = pergunta.conteudo.tipo === 'permissao' ? 'Pedido de permissão' : 'Pergunta do agente';
  return (
    <section
      aria-label={titulo}
      className={cn('flex flex-col gap-2 rounded-lg border p-3', pendente ? 'border-status-aguardando bg-status-aguardando/10' : 'border-borda bg-superficie')}
    >
      <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-texto">
        <Icone size={14} strokeWidth={1.5} className={pendente ? 'text-status-aguardando' : 'text-texto-2'} />
        {titulo}
        {pendente && <span className="ml-auto text-[11px] font-normal text-texto-2">Aguardando você</span>}
      </h3>
      {pergunta.conteudo.tipo === 'permissao' && <Permissao pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'escolha' && <Escolha pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.conteudo.tipo === 'ajuda' && <Ajuda pergunta={pergunta} aberta={aberta} responder={enviar} />}
      {pergunta.estado === 'expirada' && (
        <p className="text-[12px] text-texto-2">O agente parou antes da resposta. Responder agora retoma a conversa com ela.</p>
      )}
      <Resumo pergunta={pergunta} />
    </section>
  );
}
