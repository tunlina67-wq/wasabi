-- =====================================================================
-- 000_baseline.sql
-- Wasabi database as it was on 2026-11-14 (taken with SHOW CREATE TABLE).
-- Runs top to bottom on an EMPTY database: parent tables come first.
-- Do NOT run it on the live database: those tables already exist.
-- Every later change goes in a new file: 001_..., 002_...
-- =====================================================================
CREATE TABLE `users` (
`id` varchar(36) NOT NULL,
`name` varchar(255) NOT NULL,
`email` varchar(255) NOT NULL,
`password_hash` varchar(255) NOT NULL,
`role` enum('student','teacher','admin') NOT NULL,
`created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `courses` (
`id` varchar(36) NOT NULL,
`teacher_id` varchar(36) NOT NULL,
`code` varchar(20) NOT NULL,
`name` varchar(255) NOT NULL,
`created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
`semester` varchar(20) NOT NULL DEFAULT '',
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
UNIQUE KEY `uq_course_semester` (`teacher_id`,`code`,`semester`),
CONSTRAINT `fk_course_teacher` FOREIGN KEY (`teacher_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `course_students` (
`course_id` varchar(36) NOT NULL,
`student_id` varchar(36) NOT NULL,
`added_at` timestamp DEFAULT CURRENT_TIMESTAMP,
PRIMARY KEY (`course_id`,`student_id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_cs_student` (`student_id`),
CONSTRAINT `fk_cs_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_cs_student` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `course_join_requests` (
`id` bigint NOT NULL AUTO_INCREMENT,
`course_id` varchar(36) NOT NULL,
`student_id` varchar(36) NOT NULL,
`student_no` varchar(30) NOT NULL,
`status` enum('pending','accepted','rejected') NOT NULL DEFAULT 'pending',
`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
`decided_at` datetime DEFAULT NULL,
`decided_by` varchar(36) DEFAULT NULL,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
UNIQUE KEY `uq_join_once` (`course_id`,`student_id`),
KEY `idx_join_pending` (`course_id`,`status`),
KEY `fk_join_student` (`student_id`),
CONSTRAINT `fk_join_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_join_student` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `exams` (
`id` varchar(36) NOT NULL,
`teacher_id` varchar(36) NOT NULL,
`title` varchar(255) NOT NULL,
`description` text DEFAULT NULL,
`duration_minutes` int NOT NULL,
`start_time` datetime DEFAULT NULL,
`end_time` datetime DEFAULT NULL,
`status` enum('draft','published','closed') NOT NULL DEFAULT 'draft',
`shuffle_questions` tinyint(1) NOT NULL DEFAULT '1',
`shuffle_options` tinyint(1) NOT NULL DEFAULT '1',
`created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
`updated_at` timestamp DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
`set_count` tinyint NOT NULL DEFAULT '1',
`course_id` varchar(36) DEFAULT NULL,
`mode` enum('light','open_book','notes','full') NOT NULL DEFAULT 'light',
`rules` json DEFAULT NULL,
`is_practice` tinyint(1) NOT NULL DEFAULT '0',
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_exam_teacher` (`teacher_id`),
KEY `fk_exam_course` (`course_id`),
CONSTRAINT `fk_exam_teacher` FOREIGN KEY (`teacher_id`) REFERENCES `users` (`id`),
CONSTRAINT `fk_exam_course` FOREIGN KEY (`course_id`) REFERENCES `courses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `questions` (
`id` varchar(36) NOT NULL,
`exam_id` varchar(36) NOT NULL,
`type` enum('mcq','fill_blank','paragraph') NOT NULL,
`question_text` text NOT NULL,
`points` decimal(6,2) NOT NULL DEFAULT '1',
`position` int NOT NULL,
`accepted_answers` json DEFAULT NULL,
`question_set` varchar(5) DEFAULT NULL,
`created_at` timestamp DEFAULT CURRENT_TIMESTAMP,
`needs_review` tinyint(1) NOT NULL DEFAULT '0',
KEY `idx_questions_exam` (`exam_id`,`position`),
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
CONSTRAINT `fk_question_exam` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `question_options` (
`id` varchar(36) NOT NULL,
`question_id` varchar(36) NOT NULL,
`option_text` text NOT NULL,
`is_correct` tinyint(1) NOT NULL DEFAULT '0',
`position` int NOT NULL,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_option_question` (`question_id`),
CONSTRAINT `fk_option_question` FOREIGN KEY (`question_id`) REFERENCES `questions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `notifications` (
`id` bigint NOT NULL AUTO_INCREMENT,
`user_id` varchar(36) NOT NULL,
`exam_id` varchar(36) DEFAULT NULL,
`type` varchar(30) NOT NULL,
`title` varchar(255) NOT NULL,
`body` varchar(500) DEFAULT NULL,
`link` varchar(255) DEFAULT NULL,
`read_at` datetime DEFAULT NULL,
`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
UNIQUE KEY `uq_notif_once` (`user_id`,`exam_id`,`type`),
KEY `idx_notif_user` (`user_id`,`read_at`,`created_at`),
KEY `fk_notif_exam` (`exam_id`),
CONSTRAINT `fk_notif_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_notif_exam` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `exam_attempts` (
`id` varchar(36) NOT NULL,
`exam_id` varchar(36) NOT NULL,
`student_id` varchar(36) NOT NULL,
`status` enum('ready','late_waiting','in_progress','submitted','banned') NOT NULL DEFAULT 'ready',
`joined_ready_at` datetime DEFAULT NULL,
`late_requested_at` datetime DEFAULT NULL,
`started_at` datetime DEFAULT NULL,
`submitted_at` datetime DEFAULT NULL,
`last_seen_at` datetime DEFAULT NULL,
`code_fails` tinyint NOT NULL DEFAULT '0',
`question_set` char(1) DEFAULT NULL,
`question_order` json DEFAULT NULL,
`ban_reason` varchar(255) DEFAULT NULL,
`session_token` char(64) DEFAULT NULL,
`review_status` enum('pending','clear','flagged','cheating') NOT NULL DEFAULT 'pending',
`review_note` text DEFAULT NULL,
`reviewed_at` datetime DEFAULT NULL,
`reviewed_by` varchar(36) DEFAULT NULL,
`practice_start` datetime DEFAULT NULL,
UNIQUE KEY `uq_attempt` (`exam_id`,`student_id`),
KEY `idx_attempt_exam` (`exam_id`,`status`),
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `fk_attempt_student` (`student_id`),
CONSTRAINT `fk_attempt_exam` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_attempt_student` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `entry_codes` (
`id` bigint NOT NULL AUTO_INCREMENT,
`exam_id` varchar(36) NOT NULL,
`student_id` varchar(36) DEFAULT NULL,
`kind` enum('exam','late','reconnect') NOT NULL,
`code` varchar(10) NOT NULL,
`expires_at` datetime NOT NULL,
`used_at` datetime DEFAULT NULL,
`created_by` varchar(36) DEFAULT NULL,
`created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_code_lookup` (`exam_id`,`kind`,`student_id`),
KEY `fk_code_student` (`student_id`),
CONSTRAINT `fk_code_exam` FOREIGN KEY (`exam_id`) REFERENCES `exams` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_code_student` FOREIGN KEY (`student_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `attempt_answers` (
`attempt_id` varchar(36) NOT NULL,
`question_id` varchar(36) NOT NULL,
`option_id` varchar(36) DEFAULT NULL,
`answer_text` text DEFAULT NULL,
`auto_score` decimal(6,2) DEFAULT NULL,
`score` decimal(6,2) DEFAULT NULL,
`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
PRIMARY KEY (`attempt_id`,`question_id`) /*T![clustered_index] CLUSTERED */,
KEY `fk_ans_question` (`question_id`),
CONSTRAINT `fk_ans_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts` (`id`) ON DELETE CASCADE,
CONSTRAINT `fk_ans_question` FOREIGN KEY (`question_id`) REFERENCES `questions` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `exam_events` (
`id` bigint NOT NULL AUTO_INCREMENT,
`attempt_id` varchar(36) NOT NULL,
`type` varchar(40) NOT NULL,
`level` enum('note','warning','serious') NOT NULL DEFAULT 'note',
`details` json DEFAULT NULL,
`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_event_attempt` (`attempt_id`,`created_at`),
CONSTRAINT `fk_event_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `snapshots` (
`id` bigint NOT NULL AUTO_INCREMENT,
`attempt_id` varchar(36) NOT NULL,
`kind` enum('camera','screen') NOT NULL,
`reason` varchar(30) NOT NULL DEFAULT 'random',
`image` mediumblob NOT NULL,
`taken_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_snap_attempt` (`attempt_id`,`taken_at`),
CONSTRAINT `fk_snap_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE `attempt_locks` (
`id` bigint NOT NULL AUTO_INCREMENT,
`attempt_id` varchar(36) NOT NULL,
`cause` varchar(30) NOT NULL DEFAULT 'fullscreen_exit',
`locked_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
`reason` text DEFAULT NULL,
`reason_at` datetime DEFAULT NULL,
`status` enum('waiting_reason','pending','approved','denied') NOT NULL DEFAULT 'waiting_reason',
`decided_at` datetime DEFAULT NULL,
`decided_by` varchar(36) DEFAULT NULL,
PRIMARY KEY (`id`) /*T![clustered_index] CLUSTERED */,
KEY `idx_lock_attempt` (`attempt_id`,`status`),
CONSTRAINT `fk_lock_attempt` FOREIGN KEY (`attempt_id`) REFERENCES `exam_attempts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;