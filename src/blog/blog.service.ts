import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BlogPost } from '../database/entities.js';
import { CreateBlogPostDto, UpdateBlogPostDto } from './blog.dto.js';

function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 260);
}

@Injectable()
export class BlogService {
  constructor(
    @InjectRepository(BlogPost)
    private readonly posts: Repository<BlogPost>,
  ) {}

  async listPublished(page = 1, limit = 20, category?: string) {
    const safePage = Math.max(1, page);
    const safeLimit = Math.min(100, Math.max(1, limit));
    const [items, total] = await this.posts.findAndCount({
      where: {
        status: 'published',
        ...(category ? { category } : {}),
      },
      order: { publishedAt: 'DESC', createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    return { items, page: safePage, limit: safeLimit, total };
  }

  async getPublishedBySlug(slug: string) {
    const post = await this.posts.findOne({
      where: { slug, status: 'published' },
    });
    if (!post) throw new NotFoundException('Blog post not found');
    return post;
  }

  async create(input: CreateBlogPostDto) {
    const status = input.status ?? 'draft';
    try {
      return await this.posts.save(
        this.posts.create({
          title: input.title.trim(),
          slug: slugify(input.slug ?? input.title),
          excerpt: input.excerpt.trim(),
          content: input.content,
          coverImage: input.coverImage ?? null,
          category: input.category?.trim() || 'general',
          tags: input.tags ?? [],
          status,
          author: input.author ?? null,
          publishedAt: status === 'published' ? new Date() : null,
        }),
      );
    } catch (error) {
      this.mapUniqueConflict(error);
    }
  }

  async update(id: number, input: UpdateBlogPostDto) {
    const post = await this.posts.findOneBy({ id });
    if (!post) throw new NotFoundException('Blog post not found');
    if (input.title !== undefined) post.title = input.title.trim();
    if (input.slug !== undefined || input.title !== undefined)
      post.slug = slugify(input.slug ?? input.title ?? post.title);
    if (input.excerpt !== undefined) post.excerpt = input.excerpt.trim();
    if (input.content !== undefined) post.content = input.content;
    if (input.coverImage !== undefined) post.coverImage = input.coverImage;
    if (input.category !== undefined)
      post.category = input.category.trim() || 'general';
    if (input.tags !== undefined) post.tags = input.tags;
    if (input.author !== undefined) post.author = input.author;
    if (input.status !== undefined && input.status !== post.status) {
      post.status = input.status;
      post.publishedAt =
        input.status === 'published' ? (post.publishedAt ?? new Date()) : null;
    }
    try {
      return await this.posts.save(post);
    } catch (error) {
      this.mapUniqueConflict(error);
    }
  }

  async remove(id: number) {
    const result = await this.posts.delete(id);
    if (!result.affected) throw new NotFoundException('Blog post not found');
  }

  private mapUniqueConflict(error: unknown): never {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === '23505'
    )
      throw new ConflictException(
        'A blog post with this slug already exists',
      );
    throw error;
  }
}
