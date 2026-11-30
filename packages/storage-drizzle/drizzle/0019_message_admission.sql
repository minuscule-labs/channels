ALTER TABLE messages ADD COLUMN delivery_revision integer NOT NULL DEFAULT 1 CHECK (delivery_revision >= 1);
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN delivery_state text NOT NULL DEFAULT 'sealed' CHECK (delivery_state IN ('pending', 'sealed', 'canceled', 'steering'));
