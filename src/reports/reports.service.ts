import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, LessThan, MoreThanOrEqual, Repository } from 'typeorm';
import { Order, Payment } from '../database/entities.js';

const DHAKA_TIME_ZONE = 'Asia/Dhaka';
// Asia/Dhaka has observed UTC+06:00 year-round (no DST) since 2009, so a
// Dhaka calendar day is a fixed 24h window starting at 18:00 UTC the day
// before.
const DHAKA_UTC_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// Money is stored in minor units (poisha); the admin panel and the EPS
// client present major units as minor / 100 — mirror that here.
function toMajor(minor: number): number {
  return Number((minor / 100).toFixed(2));
}

function dhakaDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DHAKA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function resolveDate(input: string | undefined): string {
  if (input === undefined) {
    // Default: yesterday in Asia/Dhaka.
    return dhakaDateString(new Date(Date.now() - DAY_MS));
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input))
    throw new BadRequestException('date must use the YYYY-MM-DD format');
  const [year, month, day] = input.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  )
    throw new BadRequestException('date is not a valid calendar date');
  return input;
}

function latestPayment(payments: Payment[]): Payment | undefined {
  return [...payments].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id - a.id,
  )[0];
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
  ) {}

  async ordersForDate(dateInput?: string) {
    const date = resolveDate(dateInput);
    const [year, month, day] = date.split('-').map(Number);
    const startUtc = new Date(
      Date.UTC(year, month - 1, day) - DHAKA_UTC_OFFSET_MS,
    );
    const endUtc = new Date(startUtc.getTime() + DAY_MS);
    const orders = await this.orders.find({
      where: {
        createdAt: And(MoreThanOrEqual(startUtc), LessThan(endUtc)),
      },
      relations: { user: true, items: true, payments: true },
      order: { createdAt: 'ASC' },
    });

    const statusCounts: Record<string, number> = {};
    let codCount = 0;
    let onlineCount = 0;
    let totalMinor = 0;
    const summaries = orders.map((order) => {
      const paymentMethod = latestPayment(order.payments)?.provider ?? null;
      totalMinor += order.totalMinor;
      statusCounts[order.orderStatus] =
        (statusCounts[order.orderStatus] ?? 0) + 1;
      if (paymentMethod === 'cod') codCount += 1;
      if (paymentMethod === 'eps') onlineCount += 1;
      return {
        orderNumber: order.orderNumber,
        createdAt: order.createdAt.toISOString(),
        status: order.orderStatus,
        paymentStatus: order.paymentStatus,
        paymentMethod,
        total: toMajor(order.totalMinor),
        isGuest: order.user == null,
        items: order.items.map((item) => ({
          name: item.productName,
          quantity: item.quantity,
          price: toMajor(item.unitPriceMinor),
        })),
      };
    });

    return {
      date,
      count: summaries.length,
      totalAmount: toMajor(totalMinor),
      codCount,
      onlineCount,
      statusCounts,
      orders: summaries,
    };
  }
}
