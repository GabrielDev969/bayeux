import { Controller, Post } from '@nestjs/common';
import { PagamentosService } from './pagamentos.service';

@Controller('pagamentos')
export class PagamentosController {
  constructor(private readonly pagamentos: PagamentosService) {}

  @Post()
  pagar() {
    return this.pagamentos.pagar();
  }
}
