import { describe, expect, it, vi } from 'vitest';
import { GetFeedbackSummary } from './GetFeedbackSummary.js';
import type { FeedbackRepository } from '../ports/FeedbackRepository.js';

const now = new Date('2026-12-09T20:00:00.000Z');

function repository(): FeedbackRepository {
  return {
    findRateableOrder: vi.fn(),
    create: vi.fn(),
    findBusinessForUser: vi.fn().mockResolvedValue({ id: 'business-1', timezone: 'America/Mazatlan' }),
    aggregate: vi
      .fn()
      .mockResolvedValueOnce({
        count: 3,
        ratingSum: 11,
        distribution: [0, 1, 0, 0, 2],
        issues: [{ issue: 'COLD', count: 1 }],
      })
      .mockResolvedValueOnce({ count: 0, ratingSum: 0, distribution: [0, 0, 0, 0, 0], issues: [] }),
    countNeedingAttention: vi.fn().mockResolvedValue(4),
    list: vi.fn(),
    resolve: vi.fn(),
  };
}

describe('GetFeedbackSummary', () => {
  it('rejects users without a business', async () => {
    const repo = repository();
    vi.mocked(repo.findBusinessForUser).mockResolvedValue(null);
    await expect(new GetFeedbackSummary(repo).execute('outsider', 'today', now)).rejects.toMatchObject({
      code: 'BUSINESS_ACCESS_DENIED',
    });
    expect(repo.aggregate).not.toHaveBeenCalled();
  });

  it('summarizes the period and compares with a same-length window right before it', async () => {
    const repo = repository();
    const summary = await new GetFeedbackSummary(repo).execute('owner', 'today', now);
    expect(summary).toMatchObject({
      count: 3,
      average: 3.7,
      distribution: [0, 1, 0, 0, 2],
      issues: [{ issue: 'COLD', count: 1 }],
      previous: { count: 0, average: null },
      needs_attention: 4,
    });
    const [currentCall, previousCall] = vi.mocked(repo.aggregate).mock.calls;
    // Hoy en Mazatlán empezó a las 07:00 UTC; el corte es ahora, no la medianoche.
    expect(currentCall![1].start.toISOString()).toBe('2026-12-09T07:00:00.000Z');
    expect(currentCall![1].end).toEqual(now);
    expect(previousCall![1].end).toEqual(currentCall![1].start);
    expect(previousCall![1].start.toISOString()).toBe('2026-12-08T18:00:00.000Z');
  });
});
