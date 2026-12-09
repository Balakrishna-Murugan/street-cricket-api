import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { Player } from '../models/player.model';
import { clearRefreshCookie, createAuthSession, readRefreshToken, revokeAuthSession, rotateAuthSession, setRefreshCookie } from '../services/authTokenService';

const publicUser = (user: any) => ({
  _id: user._id, name: user.name, username: user.username, email: user.email,
  role: user.role, userRole: user.userRole, isGuest: user.isGuest,
  isAccountOnly: user.isAccountOnly, age: user.age, battingStyle: user.battingStyle,
  bowlingStyle: user.bowlingStyle, teams: user.teams, guestLimitations: user.guestLimitations
});

const respondWithSession = async (res: Response, user: any, status = 200) => {
  const session = await createAuthSession(user);
  setRefreshCookie(res, session.refreshToken, session.expiresAt);
  return res.status(status).json({ message: status === 201 ? 'Registration successful' : 'Login successful', user: publicUser(user), accessToken: session.accessToken });
};

export const authController = {
  login: async (req: Request, res: Response) => {
    try {
      const username = String(req.body?.username || '').trim().toLowerCase();
      const password = req.body?.password;
      if (!username || typeof password !== 'string' || !password) return res.status(400).json({ message: 'Username and password are required' });
      const user = await Player.findOne({ $or: [{ username }, { email: username }] }).select('+password');
      if (!user?.password || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ message: 'Invalid credentials' });
      return await respondWithSession(res, user);
    } catch (error: any) {
      console.error('Login failed:', error.message);
      return res.status(500).json({ message: 'Login failed' });
    }
  },

  register: async (req: Request, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const username = String(req.body?.username || '').trim().toLowerCase();
      const password = req.body?.password;
      if (!name || !email || !username || typeof password !== 'string') return res.status(400).json({ message: 'Name, email, username, and password are required' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ code: 'INVALID_EMAIL', message: 'Enter a valid email address' });
      if (!/^[a-z0-9._-]{3,24}$/.test(username)) return res.status(400).json({ code: 'INVALID_USERNAME', message: 'Username must be 3–24 letters, numbers, periods, dashes, or underscores' });
      if (password.length < 8) return res.status(400).json({ code: 'WEAK_PASSWORD', message: 'Password must be at least 8 characters long' });
      if (await Player.exists({ email })) return res.status(409).json({ code: 'EMAIL_EXISTS', message: 'An account with this email already exists' });
      if (await Player.exists({ username })) return res.status(409).json({ code: 'USERNAME_EXISTS', message: 'This username is already taken' });
      const user = await Player.create({
        name, email, username, password: await bcrypt.hash(password, 10),
        age: Number.isInteger(Number(req.body?.age)) ? Number(req.body.age) : 25,
        role: 'batsman', userRole: 'player', isGuest: false, isAccountOnly: true, teams: []
      });
      return await respondWithSession(res, user, 201);
    } catch (error: any) {
      if (error?.code === 11000) {
        const duplicateField = Object.keys(error.keyPattern || {})[0] || '';
        if (duplicateField === 'email') return res.status(409).json({ code: 'EMAIL_EXISTS', message: 'An account with this email already exists' });
        if (duplicateField === 'username') return res.status(409).json({ code: 'USERNAME_EXISTS', message: 'This username is already taken' });
      }
      console.error('Registration failed:', error.message);
      return res.status(500).json({ message: 'Registration failed' });
    }
  },

  guestLogin: async (req: Request, res: Response) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return res.status(400).json({ message: 'Name is required for guest login' });
      const user = await Player.create({
        name, username: `guest_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`,
        age: 25, role: 'batsman', isGuest: true, isAccountOnly: true, userRole: 'guest', teams: [],
        guestLimitations: { maxMatches: 1, basicScoringOnly: true, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }
      });
      return await respondWithSession(res, user, 201);
    } catch (error: any) {
      console.error('Guest login failed:', error.message);
      return res.status(500).json({ message: 'Guest login failed' });
    }
  },

  checkUserByEmail: async (req: Request, res: Response) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!email) return res.status(400).json({ message: 'Email is required' });
      return res.json({ exists: Boolean(await Player.exists({ email })) });
    } catch {
      return res.status(500).json({ message: 'Failed to check user' });
    }
  },

  refresh: async (req: Request, res: Response) => {
    try {
      const token = readRefreshToken(req);
      if (!token) return res.status(401).json({ message: 'Refresh session required' });
      const session = await rotateAuthSession(token);
      if (!session) {
        clearRefreshCookie(res);
        return res.status(401).json({ message: 'Refresh session expired' });
      }
      setRefreshCookie(res, session.refreshToken, session.expiresAt);
      return res.json({ user: publicUser(session.user), accessToken: session.accessToken });
    } catch (error: any) {
      console.error('Token refresh failed:', error.message);
      return res.status(500).json({ message: 'Could not refresh session' });
    }
  },

  logout: async (req: Request, res: Response) => {
    try {
      await revokeAuthSession(readRefreshToken(req));
      clearRefreshCookie(res);
      return res.json({ message: 'Logged out' });
    } catch {
      clearRefreshCookie(res);
      return res.json({ message: 'Logged out' });
    }
  }
};
