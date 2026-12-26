-- Timer delays count towards the phase deadline. Keep the current default.
ALTER TABLE users DROP CONSTRAINT users_script_timeout_check,
  ADD CONSTRAINT users_script_timeout_check CHECK (script_timeout BETWEEN 1 AND 3600);
