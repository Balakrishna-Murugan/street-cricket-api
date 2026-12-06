// Demo seed for MongoDB Compass Playground or mongosh.
// Adds two teams and eleven linked, login-enabled players per team.
// It does not delete any collection data. It updates only the fixed demo IDs
// below, so rerunning resets these demo accounts to the credentials below.
// Use only in a development/test database.

// bcrypt hash of Dummy123 (bcrypt cost 10; required by this app's login).
const demoPasswordHash = '$2b$10$s4JGAbJar5sz5jGNAQTQT.DxSMPQJG20dm0R0t8br2OjlgIOBvCTu';

const teamA = ObjectId('670000000000000000000010');
const teamB = ObjectId('670000000000000000000011');

const teamAPlayers = [
  ['Aarav Sharma', 25, 'batsman', 'right-handed', ''],
  ['Ishaan Patel', 23, 'all-rounder', 'left-handed', 'right-arm medium'],
  ['Kabir Singh', 28, 'bowler', 'right-handed', 'right-arm fast'],
  ['Rohan Kumar', 22, 'batsman', 'left-handed', ''],
  ['Dev Mehta', 26, 'all-rounder', 'right-handed', 'leg-break'],
  ['Arjun Nair', 24, 'bowler', 'right-handed', 'right-arm off-break'],
  ['Vihaan Rao', 21, 'batsman', 'right-handed', ''],
  ['Aditya Das', 29, 'all-rounder', 'left-handed', 'left-arm orthodox'],
  ['Reyansh Shah', 27, 'bowler', 'right-handed', 'left-arm fast'],
  ['Krish Iyer', 20, 'batsman', 'right-handed', ''],
  ['Neel Joshi', 25, 'all-rounder', 'right-handed', 'right-arm medium'],
];

const teamBPlayers = [
  ['Ethan Brooks', 25, 'batsman', 'right-handed', ''],
  ['Noah Carter', 23, 'all-rounder', 'left-handed', 'right-arm medium'],
  ['Liam Foster', 28, 'bowler', 'right-handed', 'right-arm fast'],
  ['Mason Reed', 22, 'batsman', 'left-handed', ''],
  ['Oliver Hayes', 26, 'all-rounder', 'right-handed', 'leg-break'],
  ['Lucas Ward', 24, 'bowler', 'right-handed', 'right-arm off-break'],
  ['James Cooper', 21, 'batsman', 'right-handed', ''],
  ['Henry Price', 29, 'all-rounder', 'left-handed', 'left-arm orthodox'],
  ['Benjamin Ross', 27, 'bowler', 'right-handed', 'left-arm fast'],
  ['Jack Turner', 20, 'batsman', 'right-handed', ''],
  ['Daniel Perry', 25, 'all-rounder', 'right-handed', 'right-arm medium'],
];

function makePlayers(rows, firstSequence, accountStart, teamId) {
  return rows.map((row, index) => {
    const sequence = String(firstSequence + index).padStart(12, '0');
    const accountNumber = String(accountStart + index).padStart(2, '0');
    const username = `demo${accountNumber}`;
    const player = {
      _id: ObjectId(`670000000000${sequence}`),
      name: row[0],
      age: row[1],
      role: row[2],
      battingStyle: row[3],
      teams: [teamId],
      username,
      email: `${username}@example.test`,
      password: demoPasswordHash,
      userRole: 'player',
      isGuest: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    if (row[4]) player.bowlingStyle = row[4];
    // Lets each demo login see its own player record under the API's owner filter.
    player.createdBy = player._id;
    return player;
  });
}

const playersA = makePlayers(teamAPlayers, 1, 1, teamA);
const playersB = makePlayers(teamBPlayers, 101, 12, teamB);

function upsertDemoRecords(collection, documents) {
  documents.forEach((document) => {
    const { _id, ...fields } = document;
    collection.updateOne(
      { _id },
      { $set: fields },
      { upsert: true }
    );
  });
}

upsertDemoRecords(db.players, playersA.concat(playersB));

const teamDocs = [
  {
    _id: teamA,
    name: 'Demo Falcons',
    captain: playersA[0]._id,
    members: playersA.map((player) => player._id),
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: playersA[0]._id,
  },
  {
    _id: teamB,
    name: 'Demo Strikers',
    captain: playersB[0]._id,
    members: playersB.map((player) => player._id),
    createdAt: new Date(),
    updatedAt: new Date(),
    createdBy: playersB[0]._id,
  },
];

upsertDemoRecords(db.teams, teamDocs);

print(`Demo seed complete. Players present: ${db.players.countDocuments({ _id: { $in: playersA.concat(playersB).map((player) => player._id) } })}; teams present: ${db.teams.countDocuments({ _id: { $in: [teamA, teamB] } })}.`);
print('Demo logins: demo01 through demo22. Password for all: Dummy123.');
