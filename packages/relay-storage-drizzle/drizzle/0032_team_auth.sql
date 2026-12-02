CREATE TABLE `team_auth_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`password` text,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` integer,
	`refresh_token_expires_at` integer,
	`scope` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `team_auth_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `team_auth_accounts_user_idx` ON `team_auth_accounts` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_accounts_provider_unique` ON `team_auth_accounts` (`provider_id`,`account_id`);--> statement-breakpoint
CREATE TABLE `team_auth_bootstrap` (
	`id` text PRIMARY KEY NOT NULL,
	`proof_hash` text,
	`proof_expires_at` text,
	`user_id` text,
	`workspace_id` text,
	`workspace_name` text,
	`admitted_at` text,
	`complete` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `team_auth_users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_auth_bootstrap_singleton" CHECK("team_auth_bootstrap"."id" = 'owner')
);
--> statement-breakpoint
CREATE TABLE `team_auth_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`issuer_identity_id` text NOT NULL,
	`request_id` text NOT NULL,
	`expires_in_hours` integer NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`revoked_at` text,
	`claimed_user_id` text,
	`claimed_identity_id` text,
	`claimed_at` text,
	`recovery_expires_at` text,
	`completed_at` text,
	FOREIGN KEY (`claimed_user_id`) REFERENCES `team_auth_users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "team_auth_invitation_role" CHECK("team_auth_invitations"."role" in ('admin', 'member'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_invitations_token_hash_unique` ON `team_auth_invitations` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_invitation_request_unique` ON `team_auth_invitations` (`workspace_id`,`issuer_identity_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `team_auth_invitations_workspace_idx` ON `team_auth_invitations` (`workspace_id`);--> statement-breakpoint
CREATE TABLE `team_auth_provisioning` (
	`user_id` text PRIMARY KEY NOT NULL,
	`identity_id` text NOT NULL,
	`source_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `team_auth_users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_provisioning_identity_id_unique` ON `team_auth_provisioning` (`identity_id`);--> statement-breakpoint
CREATE TABLE `team_auth_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`ip_address` text,
	`user_agent` text,
	FOREIGN KEY (`user_id`) REFERENCES `team_auth_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_sessions_token_unique` ON `team_auth_sessions` (`token`);--> statement-breakpoint
CREATE INDEX `team_auth_sessions_user_idx` ON `team_auth_sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `team_auth_users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`username` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_users_email_unique` ON `team_auth_users` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `team_auth_users_username_unique` ON `team_auth_users` (`username`);--> statement-breakpoint
CREATE TABLE `team_auth_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `team_auth_verifications_identifier_idx` ON `team_auth_verifications` (`identifier`);