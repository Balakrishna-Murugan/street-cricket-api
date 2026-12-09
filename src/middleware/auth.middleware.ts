import { Request, Response, NextFunction } from 'express';
import { Player } from '../models/player.model';
import { verifyAccessToken } from '../services/authTokenService';

// Extend Request interface to include user
declare global {
  namespace Express {
    interface Request {
      user?: any;
    }
  }
}

export const authMiddleware = {
  // Middleware to check if user is authenticated
  requireAuth: async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authorization = req.headers.authorization;
      const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
      if (!match) return res.status(401).json({ message: 'Authentication required' });
      const payload = verifyAccessToken(match[1]);
      const user = await Player.findById(payload.sub);
      if (!user) return res.status(401).json({ message: 'Authentication required' });
      if (user.isGuest && user.guestLimitations?.expiresAt && user.guestLimitations.expiresAt <= new Date()) {
        return res.status(401).json({ message: 'Guest session expired' });
      }

      req.user = user;
      next();
    } catch (error) {
      res.status(401).json({ message: 'Invalid or expired authentication token' });
    }
  },

  // Middleware to check if user is admin or superadmin
  requireAdmin: (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (req.user.userRole !== 'admin' && req.user.userRole !== 'superadmin') {
      return res.status(403).json({ message: 'Admin access required' });
    }

    next();
  },

  // Middleware to check if user is superadmin
  requireSuperAdmin: (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required' });
    }

    if (req.user.userRole !== 'superadmin') {
      return res.status(403).json({ message: 'Super admin access required' });
    }

    next();
  }
};
