import { DbAwareColumn } from '@server/utils/DbColumnHelper';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from './User';

// A single (user, series) seat prevents two concurrent pairings. After a
// claim, either participant deleting their account clears both seats.
@Entity('together_seat')
@Index('IDX_together_pair', ['pair'])
@Index('UQ_together_invite', ['invite'], { unique: true })
export class TogetherSeat {
  @PrimaryColumn({ type: 'integer' })
  public userId: number;

  @PrimaryColumn({ type: 'integer' })
  public series: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  public user: User;

  @Column({ type: 'integer', nullable: true })
  public otherId: number | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'otherId' })
  public other: User | null;

  @Column({ type: 'varchar', length: 32 })
  public pair: string;

  @Column({ type: 'varchar', length: 32 })
  public revision: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  public invite: string | null;

  @DbAwareColumn({ type: 'datetime', nullable: true })
  public expires: Date | null;

  @Column({ type: 'integer', default: 1 })
  public season: number;

  @Column({ type: 'integer', default: 0 })
  public episode: number;
}
