-- NPAT: peer review instead of auto-score; drafts during answering; REVIEW phase.

ALTER TABLE npat_games
  MODIFY COLUMN phase ENUM('LOBBY','ANSWERING','REVIEW','REVEAL','ENDED') NOT NULL DEFAULT 'LOBBY';

ALTER TABLE npat_answers
  ADD COLUMN submitted TINYINT(1) NOT NULL DEFAULT 0 AFTER thing_ans,
  ADD COLUMN reviewer_id INT UNSIGNED NULL AFTER thing_pts,
  ADD COLUMN name_ok TINYINT NULL AFTER reviewer_id,
  ADD COLUMN place_ok TINYINT NULL AFTER name_ok,
  ADD COLUMN animal_ok TINYINT NULL AFTER place_ok,
  ADD COLUMN thing_ok TINYINT NULL AFTER animal_ok,
  ADD COLUMN reviewed_at DATETIME(3) NULL AFTER thing_ok,
  ADD KEY ix_npat_answers_reviewer (reviewer_id),
  ADD CONSTRAINT fk_npat_answers_reviewer FOREIGN KEY (reviewer_id) REFERENCES npat_players(id) ON DELETE SET NULL;
