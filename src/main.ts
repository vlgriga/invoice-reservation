import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger, LoggerErrorInterceptor } from 'nestjs-pino';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  // CSP disabled: its default script-src blocks Swagger UI's inline bootstrap
  // script at /docs. Swagger is the only HTML this API serves; every other
  // response is JSON, so CSP's XSS protection isn't load-bearing here. Other
  // helmet headers (frame-options, no-sniff, HSTS, ...) stay on.
  app.use(helmet({ contentSecurityPolicy: false }));
  app.useGlobalInterceptors(new LoggerErrorInterceptor());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Program Capacity & Invoice Reservation')
    .setDescription(
      'Tracks financing-program credit capacity in real time: invoice reservations, ' +
        'releases, availability, and treasury reconciliation via Kafka.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swaggerConfig));

  const port = app.get(ConfigService).get<number>('port')!;
  await app.listen(port);
}

void bootstrap();
