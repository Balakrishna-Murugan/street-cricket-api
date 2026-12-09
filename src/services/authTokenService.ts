import { createHash, randomBytes } from 'crypto';
import type { Request, Response } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { AuthSession } from '../models/authSession.model';
import { Player } from '../models/player.model';

export const REFRESH_COOKIE_NAME = 'street_cricket_refresh';
const ACCESS_TOKEN_TTL = '15m';
const SESSION_TTL_DAYS = 30;

const getAccessSecret = (): string => {
  const secret = process.env.JWT_ACCESS_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must be configured with at least 32 characters');
  }
  return secret;
};

export const signAccessToken = (userId: string): string => jwt.sign(
  {},
  getAccessSecret(),
  {
    algorithm: 'HS256',
    subject: userId,
    issuer: 'street-cricket-api',
    audience: 'street-cricket-client',
    expiresIn: ACCESS_TOKEN_TTL
  }
);

export const verifyAccessToken = (token: string): JwtPayload => {
  const payload = jwt.verify(token, getAccessSecret(), {
    algorithms: ['HS256'],
    issuer: 'street-cricket-api',
    audience: 'street-cricket-client'
  });
  if (typeof payload === 'string' || typeof payload.sub !== 'string') {
    throw new Error('Invalid access token subject');
  }
  return payload;
};

const hashRefreshToken = (token: string): string => createHash('sha256').update(token).digest('hex');
const createRefreshToken = (): string => randomBytes(48).toString('base64url');

export const readRefreshToken = (req: Request): string | null => {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  const pair = cookieHeader.split(';').map(value => value.trim()).find(value => value.startsWith(`${REFRESH_COOKIE_NAME}=`));
  return pair ? decodeURIComponent(pair.slice(REFRESH_COOKIE_NAME.length + 1)) : null;
};

export const setRefreshCookie = (res: Response, token: string, expiresAt: Date): void => {
  const production = process.env.NODE_ENV === 'production';
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/api/auth',
    expires: expiresAt
  });
};

export const clearRefreshCookie = (res: Response): void => {
  const production = process.env.NODE_ENV === 'production';
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: production,
    sameSite: production ? 'none' : 'lax',
    path: '/api/auth'
  });
};

const getSessionExpiry = (user: any): Date => {
  const now = Date.now();
  const ordinaryExpiry = now + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000;
  if (user.isGuest && user.guestLimitations?.expiresAt) {
    return new Date(Math.min(ordinaryExpiry, new Date(user.guestLimitations.expiresAt).getTime()));
  }
  return new Date(ordinaryExpiry);
};

export const createAuthSession = async (user: any) => {
  const refreshToken = createRefreshToken();
  const expiresAt = getSessionExpiry(user);
  await AuthSession.create({
    userId: user._id,
    tokenHash: hashRefreshToken(refreshToken),
    expiresAt
  });
  return { accessToken: signAccessToken(user._id.toString()), refreshToken, expiresAt };
};

export const rotateAuthSession = async (refreshToken: string) => {
  const now = new Date();
  const currentHash = hashRefreshToken(refreshToken);
  const session = await AuthSession.findOne({ tokenHash: currentHash, expiresAt: { $gt: now } });
  if (!session) return null;

  const user = await Player.findById(session.userId);
  if (!user || (user.isGuest && user.guestLimitations?.expiresAt && user.guestLimitations.expiresAt <= now)) {
    await AuthSession.deleteOne({ _id: session._id });
    return null;
  }

  const nextRefreshToken = createRefreshToken();
  const expiresAt = getSessionExpiry(user);
  const rotated = await AuthSession.findOneAndUpdate(
    { _id: session._id, tokenHash: currentHash, expiresAt: { $gt: now } },
    { $set: { tokenHash: hashRefreshToken(nextRefreshToken), expiresAt } },
    { new: true }
  );
  if (!rotated) return null;

  return {
    user,
    accessToken: signAccessToken(user._id.toString()),
    refreshToken: nextRefreshToken,
    expiresAt
  };
};

export const revokeAuthSession = async (refreshToken: string | null): Promise<void> => {
  if (refreshToken) {
    await AuthSession.deleteOne({ tokenHash: hashRefreshToken(refreshToken) });
  }
};
