import { textoParaFalar } from '@bayeux/core';
import { describe, expect, it } from 'vitest';
import { esperaRespostaDoUsuario } from '@/bay/regras';

describe('Bay: fala', () => {
  it('limpa o texto para falar em voz alta', () => {
    expect(textoParaFalar('A **T-003** custou US$ 0.42 até agora `ok`')).toBe('A T 3 custou 0 dólares e 42 centavos até agora ok');
  });
});

describe('Bay: volta a ouvir depois de responder', () => {
  it('quando pergunta em qualquer frase, monta um rascunho ou tem um cartão esperando', () => {
    expect(esperaRespostaDoUsuario('Qual título curto você quer dar? Me conta em uma frase o que quer melhorar.', false, false)).toBe(true);
    expect(esperaRespostaDoUsuario('Anotei o título.', true, false)).toBe(true);
    expect(esperaRespostaDoUsuario('Inicio com a equipe padrão, por uns US$ 0,40.', false, true)).toBe(true);
    expect(esperaRespostaDoUsuario('Pronto, abri o grafo.', false, false)).toBe(false);
  });
});
