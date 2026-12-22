-- Name–Place–Animal–Thing (NPAT) — additive module; no Bingo/Mafia tables changed.

CREATE TABLE npat_games (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code CHAR(8) NOT NULL,
  title VARCHAR(120) NOT NULL,
  pin_hash CHAR(64) NOT NULL,
  pin_encrypted VARCHAR(255) NOT NULL,
  status ENUM('LOBBY','IN_PROGRESS','ENDED') NOT NULL DEFAULT 'LOBBY',
  joining_open TINYINT(1) NOT NULL DEFAULT 1,
  max_players TINYINT UNSIGNED NOT NULL DEFAULT 20,
  round_seconds SMALLINT UNSIGNED NOT NULL DEFAULT 45,
  total_rounds TINYINT UNSIGNED NOT NULL DEFAULT 6,
  current_round TINYINT UNSIGNED NOT NULL DEFAULT 0,
  phase ENUM('LOBBY','ANSWERING','REVEAL','ENDED') NOT NULL DEFAULT 'LOBBY',
  current_letter CHAR(1) NULL,
  round_ends_at DATETIME(3) NULL,
  used_letters VARCHAR(32) NOT NULL DEFAULT '',
  created_by INT UNSIGNED NOT NULL,
  started_at DATETIME(3) NULL,
  completed_at DATETIME(3) NULL,
  archived_at DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_npat_games_code (code),
  KEY ix_npat_games_pin (pin_hash, status),
  KEY ix_npat_games_admin (created_by),
  CONSTRAINT fk_npat_games_admin FOREIGN KEY (created_by) REFERENCES admins(id),
  CONSTRAINT ck_npat_games_players CHECK (max_players BETWEEN 2 AND 40),
  CONSTRAINT ck_npat_games_rounds CHECK (total_rounds BETWEEN 1 AND 20),
  CONSTRAINT ck_npat_games_secs CHECK (round_seconds BETWEEN 15 AND 180)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE npat_players (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  name_key VARCHAR(40) NOT NULL,
  session_token_hash CHAR(64) NOT NULL,
  recovery_code_hash CHAR(64) NOT NULL,
  score INT NOT NULL DEFAULT 0,
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_npat_players_name (game_id, name_key),
  UNIQUE KEY uq_npat_players_session (session_token_hash),
  KEY ix_npat_players_game (game_id),
  CONSTRAINT fk_npat_players_game FOREIGN KEY (game_id) REFERENCES npat_games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE npat_rounds (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  game_id INT UNSIGNED NOT NULL,
  round_number TINYINT UNSIGNED NOT NULL,
  letter CHAR(1) NOT NULL,
  started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ends_at DATETIME(3) NOT NULL,
  scored_at DATETIME(3) NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_npat_rounds (game_id, round_number),
  CONSTRAINT fk_npat_rounds_game FOREIGN KEY (game_id) REFERENCES npat_games(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE npat_answers (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  round_id INT UNSIGNED NOT NULL,
  player_id INT UNSIGNED NOT NULL,
  name_ans VARCHAR(60) NOT NULL DEFAULT '',
  place_ans VARCHAR(60) NOT NULL DEFAULT '',
  animal_ans VARCHAR(60) NOT NULL DEFAULT '',
  thing_ans VARCHAR(60) NOT NULL DEFAULT '',
  name_pts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  place_pts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  animal_pts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  thing_pts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  submitted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_npat_answers (round_id, player_id),
  KEY ix_npat_answers_player (player_id),
  CONSTRAINT fk_npat_answers_round FOREIGN KEY (round_id) REFERENCES npat_rounds(id) ON DELETE CASCADE,
  CONSTRAINT fk_npat_answers_player FOREIGN KEY (player_id) REFERENCES npat_players(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
