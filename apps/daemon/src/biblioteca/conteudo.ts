import { EquipeBiblioteca, type ArquivoItem, type TipoItem } from '@bayeux/core';
import { ARQUIVO_PRINCIPAL } from '@bayeux/library';
import { BadRequestException } from '@nestjs/common';
import { parse } from 'yaml';
import { lerAgenteNeutro, lerRegra, validarSkill } from '../instrucoes/claude-code';
import { ErroFonte } from '../instrucoes/texto';

function recusar(mensagem: string): never {
  throw new BadRequestException({ mensagem });
}

/**
 * Confere o conteúdo de um item da biblioteca no formato da fonte do projeto, para que a cópia gere sem erro:
 * agente no formato neutro, skill com `SKILL.md` de `name` igual ao id, padrão no formato de regra e equipe
 * com nome e etapas. Agente, padrão e equipe têm só o arquivo principal.
 */
export function validarConteudo(tipo: TipoItem, id: string, arquivos: ArquivoItem[]): void {
  const principal = ARQUIVO_PRINCIPAL[tipo];
  const caminhos = new Set<string>();
  for (const a of arquivos) {
    if (caminhos.has(a.caminho)) recusar(`O arquivo ${a.caminho} aparece duas vezes.`);
    caminhos.add(a.caminho);
  }
  const arquivo = arquivos.find((a) => a.caminho === principal);
  if (!arquivo) recusar(`Falta o arquivo ${principal}.`);
  if (tipo !== 'skill' && arquivos.length > 1) recusar(`Um ${tipo === 'padrao' ? 'padrão' : tipo} tem só o arquivo ${principal}.`);

  try {
    if (tipo === 'agente') lerAgenteNeutro(arquivo.conteudo);
    else if (tipo === 'skill') validarSkill(id, arquivo.conteudo);
    else if (tipo === 'padrao') lerRegra(arquivo.conteudo);
    else {
      let dado: unknown;
      try {
        dado = parse(arquivo.conteudo);
      } catch (erro) {
        throw new ErroFonte(`O YAML da equipe é inválido: ${(erro as Error).message.split('\n')[0]}`);
      }
      const equipe = EquipeBiblioteca.safeParse(dado);
      if (!equipe.success) throw new ErroFonte(equipe.error.issues[0]?.message ?? 'A equipe não segue o formato esperado.');
      if (equipe.data.nome !== id) throw new ErroFonte(`O campo "nome" precisa ser igual ao id (${id}).`);
    }
  } catch (erro) {
    if (erro instanceof ErroFonte) recusar(`${principal}: ${erro.message}`);
    throw erro;
  }
}
