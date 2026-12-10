import { Module } from '@nestjs/common';
import { UsuariosModule } from '../usuarios/usuarios.module';
import { PagamentosController } from './pagamentos.controller';
import { PagamentosProcessor } from './pagamentos.processor';
import { PagamentosService } from './pagamentos.service';

@Module({
  imports: [UsuariosModule],
  controllers: [PagamentosController],
  providers: [PagamentosService, PagamentosProcessor],
})
export class PagamentosModule {}
