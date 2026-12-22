-- NPAT peer review: "Same as mine" flag (typos count as shared with the reviewer).

ALTER TABLE npat_answers
  ADD COLUMN name_same TINYINT(1) NOT NULL DEFAULT 0 AFTER name_ok,
  ADD COLUMN place_same TINYINT(1) NOT NULL DEFAULT 0 AFTER place_ok,
  ADD COLUMN animal_same TINYINT(1) NOT NULL DEFAULT 0 AFTER animal_ok,
  ADD COLUMN thing_same TINYINT(1) NOT NULL DEFAULT 0 AFTER thing_ok;
