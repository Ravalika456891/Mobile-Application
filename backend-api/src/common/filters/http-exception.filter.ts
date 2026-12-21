import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let title = 'Internal Server Error';
    let detail: unknown = 'Unexpected error occurred.';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      title = exception.name;
      detail = typeof body === 'object' && body !== null && 'message' in body ? (body as any).message : body;
    } else if (typeof exception === 'object' && exception !== null) {
      const err = exception as { name?: string; code?: string };
      const isProd = process.env.NODE_ENV === 'production';
      if (
        err.name === 'PrismaClientInitializationError' ||
        err.code === 'P1001' ||
        err.code === 'P1002' ||
        err.code === 'P1003'
      ) {
        status = HttpStatus.SERVICE_UNAVAILABLE;
        title = 'DatabaseUnavailable';
        detail = isProd
          ? 'Service temporarily unavailable. Please try again later.'
          : 'PostgreSQL database is unreachable. Start PostgreSQL (or configure DATABASE_URL in backend-api/.env), apply Prisma migrations, and provision Super Admin before signing in.';
      } else if (err.code === 'P2021') {
        status = HttpStatus.SERVICE_UNAVAILABLE;
        title = 'DatabaseNotMigrated';
        detail = isProd
          ? 'Service temporarily unavailable. Please try again later.'
          : 'Database schema tables are not migrated yet. Run "npx prisma migrate dev --name init" in QuickMart/backend-api.';
      }
    }

    res.status(status).json({
      type: `https://httpstatuses.com/${status}`,
      title,
      status,
      detail,
      instance: req.url,
      timestamp: new Date().toISOString(),
    });
  }
}
