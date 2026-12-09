import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { RequireBotApiKeyGuard } from './guards/require-bot-api-key.guard';

const contextWith = (headers: Record<string, unknown>) =>
  ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as any;

describe('RequireBotApiKeyGuard', () => {
  it('accepts only the exact key', () => {
    const guard = new RequireBotApiKeyGuard({ get: () => 'segredo' } as any);
    expect(guard.canActivate(contextWith({ 'x-bot-api-key': 'segredo' }))).toBe(
      true,
    );
    for (const headers of [
      {},
      { 'x-bot-api-key': 'outro' },
      { 'x-bot-api-key': 'segredo2' },
      { 'x-bot-api-key': ['segredo'] },
    ]) {
      expect(() => guard.canActivate(contextWith(headers))).toThrow(
        UnauthorizedException,
      );
    }
  });

  it('closes the route when no key is configured', () => {
    const guard = new RequireBotApiKeyGuard({ get: () => undefined } as any);
    expect(() => guard.canActivate(contextWith({}))).toThrow(
      ServiceUnavailableException,
    );
  });
});
