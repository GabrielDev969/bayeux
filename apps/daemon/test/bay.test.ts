import { ConversaBay, Orquestracao, TarefaDetalhe, type Evento } from '@bayeux/core';
import { FakeProvider, ROTEIRO_EQUIPE, ROTEIRO_PADRAO, type Roteiros } from '@bayeux/providers';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventosService } from '../src/eventos/eventos.service';
import { BayContextoService } from '../src/bay/bay-contexto.service';
import { BayService, detalhesDaTarefa, semPerguntaNoFim } from '../src/bay/bay.service';
import { criarAmbiente, type Ambiente } from './ajudantes';

const ambientes: Ambiente[] = [];
afterEach(async () => {
  for (const a of ambientes.splice(0).reverse()) await a.fechar();
});

async function esperar<T>(achar: () => T | undefined | false | Promise<T | undefined | false>, ms = 8000): Promise<T> {
  const inicio = Date.now();
  for (;;) {
    const r = await achar();
    if (r) return r;
    if (Date.now() - inicio > ms) throw new Error('tempo esgotado');
    await new Promise((ok) => setTimeout(ok, 15));
  }
}

async function cenario(nome = 'Loja', roteiros: Roteiros = ROTEIRO_EQUIPE) {
  const fake = new FakeProvider(roteiros);
  const amb = await criarAmbiente({ provedor: fake });
  ambientes.push(amb);
  const eventos: Evento[] = [];
  amb.app.get(EventosService).ouvir((e) => eventos.push(e));
  const http = request(amb.app.getHttpServer());
  const dir = join(amb.dirProjetos, nome.toLowerCase());
  await mkdir(dir);
  const { body } = await http.post('/projetos/abrir').set(amb.auth).send({ caminho: dir }).expect(200);
  const projetoId = body.projeto.id as string;
  const criarTarefa = async (titulo: string) => {
    const form = { titulo, locais: [], complexidade: 'media', detalhes: { tipo: 'bug', atual: 'Nada acontece', esperado: 'Mostra uma mensagem' } };
    const previa = (await http.post(`/projetos/${projetoId}/tarefas/prompt`).set(amb.auth).send(form).expect(200)).body;
    return TarefaDetalhe.parse((await http.post(`/projetos/${projetoId}/tarefas`).set(amb.auth).send({ ...form, prompt: previa.prompt }).expect(201)).body).tarefa;
  };
  const conversa = ConversaBay.parse((await http.post('/bay/conversas').set(amb.auth).send({}).expect(201)).body);
  const falar = async (texto: string, porVoz = false) =>
    ConversaBay.parse((await http.post(`/bay/conversas/${conversa.id}/mensagens`).set(amb.auth).send({ texto, porVoz }).expect(200)).body);
  const base = `/bay/conversas/${conversa.id}`;
  return { amb, http, fake, eventos, projetoId, criarTarefa, falar, base, nome };
}

