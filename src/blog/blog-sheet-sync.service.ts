import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Interval } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Repository } from 'typeorm';
import { BlogPost } from '../database/entities.js';

const SYNC_INTERVAL_MS = 30 * 60 * 1000;
const STARTUP_DELAY_MS = 15 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
};

type SheetRow = Record<string, string>;

function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 260);
}

/**
 * One gviz cell value as a plain string. gviz serializes dates as
 * "Date(2026,10,29,10,0,0)" strings; convert those to ISO so Date.parse
 * downstream can read them.
 */
function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const dateMatch = /^Date\((\d+),(\d+),(\d+)(?:,(\d+),(\d+),(\d+))?\)$/.exec(
      value.trim(),
    );
    if (dateMatch) {
      const [, year, month, day, hour = '0', minute = '0', second = '0'] =
        dateMatch;
      return new Date(
        Number(year),
        Number(month),
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
      ).toISOString();
    }
    return value;
  }
  return String(value);
}

/**
 * Parse a gviz JSON response. The body is wrapped in
 * google.visualization.Query.setResponse(...); strip everything outside the
 * outermost braces, then read table rows using the column labels (the sheet's
 * first row) as keys.
 */
function parseGviz(text: string): SheetRow[] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start)
    throw new Error('Unexpected Google Sheets response');
  const parsed = JSON.parse(text.slice(start, end + 1)) as {
    table?: {
      cols?: { label?: string }[];
      rows?: { c?: ({ v?: unknown } | null)[] }[];
    };
  };
  const table = parsed.table;
  if (!table?.rows) return [];

  // Belt-and-braces: if gviz ever returns polluted labels (header text merged
  // with the first data row's values, e.g. "status ready" or
  // "created_at 2026-12-01"), header names contain no spaces, so keep only
  // the first whitespace-separated token.
  let labels = (table.cols ?? []).map(
    (col) => (col.label ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '',
  );
  let rows = table.rows;
  // When gviz does not promote the first row to column labels, it stays as a
  // data row; use it as the header row instead.
  if (labels.every((label) => !label) && rows.length > 0) {
    labels = (rows[0].c ?? []).map((cell) =>
      cellToString(cell?.v).trim().toLowerCase(),
    );
    rows = rows.slice(1);
  }

  return rows.map((row) => {
    const record: SheetRow = {};
    labels.forEach((label, index) => {
      if (label) record[label] = cellToString(row.c?.[index]?.v).trim();
    });
    return record;
  });
}

function driveDownloadUrl(url: string): string {
  const fileMatch = /drive\.google\.com\/file\/d\/([\w-]+)/.exec(url);
  if (fileMatch)
    return `https://drive.google.com/uc?export=download&id=${fileMatch[1]}`;
  const idMatch = /drive\.google\.com\/[^\s]*[?&]id=([\w-]+)/.exec(url);
  if (idMatch && !url.includes('export=download'))
    return `https://drive.google.com/uc?export=download&id=${idMatch[1]}`;
  return url;
}

/**
 * Imports blog posts staged in a Google Sheet into the blog_posts table.
 *
 * Muse stages posts in the sheet (tab "Posts", columns: id, title, slug,
 * excerpt, content, category, image_url, status, created_at) and marks them
 * status "ready". Every 30 minutes (and once shortly after startup) this
 * service reads the sheet through its public gviz JSON feed — the sheet must
 * be shared "anyone with the link can view" — and upserts each ready row as a
 * published BlogPost. Cover images are downloaded at sync time into
 * <UPLOADS_DIR>/blog/ and served from there under /media/blog/, so the site
 * never depends on Google Drive staying reachable.
 *
 * Does nothing when BLOG_SHEET_ID is not configured.
 */
