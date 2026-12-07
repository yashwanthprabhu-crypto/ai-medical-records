import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AuditModule } from './audit/audit.module.js';
import { AuthGuard } from './auth/auth.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { ClinicalFieldsInterceptor } from './auth/clinical-fields.js';
import { RequestIdMiddleware } from './common/request-id.middleware.js';
import { RequestLoggerMiddleware } from './common/request-logger.middleware.js';
import { buildDataSourceOptions } from './database/data-source.js';
import { DepartmentsModule } from './departments/departments.module.js';
import { DoctorsModule } from './doctors/doctors.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { OrganizationsModule } from './organizations/organizations.module.js';
import { PatientsModule } from './patients/patients.module.js';
import { RateLimitGuard } from './rate-limit/rate-limit.guard.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { UsersModule } from './users/users.module.js';
import { VisitsModule } from './visits/visits.module.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({ useFactory: () => buildDataSourceOptions() }),
    AuditModule,
    RateLimitModule,
    AuthModule,
    OrganizationsModule,
    UsersModule,
    PatientsModule,
    DocumentsModule,
    DepartmentsModule,
    DoctorsModule,
    VisitsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    // Order matters: rate limiting runs before authentication.
    { provide: APP_GUARD, useExisting: RateLimitGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    // Field-level protection: hides/blocks clinical fields for roles without clinical:read/write.
    { provide: APP_INTERCEPTOR, useClass: ClinicalFieldsInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestIdMiddleware, RequestLoggerMiddleware).forRoutes('*');
  }
}
