import {
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Injectable,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { Public } from '../common/security.decorators.js';
import type { AuthenticatedRequest } from '../common/security.decorators.js';
import { ReportsService } from './reports.service.js';

function apiKeyMatches(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Read-only access for routes marked @Public() (which skip the global
 * JwtAuthGuard): the request must carry an X-API-Key header matching
 * ORDERS_API_KEY. This guard only ever protects the GET route in this
 * controller — the key grants no write access anywhere.
 */
@Injectable()
export class OrdersApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const header = request.headers['x-api-key'];
    if (
      apiKeyMatches(
        typeof header === 'string' ? header : undefined,
        this.config.get<string>('ORDERS_API_KEY'),
      )
    )
      return true;
    throw new UnauthorizedException('A valid X-API-Key is required');
  }
}

@Public()
@UseGuards(OrdersApiKeyGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('orders')
  orders(@Query('date') date?: string) {
    return this.reports.ordersForDate(date);
  }
}
