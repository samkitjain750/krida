-- Krida – Mafia module (additive; no Bingo table is changed)

CREATE TABLE mafia_games (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code CHAR(8) NOT NULL,                    -- public join code for the QR link (not secret)
  display_token CHAR(32) NOT NULL,          -- unguessable TV display token
  title VARCHAR(120) NOT NULL,
  pin_hash CHAR(64) NOT NULL,
  pin_encrypted VARCHAR(255) NOT NULL,
  status ENUM('LOBBY','IN_PROGRESS','ENDED') NOT NULL DEFAULT 'LOBBY',
  joining_open TINYINT(1) NOT NULL DEFAULT 1,
  total_players TINYINT UNSIGNED NOT NULL,
  mafia_count TINYINT UNSIGNED NOT NULL,
  doctor_count TINYINT UNSIGNED NOT NULL,
  detective_count TINYINT UNSIGNED NOT NULL,
  discussion_duration SMALLINT UNSIGNED NOT NULL DEFAULT 180,
  voting_duration SMALLINT UNSIGNED NOT NULL DEFAULT 60,
  role_reveal_enabled TINYINT(1) NOT NULL DEFAULT 1,
  doctor_self_save_enabled TINYINT(1) NOT NULL DEFAULT 1,
  doctor_consecutive_protection_enabled TINYINT(1) NOT NULL DEFAULT 0,
  tie_rule ENUM('REVOTE_THEN_NONE','NO_ELIMINATION') NOT NULL DEFAULT 'REVOTE_THEN_NONE',
  self_vote_enabled TINYINT(1) NOT NULL DEFAULT 0,
  vote_change_enabled TINYINT(1) NOT NULL DEFAULT 1,
  mafia_chat_enabled TINYINT(1) NOT NULL DEFAULT 1,
  mafia_decision_rule ENUM('MAJORITY','UNANIMOUS') NOT NULL DEFAULT 'MAJORITY',
  current_day TINYINT UNSIGNED NOT NULL DEFAULT 0,
  current_night TINYINT UNSIGNED NOT NULL DEFAULT 0,
  current_phase ENUM('LOBBY','ROLES','NIGHT','DAY','VOTING','VOTE_RESULT','ENDED') NOT NULL DEFAULT 'LOBBY',
  current_instruction_index TINYINT UNSIGNED NOT NULL DEFAULT 0,
  narration_seq INT UNSIGNED NOT NULL DEFAULT 0,  -- bumps on every NEXT/PREVIOUS/REPEAT (client animation key)
  is_paused TINYINT(1) NOT NULL DEFAULT 0,
  paused_at DATETIME(3) NULL,
  tv_show_narration TINYINT(1) NOT NULL DEFAULT 1,
  phase_started_at DATETIME(3) NULL,
  timer_ends_at DATETIME(3) NULL,
  roles_revealed TINYINT(1) NOT NULL DEFAULT 0,
  winning_team ENUM('MAFIA','VILLAGE','NONE') NULL,
  last_announcement VARCHAR(255) NULL,
  created_by INT UNSIGNED NOT NULL,
  started_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_games_code (code),
  UNIQUE KEY uq_mafia_games_token (display_token),
  KEY ix_mafia_games_pin (pin_hash, status),
  KEY ix_mafia_games_admin (created_by),
  CONSTRAINT fk_mafia_games_admin FOREIGN KEY (created_by) REFERENCES admins(id),
  CONSTRAINT ck_mafia_games_total CHECK (total_players BETWEEN 6 AND 30),
  CONSTRAINT ck_mafia_games_roles CHECK (mafia_count >= 1 AND mafia_count + doctor_count + detective_count < total_players)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_players (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  bingo_player_id INT UNSIGNED NULL,        -- link to the guest's existing Bingo identity, if any
  display_name VARCHAR(40) NOT NULL,
  name_key VARCHAR(40) NOT NULL,
  session_token_hash CHAR(64) NOT NULL,
  recovery_code_hash CHAR(64) NOT NULL,
  role ENUM('MAFIA','DOCTOR','DETECTIVE','CITIZEN') NULL,   -- set once, server-side, at START
  status ENUM('ALIVE','ELIMINATED') NOT NULL DEFAULT 'ALIVE',
  role_seen_at DATETIME(3) NULL,
  role_publicly_revealed TINYINT(1) NOT NULL DEFAULT 0,
  eliminated_cause ENUM('NIGHT','VOTE','HOST') NULL,
  eliminated_day TINYINT UNSIGNED NULL,
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  eliminated_at DATETIME(3) NULL,
  last_seen_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_players_name (game_id, name_key),
  UNIQUE KEY uq_mafia_players_session (session_token_hash),
  KEY ix_mafia_players_game (game_id),
  CONSTRAINT fk_mafia_players_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_players_bingo FOREIGN KEY (bingo_player_id) REFERENCES players(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- One row per narration instruction per night (12 per night).
CREATE TABLE mafia_night_sequences (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  night_number TINYINT UNSIGNED NOT NULL,
  instruction_index TINYINT UNSIGNED NOT NULL,
  instruction_key VARCHAR(32) NOT NULL,
  status ENUM('PENDING','ACTIVE','COMPLETED','SKIPPED') NOT NULL DEFAULT 'PENDING',
  completed_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_seq (game_id, night_number, instruction_index),
  CONSTRAINT fk_mafia_seq_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Per-night aggregate: the collective/locked decisions and the resolution.
CREATE TABLE mafia_nights (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  night_number TINYINT UNSIGNED NOT NULL,
  mafia_status ENUM('OPEN','LOCKED','SKIPPED') NOT NULL DEFAULT 'OPEN',
  mafia_target_id INT UNSIGNED NULL,
  doctor_status ENUM('OPEN','LOCKED','SKIPPED','ABSENT') NOT NULL DEFAULT 'OPEN',
  detective_status ENUM('OPEN','LOCKED','SKIPPED','ABSENT') NOT NULL DEFAULT 'OPEN',
  outcome ENUM('KILLED','SAVED','NO_KILL') NULL,
  victim_id INT UNSIGNED NULL,
  announcement VARCHAR(255) NULL,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  resolved_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_nights (game_id, night_number),
  CONSTRAINT fk_mafia_nights_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_nights_target FOREIGN KEY (mafia_target_id) REFERENCES mafia_players(id) ON DELETE SET NULL,
  CONSTRAINT fk_mafia_nights_victim FOREIGN KEY (victim_id) REFERENCES mafia_players(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Individual secret actions: each Mafia member's pick, each Doctor's protection, each Detective's investigation.
CREATE TABLE mafia_actions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  night_number TINYINT UNSIGNED NOT NULL,
  actor_player_id INT UNSIGNED NOT NULL,
  action_type ENUM('MAFIA_VOTE','DOCTOR_PROTECT','DETECTIVE_INVESTIGATE') NOT NULL,
  target_player_id INT UNSIGNED NOT NULL,
  status ENUM('SUBMITTED','LOCKED','VOID') NOT NULL DEFAULT 'SUBMITTED',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_action (game_id, night_number, actor_player_id, action_type),
  CONSTRAINT fk_mafia_actions_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_actions_actor FOREIGN KEY (actor_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_actions_target FOREIGN KEY (target_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_investigations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  detective_player_id INT UNSIGNED NOT NULL,
  target_player_id INT UNSIGNED NOT NULL,
  result ENUM('MAFIA','NOT_MAFIA') NOT NULL,
  night_number TINYINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_invest (game_id, night_number, detective_player_id),
  CONSTRAINT fk_mafia_invest_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_invest_det FOREIGN KEY (detective_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_invest_target FOREIGN KEY (target_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_voting_rounds (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  day_number TINYINT UNSIGNED NOT NULL,
  round_number TINYINT UNSIGNED NOT NULL,
  status ENUM('OPEN','CLOSED','REVEALED') NOT NULL DEFAULT 'OPEN',
  candidates JSON NULL,                     -- NULL = every living player; revote = tied players only
  result JSON NULL,                         -- tally + decision, written when voting closes
  eliminated_player_id INT UNSIGNED NULL,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ends_at DATETIME(3) NULL,
  closed_at DATETIME(3) NULL,
  revealed_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_round (game_id, day_number, round_number),
  CONSTRAINT fk_mafia_rounds_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_rounds_elim FOREIGN KEY (eliminated_player_id) REFERENCES mafia_players(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_votes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  voting_round_id INT UNSIGNED NOT NULL,
  voter_player_id INT UNSIGNED NOT NULL,
  target_player_id INT UNSIGNED NOT NULL,
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_vote (voting_round_id, voter_player_id),   -- one vote per player per round
  CONSTRAINT fk_mafia_votes_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_votes_round FOREIGN KEY (voting_round_id) REFERENCES mafia_voting_rounds(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_votes_voter FOREIGN KEY (voter_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_votes_target FOREIGN KEY (target_player_id) REFERENCES mafia_players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Private Mafia chat (only when enabled; only living Mafia can read/write it; never disclosed later).
CREATE TABLE mafia_chat_messages (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  night_number TINYINT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  body VARCHAR(200) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_mafia_chat_game (game_id, id),
  CONSTRAINT fk_mafia_chat_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE,
  CONSTRAINT fk_mafia_chat_player FOREIGN KEY (player_id) REFERENCES mafia_players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Game history + audit log (overrides have is_override = 1).
CREATE TABLE mafia_game_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  actor_type ENUM('GOD','PLAYER','SYSTEM') NOT NULL,
  actor_id INT UNSIGNED NULL,
  is_override TINYINT(1) NOT NULL DEFAULT 0,
  is_public TINYINT(1) NOT NULL DEFAULT 0,  -- safe to show on the public history / results screen
  night_number TINYINT UNSIGNED NULL,
  day_number TINYINT UNSIGNED NULL,
  event_details_json JSON NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_mafia_events_game (game_id, id),
  CONSTRAINT fk_mafia_events_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE mafia_winners (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  winning_team ENUM('MAFIA','VILLAGE','NONE') NOT NULL,
  completed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_mafia_winners_game (game_id),
  CONSTRAINT fk_mafia_winners_game FOREIGN KEY (game_id) REFERENCES mafia_games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
