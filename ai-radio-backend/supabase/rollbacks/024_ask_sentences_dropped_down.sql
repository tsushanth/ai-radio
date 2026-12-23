-- Reverses 024_ask_sentences_dropped.sql. Deploy a backend that no longer writes the column first (v80 or earlier), or every
-- finished Ask request fails to save.
BEGIN;
ALTER TABLE public.ask_episodes DROP COLUMN IF EXISTS sentences_dropped_ungrounded_numbers;
COMMIT;
