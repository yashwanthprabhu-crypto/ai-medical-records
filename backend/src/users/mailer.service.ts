import { Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';

/** Thin wrapper around Nodemailer so delivery can be replaced in tests. */
@Injectable()
export class MailerService {
  isConfigured(): boolean {
    return Boolean(process.env.SMTP_HOST && (process.env.SMTP_FROM || process.env.SMTP_USER));
  }

  async sendPasswordReset(to: string, resetUrl: string): Promise<void> {
    await this.send(
      to,
      'Reset your Careledger password',
      `Use this link to reset your password. It expires in 15 minutes:\n\n${resetUrl}`,
      `<p>Use the link below to reset your Careledger password. It expires in 15 minutes.</p><p><a href="${resetUrl}">Reset password</a></p>`,
    );
  }

  async sendEmailVerification(to: string, verifyUrl: string): Promise<void> {
    await this.send(
      to,
      'Confirm your Careledger account',
      `Confirm your email address to finish creating your Careledger account. The link expires in 24 hours:\n\n${verifyUrl}\n\nIf you did not sign up, ignore this email.`,
      `<p>Confirm your email address to finish creating your Careledger account. The link expires in 24 hours.</p><p><a href="${verifyUrl}">Confirm email</a></p><p>If you did not sign up, ignore this email.</p>`,
    );
  }

  /** Sent instead of a verification link when someone signs up with an email that already has an account. */
  async sendAccountExists(to: string, signInUrl: string): Promise<void> {
    await this.send(
      to,
      'You already have a Careledger account',
      `Someone (probably you) tried to create a Careledger account with this email address, but one already exists.\n\nSign in: ${signInUrl}\nForgot your password? Use "Forgot password?" on the sign-in page.\n\nIf this wasn't you, you can ignore this email; your account was not changed.`,
      `<p>Someone (probably you) tried to create a Careledger account with this email address, but one already exists.</p><p><a href="${signInUrl}">Sign in</a>. Forgot your password? Use "Forgot password?" on the sign-in page.</p><p>If this wasn't you, you can ignore this email; your account was not changed.</p>`,
    );
  }

  private async send(to: string, subject: string, text: string, html: string): Promise<void> {
    const port = Number(process.env.SMTP_PORT || 587);
    const transporter = createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === 'true' || port === 465,
      auth: process.env.SMTP_USER && process.env.SMTP_PASS
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
      html,
    });
  }
}
