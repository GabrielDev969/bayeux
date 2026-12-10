import { Process, Processor } from '@nestjs/bull';

@Processor('pagamentos')
export class PagamentosProcessor {
  @Process()
  processar() {
    return true;
  }
}
