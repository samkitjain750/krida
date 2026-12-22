-- Claims are now reviewed by the host: every claim starts as PENDING (the server's check is stored as a hint).
ALTER TABLE win_claims MODIFY status ENUM('PENDING','VERIFIED','CONFIRMED','REJECTED','DISMISSED') NOT NULL;
UPDATE win_claims SET status = 'PENDING' WHERE status = 'VERIFIED';
