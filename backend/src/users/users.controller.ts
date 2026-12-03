import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { AUTH_COOKIE_NAME } from '../auth/auth.guard.js';
import { CurrentActor, CurrentRequestContext, type Actor, type RequestContext } from '../auth/actor.js';
import { AuthenticatedOnly, Public } from '../auth/public.decorator.js';
import { AcceptInvitationDto } from '../organizations/dto/organization.dto.js';
import { RateLimited } from '../rate-limit/rate-limit.guard.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginUserDto,
  RegisterUserDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/user-auth.dto.js';
import { UsersService } from './users.service.js';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @AuthenticatedOnly()
  async me(@CurrentActor() actor: Actor) {
    return this.usersService.getProfile(actor.userId);
  }

  @Post('register')
  @Public()
  @RateLimited('register')
  async register(
    @Body() body: RegisterUserDto,
    @CurrentRequestContext() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (body.password !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const result = await this.usersService.register(body.email, body.password, body.invitationToken, context);
    if (result.kind === 'session') {
      // Invitation sign-up: the invitation already vouches for the address.
      response.status(201);
      response.cookie(AUTH_COOKIE_NAME, result.token, this.sessionCookieOptions());
      return { user: result.user };
    }
    // Same status and body for new, unverified, and existing emails.
    response.status(202);
    return {
      message: result.message,
      ...(result.developmentVerificationUrl ? { developmentVerificationUrl: result.developmentVerificationUrl } : {}),
    };
  }

  @Post('verify-email')
  @Public()
  @HttpCode(200)
  @RateLimited('verifyEmail')
  async verifyEmail(
    @Body() body: VerifyEmailDto,
    @CurrentRequestContext() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.usersService.verifyEmail(body.token, context);
    response.cookie(AUTH_COOKIE_NAME, result.token, this.sessionCookieOptions());
    return { user: result.user };
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  @RateLimited('login')
  async login(
    @Body() body: LoginUserDto,
    @CurrentRequestContext() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.usersService.login(body.email, body.password, context);
    response.cookie(AUTH_COOKIE_NAME, result.token, this.sessionCookieOptions());
    return { user: result.user };
  }

  @Post('logout')
  @Public()
  logout(@Res({ passthrough: true }) response: Response) {
    response.clearCookie(AUTH_COOKIE_NAME, this.sessionCookieOptions());
    return { message: 'Logged out' };
  }

  /** Changes the password; other sessions are signed out, this one gets a fresh cookie. */
  @Post('change-password')
  @AuthenticatedOnly()
  @HttpCode(200)
  @RateLimited('changePassword')
  async changePassword(
    @CurrentActor() actor: Actor,
    @Body() body: ChangePasswordDto,
    @CurrentRequestContext() context: RequestContext,
    @Res({ passthrough: true }) response: Response,
  ) {
    if (body.password !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }
    const result = await this.usersService.changePassword(actor.userId, body.currentPassword, body.password, context);
    response.cookie(AUTH_COOKIE_NAME, result.token, this.sessionCookieOptions());
    return { message: 'Password changed. Other devices have been signed out.' };
  }

  /** Lets a signed-in user without access join an organization using an invitation. */
  @Post('accept-invitation')
  @AuthenticatedOnly()
  @HttpCode(200)
  @RateLimited('acceptInvitation')
  async acceptInvitation(
    @CurrentActor() actor: Actor,
    @Body() body: AcceptInvitationDto,
    @CurrentRequestContext() context: RequestContext,
  ) {
    return this.usersService.acceptInvitation(actor.userId, body.token, context);
  }

  @Post('forgot-password')
  @Public()
  @HttpCode(200)
  @RateLimited('forgotPassword')
  async forgotPassword(@Body() body: ForgotPasswordDto, @CurrentRequestContext() context: RequestContext) {
    return this.usersService.requestPasswordReset(body.email, context);
  }

  @Post('reset-password')
  @Public()
  @HttpCode(200)
  @RateLimited('resetPassword')
  async resetPassword(@Body() body: ResetPasswordDto, @CurrentRequestContext() context: RequestContext) {
    if (body.password !== body.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    return this.usersService.resetPassword(body.token, body.password, context);
  }

  private sessionCookieOptions() {
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax' as const,
      path: '/',
      maxAge: 60 * 60 * 1000,
    };
  }
}
