import { describe, expect, it, vi } from 'vitest';
import { allowTicketReading, readFuelTicket } from './fuel-ticket-reader';

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const answer = (input: unknown, ok = true) => vi.fn(async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }, { type: 'tool_use', input }] }), { status: ok ? 200 : 500 })) as unknown as typeof fetch;

describe('readFuelTicket', () => {
  it('returns the fields read and sends the photo with the key', async () => {
    const fetchImpl = answer({ station: 'YPF Machaca Güemes', loadedAt: '2026-12-05T10:30', liters: 100.5, fuel: 'DIESEL_500', ticketNumber: '4244-00058072' });
    const reading = await readFuelTicket(jpeg, { apiKey: 'k', fetchImpl });
    expect(reading).toEqual({ station: 'YPF Machaca Güemes', loadedAt: '2026-12-05T10:30', liters: 100.5, fuel: 'DIESEL_500', ticketNumber: '4244-00058072' });
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('k');
    expect(JSON.parse(String(init.body)).messages[0].content[0].source).toMatchObject({ media_type: 'image/jpeg' });
  });
  it('keeps unreadable fields empty', async () => {
    expect(await readFuelTicket(jpeg, { apiKey: 'k', fetchImpl: answer({ station: '', loadedAt: null, liters: null, fuel: null, ticketNumber: null }) }))
      .toEqual({ station: null, loadedAt: null, liters: null, fuel: null, ticketNumber: null });
  });
  it('fails clearly without a key, with a bad answer or a bad photo', async () => {
    const saved = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    await expect(readFuelTicket(jpeg)).rejects.toMatchObject({ code: 'TICKET_READER_DISABLED' });
    if (saved) process.env.ANTHROPIC_API_KEY = saved;
    await expect(readFuelTicket(jpeg, { apiKey: 'k', fetchImpl: answer({ liters: -5 }) })).rejects.toMatchObject({ code: 'TICKET_READER_FAILED' });
    await expect(readFuelTicket(jpeg, { apiKey: 'k', fetchImpl: answer({}, false) })).rejects.toMatchObject({ code: 'TICKET_READER_FAILED' });
    await expect(readFuelTicket(new Uint8Array([1, 2, 3]), { apiKey: 'k', fetchImpl: answer({}) })).rejects.toMatchObject({ code: 'FILE_TYPE_INVALID' });
  });
  it('limits how many tickets one user reads per hour', () => {
    const t = Date.now();
    for (let i = 0; i < 40; i++) expect(allowTicketReading('u1', t + i)).toBe(true);
    expect(allowTicketReading('u1', t + 50)).toBe(false);
    expect(allowTicketReading('u1', t + 3_700_000)).toBe(true);
  });
});
