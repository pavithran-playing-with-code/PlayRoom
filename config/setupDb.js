// ─────────────────────────────────────────────────────────────────────────────
//  config/setupDb.js — one-shot database bootstrapper
//  Run:  node config/setupDb.js
//
//  Creates the `playroom` database (if missing) and every table the app needs,
//  then seeds the game_types catalog. Safe to re-run — every statement uses
//  IF NOT EXISTS / idempotent upserts, so running it again never destroys data.
//
//  This file is the single source of truth for the schema. When a new feature
//  needs a table or column, add it here AND ship a small ALTER so existing
//  installs migrate forward (see the `migrate()` section at the bottom).
// ─────────────────────────────────────────────────────────────────────────────

require("dotenv").config();
const mysql = require("mysql2/promise");
const { sslOptions } = require("./dbSsl");

const DB_NAME = process.env.DB_NAME || "playroom";

// Connect WITHOUT a database selected first, so we can CREATE DATABASE.
// The same TLS settings as the app's pool, so this can bootstrap a hosted
// database (Aiven, PlanetScale, …) and not just a local MySQL.
const baseConfig = {
  host: process.env.DB_HOST || "localhost",
  port: parseInt(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD || "",
  ssl: sslOptions(),
  charset: "utf8mb4",
  multipleStatements: true,
  connectTimeout: 20_000,
};

// ── Table definitions ─────────────────────────────────────────────────────────
// Order matters: parents before children (foreign keys).
const TABLES = {
  users: `
    CREATE TABLE IF NOT EXISTS users (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
      username     VARCHAR(32)  NOT NULL,
      email        VARCHAR(120) NOT NULL,
      password     VARCHAR(255) NOT NULL,
      avatar       VARCHAR(16)  NOT NULL DEFAULT '🎮',
      total_score  INT          NOT NULL DEFAULT 0,
      games_played INT          NOT NULL DEFAULT 0,
      games_won    INT          NOT NULL DEFAULT 0,
      is_active    TINYINT(1)   NOT NULL DEFAULT 1,
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      last_seen_at TIMESTAMP    NULL DEFAULT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_users_username (username),
      UNIQUE KEY uq_users_email (email)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  game_types: `
    CREATE TABLE IF NOT EXISTS game_types (
      id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
      slug        VARCHAR(40)  NOT NULL,
      name        VARCHAR(80)  NOT NULL,
      description VARCHAR(255) NULL,
      min_players TINYINT      NOT NULL DEFAULT 1,
      max_players TINYINT      NOT NULL DEFAULT 2,
      icon        VARCHAR(16)  NOT NULL DEFAULT '🎮',
      is_active   TINYINT(1)   NOT NULL DEFAULT 1,
      -- Where the game appears in the lobby and on the home page, lowest
      -- first. Change it with an UPDATE; no code change or deploy needed.
      sort_order  INT          NOT NULL DEFAULT 0,
      PRIMARY KEY (id),
      UNIQUE KEY uq_game_types_slug (slug)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  rooms: `
    CREATE TABLE IF NOT EXISTS rooms (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
      room_code    VARCHAR(8)   NOT NULL,
      game_type_id INT UNSIGNED NOT NULL,
      host_id      INT UNSIGNED NOT NULL,
      max_players  TINYINT      NOT NULL DEFAULT 2,
      is_private   TINYINT(1)   NOT NULL DEFAULT 0,
      seed         INT          NOT NULL DEFAULT 0,
      -- Match length in seconds. Every game is time-boxed: min 120s, max 300s.
      -- When the clock hits 0, the player with the most points wins (a player
      -- who finishes early banks a big completion bonus, so finishing first
      -- naturally yields the top score).
      duration_seconds INT      NOT NULL DEFAULT 120,
      -- 'free': every player for themselves, ranked by their own score.
      -- 'teams': players pick a side and the sides are ranked by total.
      -- 'coop': everyone on one side against the game (the together games, the shared boards).
      mode         ENUM('free','teams','coop') NOT NULL DEFAULT 'free',
      status       ENUM('waiting','in_progress','finished','abandoned')
                                NOT NULL DEFAULT 'waiting',
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      -- Touched on join/start/chat/score. The stale-room sweep uses this rather
      -- than created_at, so a busy lobby isn't culled just for being old.
      last_activity_at DATETIME NULL DEFAULT NULL,
      started_at   TIMESTAMP    NULL,
      finished_at  TIMESTAMP    NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_rooms_code (room_code),
      KEY idx_rooms_status (status),
      KEY idx_rooms_host (host_id),
      CONSTRAINT fk_rooms_game FOREIGN KEY (game_type_id) REFERENCES game_types(id),
      CONSTRAINT fk_rooms_host FOREIGN KEY (host_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  room_players: `
    CREATE TABLE IF NOT EXISTS room_players (
      id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
      room_id       INT UNSIGNED NOT NULL,
      user_id       INT UNSIGNED NOT NULL,
      is_host       TINYINT(1)   NOT NULL DEFAULT 0,
      is_spectator  TINYINT(1)   NOT NULL DEFAULT 0,
      -- Which side they're on in a teams room, 1-4. NULL in a free-for-all.
      team          TINYINT      NULL DEFAULT NULL,
      score         INT          NOT NULL DEFAULT 0,
      pairs_matched INT          NOT NULL DEFAULT 0,
      moves         INT          NOT NULL DEFAULT 0,
      game_state    TEXT         NULL,
      joined_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_room_player (room_id, user_id),
      KEY idx_rp_room (room_id),
      CONSTRAINT fk_rp_room FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_rp_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  game_sessions: `
    CREATE TABLE IF NOT EXISTS game_sessions (
      id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
      room_id       INT UNSIGNED NOT NULL,
      user_id       INT UNSIGNED NOT NULL,
      game_type     VARCHAR(40)  NOT NULL,
      score         INT          NOT NULL DEFAULT 0,
      pairs_matched INT          NOT NULL DEFAULT 0,
      moves         INT          NOT NULL DEFAULT 0,
      result        ENUM('win','loss','draw','incomplete') NOT NULL DEFAULT 'loss',
      created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_session_room_user (room_id, user_id),
      KEY idx_gs_user (user_id),
      CONSTRAINT fk_gs_room FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_gs_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  leaderboard: `
    CREATE TABLE IF NOT EXISTS leaderboard (
      user_id      INT UNSIGNED NOT NULL,
      username     VARCHAR(32)  NOT NULL,
      avatar       VARCHAR(16)  NOT NULL DEFAULT '🎮',
      total_score  INT          NOT NULL DEFAULT 0,
      games_played INT          NOT NULL DEFAULT 0,
      games_won    INT          NOT NULL DEFAULT 0,
      win_rate     DECIMAL(5,2) NOT NULL DEFAULT 0.00,
      PRIMARY KEY (user_id),
      KEY idx_lb_score (total_score DESC),
      CONSTRAINT fk_lb_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  chat_messages: `
    CREATE TABLE IF NOT EXISTS chat_messages (
      id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
      room_id INT UNSIGNED NOT NULL,
      user_id INT UNSIGNED NOT NULL,
      message VARCHAR(300) NOT NULL,
      sent_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_cm_room (room_id, sent_at),
      CONSTRAINT fk_cm_room FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_cm_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  friendships: `
    CREATE TABLE IF NOT EXISTS friendships (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_a       INT UNSIGNED NOT NULL,
      user_b       INT UNSIGNED NOT NULL,
      requested_by INT UNSIGNED NOT NULL,
      status       ENUM('pending','accepted','blocked','declined')
                                NOT NULL DEFAULT 'pending',
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_friendship_pair (user_a, user_b),
      KEY idx_fr_b (user_b),
      CONSTRAINT chk_friend_order CHECK (user_a < user_b),
      CONSTRAINT fk_fr_a FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_fr_b FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  room_invites: `
    CREATE TABLE IF NOT EXISTS room_invites (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
      room_id      INT UNSIGNED NOT NULL,
      from_user    INT UNSIGNED NOT NULL,
      to_user      INT UNSIGNED NOT NULL,
      status       ENUM('pending','accepted','declined')
                                NOT NULL DEFAULT 'pending',
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      responded_at TIMESTAMP    NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_invite_room_to (room_id, to_user),
      KEY idx_inv_to (to_user, status),
      CONSTRAINT fk_inv_room FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
      CONSTRAINT fk_inv_from FOREIGN KEY (from_user) REFERENCES users(id) ON DELETE CASCADE,
      CONSTRAINT fk_inv_to   FOREIGN KEY (to_user)   REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  // One-time codes emailed to prove it's you: to change your password without
  // the old one, or to delete your account. Only a hash of the code is kept.
  email_codes: `
    CREATE TABLE IF NOT EXISTS email_codes (
      id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id      INT UNSIGNED NOT NULL,
      purpose      ENUM('password','delete') NOT NULL,
      code_hash    VARCHAR(255) NOT NULL,
      attempts     TINYINT UNSIGNED NOT NULL DEFAULT 0,
      expires_at   DATETIME     NOT NULL,
      used_at      DATETIME     NULL,
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ec_user (user_id, purpose, created_at),
      CONSTRAINT fk_ec_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  // A phone that takes notifications (config/push.js): one row a phone, found
  // again by the hash of its address (the address itself is too long to index).
  push_subscriptions: `
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id       INT UNSIGNED NOT NULL,
      endpoint      VARCHAR(1000) NOT NULL,
      endpoint_hash CHAR(64)     NOT NULL,
      p256dh        VARCHAR(200) NOT NULL,
      auth          VARCHAR(100) NOT NULL,
      created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_push_endpoint (endpoint_hash),
      KEY idx_push_user (user_id),
      CONSTRAINT fk_push_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,

  // Calls muted: user_id isn't rung by muted_id (0: by anybody) until until_at
  // (NULL: until they undo it).
  call_mutes: `
    CREATE TABLE IF NOT EXISTS call_mutes (
      user_id      INT UNSIGNED NOT NULL,
      muted_id     INT UNSIGNED NOT NULL DEFAULT 0,
      until_at     DATETIME     NULL,
      created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, muted_id),
      CONSTRAINT fk_cmute_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;`,
};

// Order to create them in (parents → children).
const CREATE_ORDER = [
  "users", "game_types", "rooms", "room_players",
  "game_sessions", "leaderboard", "chat_messages",
  "friendships", "room_invites", "email_codes",
  "push_subscriptions", "call_mutes",
];

// ── Seed catalog ──────────────────────────────────────────────────────────────
// Upserted so editing a name/description here and re-running updates the row
// without creating duplicates. `trivia` ships inactive until the game is built.
const GAME_SEED = [
  { slug: "mahjong",   name: "Mahjong Solitaire", description: "Match pairs of free tiles to clear the board. Solo or 1v1!", min: 1, max: 8, icon: "🀄", active: 1 },
  { slug: "memory",    name: "Memory Match",      description: "Flip cards and find matching pairs. Race against friends!",   min: 1, max: 8, icon: "🃏", active: 1 },
  { slug: "speedmath", name: "Speed Math",        description: "Solve as many problems as you can before the clock runs out!", min: 1, max: 8, icon: "➗", active: 1 },
  { slug: "sumpop",    name: "Sum Pop",           description: "Tap the numbers that add up to the target and they pop. Bigger grids, bigger sums.", min: 1, max: 8, icon: "➕", active: 1 },
  { slug: "reaction",  name: "Tap Rush",          description: "Tap the lit tiles fast — rack up points against the clock!",   min: 1, max: 8, icon: "⚡", active: 1 },
  { slug: "wordrush",  name: "Word Rush",         description: "Unscramble as many words as possible before time's up!",       min: 1, max: 8, icon: "🔤", active: 1 },
  { slug: "arrows",    name: "Arrow Escape",      description: "Tap an arrow to slide it off the board, but only if its path is clear.", min: 1, max: 8, icon: "🏹", active: 1 },
  { slug: "dino",      name: "Dino Dash",         description: "Jump the cacti, duck the birds, run as far as you can.",          min: 1, max: 8, icon: "🦖", active: 1 },
  { slug: "numbers",   name: "Number Rush",       description: "Tap the numbers in order, one grid after another.",               min: 1, max: 8, icon: "🔢", active: 1 },
  { slug: "colors",    name: "Color Dash",        description: "Tap the swatch that matches the named colour, fast.",             min: 1, max: 8, icon: "🎨", active: 1 },
  { slug: "copycat",   name: "Copy Cat",          description: "A pattern of coloured squares is shown: tap your grid until yours looks the same.", min: 1, max: 8, icon: "🐱", active: 1 },
  { slug: "pipes",     name: "Pipes",             description: "Turn the pipes until every one joins up to the source.",          min: 1, max: 8, icon: "🚰", active: 1 },
  { slug: "flappy",    name: "Flappy Dash",       description: "Tap to flap and squeeze through the pipes.",                       min: 1, max: 8, icon: "🐤", active: 1 },
  { slug: "slide",     name: "Slide Puzzle",      description: "Slide the tiles until 1-8 are back in order.",                     min: 1, max: 8, icon: "🔀", active: 1 },
  { slug: "blocks",    name: "Block Blast",       description: "Fit the pieces in and clear whole rows and columns.",              min: 1, max: 8, icon: "🧱", active: 1 },
  { slug: "racer",     name: "Road Hopper",       description: "Hop across roads, rivers and railways — how far can you get?",      min: 1, max: 8, icon: "🐔", active: 1 },
  { slug: "runner",    name: "Rail Runner",       description: "Run the rails: jump the barriers, slide under the bars, dodge the trains.", min: 1, max: 8, icon: "🏃", active: 1 },
  { slug: "speedway",  name: "Speedway",          description: "Three laps, one road, everyone on it at once. First across the line wins.", min: 1, max: 8, icon: "🏁", active: 1 },
  { slug: "storm",     name: "Dodge Storm",       description: "Stay alive while the shards close in from every side.",            min: 1, max: 8, icon: "⚡", active: 1 },
  { slug: "maze",      name: "Maze Runner",       description: "One way out, and it gets bigger every time you find it.",           min: 1, max: 8, icon: "🧭", active: 1 },
  { slug: "typing",    name: "Typing Race",       description: "Type the words as fast as you can. Same words for everyone, streaks score big.", min: 1, max: 8, icon: "⌨️", active: 1 },
  { slug: "trivia",    name: "Trivia Quiz",       description: "Answer questions and outsmart your opponents.",                 min: 2, max: 4, icon: "🧠", active: 0 },
  { slug: "piano",     name: "Piano Tiles",       description: "Tap the black tiles, never the white. Every tile is the next note of the song.", min: 1, max: 8, icon: "🎹", active: 1 },
  { slug: "moving",    name: "Moving Day",        description: "Empty the house into the van before the clock runs out: boxes, lamps, the telly — and a sofa that needs two. Watch out for Biscuit.", min: 1, max: 8, icon: "📦", active: 1 },
  { slug: "kitchen",   name: "Kitchen Rush",      description: "Chop, cook, plate up and serve before the orders run out. Best with friends in one kitchen.", min: 1, max: 8, icon: "🍳", active: 1 },
  { slug: "sunshard",  name: "Sunshard Jump",     description: "A 3D climb up a giant Sky Tree: jump, double-jump and glide up the spiral of floating stones to the Sun Crown before the rising storm catches you.", min: 1, max: 8, icon: "🏝️", active: 1 },
  { slug: "emberfall", name: "Emberfall",         description: "A 3D island adventure, alone or with a friend: beat three guardians for their Ember Shards, then the Cinder Colossus.", min: 1, max: 2, icon: "🔥", active: 1 },
  { slug: "hollow",    name: "Hollow Hours",      description: "Two small children in a house built for giants, alone or together: past the Keeper and the Cuckoo, up the Bell Tower by midnight.", min: 1, max: 2, icon: "🕰️", active: 1 },
  { slug: "sneak",     name: "Shadow Sneak",      description: "A lighthouse sweeps its beam over the dark and walls cast real shadows: sneak from shadow to shadow and switch it off.", min: 1, max: 8, icon: "🔦", active: 1 },
  { slug: "movie",     name: "Movie Night",       description: "Not a game: a room to watch a movie together, from someone's phone, with everyone's voices.", min: 2, max: 4, icon: "🎬", active: 1 },
];

// Columns added after the first release. A table created before one of these
// existed is skipped entirely by CREATE TABLE IF NOT EXISTS, so each needs an
// ALTER of its own or the install silently runs without the column.
//
// scripts/makeSql.js renders these into the .sql too, so a database set up by
// hand ends up in the same shape as one this script bootstrapped.
const COLUMN_MIGRATIONS = [
  ["rooms", "duration_seconds", "duration_seconds INT NOT NULL DEFAULT 120 AFTER seed"],
  // Drives the stale-room sweep: "idle for an hour", not "created an hour ago".
  ["rooms", "last_activity_at", "last_activity_at DATETIME NULL DEFAULT NULL AFTER created_at"],
  // Powers "last seen 5 minutes ago" on the friends list.
  ["users", "last_seen_at",     "last_seen_at TIMESTAMP NULL DEFAULT NULL AFTER created_at"],
  // Team play.
  ["rooms",        "mode", "mode ENUM('free','teams','coop') NOT NULL DEFAULT 'free' AFTER duration_seconds"],
  ["room_players", "team", "team TINYINT NULL DEFAULT NULL AFTER is_spectator"],
  // The lobby's game order, editable in the database.
  ["game_types",   "sort_order", "sort_order INT NOT NULL DEFAULT 0 AFTER is_active"],
];

// Add a column only if it's missing — keeps existing data, runs safely every time.
async function addColumnIfMissing(conn, table, column, definition) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [DB_NAME, table, column]
  );
  if (rows[0].n === 0) {
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
    console.log(`   ↑ migrated: ${table}.${column} added`);
  }
}

// Every FK that points at users(id) must cascade, or deleting a user fails.
//
// This can't be fixed by editing the CREATE TABLE statements above: those run
// under `CREATE TABLE IF NOT EXISTS`, so an install created before the CASCADE
// was declared keeps its old NO ACTION constraints forever. Live databases also
// disagree with this file on constraint *names* (live `fk_rooms_game_type` vs
// this file's `fk_rooms_game`), so we look the constraint up by column rather
// than assuming a name.
const USER_FK_CASCADES = [
  ["rooms",         "host_id"],
  ["room_players",  "user_id"],
  ["game_sessions", "user_id"],
  ["leaderboard",   "user_id"],
  ["chat_messages", "user_id"],
  ["room_invites",  "from_user"],
  ["room_invites",  "to_user"],
  ["friendships",   "user_a"],
  ["friendships",   "user_b"],
  ["friendships",   "requested_by"],
];

async function ensureUserFkCascades(conn) {
  for (const [table, column] of USER_FK_CASCADES) {
    // Find the constraint on this column that references users(id), and read
    // its current delete rule.
    const [rows] = await conn.execute(
      `SELECT k.CONSTRAINT_NAME AS name, r.DELETE_RULE AS rule
         FROM information_schema.KEY_COLUMN_USAGE k
         JOIN information_schema.REFERENTIAL_CONSTRAINTS r
           ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
          AND r.CONSTRAINT_NAME   = k.CONSTRAINT_NAME
        WHERE k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ? AND k.COLUMN_NAME = ?
          AND k.REFERENCED_TABLE_NAME = 'users'`,
      [DB_NAME, table, column]
    );
    if (!rows.length) continue;                       // table/column not present
    if (rows[0].rule === "CASCADE") continue;         // already correct

    const name = rows[0].name;
    await conn.query(`ALTER TABLE \`${table}\` DROP FOREIGN KEY \`${name}\``);
    await conn.query(
      `ALTER TABLE \`${table}\`
         ADD CONSTRAINT \`${name}\` FOREIGN KEY (\`${column}\`)
         REFERENCES users(id) ON DELETE CASCADE`
    );
    console.log(`   ↑ migrated: ${table}.${column} → ON DELETE CASCADE (was ${rows[0].rule})`);
  }
}

async function migrate(conn) {
  for (const [table, column, definition] of COLUMN_MIGRATIONS) {
    await addColumnIfMissing(conn, table, column, definition);
  }
  await ensureUserFkCascades(conn);
}

async function main() {
  console.log(`\n🛠  PlayRoom database setup → "${DB_NAME}"\n`);

  // 1. Connect without a DB and ensure the database exists.
  let conn = await mysql.createConnection(baseConfig);
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\`
         CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    console.log(`✅ Database ready: ${DB_NAME}`);
  } catch (err) {
    // A hosted database (Aiven, PlanetScale, …) creates the schema for you and
    // may not grant CREATE DATABASE at all. That's fine as long as it exists —
    // the connection below will tell us if it doesn't.
    console.log(`ℹ️  Skipping CREATE DATABASE (${err.code || err.message}); using the existing "${DB_NAME}"`);
  }
  await conn.end();

  // 2. Reconnect with the DB selected.
  conn = await mysql.createConnection({ ...baseConfig, database: DB_NAME });

  // 3. Create every table.
  for (const name of CREATE_ORDER) {
    await conn.query(TABLES[name]);
    console.log(`   • table ready: ${name}`);
  }

  // 3b. Forward migrations for installs created before a column existed.
  await migrate(conn);

  // 4. Seed / refresh the game catalog.
  for (const g of GAME_SEED) {
    await conn.execute(
      `INSERT INTO game_types (slug, name, description, min_players, max_players, icon, is_active, sort_order)
         VALUES (?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name), description = VALUES(description),
         min_players = VALUES(min_players), max_players = VALUES(max_players),
         icon = VALUES(icon), is_active = VALUES(is_active)`,
      [g.slug, g.name, g.description, g.min, g.max, g.icon, g.active, (GAME_SEED.indexOf(g) + 1) * 10]
    );
  }
  console.log(`✅ Seeded ${GAME_SEED.length} game types`);

  await conn.end();
  console.log(`\n🎉 Setup complete. Start the backend with:  node server.js\n`);
}

// Only bootstrap when run directly. Requiring this file just hands over the
// schema, which is what scripts/makeSql.js does to write the .sql by hand.
if (require.main === module) {
  main().catch((err) => {
    console.error("\n❌ Database setup failed:", err.message);
    console.error("   Check your .env → DB_HOST / DB_USER / DB_PASSWORD / DB_PORT\n");
    process.exit(1);
  });
}

module.exports = { TABLES, CREATE_ORDER, GAME_SEED, COLUMN_MIGRATIONS, USER_FK_CASCADES };
