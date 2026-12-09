import mongoose, { ClientSession } from 'mongoose';
import { Player } from '../models/player.model';
import { Team } from '../models/team.model';

export const MAX_TEAM_ROSTER_SIZE = 15;

export class RosterValidationError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = 'RosterValidationError';
  }
}

const isAdmin = (actor: any): boolean => actor?.userRole === 'admin' || actor?.userRole === 'superadmin';

const isTransactionUnavailable = (error: any): boolean =>
  error?.code === 20 || error?.code === 303 ||
  /transactions? (are|is) not supported|transaction numbers are only allowed on a replica set member or mongos/i.test(String(error?.message || ''));

// Prefer a transaction on Atlas, with a standalone-Mongo fallback for local development.
export const withOptionalTransaction = async <T>(work: (session?: ClientSession) => Promise<T>): Promise<T> => {
  const session = await mongoose.startSession();
  try {
    let result: T;
    try {
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result!;
    } catch (error: any) {
      if (!isTransactionUnavailable(error)) throw error;
      return await work();
    }
  } finally {
    await session.endSession();
  }
};

export const replaceTeamRoster = async (
  teamId: string,
  memberIds: string[],
  actor: any,
  session?: ClientSession
): Promise<void> => {
  if (!mongoose.Types.ObjectId.isValid(teamId)) {
    throw new RosterValidationError('Invalid team ID');
  }
  if (!Array.isArray(memberIds) || memberIds.some(id => typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id))) {
    throw new RosterValidationError('Team members must be valid player IDs');
  }
  if (new Set(memberIds).size !== memberIds.length) {
    throw new RosterValidationError('A player can only be added to a team once');
  }
  if (memberIds.length > MAX_TEAM_ROSTER_SIZE) {
    throw new RosterValidationError(`A team can have at most ${MAX_TEAM_ROSTER_SIZE} players`, 403);
  }

  let teamQuery = Team.findById(teamId);
  if (session) teamQuery = teamQuery.session(session);
  const team = await teamQuery;
  if (!team) throw new RosterValidationError('Team not found', 404);
  if (!isAdmin(actor) && (!team.createdBy || team.createdBy.toString() !== actor?._id?.toString())) {
    throw new RosterValidationError('You can only change rosters for your own teams', 403);
  }

  const objectIds = memberIds.map(id => new mongoose.Types.ObjectId(id));
  let playersQuery = Player.find({ _id: { $in: objectIds }, isAccountOnly: { $ne: true } }).select('_id createdBy teams');
  if (session) playersQuery = playersQuery.session(session);
  const players = await playersQuery;
  if (players.length !== objectIds.length) {
    throw new RosterValidationError('One or more selected players do not exist or cannot be assigned to a team', 404);
  }
  if (!isAdmin(actor) && players.some(player => !player.createdBy || player.createdBy.toString() !== actor?._id?.toString())) {
    throw new RosterValidationError('You can only add players you own to your team', 403);
  }

  const teamObjectId = new mongoose.Types.ObjectId(teamId);
  const playersTaggedElsewhere = players.some(player =>
    (player.teams || []).some(existingTeamId => existingTeamId.toString() !== teamId)
  );
  let otherTeamQuery = Team.findOne({ _id: { $ne: teamObjectId }, members: { $in: objectIds } }).select('_id');
  if (session) otherTeamQuery = otherTeamQuery.session(session);
  const otherTeam = await otherTeamQuery;
  if (playersTaggedElsewhere || otherTeam) {
    throw new RosterValidationError('A player cannot be assigned to more than one team. Remove them from their current team first.', 409);
  }

  const options = session ? { session } : {};
  // Claim each player document with a conditional write. Even on standalone MongoDB
  // (where multi-document transactions are unavailable), two simultaneous requests
  // cannot assign the same player to different teams.
  for (const playerId of objectIds) {
    const claim = await Player.updateOne({
      _id: playerId,
      isAccountOnly: { $ne: true },
      $or: [{ teams: { $exists: false } }, { teams: { $size: 0 } }, { teams: teamObjectId }]
    }, { $set: { teams: [teamObjectId] } }, options);
    if (claim.matchedCount === 0) {
      throw new RosterValidationError('A player cannot be assigned to more than one team. Remove them from their current team first.', 409);
    }
  }
  await Team.updateOne({ _id: teamObjectId }, { $set: { members: objectIds } }, options);
  await Player.updateMany({ teams: teamObjectId, _id: { $nin: objectIds } }, { $pull: { teams: teamObjectId } }, options);
};

export const setPlayerTeam = async (
  playerId: string,
  teamId: string | null,
  actor: any,
  session?: ClientSession
): Promise<void> => {
  if (!mongoose.Types.ObjectId.isValid(playerId)) throw new RosterValidationError('Invalid player ID');
  if (teamId && !mongoose.Types.ObjectId.isValid(teamId)) throw new RosterValidationError('Invalid team ID');

  let playerQuery = Player.findById(playerId).select('_id createdBy teams isAccountOnly');
  if (session) playerQuery = playerQuery.session(session);
  const player = await playerQuery;
  if (!player || player.isAccountOnly) throw new RosterValidationError('Player not found', 404);
  if (!isAdmin(actor) && (!player.createdBy || player.createdBy.toString() !== actor?._id?.toString())) {
    throw new RosterValidationError('You can only change teams for your own players', 403);
  }

  const currentTeamIds = new Set((player.teams || []).map(id => id.toString()));
  let teamsWithPlayerQuery = Team.find({ members: player._id }).select('_id');
  if (session) teamsWithPlayerQuery = teamsWithPlayerQuery.session(session);
  const teamsWithPlayer = await teamsWithPlayerQuery;
  teamsWithPlayer.forEach(team => currentTeamIds.add(team._id.toString()));

  for (const currentTeamId of currentTeamIds) {
    if (currentTeamId === teamId) continue;
    let currentTeamQuery = Team.findById(currentTeamId);
    if (session) currentTeamQuery = currentTeamQuery.session(session);
    const currentTeam = await currentTeamQuery;
    if (!currentTeam) continue;
    const nextMembers = currentTeam.members.filter(id => id.toString() !== player._id.toString()).map(id => id.toString());
    await replaceTeamRoster(currentTeamId, nextMembers, actor, session);
  }

  if (teamId) {
    let nextTeamQuery = Team.findById(teamId);
    if (session) nextTeamQuery = nextTeamQuery.session(session);
    const nextTeam = await nextTeamQuery;
    if (!nextTeam) throw new RosterValidationError('Team not found', 404);
    const nextMembers = nextTeam.members.map(id => id.toString());
    if (!nextMembers.includes(player._id.toString())) nextMembers.push(player._id.toString());
    await replaceTeamRoster(teamId, nextMembers, actor, session);
  }
};
