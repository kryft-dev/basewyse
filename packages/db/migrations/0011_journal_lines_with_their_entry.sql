-- Written by hand. A journal entry's lines are written with it, in the transaction that posts it,
-- and never after: adding lines to a posted entry would change it, even if they balanced. now() is
-- the transaction's start, which the entry's created_at took when it was posted.
CREATE FUNCTION journal_line_with_its_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT created_at FROM journal_entry WHERE id = NEW.entry_id) IS DISTINCT FROM now() THEN
    RAISE EXCEPTION 'journal entry % is already posted, so its lines are fixed; post another entry instead', NEW.entry_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER journal_line_with_its_entry BEFORE INSERT ON "journal_line"
  FOR EACH ROW EXECUTE FUNCTION journal_line_with_its_entry();
