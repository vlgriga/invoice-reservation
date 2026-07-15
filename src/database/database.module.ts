import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { buildDataSourceOptions } from './data-source';
import { SeedService } from './seed.service';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        ...buildDataSourceOptions(),
        host: config.getOrThrow<string>('db.host'),
        port: config.getOrThrow<number>('db.port'),
        username: config.getOrThrow<string>('db.user'),
        password: config.getOrThrow<string>('db.password'),
        database: config.getOrThrow<string>('db.name'),
        migrationsRun: config.getOrThrow<boolean>('db.migrationsRun'),
      }),
    }),
  ],
  providers: [SeedService],
})
export class DatabaseModule {}
