import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  AnthropicMenuImageReader,
  MENU_SCAN_MODEL,
  type MessagesClient,
} from './AnthropicMenuImageReader.js';
import {
  MenuImportExtractionFailedError,
  MenuImportProviderBusyError,
} from '../../domain/errors/MenuImportErrors.js';

const image = { mimeType: 'image/jpeg' as const, data: Buffer.from([0xff, 0xd8, 0xff, 0x00]) };

function message(payload: unknown, stopReason: Anthropic.StopReason = 'end_turn') {
  return {
    stop_reason: stopReason,
    content: [
      { type: 'thinking', thinking: '', signature: 'sig' },
      { type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload) },
    ],
    usage: { input_tokens: 1200, output_tokens: 300 },
  };
}

function readerWith(create: ReturnType<typeof vi.fn>) {
  const client = { messages: { create } } as unknown as MessagesClient;
  return new AnthropicMenuImageReader('unused-in-tests', MENU_SCAN_MODEL, client);
}

function apiError(status: number) {
  return Anthropic.APIError.generate(
    status,
    { type: 'error', error: { type: 'api_error', message: 'provider detail' } },
    undefined,
    new Headers(),
  );
}

describe('AnthropicMenuImageReader', () => {
  it('sends the photos to Haiku 5.5 with a JSON schema and parses the answer', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const create = vi.fn().mockResolvedValue(
      message({
        isMenu: true,
        categories: [
          {
            name: 'Tacos',
            products: [{ name: 'Pastor', description: null, price: '25.00', variants: [] }],
          },
        ],
      }),
    );

    const result = await readerWith(create).read([image, image]);

    expect(result.categories?.[0]?.products?.[0]).toMatchObject({ name: 'Pastor', price: 25 });
    const params = create.mock.calls[0]![0] as Anthropic.MessageCreateParamsNonStreaming;
    expect(params.model).toBe('claude-haiku-5-5');
    expect(params.output_config?.format).toMatchObject({ type: 'json_schema' });
    expect(params.output_config?.effort).toBe('low');
    const content = params.messages[0]!.content as Anthropic.ContentBlockParam[];
    expect(content[0]).toEqual({ type: 'text', text: 'Photo 1:' });
    expect(content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: image.data.toString('base64') },
    });
    expect(content.at(-1)).toEqual({
      type: 'text',
      text: 'Transcribe the menu in these 2 photos.',
    });
  });

  it('reads the extras and keeps the menu when the extras come back malformed', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const categories = [
      { name: 'Tacos', products: [{ name: 'Pastor', description: null, price: 25, variants: [] }] },
    ];
    const extras = [
      { name: 'Extras', appliesTo: ['Tacos'], options: [{ name: 'Queso', price: '15' }] },
    ];
    const ok = await readerWith(
      vi.fn().mockResolvedValue(message({ isMenu: true, categories, extras })),
    ).read([image]);
    expect(ok.extras).toEqual([
      { name: 'Extras', appliesTo: ['Tacos'], options: [{ name: 'Queso', price: 15 }] },
    ]);

    const broken = await readerWith(
      vi.fn().mockResolvedValue(message({ isMenu: true, categories, extras: 'nope' })),
    ).read([image]);
    expect(broken.extras).toEqual([]);
    expect(broken.categories?.[0]?.products?.[0]).toMatchObject({ name: 'Pastor' });
  });

  it('reports itself as not configured without an API key', () => {
    expect(new AnthropicMenuImageReader(undefined, MENU_SCAN_MODEL).isConfigured).toBe(false);
  });

  it('retries once when the provider is overloaded', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const create = vi
      .fn()
      .mockRejectedValueOnce(apiError(529))
      .mockResolvedValueOnce(message({ isMenu: true, categories: [] }));

    const pending = readerWith(create).read([image]);
    await vi.runAllTimersAsync();
    await expect(pending).resolves.toEqual({ isMenu: true, categories: [], extras: [] });
    expect(create).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('maps rate limits to a busy error without leaking provider details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const create = vi.fn().mockRejectedValue(apiError(429));

    const error = await readerWith(create)
      .read([image])
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(MenuImportProviderBusyError);
    expect((error as Error).message).not.toContain('provider detail');
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('fails clearly on timeouts, cut-off answers, refusals and non-JSON text', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const cases = [
      vi.fn().mockRejectedValue(new Anthropic.APIConnectionTimeoutError()),
      vi.fn().mockResolvedValue(message('{"isMenu": true, "categ', 'max_tokens')),
      vi.fn().mockResolvedValue(message('', 'refusal')),
      vi.fn().mockResolvedValue(message('Lo siento, no puedo')),
    ];
    for (const create of cases)
      await expect(readerWith(create).read([image])).rejects.toBeInstanceOf(
        MenuImportExtractionFailedError,
      );
  });
});
