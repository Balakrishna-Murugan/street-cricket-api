import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Team } from '../models/team.model';
import { Player } from '../models/player.model';
import { Match } from '../models/match.model';
import { replaceTeamRoster, RosterValidationError, withOptionalTransaction } from '../services/teamRosterService';

export const teamController = {
  // Create a new team
  create: async (req: Request, res: Response) => {
    try {
      const teamData: Record<string, any> = { name: String(req.body?.name || '').trim(), createdBy: req.user?._id, members: [] };
      if (!teamData.name) return res.status(400).json({ message: 'Team name is required' });
      
      if (req.body?.logo !== undefined) teamData.logo = req.body.logo;
      const memberIds = req.body?.members === undefined ? [] : (Array.isArray(req.body.members)
        ? req.body.members.map((member: any) => typeof member === 'string' ? member : member?._id).filter(Boolean)
        : null);
      if (!memberIds) return res.status(400).json({ message: 'Team members must be an array of player IDs' });
      if (memberIds.length > 15) return res.status(400).json({ message: 'A team can have at most 15 players' });
      if (req.body?.captain) {
        if (!mongoose.Types.ObjectId.isValid(req.body.captain)) return res.status(400).json({ message: 'Invalid captain ID format' });
        if (!memberIds.includes(req.body.captain)) return res.status(400).json({ message: 'Team captain must be selected from the team roster' });
        teamData.captain = req.body.captain;
      }

      // Enforce creation limits for non-admin users: max 2 teams per user
      const creatorRole = req.user?.userRole;
      if (!(creatorRole === 'admin' || creatorRole === 'superadmin')) {
        const existingCount = await Team.countDocuments({ createdBy: req.user._id });
        if (existingCount >= 2) {
          return res.status(403).json({ message: 'Non-admin users can create up to 2 teams' });
        }
      }

      // Team names are globally unique, regardless of which account created them.
      if (teamData.name) {
        const normalizedName = teamData.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const existingTeam = await Team.findOne({ name: { $regex: `^${normalizedName}$`, $options: 'i' } });
        if (existingTeam) {
          return res.status(409).json({ message: 'A team with this name already exists' });
        }
      }

      const savedTeam = await withOptionalTransaction(async session => {
        const [created] = await Team.create([teamData], session ? { session } : undefined);
        try {
          if (memberIds.length) await replaceTeamRoster(created._id.toString(), memberIds, req.user, session);
        } catch (error) {
          if (!session) {
            await Player.updateMany({ teams: created._id }, { $pull: { teams: created._id } });
            await Team.deleteOne({ _id: created._id });
          }
          throw error;
        }
        return created;
      });
      return res.status(201).json(savedTeam);
    } catch (error: any) {
      if (error instanceof RosterValidationError) return res.status(error.status).json({ message: error.message });
      console.error('Team creation failed:', error.message);
      
      // Handle specific MongoDB errors
      if (error.code === 11000) {
        return res.status(400).json({ message: 'Team name already exists' });
      }
      
      if (error.name === 'ValidationError') {
        const validationErrors = Object.values(error.errors).map((err: any) => err.message);
        return res.status(400).json({ message: `Validation error: ${validationErrors.join(', ')}` });
      }
      
      res.status(400).json({ message: error.message || 'Error creating team' });
    }
  },

  // Get all teams
  getAll: async (req: Request, res: Response) => {
    try {
      const { userId } = req.query;
  let teams: any[] = [];
      if (req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) {
        teams = await Team.find()
          .populate('captain', 'name')
          .populate('members', 'name role');
      } else if (req.user && req.user._id) {
        // Only return teams created by this user
        teams = await Team.find({ createdBy: req.user._id })
          .populate('captain', 'name')
          .populate('members', 'name role');
      } else {
        teams = [];
      }
  res.json(teams);
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error retrieving teams' });
    }
  },

  // Get team by ID
  getById: async (req: Request, res: Response) => {
    try {
      const team = await Team.findById(req.params.id)
        .populate('captain', 'name')
        .populate('members', 'name role');
      if (!team) {
        return res.status(404).json({ message: 'Team not found' });
      }
      // Enforce ownership for non-admins
      if (req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) {
        return res.json(team);
      }

      if (req.user && (team as any).createdBy && (team as any).createdBy.toString() === req.user._id.toString()) {
        return res.json(team);
      }

      return res.status(403).json({ message: 'Access denied' });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error retrieving team' });
    }
  },

  // Get conflicts (in-progress matches referencing this team)
  conflicts: async (req: Request, res: Response) => {
    try {
      const existing = await Team.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: 'Team not found' });
      }
      // Return any matches referencing this team (all statuses)
      const matches = await Match.find({
        $or: [{ team1: existing._id }, { team2: existing._id }]
      }).populate('team1', 'name').populate('team2', 'name');

      if (!matches || matches.length === 0) {
        return res.json({ conflicts: [] });
      }

      const conflicts = matches.map((m: any) => {
        const t1 = m.team1?.name || 'Team1';
        const t2 = m.team2?.name || 'Team2';
        const dateStr = m.date ? new Date(m.date).toISOString().split('T')[0] : '';
        return { _id: m._id, label: `${t1} vs ${t2}${dateStr ? ' on ' + dateStr : ''}` };
      });

      res.json({ conflicts });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error checking team conflicts' });
    }
  },

  // Update team
  update: async (req: Request, res: Response) => {
    try {
      const existing = await Team.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: 'Team not found' });
      }

      // Only allow update by admin/superadmin or the creator
      if (!(req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) ) {
        if (!(req.user && (existing as any).createdBy && (existing as any).createdBy.toString() === req.user._id.toString())) {
          return res.status(403).json({ message: 'Access denied' });
        }
      }
      const updateData: Record<string, any> = {};
      if (typeof req.body.name === 'string') updateData.name = req.body.name.trim();
      if (updateData.name) {
        const normalizedName = updateData.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const duplicate = await Team.findOne({ _id: { $ne: existing._id }, name: { $regex: `^${normalizedName}$`, $options: 'i' } });
        if (duplicate) return res.status(409).json({ message: 'A team with this name already exists' });
      }
      if (req.body.logo !== undefined) updateData.logo = req.body.logo;
      if (req.body.captain !== undefined) updateData.captain = req.body.captain || null;
      if (updateData.name !== undefined && !updateData.name) return res.status(400).json({ message: 'Team name is required' });
      const memberIds = req.body.members === undefined ? null : (Array.isArray(req.body.members)
        ? req.body.members.map((member: any) => typeof member === 'string' ? member : member?._id).filter(Boolean)
        : undefined);
      if (memberIds === undefined) return res.status(400).json({ message: 'Team members must be an array of player IDs' });
      if (updateData.captain && !mongoose.Types.ObjectId.isValid(updateData.captain)) return res.status(400).json({ message: 'Invalid captain ID format' });
      const effectiveRoster = memberIds || existing.members.map(id => id.toString());
      if (updateData.captain && !effectiveRoster.map((id: string) => id.toString()).includes(updateData.captain.toString())) {
        return res.status(400).json({ message: 'Team captain must be selected from the team roster' });
      }
      if (updateData.captain && !await Player.exists({ _id: updateData.captain, isAccountOnly: { $ne: true } })) {
        return res.status(400).json({ message: 'Captain player not found' });
      }
      const team = await withOptionalTransaction(async session => {
        if (memberIds) await replaceTeamRoster(req.params.id, memberIds, req.user, session);
        const options = session ? { new: true, runValidators: true, session } : { new: true, runValidators: true };
        return Team.findByIdAndUpdate(req.params.id, { $set: updateData }, options).populate('captain members');
      });
      if (!team) return res.status(404).json({ message: 'Team not found' });
      return res.json(team);
    } catch (error: any) {
      const status = error instanceof RosterValidationError ? error.status : 400;
      return res.status(status).json({ message: error.message || 'Error updating team' });
    }
  },

  // Delete team
  delete: async (req: Request, res: Response) => {
    try {
      const existing = await Team.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: 'Team not found' });
      }

      if (!(req.user && (req.user.userRole === 'admin' || req.user.userRole === 'superadmin')) ) {
        if (!(req.user && (existing as any).createdBy && (existing as any).createdBy.toString() === req.user._id.toString())) {
          return res.status(403).json({ message: 'Access denied' });
        }
      }

      // Prevent deletion if this team is part of an in-progress match
      // Prevent deletion if this team is referenced by any match
      const linkedMatches = await Match.find({
        $or: [{ team1: existing._id }, { team2: existing._id }]
      }).populate('team1', 'name').populate('team2', 'name');

      if (linkedMatches && linkedMatches.length > 0) {
        const conflicts = linkedMatches.map((m: any) => {
          const t1 = m.team1?.name || 'Team1';
          const t2 = m.team2?.name || 'Team2';
          const dateStr = m.date ? new Date(m.date).toISOString().split('T')[0] : '';
          return { _id: m._id, label: `${t1} vs ${t2}${dateStr ? ' on ' + dateStr : ''}` };
        });

        return res.status(403).json({
          message: 'Team cannot be deleted while it is linked to one or more matches',
          conflicts
        });
      }

      await Player.updateMany({ teams: existing._id }, { $pull: { teams: existing._id } });
      await Team.findByIdAndDelete(req.params.id);
      res.json({ message: 'Team deleted successfully' });
    } catch (error: any) {
      res.status(500).json({ message: error.message || 'Error deleting team' });
    }
  }
};
