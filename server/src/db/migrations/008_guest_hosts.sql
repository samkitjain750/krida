-- Guest hosts: ephemeral device sessions with no email/password login.
-- Real admins keep is_guest = 0 and sign in at /host/login.

ALTER TABLE admins
  ADD COLUMN is_guest TINYINT(1) NOT NULL DEFAULT 0 AFTER is_active,
  ADD KEY ix_admins_guest (is_guest);
