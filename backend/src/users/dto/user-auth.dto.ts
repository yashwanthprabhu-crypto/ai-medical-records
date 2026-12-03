import { IsEmail, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';

export class RegisterUserDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(10)
  password: string;

  @IsString()
  @MinLength(10)
  confirmPassword: string;

  /**
   * Optional invitation token. With one, the account is created verified and
   * joins the organization. Without one, sign-up continues by email
   * verification and the account has no access (role `pending`).
   */
  @IsOptional()
  @IsString()
  @Length(64, 64)
  invitationToken?: string;
}

export class LoginUserDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(256)
  password: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email: string;
}

export class ResetPasswordDto {
  @IsString()
  @Length(64, 64)
  token: string;

  @IsString()
  @MinLength(10)
  password: string;

  @IsString()
  @MinLength(10)
  confirmPassword: string;
}
export class ChangePasswordDto {
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  currentPassword: string;

  @IsString()
  @MinLength(10)
  @MaxLength(256)
  password: string;

  @IsString()
  @MinLength(10)
  @MaxLength(256)
  confirmPassword: string;
}

export class VerifyEmailDto {
  @IsString()
  @Length(64, 64)
  token: string;
}
