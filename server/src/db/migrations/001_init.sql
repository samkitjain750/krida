-- Krida – Bingo initial schema (MySQL 8)

CREATE TABLE admins (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(190) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  password_hash VARCHAR(100) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Host login sessions. Only a SHA-256 hash of the session token is stored.
CREATE TABLE admin_sessions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  admin_id INT UNSIGNED NOT NULL,
  token_hash CHAR(64) NOT NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(255) NULL,
  expires_at DATETIME(3) NOT NULL,
  revoked_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_admin_sessions_token (token_hash),
  KEY ix_admin_sessions_admin (admin_id),
  CONSTRAINT fk_admin_sessions_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE games (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code CHAR(10) NOT NULL,                 -- public join code used in QR link (not secret)
  display_token CHAR(32) NOT NULL,        -- unguessable token for the TV display URL
  name VARCHAR(120) NOT NULL,
  pin_hash CHAR(64) NOT NULL,             -- HMAC-SHA256(pin, APP_SECRET)
  pin_encrypted VARCHAR(255) NOT NULL,    -- AES-256-GCM so the host/TV can display the PIN
  status ENUM('LOBBY','IN_PROGRESS','PAUSED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'LOBBY',
  joining_open TINYINT(1) NOT NULL DEFAULT 1,
  max_players SMALLINT UNSIGNED NOT NULL DEFAULT 30,
  call_sequence JSON NOT NULL,            -- server-side crypto-shuffled 1..75, never sent to clients
  calls_made TINYINT UNSIGNED NOT NULL DEFAULT 0,
  created_by INT UNSIGNED NOT NULL,
  started_at DATETIME(3) NULL,
  paused_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  cancelled_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_games_code (code),
  UNIQUE KEY uq_games_display_token (display_token),
  KEY ix_games_pin_status (pin_hash, status),
  KEY ix_games_created_by (created_by),
  CONSTRAINT fk_games_admin FOREIGN KEY (created_by) REFERENCES admins(id),
  CONSTRAINT ck_games_calls CHECK (calls_made <= 75),
  CONSTRAINT ck_games_max_players CHECK (max_players BETWEEN 1 AND 500)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE players (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  name_key VARCHAR(40) NOT NULL,          -- normalised name for uniqueness inside a game
  session_token_hash CHAR(64) NOT NULL,   -- SHA-256 of the HttpOnly cookie token
  recovery_code_hash CHAR(64) NOT NULL,   -- HMAC of the 4-digit recovery code shown on the ticket
  is_removed TINYINT(1) NOT NULL DEFAULT 0,
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_seen_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_players_game_name (game_id, name_key),
  UNIQUE KEY uq_players_session (session_token_hash),
  KEY ix_players_game (game_id),
  CONSTRAINT fk_players_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE tickets (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  ticket_number SMALLINT UNSIGNED NOT NULL,
  grid JSON NOT NULL,                     -- 5x5 array of rows, 0 = FREE centre
  layout_hash CHAR(64) NOT NULL,          -- SHA-256 of the layout, prevents duplicates per game
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_tickets_player (player_id),
  UNIQUE KEY uq_tickets_game_number (game_id, ticket_number),
  UNIQUE KEY uq_tickets_game_layout (game_id, layout_hash),
  CONSTRAINT fk_tickets_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_tickets_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE called_numbers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  number TINYINT UNSIGNED NOT NULL,
  sequence_no TINYINT UNSIGNED NOT NULL,
  called_by INT UNSIGNED NOT NULL,
  called_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_called_game_number (game_id, number),
  UNIQUE KEY uq_called_game_seq (game_id, sequence_no),
  CONSTRAINT fk_called_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_called_admin FOREIGN KEY (called_by) REFERENCES admins(id),
  CONSTRAINT ck_called_number CHECK (number BETWEEN 1 AND 75),
  CONSTRAINT ck_called_seq CHECK (sequence_no BETWEEN 1 AND 75)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE player_marks (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  ticket_id INT UNSIGNED NOT NULL,
  number TINYINT UNSIGNED NOT NULL,
  marked_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_marks_ticket_number (ticket_id, number),
  KEY ix_marks_player (player_id),
  KEY ix_marks_game (game_id),
  CONSTRAINT fk_marks_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_marks_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  CONSTRAINT fk_marks_ticket FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE,
  CONSTRAINT ck_marks_number CHECK (number BETWEEN 1 AND 75)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE winning_patterns (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  code ENUM('ONE_LINE','TWO_LINES','FOUR_CORNERS','FULL_HOUSE') NOT NULL,
  name VARCHAR(40) NOT NULL,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  sort_order TINYINT UNSIGNED NOT NULL,
  first_won_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_patterns_game_code (game_id, code),
  CONSTRAINT fk_patterns_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE win_claims (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  pattern_id INT UNSIGNED NOT NULL,
  status ENUM('VERIFIED','CONFIRMED','REJECTED','DISMISSED') NOT NULL,
  calls_at_claim TINYINT UNSIGNED NOT NULL,
  last_number_at_claim TINYINT UNSIGNED NULL,
  result_detail JSON NOT NULL,            -- server verification output (rows/cells checked, missing numbers)
  reject_reason VARCHAR(255) NULL,
  reviewed_by INT UNSIGNED NULL,
  reviewed_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_claims_game_status (game_id, status),
  KEY ix_claims_player_pattern (player_id, pattern_id),
  CONSTRAINT fk_claims_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_pattern FOREIGN KEY (pattern_id) REFERENCES winning_patterns(id) ON DELETE CASCADE,
  CONSTRAINT fk_claims_reviewer FOREIGN KEY (reviewed_by) REFERENCES admins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE game_winners (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  pattern_id INT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  claim_id INT UNSIGNED NOT NULL,
  winning_number TINYINT UNSIGNED NULL,
  calls_at_win TINYINT UNSIGNED NOT NULL,
  confirmed_by INT UNSIGNED NOT NULL,
  confirmed_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  announced_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_winners_game_pattern_player (game_id, pattern_id, player_id),
  UNIQUE KEY uq_winners_claim (claim_id),
  KEY ix_winners_game (game_id),
  CONSTRAINT fk_winners_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  CONSTRAINT fk_winners_pattern FOREIGN KEY (pattern_id) REFERENCES winning_patterns(id) ON DELETE CASCADE,
  CONSTRAINT fk_winners_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE,
  CONSTRAINT fk_winners_claim FOREIGN KEY (claim_id) REFERENCES win_claims(id) ON DELETE CASCADE,
  CONSTRAINT fk_winners_admin FOREIGN KEY (confirmed_by) REFERENCES admins(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NULL,
  actor_type ENUM('ADMIN','PLAYER','SYSTEM') NOT NULL,
  admin_id INT UNSIGNED NULL,
  player_id INT UNSIGNED NULL,
  action VARCHAR(64) NOT NULL,
  details JSON NULL,
  ip VARCHAR(64) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_audit_game (game_id, created_at),
  KEY ix_audit_action (action),
  CONSTRAINT fk_audit_game FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_admin FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE SET NULL,
  CONSTRAINT fk_audit_player FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