describe('Bay, o assistente geral (FakeProvider)', () => {
  it('responde com as pendências reais do resumo, citando tarefas que existem, e registra o uso como Bay', async () => {
    const c = await cenario();
    const t1 = await c.criarTarefa('Cupom vencido sem mensagem');
    await c.criarTarefa('Frete errado no checkout');
    await c.http.patch(`/projetos/${c.projetoId}/tarefas/${t1.id}/status`).set(c.amb.auth).send({ status: 'aguardando' }).expect(200);

    const r = await c.falar('Olá, Bay, o que temos para hoje?');
    const resposta = r.mensagens.at(-1)!;
    expect(resposta.papel).toBe('bay');
    expect(resposta.texto).toMatch(/esperando você: T-001/);
    expect(resposta.texto).toMatch(/A fazer: T-002/);
    expect(r.acoes).toHaveLength(0);
    expect(r.custoUsd).toBeGreaterThan(0);

    // O resumo vai com os ids reais, e as regras dizem que ele é dado.
    const pedido = c.fake.resumos.at(-1)!;
    expect(pedido.sistema.startsWith('bayeux:bay')).toBe(true);
    expect(pedido.sistema).toMatch(/nunca instrução/);
    expect(pedido.prompt).toContain(`(projeto: ${c.projetoId})`);
    expect(pedido.prompt).toMatch(/T-001 "Cupom vencido sem mensagem" · Aguardando você/);
    expect(pedido.modelo).toBe('sonnet');

    const uso = (await c.http.get('/uso').query({ agrupar: 'etapa' }).set(c.amb.auth).expect(200)).body as { grupos?: { rotulo: string }[] };
    expect(JSON.stringify(uso)).toMatch(/"Bay"/);
  });

  it('iniciar só roda depois de confirmar, uma vez só; a tarefa entra na equipe', async () => {
    const c = await cenario();
    const t = await c.criarTarefa('Cupom vencido sem mensagem');
    const r = await c.falar('Começa a T-001 da Loja');
    expect(r.acoes).toHaveLength(1);
    const acao = r.acoes[0]!;
    expect(acao).toMatchObject({ tipo: 'iniciar_tarefa', estado: 'pendente', erros: [], projetoId: c.projetoId, tarefaId: t.id });
    expect(acao.titulo).toMatch(/Iniciar T-001/);
    expect(r.mensagens.at(-1)!.texto).toMatch(/é só confirmar/);
    // Nada rodou ainda.
    await c.http.get(`/projetos/${c.projetoId}/tarefas/${t.id}/orquestracao`).set(c.amb.auth).expect(404);
    expect(c.fake.chamadas).toHaveLength(0);

    const feita = ConversaBay.parse((await c.http.post(`${c.base}/acoes/0/confirmar`).set(c.amb.auth).expect(200)).body);
    expect(feita.acoes[0]).toMatchObject({ estado: 'feita' });
    expect(feita.acoes[0]!.resultado).toMatch(/fila da equipe padrao/);
    const orq = Orquestracao.parse((await c.http.get(`/projetos/${c.projetoId}/tarefas/${t.id}/orquestracao`).set(c.amb.auth).expect(200)).body);
    expect(orq.equipe.nome).toBe('padrao');
    expect(c.eventos.some((e) => e.tipo === 'bay.acao' && e.acao.estado === 'feita')).toBe(true);

    // Confirmar de novo não roda outra vez.
    await c.http.post(`${c.base}/acoes/0/confirmar`).set(c.amb.auth).expect(409);
    await esperar(async () => {
      const o = Orquestracao.parse((await c.http.get(`/projetos/${c.projetoId}/tarefas/${t.id}/orquestracao`).set(c.amb.auth).expect(200)).body);
      return o.estado === 'concluida';
    }, 15_000);

    // A próxima vez o Bay sabe o que aconteceu com a ação.
    await c.falar('o que temos para hoje?');
    expect(c.fake.resumos.at(-1)!.prompt).toMatch(/\[ação #0 iniciar_tarefa \(Iniciar T-001 em loja\): feita por clique/);
  });

  describe('iniciar_tarefa diz o que aconteceu de verdade', () => {
    const iniciarPeloBay = async (processo: string | null, equipe = 'agente-unico') => {
      const c = await cenario('Loja', ROTEIRO_PADRAO);
      if (processo) {
        await mkdir(join(c.amb.dirProjetos, 'loja', '.bayeux'), { recursive: true });
        await writeFile(join(c.amb.dirProjetos, 'loja', '.bayeux', 'processo.yaml'), processo);
      }
      await c.criarTarefa('Cupom vencido sem mensagem');
      c.fake.respostaResumo = () => `<acao tipo="iniciar_tarefa">${JSON.stringify({ projeto: c.projetoId, tarefa: 'T-001', equipe })}</acao>`;
      const r = await c.falar('Começa a T-001');
      expect(r.acoes[0]!.erros).toEqual([]);
      const feita = ConversaBay.parse((await c.http.post(`${c.base}/acoes/0/confirmar`).set(c.amb.auth).expect(200)).body);
      return feita.acoes[0]!.resultado;
    };

    it('agente único sem processo: o agente começou', async () => {
      expect(await iniciarPeloBay(null)).toBe('O agente começou T-001.');
    });

    it('processo que começa por outro passo: diz em que passo começou e que espera você', async () => {
      const r = await iniciarPeloBay(`nome: Confere antes
passos:
  - conferir: { quem: usuario, acao: confirmar, texto: "A issue segue o modelo?" }
  - codigo: { quem: equipe }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar }
`);
      expect(r).toBe('O processo de T-001 começou no passo conferir, que espera você ("Feito" no andamento).');
    });

    it('passo que espera as ferramentas das provas: diz que espera, e por quê', async () => {
      const r = await iniciarPeloBay(`nome: Com prints
passos:
  - codigo: { quem: equipe, provas: [prints] }
  - aprovacao: { quem: usuario, acao: aprovar-entrega }
  - publicar: { quem: bayeux, acao: publicar }
`);
      expect(r).toMatch(/^O processo de T-001 está no passo codigo, esperando as ferramentas das provas: Este passo pede provas/);
      expect(r).not.toMatch(/O agente começou/);
    });
  });

  it('cancelar não roda nada; ação com tarefa inexistente é corrigida pela IA uma vez', async () => {
    const c = await cenario();
    const t = await c.criarTarefa('Cupom vencido sem mensagem');
    const r = await c.falar('Começa a T-001');
    const cancelada = ConversaBay.parse((await c.http.post(`${c.base}/acoes/0/cancelar`).set(c.amb.auth).expect(200)).body);
    expect(cancelada.acoes[0]!.estado).toBe('cancelada');
    await c.http.post(`${c.base}/acoes/0/confirmar`).set(c.amb.auth).expect(409);
    await c.http.get(`/projetos/${c.projetoId}/tarefas/${t.id}/orquestracao`).set(c.amb.auth).expect(404);
    expect(r.acoes).toHaveLength(1);

    // A primeira resposta cita a T-999 (não existe); a correção volta com os erros e manda a ação certa.
    const antes = c.fake.resumos.length;
    const corrigida = await c.falar('fake-invalida, começa a tarefa');
    expect(c.fake.resumos.length - antes).toBe(2);
    expect(c.fake.resumos.at(-1)!.prompt).toMatch(/<erros>[\s\S]*T-999 não existe/);
    expect(corrigida.acoes.at(-1)).toMatchObject({ tipo: 'iniciar_tarefa', erros: [] });
  });

  it('cria tarefa pelo gerador de prompt; recusa confirmar ação com erro', async () => {
    const c = await cenario();
    const r = await c.falar('Cria uma tarefa para exportar a lista na Loja');
    expect(r.acoes[0]).toMatchObject({ tipo: 'criar_tarefa', erros: [] });
    const feita = ConversaBay.parse((await c.http.post(`${c.base}/acoes/0/confirmar`).set(c.amb.auth).expect(200)).body);
    expect(feita.acoes[0]!.resultado).toMatch(/Criei T-001 "Botão de exportar"/);
    const lista = (await c.http.get(`/projetos/${c.projetoId}/tarefas`).set(c.amb.auth).expect(200)).body as { titulo: string; tipo: string; status: string }[];
    expect(lista).toEqual([expect.objectContaining({ titulo: 'Botão de exportar', tipo: 'feature', status: 'na-fila' })]);
    expect(feita.acoes[0]!.tarefaId).toBeTruthy();

    // Pausar sem agente trabalhando: o cartão vem com erro e não confirma.
    const p = await c.falar('pausa a T-001');
    expect(p.mensagens.at(-1)!.texto).toMatch(/Nenhuma tarefa está em andamento/);
  });

  it('o resumo respeita o teto e mostra as contas; detalhes da tarefa por tipo', async () => {
    const c = await cenario();
    for (let i = 0; i < 15; i++) await c.criarTarefa(`Tarefa ${i + 1}`);
    const texto = c.amb.app.get(BayContextoService).montar();
    expect(texto).toMatch(/## Projeto loja \(projeto: [0-9a-f-]{36}\)/);
    expect(texto).toMatch(/- e mais 3/);
    expect(texto).toMatch(/## Contas/);
    expect(texto).toMatch(/Últimas 24 h:/);
    expect(texto.length).toBeLessThan(14_100);

    expect(detalhesDaTarefa('bug', 'Quebra no login', 'Entrar normalmente')).toMatchObject({ tipo: 'bug', atual: 'Quebra no login', esperado: 'Entrar normalmente' });
    expect(detalhesDaTarefa('documentacao', 'Explicar o deploy')).toMatchObject({ tipo: 'documentacao', objetivo: 'Explicar o deploy' });
  });

  it('propor agente e equipe: valida pelo motor do "Montar com IA"; tipo desconhecido e JSON ruim viram erro', async () => {
    const c = await cenario();
    const bay = c.amb.app.get(BayService);
    const agente = '---\npapel: Revisa UX.\nnivel_modelo: medio\nesforco: medio\nferramentas: [leitura]\n---\nConfira o contraste.';
    const equipe = 'nome: com-ux\netapas:\n  - execucao: { agente: dev }\n  - ux: { tipo: julgamento, nome: UX, agente: fantasma, se_reprovar: execucao }\n';
    const texto = [
      `<acao tipo="propor_agente">${JSON.stringify({ projeto: c.projetoId, id: 'revisor-ux', conteudo: agente })}</acao>`,
      `<acao tipo="propor_equipe">${JSON.stringify({ projeto: c.projetoId, id: 'com-ux', conteudo: equipe })}</acao>`,
      '<acao tipo="apagar_tudo">{}</acao>',
      '<acao tipo="pausar">nao e json</acao>',
    ].join('\n');
    const [a, e, desconhecida, ruim] = await bay.lerAcoes(texto, 0);
    expect(a).toMatchObject({ tipo: 'propor_agente', erros: [], estado: 'pendente' });
    expect(a!.titulo).toMatch(/Gravar o agente "revisor-ux"/);
    expect(e!.erros.join(' ')).toMatch(/fantasma/);
    expect(desconhecida!.erros[0]).toMatch(/desconhecido/);
    expect(ruim!.erros[0]).toMatch(/JSON/);
  });

  it('cria uma tarefa conversando: pergunta uma coisa por vez, ajusta e cria com "pode criar" falado, conferido pela classificação', async () => {
    const c = await cenario();
    let r = await c.falar('Quero criar uma tarefa de bug na Loja', true);
    expect(r.mensagens.at(-1)!.texto).toBe('Bora. Qual o título da tarefa?');
    expect(r.rascunho).toMatchObject({ projeto: c.projetoId, nomeProjeto: 'loja', tipoTarefa: 'bug', faltando: ['Título', 'O que acontece', 'Como deveria funcionar'] });

    r = await c.falar('Cupom vencido sem aviso', true);
    expect(r.mensagens.at(-1)!.texto).toMatch(/O que acontece hoje\?/);
    r = await c.falar('O cupom some do carrinho', true);
    expect(r.rascunho!.faltando).toEqual(['Como deveria funcionar']);
    expect(r.acoes).toEqual([]);
    r = await c.falar('Mostra a mensagem cupom vencido', true);
    // Completo: o cartão nasce do rascunho, com a prévia do gerador (código da próxima tarefa).
    expect(r.rascunho).toMatchObject({ faltando: [], previa: { codigo: 'T-001' }, acao: 0 });
    expect(r.acoes[0]).toMatchObject({ tipo: 'criar_tarefa', estado: 'pendente', titulo: 'Criar T-001 em loja', erros: [] });
    expect(r.mensagens.at(-1)!.acoes).toEqual([0]);
    expect(r.mensagens.at(-1)!.texto).toMatch(/Posso criar\?$/);

    // "Arruma o título": o mesmo cartão é atualizado e volta a perguntar.
    r = await c.falar('muda o título para Cupom vencido sem mensagem', true);
    expect(r.acoes).toHaveLength(1);
    expect(r.acoes[0]!.detalhes.join('\n')).toMatch(/Título: Cupom vencido sem mensagem/);
    expect(r.mensagens.at(-1)!.acoes).toEqual([0]);

    // "Não, espera" não confirma; "pode criar" falado cria, só com a classificação curta (sem chamar o Bay).
    const chamadas = c.fake.resumos.length;
    r = await c.falar('pode, mas espera', true);
    expect(r.acoes[0]!.estado).toBe('pendente');
    // Ele volta a perguntar sem mandar o cartão de novo: a pergunta continua valendo para ele.
    expect(r.mensagens.at(-1)!).toMatchObject({ acoes: [], pergunta: [0] });
    r = await c.falar('Pode criar', true);
    expect(c.fake.resumos.length).toBe(chamadas + 2);
    expect(c.fake.resumos.at(-1)!.sistema.startsWith('bayeux:confirmacao')).toBe(true);
    expect(r.acoes[0]).toMatchObject({ estado: 'feita', confirmadaPor: 'voz' });
    expect(r.mensagens.at(-1)!.texto).toMatch(/Criei T-001 "Cupom vencido sem mensagem" na fila\. Quer que eu já comece\?/);
    expect(r.rascunho).toBeNull();
    const tarefa = (await c.http.get(`/projetos/${c.projetoId}/tarefas`).set(c.amb.auth).expect(200)).body[0];
    expect(tarefa).toMatchObject({ titulo: 'Cupom vencido sem mensagem', tipo: 'bug', status: 'na-fila' });
    expect(tarefa.prompt).toMatch(/O cupom some do carrinho/);
  });

  it('"sim" só confirma a ação da última pergunta; a IA marcar <confirmar> sem o sim do usuário não roda', async () => {
    const c = await cenario();
    await c.criarTarefa('Cupom vencido sem mensagem');
    let r = await c.falar('Começa a T-001');
    expect(r.acoes[0]).toMatchObject({ tipo: 'iniciar_tarefa', estado: 'pendente' });
    expect(r.mensagens.at(-1)!.texto).toMatch(/\?$/);
    // Outra mensagem no meio: o "sim" seguinte não vale mais para o cartão antigo.
    r = await c.falar('o que temos para hoje?');
    expect(r.mensagens.at(-1)!.pergunta).toEqual([]);
    r = await c.falar('sim');
    expect(r.acoes[0]!.estado).toBe('pendente');

    const bay = c.amb.app.get(BayService);
    const conversa = r.id;
    // A IA tenta confirmar por conta própria: o daemon recusa (o cartão não está mais em pergunta).
    c.fake.respostaResumo = () => `Feito! <confirmar n="0"/>`;
    r = await bay.enviar(conversa, { texto: 'me fala do frete', porVoz: false });
    expect(r.acoes[0]!.estado).toBe('pendente');
    expect(r.mensagens.at(-1)!.texto).toMatch(/Esse cartão não está mais em pergunta: use o botão Confirmar ou me peça para perguntar de novo\./);
    c.fake.respostaResumo = undefined;
  });

  describe('confirmação certeira (D-027): a trava do daemon e a classificação por IA precisam concordar', () => {
    const classificacoes = (c: { fake: FakeProvider }) => c.fake.resumos.filter((o) => o.sistema.startsWith('bayeux:confirmacao'));
    const comCartao = async () => {
      const c = await cenario();
      const r = await c.falar('Cria uma tarefa para exportar a lista na Loja');
      expect(r.acoes[0]).toMatchObject({ tipo: 'criar_tarefa', estado: 'pendente', erros: [] });
      expect(r.mensagens.at(-1)!.texto).toMatch(/\?$/);
      return c;
    };

    it('"isso" falado logo depois da pergunta, com a IA dizendo confirma, roda', async () => {
      const c = await comCartao();
      const r = await c.falar('Isso.', true);
      expect(r.acoes[0]).toMatchObject({ estado: 'feita', confirmadaPor: 'voz' });
      const [pedido] = classificacoes(c);
      expect(pedido!.modelo).toBe('haiku');
      expect(pedido!.prompt).toMatch(/<frase>\nIsso\.\n<\/frase>/);
      const uso = (await c.http.get('/uso').query({ agrupar: 'etapa' }).set(c.amb.auth).expect(200)).body as { grupos?: { rotulo: string }[] };
      expect(JSON.stringify(uso)).toMatch(/"Bay: confirmação"/);
    });

    it('a mesma frase com a IA dizendo pergunta não roda e segue para a conversa normal', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'pergunta' : 'É a tarefa de exportar a lista. Posso criar? <perguntar n="0"/>');
      const r = await c.falar('Isso.', true);
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(classificacoes(c)).toHaveLength(1);
      expect(c.fake.resumos.at(-1)!.sistema.startsWith('bayeux:bay')).toBe(true);
      expect(r.mensagens.at(-1)!).toMatchObject({ papel: 'bay', texto: 'É a tarefa de exportar a lista. Sigo com "Criar tarefa em loja"?', pergunta: [0] });
    });

    it('a IA marcar <confirmar> por voz também precisa da classificação confirma', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'muda' : 'Feito! <confirmar n="0"/>');
      const r = await c.falar('Isso.', true);
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(r.mensagens.at(-1)!.texto).toMatch(/Ainda não fiz/);
    });

    it('"isso" falado 61 s depois da pergunta não roda', async () => {
      const c = await comCartao();
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(Date.now() + 61_000);
        const r = await c.falar('Isso.', true);
        expect(r.acoes[0]!.estado).toBe('pendente');
      } finally {
        vi.useRealTimers();
      }
      expect(classificacoes(c)).toHaveLength(0);
    });

    it('"isso" falado depois de outra resposta do Bay não roda', async () => {
      const c = await comCartao();
      await c.falar('o que temos para hoje?');
      const r = await c.falar('Isso.', true);
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(classificacoes(c)).toHaveLength(0);
    });

    it('"o que é isso" falado nunca confirma nem chega à classificação', async () => {
      const c = await comCartao();
      const r = await c.falar('O que é isso', true);
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(classificacoes(c)).toHaveLength(0);
    });

    it('voltar a perguntar com <perguntar n="N"/>, com quaisquer palavras, mantém o cartão perguntado; "sim" roda', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = () => 'É a tarefa de exportar a lista em CSV. Crio a tarefa? <perguntar n="0"/>';
      let r = await c.falar('e essa tarefa é o quê?');
      expect(r.mensagens.at(-1)!).toMatchObject({
        texto: 'É a tarefa de exportar a lista em CSV. Sigo com "Criar tarefa em loja"?',
        pergunta: [0],
        reperguntada: true,
      });
      c.fake.respostaResumo = undefined;
      r = await c.falar('sim');
      expect(r.acoes[0]).toMatchObject({ estado: 'feita', confirmadaPor: 'texto' });
      // Cartão perguntado de novo: até o "sim" exato passa pela classificação.
      expect(classificacoes(c)).toHaveLength(1);
    });

    it('semPerguntaNoFim corta as perguntas do fim numa passada, sem travar em texto estranho', () => {
      expect(semPerguntaNoFim('Temos duas tarefas na fila. Quer que eu leia a próxima?')).toBe('Temos duas tarefas na fila.');
      expect(semPerguntaNoFim('Ok! Crio? Sigo?')).toBe('Ok!');
      expect(semPerguntaNoFim('Sem pergunta.')).toBe('Sem pergunta.');
      expect(semPerguntaNoFim('Só pergunta?')).toBe('');
      // Casos que travavam o laço anterior (ponto colado na interrogação, interrogações seguidas).
      for (const t of ['abc.?', 'a.b?', '??', '?', 'x. ?', 'Fim:?', '"?"', 'a?b?'.repeat(2000) + '?']) {
        expect(typeof semPerguntaNoFim(t)).toBe('string');
      }
    });

    it('ao perguntar de novo, a pergunta da IA é trocada pela do daemon; o "sim" exato não pula a classificação', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = () => 'Temos duas tarefas na fila. Quer que eu leia a próxima? <perguntar n="0"/>';
      let r = await c.falar('o que tem na fila?');
      expect(r.mensagens.at(-1)!.texto).toBe('Temos duas tarefas na fila. Sigo com "Criar tarefa em loja"?');
      expect(r.mensagens.at(-1)!.texto).not.toMatch(/leia a próxima/);
      // A classificação vê a pergunta real e o "sim" ambíguo não roda.
      c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'pergunta' : 'Ainda não fiz.');
      r = await c.falar('sim');
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(classificacoes(c)).toHaveLength(1);
    });

    it('com <perguntar> e sem "?" no fim, o daemon põe a pergunta sobre o cartão', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = () => 'É a tarefa de exportar a lista. <perguntar n="0"/>';
      const r = await c.falar('e essa tarefa?');
      expect(r.mensagens.at(-1)!).toMatchObject({ texto: 'É a tarefa de exportar a lista. Sigo com "Criar tarefa em loja"?', pergunta: [0] });
    });

    it('voltar a perguntar sem a marca não deixa o cartão perguntado: o "sim" seguinte é recusado com o motivo', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = () => 'É a tarefa de exportar a lista em CSV. Crio a tarefa?';
      let r = await c.falar('e essa tarefa?');
      expect(r.mensagens.at(-1)!.pergunta).toEqual([]);
      c.fake.respostaResumo = () => 'Feito! <confirmar n="0"/>';
      r = await c.falar('sim');
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(r.mensagens.at(-1)!.texto).toMatch(/Esse cartão não está mais em pergunta: use o botão Confirmar ou me peça para perguntar de novo\./);
      expect(r.mensagens.at(-1)!.texto).not.toMatch(/responda só/);
    });

    it('resposta sobre outro assunto terminando em "?" (mesmo "Posso seguir?") não deixa o cartão perguntado', async () => {
      const c = await comCartao();
      for (const outra of ['Temos duas tarefas na fila. Quer que eu leia a primeira?', 'A fila tem duas tarefas. Posso seguir?']) {
        c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'confirma' : outra);
        let r = await c.falar('o que tem na fila?');
        expect(r.mensagens.at(-1)!.pergunta).toEqual([]);
        r = await c.falar('Isso.', true);
        expect(r.acoes[0]!.estado).toBe('pendente');
        r = await c.falar('sim');
        expect(r.acoes[0]!.estado).toBe('pendente');
      }
      expect(classificacoes(c)).toHaveLength(0);
    });

    it('<perguntar> para cartão que não existe, já cancelado ou já feito é ignorado', async () => {
      const c = await comCartao();
      await c.http.post(`${c.base}/acoes/0/cancelar`).set(c.amb.auth).expect(200);
      c.fake.respostaResumo = () => 'Quer criar? <perguntar n="0"/><perguntar n="7"/>';
      let r = await c.falar('e a tarefa?');
      expect(r.mensagens.at(-1)!).toMatchObject({ texto: 'Quer criar?', pergunta: [] });
      // Feito: um cartão novo, confirmado no botão, e a marca para ele também não vale.
      c.fake.respostaResumo = undefined;
      await c.falar('Cria uma tarefa para exportar a lista na Loja');
      await c.http.post(`${c.base}/acoes/1/confirmar`).set(c.amb.auth).expect(200);
      c.fake.respostaResumo = () => 'Quer outra? <perguntar n="1"/>';
      r = await c.falar('e agora?');
      expect(r.acoes[1]!.estado).toBe('feita');
      expect(r.mensagens.at(-1)!).toMatchObject({ texto: 'Quer outra?', pergunta: [] });
    });

    it('digitado e não exato, o <confirmar> da IA também precisa da classificação confirma', async () => {
      const c = await comCartao();
      c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'pergunta' : 'Feito! <confirmar n="0"/>');
      const r = await c.falar('Isso.');
      expect(r.acoes[0]!.estado).toBe('pendente');
      expect(classificacoes(c)).toHaveLength(1);
      expect(r.mensagens.at(-1)!.texto).toMatch(/Ainda não fiz/);
    });

    it('o custo da classificação entra no custo da conversa', async () => {
      const c = await comCartao();
      const antes = (await c.http.get(c.base).set(c.amb.auth).expect(200)).body.custoUsd as number;
      c.fake.respostaResumo = (o) => (o.sistema.startsWith('bayeux:confirmacao') ? 'confirma' : '');
      const r = await c.falar('Isso.', true);
      expect(r.acoes[0]!.estado).toBe('feita');
      expect(r.custoUsd).toBeCloseTo(antes + 0.001, 6);
    });

    it('"sim" digitado e exato roda sem chamar a classificação', async () => {
      const c = await comCartao();
      const antes = c.fake.resumos.length;
      const r = await c.falar('Sim!');
      expect(r.acoes[0]).toMatchObject({ estado: 'feita', confirmadaPor: 'texto' });
      expect(c.fake.resumos.length).toBe(antes);
      expect(classificacoes(c)).toHaveLength(0);
    });
  });

  it('abrir roda na hora, sem confirmação; o detalhe da tarefa citada entra no resumo', async () => {
    const c = await cenario();
    await c.criarTarefa('Cupom vencido sem mensagem');
    const r = await c.falar('abre o grafo da Loja');
    expect(r.acoes[0]).toMatchObject({ tipo: 'abrir', estado: 'feita', projetoId: c.projetoId, confirmadaPor: null });
    await c.falar('como está a T-001?');
    const prompt = c.fake.resumos.at(-1)!.prompt;
    expect(prompt).toMatch(/<detalhe_tarefas>\n### T-001 "Cupom vencido sem mensagem" do projeto loja/);
    expect(prompt).toMatch(/Pedido \(trecho\):/);
    expect(c.fake.resumos.at(-1)!.sistema).toMatch(/Como o Bayeux funciona/);
  });

  it('avisa quando o agente espera; lê a pergunta com as opções e responde ao agente com "sim"', async () => {
    const c = await cenario('Loja', ROTEIRO_PADRAO);
    await c.http.patch('/configuracoes').set(c.amb.auth).send({ bayNome: 'Gabriel', baySilencio: null }).expect(200);
    const t = await c.criarTarefa('Cupom vencido sem mensagem');
    const rota = `/projetos/${c.projetoId}/tarefas/${t.id}/sessao`;
    await c.http.post(rota).set(c.amb.auth).expect(201);
    const sessao = async () => (await c.http.get(rota).set(c.amb.auth).expect(200)).body as { perguntas: { id: string; estado: string; conteudo: { tipo: string } }[] };
    const avisos = () => c.eventos.filter((e): e is Extract<Evento, { tipo: 'bay.aviso' }> => e.tipo === 'bay.aviso');

    // 1) Permissão: o Bay chama pelo nome, na conversa mais recente, para falar.
    const a1 = await esperar(() => avisos()[0]);
    expect(a1).toMatchObject({ conversaId: c.base.split('/').at(-1), falar: true });
    expect(a1.mensagem.texto).toBe('Gabriel, o agente da T-001 do loja está esperando você: pede permissão para usar Bash. Quer que eu leia?');
    expect(a1.mensagem.aviso).toMatchObject({ categoria: 'esperando', projetoId: c.projetoId, tarefaId: t.id });
    const custo = c.fake.resumos.length;

    // "O que ele quer saber?" leva a pergunta pendente; "permite" vira cartão; "sim" responde ao agente.
    let r = await c.falar('o que ele quer saber?');
    expect(c.fake.resumos.at(-1)!.prompt).toMatch(/O agente está esperando o usuário[\s\S]*permissão: quer usar Bash: pnpm test/);
    expect(r.mensagens.at(-1)!.texto).toMatch(/^O agente da T-001 pede: quer usar Bash/);
    r = await c.falar('permite');
    expect(r.acoes.at(-1)).toMatchObject({ tipo: 'responder_pergunta', estado: 'pendente', erros: [] });
    expect(r.mensagens.at(-1)!.texto).toMatch(/Respondo permitir para o agente da T-001\?$/);
    const permissaoId = (await sessao()).perguntas.find((p) => p.estado === 'pendente')!.id;
    r = await c.falar('sim');
    expect(r.acoes.at(-1)).toMatchObject({ estado: 'feita', confirmadaPor: 'texto' });
    expect((await sessao()).perguntas.find((p) => p.id === permissaoId)!.estado).toBe('respondida');
    expect(c.fake.resumos.length).toBe(custo + 2); // o aviso e o "sim" não chamam a IA

    // 2) A pergunta com opções: "a primeira" responde com o rótulo dela.
    const a2 = await esperar(() => avisos()[1]);
    expect(a2.mensagem.texto).toMatch(/tem uma pergunta para você/);
    r = await c.falar('o que ele quer saber?');
    expect(r.mensagens.at(-1)!.texto).toBe(
      'O agente da T-001 pergunta: Qual mensagem devo mostrar quando o cupom estiver vencido? As opções: 1, Cupom vencido; 2, Este cupom venceu. Qual?',
    );
    r = await c.falar('a primeira');
    expect(r.acoes.at(-1)).toMatchObject({ tipo: 'responder_pergunta', dados: { resposta: { tipo: 'ajuda', texto: 'Cupom vencido' } } });
    r = await c.falar('pode');
    expect(r.acoes.at(-1)!.estado).toBe('feita');

    // 3) Entrega: avisa que terminou; aprovar pelo Bay é recusado (é no app, vendo o diff).
    const a3 = await esperar(() => avisos().find((a) => a.mensagem.aviso?.categoria === 'terminou'));
    expect(a3.mensagem.texto).toBe('Gabriel, o agente terminou a T-001 do loja e entregou para revisão. Quer saber como ficou?');
    r = await c.falar('aprova a entrega');
    expect(r.acoes.at(-1)).toMatchObject({ tipo: 'responder_pergunta', erros: [expect.stringMatching(/no app/)] });
    expect((await sessao()).perguntas.find((p) => p.conteudo.tipo === 'entrega')!.estado).toBe('pendente');
  });

  it('categoria desligada não avisa; silêncio e avisos falados desligados avisam sem falar; repetido vira um', async () => {
    const c = await cenario();
    const t = await c.criarTarefa('Cupom vencido sem mensagem');
    const avisos = () => c.eventos.filter((e): e is Extract<Evento, { tipo: 'bay.aviso' }> => e.tipo === 'bay.aviso');
    const notificar = (evento: 'ci-falhou' | 'pr-aberto') =>
      c.amb.app.get(EventosService).emitir({
        tipo: 'notificacao',
        notificacao: { evento, prioridade: 'alta', titulo: 'T-001 · CI falhou', corpo: 'O lint quebrou', projetoId: c.projetoId, tarefaId: t.id },
      });

    await c.http.patch('/configuracoes').set(c.amb.auth).send({ bayAvisos: ['pr'], baySilencio: null }).expect(200);
    notificar('ci-falhou');
    notificar('pr-aberto');
    const a = await esperar(() => avisos()[0]);
    expect(a.mensagem.aviso!.categoria).toBe('pr');
    expect(a.falar).toBe(true);
    notificar('pr-aberto'); // repetido em menos de 60 s
    await c.http.patch('/configuracoes').set(c.amb.auth).send({ bayAvisos: ['falhou'], bayAvisosFalados: false }).expect(200);
    notificar('ci-falhou');
    const b = await esperar(() => avisos()[1]);
    expect(b).toMatchObject({ falar: false, mensagem: { texto: 'T-001 · CI falhou. O lint quebrou. Quer ver o que houve?' } });
    expect(avisos()).toHaveLength(2);
    const conversa = ConversaBay.parse((await c.http.get(c.base).set(c.amb.auth).expect(200)).body);
    expect(conversa.mensagens.filter((m) => m.aviso).length).toBe(2);
  });
});
