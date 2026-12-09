import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosError } from 'axios';
import { BotLogger } from '../common/logging/bot-logger';

export type SessionState = 'open' | 'connecting' | 'close' | 'not_found';

export interface SessionStatus {
  instance: string;
  state: SessionState;
  /** Número conectado (só dígitos), quando a Evolution informa. */
  phone?: string;
  profileName?: string;
}

export interface SessionConnectResult extends SessionStatus {
  /** QR code como data URL (data:image/png;base64,...) para exibir na tela. */
  qrCode?: string;
  /** Código para conectar digitando no celular, quando a Evolution gera. */
  pairingCode?: string;
}

/** Nome da instância = slug do tenant: letras, números, hífen e sublinhado. */
const INSTANCE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/** Eventos de webhook que o bot processa. */
const WEBHOOK_EVENTS = ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'];

/**
 * Conexão da instância da Evolution de cada barbearia: estado, QR code para
 * conectar e logout. É o único lugar além do envio que fala com a Evolution,
 * e nunca devolve o token da instância nem outros dados internos.
 */
@Injectable()
export class WhatsappSessionService {
  private readonly log = new BotLogger(WhatsappSessionService.name);
  private readonly apiUrl: string;
  private readonly apiKey: string;

  constructor(private readonly configService: ConfigService) {
    this.apiUrl = this.configService.get<string>('EVOLUTION_API_URL') || '';
    this.apiKey = this.configService.get<string>('EVOLUTION_API_KEY') || '';
  }

  async getStatus(instance: string): Promise<SessionStatus> {
    this.assertInstanceName(instance);
    const state = await this.fetchState(instance);
    if (state !== 'open') return { instance, state };
    return { instance, state, ...(await this.fetchOwner(instance)) };
  }

  /**
   * Devolve o QR code para conectar. Se a instância ainda não existe na
   * Evolution (barbearia nova), cria com o webhook apontando para o bot.
   */
  async connect(instance: string): Promise<SessionConnectResult> {
    this.assertInstanceName(instance);
    const state = await this.fetchState(instance);

    if (state === 'open') return this.getStatus(instance);

    if (state === 'not_found') {
      const created = await this.createInstance(instance);
      this.log.info('session.instance_created', { instance });
      return { instance, state: 'connecting', ...this.pickQr(created?.qrcode) };
    }

    const { data } = await this.request('get', `/instance/connect/${instance}`);
    this.log.info('session.qr_requested', { instance, previousState: state });

    // Se conectou entre as duas chamadas, a Evolution devolve o estado.
    if (data?.instance?.state === 'open') return this.getStatus(instance);
    return { instance, state: 'connecting', ...this.pickQr(data) };
  }

  async logout(instance: string): Promise<SessionStatus> {
    this.assertInstanceName(instance);
    const state = await this.fetchState(instance);
    if (state === 'not_found') return { instance, state };

    if (state !== 'close') {
      try {
        await this.request('delete', `/instance/logout/${instance}`);
      } catch (error) {
        // Versões antigas respondem 400 quando a instância já está fechada.
        if ((error as AxiosError)?.response?.status !== 400) throw error;
      }
    }
    this.log.info('session.logged_out', { instance, previousState: state });
    return { instance, state: 'close' };
  }

  private async fetchState(instance: string): Promise<SessionState> {
    try {
      const { data } = await this.request(
        'get',
        `/instance/connectionState/${instance}`,
      );
      const state = data?.instance?.state ?? data?.state;
      return state === 'open' || state === 'connecting' ? state : 'close';
    } catch (error) {
      if ((error as AxiosError)?.response?.status === 404) return 'not_found';
      throw error;
    }
  }

  /** Número e nome do WhatsApp conectado. Opcional: falha não derruba o status. */
  private async fetchOwner(
    instance: string,
  ): Promise<Pick<SessionStatus, 'phone' | 'profileName'>> {
    try {
      const { data } = await this.request(
        'get',
        `/instance/fetchInstances?instanceName=${encodeURIComponent(instance)}`,
      );
      const list = Array.isArray(data) ? data : [data];
      const item = list
        .map((entry: any) => entry?.instance ?? entry)
        .find(
          (entry: any) => (entry?.name ?? entry?.instanceName) === instance,
        );
      if (!item) return {};
      const jid: string | undefined = item.ownerJid ?? item.owner;
      return {
        phone: jid ? jid.split('@')[0].split(':')[0] : undefined,
        profileName: item.profileName ?? undefined,
      };
    } catch {
      return {};
    }
  }

  private async createInstance(instance: string) {
    const webhookUrl = this.configService.get<string>('EVOLUTION_WEBHOOK_URL');
    if (!webhookUrl) {
      throw new BadRequestException(
        'Instancia ainda nao existe na Evolution e EVOLUTION_WEBHOOK_URL nao esta configurada no bot.',
      );
    }
    const { data } = await this.request('post', '/instance/create', {
      instanceName: instance,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
      groupsIgnore: true,
      syncFullHistory: false,
      alwaysOnline: false,
      readMessages: false,
      readStatus: false,
      rejectCall: false,
      webhook: {
        enabled: true,
        url: webhookUrl,
        byEvents: false,
        base64: false,
        events: WEBHOOK_EVENTS,
      },
    });
    return data;
  }

  private pickQr(
    data: any,
  ): Pick<SessionConnectResult, 'qrCode' | 'pairingCode'> {
    const base64: unknown = data?.base64;
    const qrCode =
      typeof base64 === 'string' && base64.length > 0
        ? base64.startsWith('data:')
          ? base64
          : `data:image/png;base64,${base64}`
        : undefined;
    const pairingCode =
      typeof data?.pairingCode === 'string' ? data.pairingCode : undefined;
    return { qrCode, pairingCode };
  }

  private assertInstanceName(instance: string) {
    if (!INSTANCE_NAME.test(instance)) {
      throw new BadRequestException('Nome de instancia invalido');
    }
  }

  private request(
    method: 'get' | 'post' | 'delete',
    path: string,
    body?: unknown,
  ) {
    return axios.request({
      method,
      url: `${this.apiUrl}${path}`,
      data: body,
      headers: { 'Content-Type': 'application/json', apikey: this.apiKey },
      timeout: 20000,
    });
  }
}
