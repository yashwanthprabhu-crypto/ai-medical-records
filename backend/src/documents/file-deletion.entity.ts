import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * Outbox of stored files to remove. A row is inserted in the same transaction
 * that deletes the document, so the file is never orphaned: if the unlink
 * fails afterwards, the row stays `pending` and is retried by the sweeper.
 * Rows that point at something unsafe (symlink, non-regular file, a name that
 * is not a server-generated storage name) become `blocked` and are never
 * deleted automatically.
 */
@Entity({ name: 'file_deletion' })
export class FileDeletion {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  storedFileName: string;

  @Column({ type: 'integer' })
  organizationId: number;

  @Column({ default: 'pending' })
  status: string;

  @Column({ default: 0 })
  attempts: number;

  @Column({ type: 'varchar', nullable: true })
  lastError: string | null = null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
