import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { RequireBotApiKeyGuard } from './guards/require-bot-api-key.guard';
import { WhatsappSessionService } from './whatsapp-session.service';

/**
 * Conexão do WhatsApp de cada barbearia, chamada só pelo backend (que já
 * checou que quem pediu é admin daquele tenant).
 */
@Controller('whatsapp/session')
@UseGuards(RequireBotApiKeyGuard)
export class WhatsappSessionController {
  constructor(private readonly sessionService: WhatsappSessionService) {}

  @Get(':instance')
  status(@Param('instance') instance: string) {
    return this.sessionService.getStatus(instance);
  }

  @Post(':instance/connect')
  connect(@Param('instance') instance: string) {
    return this.sessionService.connect(instance);
  }

  @Post(':instance/logout')
  logout(@Param('instance') instance: string) {
    return this.sessionService.logout(instance);
  }
}
