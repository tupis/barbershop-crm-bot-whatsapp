import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

/**
 * Versão estrita do BotApiKeyGuard, para rotas que controlam a sessão do
 * WhatsApp. Quem obtém o QR code assume o número da barbearia, então aqui não
 * existe modo aberto: sem BOT_API_KEY configurada a rota fica indisponível.
 */
@Injectable()
export class RequireBotApiKeyGuard implements CanActivate {
  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.configService.get<string>('BOT_API_KEY');
    if (!expected) {
      throw new ServiceUnavailableException(
        'BOT_API_KEY nao configurada: gerenciamento de sessao desativado.',
      );
    }

    const request = context.switchToHttp().getRequest();
    const provided = request.headers['x-bot-api-key'];

    if (typeof provided !== 'string' || !sameSecret(provided, expected)) {
      throw new UnauthorizedException('Chave de API invalida');
    }
    return true;
  }
}

function sameSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}
