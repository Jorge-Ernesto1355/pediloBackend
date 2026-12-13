import { Prisma, type PrismaClient } from '@prisma/client';
import { hashToken } from '@/modules/delivery/domain/deliveryTokens.js';
import { LOW_RATING_MAX, type FeedbackIssue } from '../../domain/orderFeedback.js';
import type {
  FeedbackAggregate,
  FeedbackEntry,
  FeedbackListView,
  FeedbackRange,
  FeedbackRepository,
  NewFeedback,
  RateableOrder,
} from '../../application/ports/FeedbackRepository.js';

const DEFAULT_TIMEZONE = 'America/Mazatlan';
const needsAttention = { rating: { lte: LOW_RATING_MAX }, resolvedAt: null };

export class PrismaFeedbackRepository implements FeedbackRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findRateableOrder(trackingToken: string): Promise<RateableOrder | null> {
    const order = await this.prisma.order.findUnique({
      where: { trackingToken: hashToken(trackingToken) },
      select: {
        id: true,
        businessId: true,
        status: true,
        fulfillmentType: true,
        createdAt: true,
        feedback: { select: { id: true } },
      },
    });
    if (!order) return null;
    return {
      orderId: order.id,
      businessId: order.businessId,
      status: order.status,
      fulfillmentType: order.fulfillmentType,
      createdAt: order.createdAt,
      hasFeedback: order.feedback !== null,
    };
  }

  async create(feedback: NewFeedback): Promise<boolean> {
    try {
      await this.prisma.orderFeedback.create({ data: feedback });
      return true;
    } catch (error) {
      // orderId es único: si dos envíos llegan a la vez, solo el primero se guarda.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        return false;
      throw error;
    }
  }

  async findBusinessForUser(userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, businessId: { not: null } },
      select: {
        businessId: true,
        business: { select: { settings: { select: { timezone: true } } } },
      },
    });
    if (!user?.businessId) return null;
    return {
      id: user.businessId,
      timezone: user.business?.settings?.timezone ?? DEFAULT_TIMEZONE,
    };
  }

  async aggregate(businessId: string, range: FeedbackRange): Promise<FeedbackAggregate> {
    const where = { businessId, createdAt: { gte: range.start, lt: range.end } };
    const [byRating, rows] = await Promise.all([
      this.prisma.orderFeedback.groupBy({
        by: ['rating'],
        where,
        _count: { _all: true },
      }),
      // Pocas opiniones por periodo en un restaurante: contar los motivos aquí es suficiente.
      this.prisma.orderFeedback.findMany({
        where: { ...where, issues: { isEmpty: false } },
        select: { issues: true },
      }),
    ]);

    const distribution: FeedbackAggregate['distribution'] = [0, 0, 0, 0, 0];
    let count = 0;
    let ratingSum = 0;
    for (const group of byRating) {
      const total = group._count?._all ?? 0;
      const slot = group.rating - 1;
      if (slot >= 0 && slot < 5) distribution[slot] = (distribution[slot] ?? 0) + total;
      count += total;
      ratingSum += group.rating * total;
    }

    const issueCounts = new Map<FeedbackIssue, number>();
    for (const row of rows) {
      for (const issue of row.issues) issueCounts.set(issue, (issueCounts.get(issue) ?? 0) + 1);
    }
    const issues = [...issueCounts.entries()]
      .map(([issue, total]) => ({ issue, count: total }))
      .sort((a, b) => b.count - a.count);

    return { count, ratingSum, distribution, issues };
  }

  countNeedingAttention(businessId: string) {
    return this.prisma.orderFeedback.count({ where: { businessId, ...needsAttention } });
  }

  async list(
    businessId: string,
    options: { view: FeedbackListView; range?: FeedbackRange; limit: number },
  ): Promise<FeedbackEntry[]> {
    const rows = await this.prisma.orderFeedback.findMany({
      where:
        options.view === 'attention'
          ? { businessId, ...needsAttention }
          : {
              businessId,
              ...(options.range
                ? { createdAt: { gte: options.range.start, lt: options.range.end } }
                : {}),
            },
      orderBy: { createdAt: 'desc' },
      take: options.limit,
      select: {
        id: true,
        rating: true,
        issues: true,
        comment: true,
        createdAt: true,
        resolvedAt: true,
        order: {
          select: {
            id: true,
            orderNumber: true,
            fulfillmentType: true,
            total: true,
            createdAt: true,
            customerName: true,
            customerPhone: true,
            customer: { select: { name: true, phone: true } },
            items: { select: { productName: true, quantity: true }, orderBy: { id: 'asc' } },
          },
        },
      },
    });

    return rows.map((row) => ({
      id: row.id,
      rating: row.rating,
      issues: row.issues,
      comment: row.comment,
      createdAt: row.createdAt,
      resolvedAt: row.resolvedAt,
      order: {
        id: row.order.id,
        orderNumber: row.order.orderNumber,
        fulfillmentType: row.order.fulfillmentType,
        total: Number(row.order.total),
        createdAt: row.order.createdAt,
        items: row.order.items.map((item) => ({ name: item.productName, quantity: item.quantity })),
      },
      customer: {
        name: row.order.customerName ?? row.order.customer?.name ?? null,
        phone: row.order.customerPhone ?? row.order.customer?.phone ?? null,
      },
    }));
  }

  async resolve(businessId: string, feedbackId: string, userId: string, now: Date) {
    const result = await this.prisma.orderFeedback.updateMany({
      where: { id: feedbackId, businessId },
      data: { resolvedAt: now, resolvedByUserId: userId },
    });
    return result.count > 0;
  }
}
