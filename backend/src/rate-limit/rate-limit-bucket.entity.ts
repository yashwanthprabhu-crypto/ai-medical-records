import { Column, Entity, PrimaryColumn } from 'typeorm';
import { epochMsColumn } from '../database/database-kind.js';

/**
 * Fixed-window rate-limit counter. Keys are HMACs of the policy, scope and
 * client identifier (IP and/or normalized email), so raw IPs and emails are
 * never stored here.
 */
@Entity({ name: 'rate_limit_bucket' })
export class RateLimitBucket {
  @PrimaryColumn()
  key: string;

  @Column({ type: 'integer' })
  count: number;

  /** Epoch milliseconds when the window resets. */
  @Column(epochMsColumn())
  resetAt: number;
}
