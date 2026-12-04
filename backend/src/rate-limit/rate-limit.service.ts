import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHmac } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { sql } from '../database/database-kind.js';

export type RateLimit = { limit: number; windowSeconds: number };

export type RateLimitPolicyName = 'login' | 'register' | 'forgotPassword' | 'resetPassword' | 'acceptInvitation' | 'verifyEmail' | 'changePassword';

type PolicyDefinition = {
  /** Per client IP. Kept generous because clinic staff often share one NAT address. */
  ip: RateLimit;
  /** Per IP + account. Slows password guessing without letting a remote attacker lock out the real user. */
  ipAccount?: RateLimit;
};

/**
 * Defaults. Override with env vars of the form `RATE_LIMIT_<POLICY>_<SCOPE>=<limit>/<windowSeconds>`,
 * e.g. RATE_LIMIT_LOGIN_IP=100/900, RATE_LIMIT_LOGIN_IP_ACCOUNT=10/900,
 * RATE_LIMIT_FORGOT_PASSWORD_ACCOUNT=3/3600.
 */
const DEFAULT_POLICIES: Record<RateLimitPolicyName, PolicyDefinition> = {
  login: { ip: { limit: 100, windowSeconds: 900 }, ipAccount: { limit: 10, windowSeconds: 900 } },
  register: { ip: { limit: 10, windowSeconds: 3600 } },
  forgotPassword: { ip: { limit: 20, windowSeconds: 3600 } },
  resetPassword: { ip: { limit: 20, windowSeconds: 900 } },
  acceptInvitation: { ip: { limit: 20, windowSeconds: 900 } },
  verifyEmail: { ip: { limit: 20, windowSeconds: 900 } },
  changePassword: { ip: { limit: 20, windowSeconds: 900 } },
};

/** Silent per-account quota for reset emails (never surfaced as an error, so it cannot reveal accounts). */
const DEFAULT_FORGOT_PASSWORD_ACCOUNT: RateLimit = { limit: 3, windowSeconds: 3600 };
/** Silent per-account quota for sign-up emails (verification or "account exists"), for the same reason. */
const DEFAULT_REGISTER_ACCOUNT: RateLimit = { limit: 3, windowSeconds: 3600 };

const ENV_POLICY_NAMES: Record<RateLimitPolicyName, string> = {
  login: 'LOGIN',
  register: 'REGISTER',
  forgotPassword: 'FORGOT_PASSWORD',
  resetPassword: 'RESET_PASSWORD',
  acceptInvitation: 'ACCEPT_INVITATION',
  verifyEmail: 'VERIFY_EMAIL',
  changePassword: 'CHANGE_PASSWORD',
};

export class RateLimitExceededException extends HttpException {
  constructor(public readonly retryAfterSeconds: number) {
    super(
      { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: 'Too many requests. Please try again later.' },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

function parseLimit(raw: string | undefined, fallback: RateLimit): RateLimit {
  if (!raw) return fallback;
  const match = /^(\d+)\/(\d+)$/.exec(raw.trim());
  if (!match) return fallback;
  const limit = Number(match[1]);
  const windowSeconds = Number(match[2]);
  return limit > 0 && windowSeconds > 0 ? { limit, windowSeconds } : fallback;
}

export function normalizeAccount(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 && normalized.length <= 254 ? normalized : undefined;
}

/**
 * Fixed-window counters stored in the application database, so every app
 * process that shares the database enforces the same limits (unlike in-memory
 * counters). The increment is a single atomic UPSERT, which works on SQLite and
 * PostgreSQL (switch the `?` placeholders to `$n` there). With SQLite, multiple instances must share the same database
 * file on one host; a multi-host deployment should move to PostgreSQL (or a
 * Redis-backed store) before scaling out.
 */
@Injectable()
export class RateLimitService {
  private readonly logger = new Logger(RateLimitService.name);
  private hitsSincePrune = 0;

  /** Overridable in tests. */
  clock: () => number = () => Date.now();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  policy(name: RateLimitPolicyName): PolicyDefinition {
    const envName = ENV_POLICY_NAMES[name];
    const defaults = DEFAULT_POLICIES[name];
    return {
      ip: parseLimit(process.env[`RATE_LIMIT_${envName}_IP`], defaults.ip),
      ipAccount: defaults.ipAccount
        ? parseLimit(process.env[`RATE_LIMIT_${envName}_IP_ACCOUNT`], defaults.ipAccount)
        : undefined,
    };
  }

  forgotPasswordAccountLimit(): RateLimit {
    return parseLimit(process.env.RATE_LIMIT_FORGOT_PASSWORD_ACCOUNT, DEFAULT_FORGOT_PASSWORD_ACCOUNT);
  }

  registerAccountLimit(): RateLimit {
    return parseLimit(process.env.RATE_LIMIT_REGISTER_ACCOUNT, DEFAULT_REGISTER_ACCOUNT);
  }

  /** Throws RateLimitExceededException (429) when a limit is exceeded. */
  async enforce(name: RateLimitPolicyName, ip: string, account?: string): Promise<void> {
    const policy = this.policy(name);
    const ipResult = await this.hit(`${name}:ip:${ip}`, policy.ip);
    if (!ipResult.allowed) throw new RateLimitExceededException(ipResult.retryAfterSeconds);

    if (policy.ipAccount && account) {
      const result = await this.hit(`${name}:ip-account:${ip}:${account}`, policy.ipAccount);
      if (!result.allowed) throw new RateLimitExceededException(result.retryAfterSeconds);
    }
  }

  /** Records a hit and reports whether it is within the limit. */
  async hit(identifier: string, limit: RateLimit): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
    const now = this.clock();
    const resetAt = now + limit.windowSeconds * 1000;
    const key = this.hashKey(identifier);
    const rows: Array<{ count: number; resetAt: number }> = await this.dataSource.query(
      sql(`INSERT INTO "rate_limit_bucket" ("key", "count", "resetAt") VALUES (?, 1, ?)
       ON CONFLICT ("key") DO UPDATE SET
         "count" = CASE WHEN "rate_limit_bucket"."resetAt" <= ? THEN 1 ELSE "rate_limit_bucket"."count" + 1 END,
         "resetAt" = CASE WHEN "rate_limit_bucket"."resetAt" <= ? THEN excluded."resetAt" ELSE "rate_limit_bucket"."resetAt" END
       RETURNING "count", "resetAt"`),
      [key, resetAt, now, now],
    );
    await this.maybePrune(now);
    // Postgres returns the bigint resetAt as a string.
    const count = Number(rows[0].count);
    const bucketResetAt = Number(rows[0].resetAt);
    return {
      allowed: count <= limit.limit,
      retryAfterSeconds: Math.max(1, Math.ceil((bucketResetAt - now) / 1000)),
    };
  }

  private hashKey(identifier: string): string {
    const secret = process.env.JWT_SECRET ?? '';
    return createHmac('sha256', `rate-limit:${secret}`).update(identifier).digest('hex');
  }

  private async maybePrune(now: number): Promise<void> {
    this.hitsSincePrune += 1;
    if (this.hitsSincePrune < 500) return;
    this.hitsSincePrune = 0;
    try {
      await this.dataSource.query(sql(`DELETE FROM "rate_limit_bucket" WHERE "resetAt" <= ?`), [now]);
    } catch (error) {
      this.logger.warn(`Rate-limit pruning failed: ${error instanceof Error ? error.name : 'unknown'}`);
    }
  }
}
