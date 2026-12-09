import { Request, Response } from 'express';
import { Player } from '../models/player.model';
import { Match } from '../models/match.model';
import { Team } from '../models/team.model';
import { MAX_TEAM_ROSTER_SIZE, setPlayerTeam, RosterValidationError, withOptionalTransaction } from '../services/teamRosterService';

export const playerController = {
  // Create a new player
  create: async (req: Request, res: Response) => {
    try {
      const body = req.body || {};

      // Allow an account to create a full 15-player roster.
      const creatorRole = req.user?.userRole;
      const isAdmin = creatorRole === 'admin' || creatorRole === 'superadmin';
      if (!isAdmin) {
        // Total players created by this user
        const existingCount = await Player.countDocuments({ createdBy: req.user._id });
        const PLAYER_LIMIT = MAX_TEAM_ROSTER_SIZE;
        if (existingCount >= PLAYER_LIMIT) {
          return res.status(403).json({ message: `Non-admin users can create up to ${PLAYER_LIMIT} players`, limit: PLAYER_LIMIT, currentCount: existingCount });
        }

      }

      // Prevent duplicate player names across accounts.
      if (body.name) {
        const normalizedName = String(body.name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const existingPlayer = await Player.findOne({ name: { $regex: `^${normalizedName}$`, $options: 'i' }, isAccountOnly: { $ne: true } });
        if (existingPlayer) {
          return res.status(409).json({ message: 'A player with this name already exists' });
        }
      }

      const teamId = Array.isArray(body.teams) && body.teams.length ? (typeof body.teams[0] === 'string' ? body.teams[0] : body.teams[0]?._id) : null;
      if (Array.isArray(body.teams) && body.teams.length > 1) return res.status(400).json({ message: 'A player can only belong to one team' });
      const player = await withOptionalTransaction(async session => {
        const created = await Player.create([{
          name: body.name, age: body.age, role: body.role,
          battingStyle: body.battingStyle, bowlingStyle: body.bowlingStyle,
          teams: [], createdBy: req.user._id, isAccountOnly: false, isGuest: false, userRole: 'player'
        }], session ? { session } : undefined);
        if (teamId) await setPlayerTeam(created[0]._id.toString(), teamId, req.user, session);
        return created[0];
      });
      return res.status(201).json(player);
    } catch (error: any) {
      const status = error instanceof RosterValidationError ? error.status : 400;
      return res.status(status).json({ message: error.message || 'Error creating player' });
    }
  },

  // Get all players
  getAll: async (req: Request, res: Response) => {
    try {
      const { userId } = req.query;
  let players: any[] = [];
      if (req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) {
        players = await Player.find(req.user.userRole === 'superadmin' ? {} : { isAccountOnly: { $ne: true } }).populate('teams', 'name');
      } else if (req.user && req.user._id) {
        // Only return players created by this user
        players = await Player.find({ createdBy: req.user._id, isAccountOnly: { $ne: true } }).populate('teams', 'name');
      } else {
        players = [];
      }
  res.json(players);
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error getting players' });
    }
  },

  // Get player by ID
  getById: async (req: Request, res: Response) => {
    try {
      const player = await Player.findById(req.params.id).populate('teams', 'name');
      if (!player) {
        return res.status(404).json({ message: 'Player not found' });
      }
      // Enforce ownership for non-admins
      if (req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) {
        return res.json(player);
      }

      if (req.user && (player as any).createdBy && (player as any).createdBy.toString() === req.user._id.toString()) {
        return res.json(player);
      }

      return res.status(403).json({ message: 'Access denied' });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error getting player' });
    }
  },

  // Get conflicts (matches referencing any of the player's teams)
  conflicts: async (req: Request, res: Response) => {
    try {
      const player = await Player.findById(req.params.id);
      if (!player) {
        return res.status(404).json({ message: 'Player not found' });
      }

      const playerTeams = (player as any).teams || [];
      if (playerTeams.length === 0) {
        return res.json({ conflicts: [] });
      }

      const conflictMatches = await Match.find({
        $or: [{ team1: { $in: playerTeams } }, { team2: { $in: playerTeams } }]
      }).populate('team1', 'name').populate('team2', 'name');

      const conflicts = conflictMatches.map((m: any) => {
        const t1 = m.team1?.name || 'Team1';
        const t2 = m.team2?.name || 'Team2';
        const dateStr = m.date ? new Date(m.date).toISOString().split('T')[0] : '';
        return { _id: m._id, label: `${t1} vs ${t2}${dateStr ? ' on ' + dateStr : ''}` };
      });

      res.json({ conflicts });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error checking player conflicts' });
    }
  },

  // Update player
  update: async (req: Request, res: Response) => {
    try {
      // Only allow update by admin/superadmin or the creator
      const existing = await Player.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: 'Player not found' });
      }

      if (!(req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) ) {
        if (!(req.user && (existing as any).createdBy && (existing as any).createdBy.toString() === req.user._id.toString())) {
          return res.status(403).json({ message: 'Access denied' });
        }
      }

      const { name, age, role, battingStyle, bowlingStyle } = req.body || {};
      const update: Record<string, any> = {};
      if (name !== undefined) update.name = name;
      if (age !== undefined) update.age = age;
      if (role !== undefined) update.role = role;
      if (battingStyle !== undefined) update.battingStyle = battingStyle;
      if (bowlingStyle !== undefined) update.bowlingStyle = bowlingStyle;
      if (update.name !== undefined) {
        const normalizedName = String(update.name).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicate = await Player.findOne({ _id: { $ne: existing._id }, name: { $regex: `^${normalizedName}$`, $options: 'i' }, isAccountOnly: { $ne: true } });
        if (duplicate) return res.status(409).json({ message: 'A player with this name already exists' });
      }
      const teamIds = req.body?.teams;
      if (teamIds !== undefined && (!Array.isArray(teamIds) || teamIds.length > 1)) {
        return res.status(400).json({ message: 'A player can only belong to one team' });
      }
      const player = await withOptionalTransaction(async session => {
        if (teamIds !== undefined) {
          const teamId = teamIds.length ? (typeof teamIds[0] === 'string' ? teamIds[0] : teamIds[0]?._id) : null;
          await setPlayerTeam(req.params.id, teamId, req.user, session);
        }
        const options = session ? { new: true, runValidators: true, session } : { new: true, runValidators: true };
        return Player.findByIdAndUpdate(req.params.id, { $set: update }, options).populate('teams', 'name');
      });
      return res.json(player);
    } catch (error: any) {
      const status = error instanceof RosterValidationError ? error.status : 400;
      res.status(status).json({ message: error.message || 'Error updating player' });
    }
  },

  // Delete player
  delete: async (req: Request, res: Response) => {
    try {
      const existing = await Player.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: 'Player not found' });
      }

      if (!(req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) ) {
        if (!(req.user && (existing as any).createdBy && (existing as any).createdBy.toString() === req.user._id.toString())) {
          return res.status(403).json({ message: 'Access denied' });
        }
      }

      // Prevent deletion if player belongs to any team that is involved in matches
      const playerTeams = (existing as any).teams || [];
      if (playerTeams.length > 0) {
        // Find any matches that reference any of these teams
        const conflictMatches = await Match.find({
          $or: [{ team1: { $in: playerTeams } }, { team2: { $in: playerTeams } }]
        }).populate('team1', 'name').populate('team2', 'name');

        if (conflictMatches && conflictMatches.length > 0) {
          const conflicts = conflictMatches.map((m: any) => {
            const t1 = m.team1?.name || 'Team1';
            const t2 = m.team2?.name || 'Team2';
            const dateStr = m.date ? new Date(m.date).toISOString().split('T')[0] : '';
            return { _id: m._id, label: `${t1} vs ${t2}${dateStr ? ' on ' + dateStr : ''}` };
          });

          return res.status(403).json({
            message: 'Player cannot be deleted because they belong to a team involved in one or more matches',
            conflicts
          });
        }
      }

      await Team.updateMany({ members: existing._id }, { $pull: { members: existing._id } });
      await Player.findByIdAndDelete(req.params.id);
      res.json({ message: 'Player deleted successfully' });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error deleting player' });
    }
  },

  // Promote player to admin (SuperAdmin only)
  promoteToAdmin: async (req: Request, res: Response) => {
    try {
      const { playerId } = req.params;

      const player = await Player.findById(playerId);
      if (!player) {
        return res.status(404).json({ message: 'Player not found' });
      }

      if (!player.isAccountOnly) return res.status(400).json({ message: 'Only account users can be promoted to admin' });

      // Check if already admin or superadmin
      if (player.userRole === 'admin' || player.userRole === 'superadmin') {
        return res.status(400).json({ message: 'Player is already an admin or superadmin' });
      }

      // Update user role to admin
      player.userRole = 'admin';
      await player.save();

      res.json({
        message: 'Player promoted to admin successfully',
        player: {
          _id: player._id,
          name: player.name,
          username: player.username,
          email: player.email,
          userRole: player.userRole
        }
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error promoting player to admin' });
    }
  },

  // Demote admin to player (SuperAdmin only)
  demoteFromAdmin: async (req: Request, res: Response) => {
    try {
      const { playerId } = req.params;

      const player = await Player.findById(playerId);
      if (!player) {
        return res.status(404).json({ message: 'Player not found' });
      }

      if (!player.isAccountOnly) return res.status(400).json({ message: 'Only account users can be demoted from admin' });

      // Check if user is admin
      if (player.userRole !== 'admin') {
        return res.status(400).json({ message: 'Player is not an admin' });
      }

      // Update user role to player
      player.userRole = 'player';
      await player.save();

      res.json({
        message: 'Admin demoted to player successfully',
        player: {
          _id: player._id,
          name: player.name,
          username: player.username,
          email: player.email,
          userRole: player.userRole
        }
      });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error demoting admin' });
    }
  },

};
