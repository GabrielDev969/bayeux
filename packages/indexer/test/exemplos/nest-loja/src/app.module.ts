import { Module } from '@nestjs/common';
import { PagamentosModule } from './pagamentos/pagamentos.module';
import { UsuariosModule } from './usuarios/usuarios.module';

@Module({
  imports: [UsuariosModule, PagamentosModule],
})
export class AppModule {}
