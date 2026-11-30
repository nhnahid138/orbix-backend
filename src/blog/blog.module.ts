import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlogPost, User } from '../database/entities.js';
import { BlogController, BlogCreateGuard } from './blog.controller.js';
import { BlogService } from './blog.service.js';
import { BlogSheetSyncService } from './blog-sheet-sync.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([BlogPost, User]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        signOptions: {
          issuer: config.getOrThrow<string>('JWT_ISSUER'),
          audience: config.getOrThrow<string>('JWT_AUDIENCE'),
        },
      }),
    }),
  ],
  controllers: [BlogController],
  providers: [BlogService, BlogCreateGuard, BlogSheetSyncService],
})
export class BlogModule {}
