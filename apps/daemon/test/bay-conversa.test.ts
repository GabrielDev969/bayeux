import { describe, expect, it } from 'vitest';
import { acharChamado, ehConfirmacao, ehFantasma, faltando, mesclarRascunho, rascunhoEmTexto, terminaPerguntando } from '../src/bay/conversa';

describe('Bay: trava da confirmação falada (D-019)', () => {
  it.each(['sim', 'Pode criar', 'pode', 'Beleza, manda ver!', 'ok', 'isso, confirma', 'Sim, pode começar.', 'bora', 'claro'])('"%s" confirma', (t) => {
    expect(ehConfirmacao(t)).toBe(true);
  });
  it.each([
    'não',
    'Não, espera',
    'pode, mas muda o título',
    'calma aí',
    'cancela',
    'arruma a descrição',
    'qual o custo disso?',
    'O que é isso?',
    'o que e isso',
    'como assim, pode?',
    'isso é o quê',
    'sim sim sim pode criar a tarefa e depois começa a outra também e manda o relatório',
    '',
  ])('"%s" não confirma', (t) => {
    expect(ehConfirmacao(t)).toBe(false);
  });
  it('a pergunta tem de ser a última coisa da resposta', () => {
    expect(terminaPerguntando('Ficou assim. Posso criar?')).toBe(true);
    expect(terminaPerguntando('Posso criar? Depois eu te aviso.')).toBe(false);
  });
});

describe('Bay: chamar pelo nome (D-021: como o Whisper escreveu o "Bay" do usuário no protótipo)', () => {
  it.each([
    ['Bei.', ''],
    ['Be.', ''],
    ['B.', ''],
    ['Bei, Bei.', ''],
    ['A B.', ''],
    ['A e B.', ''],
    ['ABI.', ''],
    ['Bei, ei, bei.', ''],
    ['Ei, Bay, o que temos para hoje?', 'o que temos para hoje?'],
    ['Bem, quero que você abra os gráficos do Pessoal Organize.', 'quero que você abra os gráficos do Pessoal Organize.'],
    ['Bay, abre o grafo do projeto Loja.', 'abre o grafo do projeto Loja.'],
    ['Olá, Bay. Cria uma tarefa.', 'Cria uma tarefa.'],
  ])('"%s" chama, e o pedido é "%s"', (t, resto) => {
    expect(acharChamado(t)).toEqual({ chamou: true, resto });
  });
  it.each([
    'Eu quero começar a fazer um sistema',
    'Beleza!',
    'E aí,',
    'Abre.',
    'Tchau, Tchau.',
    'Quero que você abra a tarefa do Bay',
    'O bem que isso faz',
    '',
  ])('"%s" não chama (o nome tem de abrir o trecho de fala)', (t) => {
    expect(acharChamado(t).chamou).toBe(false);
  });
  it.each(['E aí', '...', 'Obrigado.', 'Legendas pela comunidade Amara.org', 'e'])('"%s" é fantasma do Whisper', (t) => {
    expect(ehFantasma(t)).toBe(true);
  });
  it.each(['Bay', 'Bei.', 'Abre o grafo'])('"%s" não é fantasma', (t) => {
    expect(ehFantasma(t)).toBe(false);
  });
});

describe('Bay: rascunho da tarefa', () => {
  it('junta as mudanças, calcula o que falta na ordem e recusa campo que o tipo não tem', () => {
    let { rascunho: r, erros } = mesclarRascunho(null, { projeto: '7f1c0e2a-1111-4a6b-9c1d-000000000001', tipoTarefa: 'bug' });
    expect(erros).toEqual([]);
    expect(r.faltando).toEqual(['Título', 'O que acontece', 'Como deveria funcionar']);
    ({ rascunho: r, erros } = mesclarRascunho(r, { titulo: 'Cupom vencido', campos: { atual: 'Some sem aviso', desejado: 'x' } }));
    expect(erros[0]).toMatch(/"desejado" não existe em bug/);
    expect(r.faltando).toEqual(['Como deveria funcionar']);
    ({ rascunho: r } = mesclarRascunho(r, { campos: { esperado: 'Mostra "Cupom vencido"' } }));
    expect(faltando(r)).toEqual([]);
    expect(rascunhoEmTexto(r)).toMatch(/Falta: nada/);
    // Trocar o tipo mantém só os campos que o novo tipo tem.
    ({ rascunho: r } = mesclarRascunho(r, { tipoTarefa: 'feature' }));
    expect(r.campos).toEqual({ esperado: 'Mostra "Cupom vencido"' });
    expect(r.faltando).toEqual([]);
    ({ rascunho: r } = mesclarRascunho(r, { tipoTarefa: 'melhoria' }));
    expect(r.faltando).toEqual(['Resultado desejado']);
  });
});