@Injectable()
export class BlogSheetSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BlogSheetSyncService.name);
  private startupTimer: NodeJS.Timeout | null = null;
  private running = false;
  private warnedNotConfigured = false;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(BlogPost)
    private readonly posts: Repository<BlogPost>,
  ) {}

  onModuleInit() {
    if (!this.sheetId()) {
      this.warnNotConfigured();
      return;
    }
    this.startupTimer = setTimeout(() => {
      void this.syncOnce();
    }, STARTUP_DELAY_MS);
    this.startupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
  }

  @Interval(SYNC_INTERVAL_MS)
  async handleInterval() {
    await this.syncOnce();
  }

  async syncOnce() {
    const sheetId = this.sheetId();
    if (!sheetId) {
      this.warnNotConfigured();
      return;
    }
    if (this.running) return;
    this.running = true;
    try {
      const rows = await this.fetchRows(sheetId);
      let synced = 0;
      let skipped = 0;
      for (const row of rows) {
        if ((row.status ?? '').toLowerCase() !== 'ready') continue;
        const ok = await this.syncRow(row);
        if (ok) synced += 1;
        else skipped += 1;
      }
      if (synced > 0 || skipped > 0)
        this.logger.log(
          `Blog sheet sync finished: ${synced} post(s) synced, ${skipped} skipped`,
        );
    } catch (error) {
      this.logger.error(
        `Blog sheet sync failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  private sheetId(): string {
    return (this.config.get<string>('BLOG_SHEET_ID') ?? '').trim();
  }

  private warnNotConfigured() {
    if (this.warnedNotConfigured) return;
    this.warnedNotConfigured = true;
    this.logger.log(
      'BLOG_SHEET_ID is not set; Google Sheets blog sync is disabled',
    );
  }

  private async fetchRows(sheetId: string): Promise<SheetRow[]> {
    // headers=1 is required: without it gviz merges the header row and the
    // first data row into the column labels ("status ready"), so no row's
    // status field is ever found and every post is silently skipped.
    const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:json&headers=1&sheet=Posts`;
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok)
      throw new Error(
        `Google Sheets request failed with HTTP ${response.status}`,
      );
    return parseGviz(await response.text());
  }

  private async syncRow(row: SheetRow): Promise<boolean> {
    const title = (row.title ?? '').slice(0, 240);
    const slug = slugify(row.slug || row.title || '');
    const content = row.content ?? '';
    if (!title || !slug || !content.trim()) {
      this.logger.warn(
        `Skipping sheet row with missing title/slug/content (title: "${row.title ?? ''}", slug: "${row.slug ?? ''}")`,
      );
      return false;
    }

    const excerptSource = row.excerpt || content.replace(/\s+/g, ' ').trim();
    const excerpt = excerptSource.slice(0, 600);
    const category = (row.category || 'general').slice(0, 80);

    const existing = await this.posts.findOne({ where: { slug } });
    const post =
      existing ??
      this.posts.create({
        slug,
        tags: [],
        author: null,
        coverImage: null,
        status: 'published',
        publishedAt: this.parseDate(row.created_at) ?? new Date(),
      });
    post.title = title;
    post.excerpt = excerpt;
    post.content = content;
    post.category = category;
    if (!existing) post.status = 'published';

    if (row.image_url && !post.coverImage?.startsWith('/media/blog/')) {
      const cover = await this.downloadCover(row.image_url, slug);
      if (cover) post.coverImage = cover;
    }

    await this.posts.save(post);
    return true;
  }

  private parseDate(value: string | undefined): Date | null {
    if (!value) return null;
    const time = Date.parse(value);
    return Number.isNaN(time) ? null : new Date(time);
  }

  /** Returns the public /media/blog/ path, or null when the download failed. */
  private async downloadCover(
    imageUrl: string,
    slug: string,
  ): Promise<string | null> {
    try {
      const response = await fetch(driveDownloadUrl(imageUrl), {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok)
        throw new Error(`image download failed with HTTP ${response.status}`);
      const contentType = (response.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const extension =
        IMAGE_EXTENSIONS[contentType] ??
        /\.(jpe?g|png|webp|avif|gif)(?:\?|$)/i.exec(imageUrl)?.[1]?.toLowerCase();
      if (!extension)
        throw new Error(`unsupported image content type "${contentType}"`);
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES)
        throw new Error(`unexpected image size ${buffer.length} bytes`);
      const uploadRoot =
        this.config.get<string>('UPLOADS_DIR') ?? join(process.cwd(), 'uploads');
      const imageDir = join(uploadRoot, 'blog');
      await mkdir(imageDir, { recursive: true });
      const filename = `${slug}.${extension === 'jpeg' ? 'jpg' : extension}`;
      await writeFile(join(imageDir, filename), buffer, { mode: 0o644 });
      return `/media/blog/${filename}`;
    } catch (error) {
      this.logger.warn(
        `Could not download cover image for "${slug}" from ${imageUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }
}
