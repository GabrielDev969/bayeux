import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

@Injectable()
export class LimpezaService {
  @Cron('0 0 * * *')
  limpar() {
    return 'limpo';
  }
}
