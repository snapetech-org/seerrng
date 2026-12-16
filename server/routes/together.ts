import { MediaType } from '@server/constants/media';
import dataSource, { getRepository } from '@server/datasource';
import { TogetherSeat } from '@server/entity/TogetherSeat';
import type { User } from '@server/entity/User';
import {
  getContentRestriction,
  isRestrictedItem,
} from '@server/lib/contentRestriction';
import { isUserMediaCategoryEnabled } from '@server/lib/userMediaCategories';
import {
  getUserVideoMaturityPolicy,
  isVideoAllowedByMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import { getAggregatedTvMetadata } from '@server/lib/videoMetadataCatalog';
import { parsePositiveRouteId } from '@server/utils/routeId';
import { Router } from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { IsNull, LessThanOrEqual, MoreThan, QueryFailedError } from 'typeorm';
import { z } from 'zod';

const revision = z.string().regex(/^[0-9a-f]{32}$/);
const change = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invite') }).strict(),
  z
    .object({
      action: z.literal('join'),
      code: z.string().regex(/^[\w-]{32}$/),
    })
    .strict(),
  z
    .object({
      action: z.literal('checkpoint'),
      revision,
      season: z.number().int().min(0).max(9999),
      episode: z.number().int().min(0).max(99999),
    })
    .strict(),
  z.object({ action: z.literal('leave'), revision }).strict(),
]);
const id = () => randomBytes(16).toString('hex');
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const router = Router();
const visible = async (user: User, series: number) => {
  if (!isUserMediaCategoryEnabled(user, 'tv')) return false;
  const { details } = await getAggregatedTvMetadata(series);
  const gate = getContentRestriction(user);
  return (
    details.id === series &&
    (!gate ||
      !isRestrictedItem(gate, {
        ...details,
        contentRatings: details.content_ratings,
        keywords: details.keywords?.results,
      })) &&
    isVideoAllowedByMaturityPolicy(
      details,
      MediaType.TV,
      await getUserVideoMaturityPolicy(user.id)
    )
  );
};
const present = (s: TogetherSeat) => ({
  status: s.otherId ? 'paired' : 'pending',
  revision: s.revision,
  season: s.season,
  episode: s.episode,
});
const empty = { status: 'none' };
class Conflict extends Error {}

router.get('/:series', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const series = parsePositiveRouteId(req.params.series);
  if (!series || !req.user) return res.sendStatus(404);
  const seat = await getRepository(TogetherSeat).findOneBy({
    userId: req.user.id,
    series,
  });
  if (!seat || (seat.expires && seat.expires.getTime() <= Date.now()))
    return res.json(empty);
  if (!(await visible(req.user, series))) return res.sendStatus(404);
  return res.json(present(seat));
});

router.post('/:series', async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const series = parsePositiveRouteId(req.params.series);
  const parsed = change.safeParse(req.body);
  if (!series || !req.user || !parsed.success) return res.sendStatus(400);
  const op = parsed.data;
  const userId = req.user.id;
  if (op.action !== 'leave' && !(await visible(req.user, series)))
    return res.sendStatus(404);
  try {
    const response = await dataSource.transaction(async (manager) => {
      const seats = manager.getRepository(TogetherSeat);
      const now = new Date();
      if (op.action === 'join' || op.action === 'invite') {
        await seats.delete({ userId, expires: LessThanOrEqual(now) });
      }
      const mine = await seats.findOneBy({ userId, series });
      if (op.action === 'invite') {
        if (mine || (await seats.countBy({ userId, otherId: IsNull() })) >= 12)
          throw new Conflict();
        const code = randomBytes(24).toString('base64url');
        const seat = seats.create({
          userId,
          series,
          pair: id(),
          revision: id(),
          invite: digest(code),
          expires: new Date(now.getTime() + 86400000),
          season: 1,
          episode: 0,
        });
        await seats.insert(seat);
        return { ...present(seat), code };
      }
      if (op.action === 'join') {
        if (mine) throw new Conflict();
        const pending = await seats.findOneBy({
          series,
          invite: digest(op.code),
          expires: MoreThan(now),
        });
        if (!pending || pending.userId === userId) throw new Conflict();
        const updated = {
          otherId: userId,
          invite: null,
          expires: null,
          revision: id(),
        };
        const claim = await seats.update(
          {
            series,
            userId: pending.userId,
            revision: pending.revision,
            invite: digest(op.code),
            expires: MoreThan(new Date()),
            otherId: IsNull(),
          },
          updated
        );
        if (claim.affected !== 1) throw new Conflict();
        const seat = seats.create({
          ...updated,
          userId,
          series,
          pair: pending.pair,
          otherId: pending.userId,
          season: 1,
          episode: 0,
        });
        await seats.insert(seat);
        return present(seat);
      }
      if (!mine || mine.revision !== op.revision) throw new Conflict();
      const where = { series, pair: mine.pair, revision: op.revision };
      if (op.action === 'leave') {
        const result = await seats.delete(where);
        if (result.affected !== (mine.otherId ? 2 : 1)) throw new Conflict();
        return empty;
      }
      if (!mine.otherId) throw new Conflict();
      const update = { revision: id(), season: op.season, episode: op.episode };
      if ((await seats.update(where, update)).affected !== 2)
        throw new Conflict();
      return { ...present(mine), ...update };
    });
    return res.json(response);
  } catch (err) {
    if (
      err instanceof Conflict ||
      (err instanceof QueryFailedError &&
        [
          '23505',
          'SQLITE_CONSTRAINT_PRIMARYKEY',
          'SQLITE_CONSTRAINT_UNIQUE',
        ].includes(err.driverError.code))
    )
      return res
        .status(409)
        .json({
          message:
            'Invitation unavailable or checkpoint changed. Refresh and try again.',
        });
    throw err;
  }
});
export default router;
