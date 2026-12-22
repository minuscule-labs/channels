CREATE TABLE `service_identity` (
  `singleton` text PRIMARY KEY NOT NULL,
  `service_id` text NOT NULL,
  `created_at` text NOT NULL,
  CONSTRAINT `service_identity_singleton` CHECK(`singleton` = 'authority')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_identity_service_id_unique` ON `service_identity` (`service_id`);
--> statement-breakpoint
CREATE TABLE `account_principals` (
  `account_id` text PRIMARY KEY NOT NULL,
  `provider_id` text NOT NULL,
  `subject` text NOT NULL,
  `identity_id` text NOT NULL,
  `status` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  CONSTRAINT `account_principals_status` CHECK(`status` in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_principals_identity_id_unique` ON `account_principals` (`identity_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_principals_subject_unique` ON `account_principals` (`provider_id`,`subject`);
