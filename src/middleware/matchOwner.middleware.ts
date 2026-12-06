import { NextFunction, Request, Response } from 'express';
import { Match } from '../models/match.model';

/** Allows administrators and the match creator to change or score a match. */
export const requireMatchOwner = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const matchId = req.params.matchId || req.params.id;
    const match = await Match.findById(matchId).select('createdBy');

    if (!match) {
      return res.status(404).json({ message: 'Match not found' });
    }

    const role = req.user?.userRole?.toLowerCase();
    const isAdmin = role === 'admin' || role === 'superadmin';
    const isCreator = Boolean(
      req.user?._id && match.createdBy && match.createdBy.toString() === req.user._id.toString()
    );

    if (!isAdmin && !isCreator) {
      return res.status(403).json({ message: 'Only the match creator or an admin can modify or score this match' });
    }

    return next();
  } catch (error) {
    return next(error);
  }
};
