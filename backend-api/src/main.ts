import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import * as express from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { assertEnvironmentSafetyOnBoot, resolveAppEnv, resolveCorsOrigins } from './common/env-safety.util';

async function bootstrap() {
  const appEnv = assertEnvironmentSafetyOnBoot(process.env);
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.enableShutdownHooks();

  app.use(
    express.json({
      limit: '1mb',
      verify: (req: any, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ limit: '1mb', extended: true }));

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.setGlobalPrefix('api/v1');

  const origins = resolveCorsOrigins(process.env);
  app.enableCors({ origin: origins, credentials: true });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    })
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  if (process.env.NODE_ENV !== 'production' && appEnv !== 'production') {
    const swaggerConfig = new DocumentBuilder()
      .setTitle('QuickMart Production API')
      .setDescription('QuickMart NestJS + PostgreSQL + Prisma Commerce & Smart Living API')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.PORT || 4000);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  const docsNote =
    process.env.NODE_ENV !== 'production' && appEnv !== 'production' ? ' (Docs: /api/docs)' : '';
  console.log(`[QuickMart API] (${appEnv}) Listening on ${host}:${port}/api/v1${docsNote}`);
}

bootstrap();
