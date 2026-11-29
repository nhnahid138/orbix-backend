import { PartialType } from '@nestjs/mapped-types';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { BlogPostStatus } from '../database/entities.js';

export class CreateBlogPostDto {
  @IsString() @MinLength(1) @MaxLength(240) title: string;
  @IsOptional() @IsString() @MaxLength(260) slug?: string;
  @IsString() @MinLength(1) @MaxLength(600) excerpt: string;
  @IsString() @MinLength(1) @MaxLength(100000) content: string;
  @IsOptional() @IsString() @MaxLength(2048) coverImage?: string | null;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  tags?: string[];
  @IsOptional() @IsIn(['draft', 'published']) status?: BlogPostStatus;
  @IsOptional() @IsString() @MaxLength(120) author?: string | null;
}

export class UpdateBlogPostDto extends PartialType(CreateBlogPostDto) {}
