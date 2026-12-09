import { BadRequestException } from '@nestjs/common';
import axios from 'axios';
import { WhatsappSessionService } from './whatsapp-session.service';

jest.mock('axios');
const request = axios.request as jest.Mock;

const config = (extra: Record<string, string> = {}) =>
  ({
    get: (key: string) =>
      ({
        EVOLUTION_API_URL: 'http://evo',
        EVOLUTION_API_KEY: 'k',
        ...extra,
      })[key],
  }) as any;

const notFound = Object.assign(new Error('404'), { response: { status: 404 } });

/** Responde cada chamada pela URL, como a Evolution faria. */
function evolution(routes: Record<string, unknown>) {
  request.mockImplementation(async ({ method, url }) => {
    const path = url.replace('http://evo', '');
    const key = `${method.toUpperCase()} ${path.split('?')[0]}`;
    const answer = routes[key];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) throw new Error(`rota inesperada: ${key}`);
    return { data: answer };
  });
}

describe('WhatsappSessionService', () => {
  afterEach(() => jest.resetAllMocks());

  it('reports the connected number without leaking instance internals', async () => {
    evolution({
      'GET /instance/connectionState/lino': { instance: { state: 'open' } },
      'GET /instance/fetchInstances': [
        {
          name: 'lino',
          ownerJid: '5598991739443:12@s.whatsapp.net',
          profileName: 'Barbearia',
          token: 'segredo-da-instancia',
        },
      ],
    });

    const status = await new WhatsappSessionService(config()).getStatus('lino');

    expect(status).toEqual({
      instance: 'lino',
      state: 'open',
      phone: '5598991739443',
      profileName: 'Barbearia',
    });
    expect(JSON.stringify(status)).not.toContain('segredo');
    expect(request.mock.calls[0][0].headers.apikey).toBe('k');
  });

  it('still answers the state when the owner lookup fails', async () => {
    evolution({
      'GET /instance/connectionState/lino': { instance: { state: 'open' } },
      'GET /instance/fetchInstances': new Error('boom'),
    });
    await expect(
      new WhatsappSessionService(config()).getStatus('lino'),
    ).resolves.toEqual({ instance: 'lino', state: 'open' });
  });

  it('maps a missing instance to not_found', async () => {
    evolution({ 'GET /instance/connectionState/nova': notFound });
    await expect(
      new WhatsappSessionService(config()).getStatus('nova'),
    ).resolves.toEqual({ instance: 'nova', state: 'not_found' });
  });

  it('returns the QR code as a data URL when disconnected', async () => {
    evolution({
      'GET /instance/connectionState/lino': { instance: { state: 'close' } },
      'GET /instance/connect/lino': {
        base64: 'iVBORw0KGgo',
        code: '2@abc',
        pairingCode: null,
        count: 1,
      },
    });

    await expect(
      new WhatsappSessionService(config()).connect('lino'),
    ).resolves.toEqual({
      instance: 'lino',
      state: 'connecting',
      qrCode: 'data:image/png;base64,iVBORw0KGgo',
      pairingCode: undefined,
    });
  });

  it('does not ask for a QR code when already connected', async () => {
    evolution({
      'GET /instance/connectionState/lino': { instance: { state: 'open' } },
      'GET /instance/fetchInstances': [],
    });
    const result = await new WhatsappSessionService(config()).connect('lino');
    expect(result.state).toBe('open');
    expect(result).not.toHaveProperty('qrCode');
  });

  it('creates a missing instance with the bot webhook and returns its QR code', async () => {
    evolution({
      'GET /instance/connectionState/nova': notFound,
      'POST /instance/create': {
        qrcode: { base64: 'data:image/png;base64,QR' },
      },
    });

    const result = await new WhatsappSessionService(
      config({ EVOLUTION_WEBHOOK_URL: 'https://bot/webhook/whatsapp' }),
    ).connect('nova');

    expect(result.qrCode).toBe('data:image/png;base64,QR');
    const body = request.mock.calls[1][0].data;
    expect(body).toMatchObject({
      instanceName: 'nova',
      integration: 'WHATSAPP-BAILEYS',
      groupsIgnore: true,
      syncFullHistory: false,
      webhook: {
        enabled: true,
        url: 'https://bot/webhook/whatsapp',
        events: ['MESSAGES_UPSERT', 'CONNECTION_UPDATE'],
      },
    });
  });

  it('refuses to create an instance without a webhook URL', async () => {
    evolution({ 'GET /instance/connectionState/nova': notFound });
    await expect(
      new WhatsappSessionService(config()).connect('nova'),
    ).rejects.toThrow('EVOLUTION_WEBHOOK_URL');
  });

  it('logs out an open session and tolerates an already closed one', async () => {
    evolution({
      'GET /instance/connectionState/lino': { instance: { state: 'open' } },
      'DELETE /instance/logout/lino': { success: true },
    });
    const service = new WhatsappSessionService(config());
    await expect(service.logout('lino')).resolves.toEqual({
      instance: 'lino',
      state: 'close',
    });

    evolution({
      'GET /instance/connectionState/lino': {
        instance: { state: 'connecting' },
      },
      'DELETE /instance/logout/lino': Object.assign(new Error('400'), {
        response: { status: 400 },
      }),
    });
    await expect(service.logout('lino')).resolves.toMatchObject({
      state: 'close',
    });
  });

  it.each(['../admin', 'a b', '', 'x'.repeat(80), 'lino/connect'])(
    'rejects the instance name %j before calling Evolution',
    async (name) => {
      const service = new WhatsappSessionService(config());
      await expect(service.getStatus(name)).rejects.toThrow(
        BadRequestException,
      );
      expect(request).not.toHaveBeenCalled();
    },
  );
});
