import {
  Body,
  CanActivate,
  Controller,
  Delete,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Injectable,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { timingSafeEqual } from 'node:crypto';
import { Repository } from 'typeorm';
import { User } from '../database/entities.js';
import { Public, Roles } from '../common/security.decorators.js';
import type { AuthenticatedRequest } from '../common/security.decorators.js';
import { CreateBlogPostDto, UpdateBlogPostDto } from './blog.dto.js';
import { BlogService } from './blog.service.js';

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
 * Create-post authorization for routes marked @Public() (which skip the
 * global JwtAuthGuard): a request may create a blog post when it carries
 * either a valid X-API-Key header matching BLOG_API_KEY, or a Bearer JWT
 * for an active admin user (verified the same way as JwtAuthGuard).
 */
@Injectable()
export class BlogCreateGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    const header = request.headers['x-api-key'];
    if (
      apiKeyMatches(
        typeof header === 'string' ? header : undefined,
        this.config.get<string>('BLOG_API_KEY'),
      )
    )
      return true;

    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token)
      throw new UnauthorizedException(
        'Admin authentication or a valid X-API-Key is required',
      );
    try {
      const claims = await this.jwt.verifyAsync<{
        sub: number;
        tokenType: string;
      }>(token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        issuer: this.config.getOrThrow<string>('JWT_ISSUER'),
        audience: this.config.getOrThrow<string>('JWT_AUDIENCE'),
      });
      if (claims.tokenType !== 'access' || !Number.isInteger(claims.sub))
        throw new UnauthorizedException();
      const user = await this.users.findOne({
        where: { id: claims.sub, status: 'active' },
      });
      if (!user) throw new UnauthorizedException();
      if (user.role !== 'admin')
        throw new ForbiddenException('Admin role required');
      request.user = { id: user.id, email: user.email, role: user.role };
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) throw error;
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}

@Controller('blog')
export class BlogController {
  constructor(private readonly blog: BlogService) {}

  @Public()
  @Get()
  list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
  ) {
    return this.blog.listPublished(
      Number(page) || 1,
      Number(limit) || 20,
      category,
    );
  }

  @Public()
  @Get(':slug')
  get(@Param('slug') slug: string) {
    return this.blog.getPublishedBySlug(slug);
  }

  // @Public() skips the global JWT guard; BlogCreateGuard enforces
  // admin-JWT-or-BLOG_API_KEY instead. Individual creates are not
  // previewed again once this route is used by the publishing schedule.
  @Public()
  @UseGuards(BlogCreateGuard)
  @Post()
  create(@Body() dto: CreateBlogPostDto) {
    return this.blog.create(dto);
  }

  @Roles('admin')
  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateBlogPostDto,
  ) {
    return this.blog.update(id, dto);
  }

  @Roles('admin')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseIntPipe) id: number) {
    await this.blog.remove(id);
  }
}
