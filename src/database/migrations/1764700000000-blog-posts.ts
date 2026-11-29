import { MigrationInterface, QueryRunner } from 'typeorm';

export class BlogPosts1764700000000 implements MigrationInterface {
  name = 'BlogPosts1764700000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE blog_posts (
        id SERIAL PRIMARY KEY,
        title varchar(240) NOT NULL,
        slug varchar(260) NOT NULL,
        excerpt varchar(600) NOT NULL,
        content text NOT NULL,
        cover_image text,
        category varchar(80) NOT NULL DEFAULT 'general',
        tags jsonb NOT NULL DEFAULT '[]'::jsonb,
        status varchar(20) NOT NULL DEFAULT 'draft',
        author varchar(120),
        published_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_blog_posts_slug UNIQUE (slug),
        CONSTRAINT chk_blog_posts_status CHECK (status IN ('draft', 'published'))
      );
      CREATE INDEX idx_blog_posts_status_published
      ON blog_posts(status, published_at);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE blog_posts');
  }
}
