import { BadRequestException, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';

/** Valida o corpo da requisição com um schema zod de `@bayeux/core`. */
export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(valor: unknown): z.infer<T> {
    const resultado = this.schema.safeParse(valor);
    if (!resultado.success) {
      throw new BadRequestException({
        mensagem: resultado.error.issues[0]?.message ?? 'Dados inválidos.',
        detalhes: z.flattenError(resultado.error),
      });
    }
    return resultado.data;
  }
}

/** JSON Schema para a documentação OpenAPI, gerado a partir do schema zod. */
export function esquemaOpenApi(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' }) as Record<string, unknown>;
}
