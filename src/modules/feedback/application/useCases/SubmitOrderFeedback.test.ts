import { describe, expect, it, vi } from 'vitest';
import { SubmitOrderFeedback } from './SubmitOrderFeedback.js';
import type { FeedbackRepository, RateableOrder } from '../ports/FeedbackRepository.js';

const token = 'a'.repeat(43);
const now = new Date('2026-12-09T20:00:00.000Z');

function repository(order: Partial<RateableOrder> | null = {}): FeedbackRepository {
  return {
    findRateableOrder: vi.fn().mockResolvedValue(
      order === null
        ? null
        : {
            orderId: 'order-1',
            businessId: 'business-1',
            status: 'READY',
            fulfillmentType: 'PICKUP',
            createdAt: new Date('2026-12-09T19:30:00.000Z'),
            hasFeedback: false,
            ...order,
          },
    ),
    create: vi.fn().mockResolvedValue(true),
    findBusinessForUser: vi.fn(),
    aggregate: vi.fn(),
    countNeedingAttention: vi.fn(),
    list: vi.fn(),
    resolve: vi.fn(),
  };
}

describe('SubmitOrderFeedback', () => {
  it('saves the rating with its issues and trimmed comment', async () => {
    const repo = repository();
    await expect(
      new SubmitOrderFeedback(repo).execute(
        token,
        { rating: 2, issues: ['COLD', 'SLOW', 'COLD'], comment: '  Llegó tibio  ' },
        now,
      ),
    ).resolves.toEqual({ rating: 2 });
    expect(repo.create).toHaveBeenCalledWith({
      businessId: 'business-1',
      orderId: 'order-1',
      rating: 2,
      issues: ['COLD', 'SLOW'],
      comment: 'Llegó tibio',
    });
  });

  it('drops issues from a five-star rating and stores an empty comment as null', async () => {
    const repo = repository();
    await new SubmitOrderFeedback(repo).execute(token, { rating: 5, issues: ['SLOW'], comment: ' ' }, now);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ rating: 5, issues: [], comment: null }),
    );
  });

  it('answers the same for malformed and unknown tracking keys', async () => {
    await expect(
      new SubmitOrderFeedback(repository()).execute('bad', { rating: 4, issues: [], comment: null }, now),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
    await expect(
      new SubmitOrderFeedback(repository(null)).execute(token, { rating: 4, issues: [], comment: null }, now),
    ).rejects.toMatchObject({ code: 'ORDER_NOT_FOUND' });
  });

  it('refuses orders that are not finished yet', async () => {
    const repo = repository({ status: 'PREPARING' });
    await expect(
      new SubmitOrderFeedback(repo).execute(token, { rating: 4, issues: [], comment: null }, now),
    ).rejects.toMatchObject({ code: 'FEEDBACK_NOT_ALLOWED', statusCode: 409 });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('refuses a second rating, also when two arrive at the same time', async () => {
    await expect(
      new SubmitOrderFeedback(repository({ hasFeedback: true })).execute(
        token,
        { rating: 4, issues: [], comment: null },
        now,
      ),
    ).rejects.toMatchObject({ code: 'FEEDBACK_ALREADY_SENT' });

    const racing = repository();
    vi.mocked(racing.create).mockResolvedValue(false);
    await expect(
      new SubmitOrderFeedback(racing).execute(token, { rating: 4, issues: [], comment: null }, now),
    ).rejects.toMatchObject({ code: 'FEEDBACK_ALREADY_SENT' });
  });
});
