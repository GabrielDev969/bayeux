import type { Usuario } from '@/usuarios/usuario.entity';

export function formatarUsuario(usuario: Usuario): string {
  return usuario.nome.trim();
}
