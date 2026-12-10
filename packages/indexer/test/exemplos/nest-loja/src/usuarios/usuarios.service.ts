import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CriarUsuarioDto } from './dto/criar-usuario.dto';
import { Usuario } from './usuario.entity';

@Injectable()
export class UsuariosService {
  constructor(@InjectRepository(Usuario) private readonly repo: Repository<Usuario>) {}

  listar() {
    return this.repo.find();
  }

  obter(id: number) {
    return this.repo.findOneBy({ id });
  }

  criar(dto: CriarUsuarioDto) {
    return this.repo.save(dto);
  }
}
