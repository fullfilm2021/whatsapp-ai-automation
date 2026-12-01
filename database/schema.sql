/*M!999999\- enable the sandbox mode */ 
-- MariaDB dump 10.19  Distrib 10.11.10-MariaDB, for Linux (x86_64)
--
-- Host: localhost    Database: avinanda_wa
-- ------------------------------------------------------
-- Server version	10.11.10-MariaDB-log

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `ai_usage_logs`
--

-- DROP TABLE IF EXISTS `ai_usage_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `ai_usage_logs` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(100) DEFAULT NULL,
  `task_type` varchar(50) NOT NULL,
  `model_name` varchar(100) NOT NULL,
  `api_key_masked` varchar(64) NOT NULL,
  `voice_name` varchar(50) DEFAULT NULL,
  `prompt_tokens` int(11) NOT NULL DEFAULT 0,
  `candidates_tokens` int(11) NOT NULL DEFAULT 0,
  `total_tokens` int(11) NOT NULL DEFAULT 0,
  `latency_ms` int(11) NOT NULL DEFAULT 0,
  `status` enum('SUCCESS','FAILED','RATE_LIMITED') NOT NULL DEFAULT 'SUCCESS',
  `error_message` text DEFAULT NULL,
  `caller_jid` varchar(100) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_ai_model` (`model_name`),
  KEY `idx_ai_key` (`api_key_masked`),
  KEY `idx_ai_task` (`task_type`),
  KEY `idx_ai_status` (`status`),
  KEY `idx_ai_created` (`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=45 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `api_keys`
--

-- DROP TABLE IF EXISTS `api_keys`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `api_keys` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `name` varchar(128) NOT NULL,
  `api_key` varchar(32) NOT NULL,
  `rate_limit` int(11) NOT NULL DEFAULT 100,
  `permissions` text DEFAULT NULL,
  `status` enum('active','revoked') NOT NULL DEFAULT 'active',
  `last_used_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `api_key` (`api_key`),
  KEY `user_id` (`user_id`),
  CONSTRAINT `api_keys_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `broadcast_history`
--

-- DROP TABLE IF EXISTS `broadcast_history`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `broadcast_history` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `user_id` int(11) NOT NULL,
  `title` varchar(255) NOT NULL,
  `total_recipients` int(11) NOT NULL DEFAULT 0,
  `success_count` int(11) NOT NULL DEFAULT 0,
  `fail_count` int(11) NOT NULL DEFAULT 0,
  `status` enum('SCHEDULED','PROCESSING','PAUSED','COMPLETED','CANCELLED','FAILED') NOT NULL DEFAULT 'SCHEDULED',
  `scheduled_at` datetime NOT NULL DEFAULT current_timestamp(),
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_broadcast_queue` (`status`,`scheduled_at`),
  KEY `idx_broadcast_sess` (`session_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `chat_memory`
--

-- DROP TABLE IF EXISTS `chat_memory`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `chat_memory` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `phone_number` varchar(64) NOT NULL,
  `message_id` varchar(128) DEFAULT NULL,
  `message_timestamp` bigint(20) DEFAULT NULL,
  `role` enum('user','model') NOT NULL,
  `message_type` varchar(32) NOT NULL DEFAULT 'text',
  `message` longtext NOT NULL,
  `file_path` text DEFAULT NULL,
  `file_name` varchar(255) DEFAULT NULL,
  `mime_type` varchar(128) DEFAULT NULL,
  `file_size` int(11) DEFAULT NULL,
  `quoted_message_id` varchar(128) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_session_phone` (`session_id`,`phone_number`),
  KEY `idx_phone` (`phone_number`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_memory_lookup` (`session_id`,`phone_number`,`id`),
  KEY `idx_msg_id` (`message_id`),
  KEY `idx_quoted_msg_id` (`quoted_message_id`),
  UNIQUE KEY `uniq_sess_msg` (`session_id`,`message_id`)
) ENGINE=InnoDB AUTO_INCREMENT=1627 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `contacts`
--

-- DROP TABLE IF EXISTS `contacts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `contacts` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `jid` varchar(128) NOT NULL,
  `lid` varchar(128) DEFAULT NULL,
  `name` varchar(128) DEFAULT NULL,
  `notify_name` varchar(128) DEFAULT NULL,
  `verified_name` varchar(128) DEFAULT NULL,
  `img_url` varchar(512) DEFAULT NULL,
  `status_text` text DEFAULT NULL,
  `is_business` tinyint(1) NOT NULL DEFAULT 0,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_sess_contact` (`session_id`,`jid`),
  KEY `idx_contacts_lid` (`session_id`,`lid`)
) ENGINE=InnoDB AUTO_INCREMENT=14995 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `devices`
--

-- DROP TABLE IF EXISTS `devices`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `devices` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `platform` varchar(64) DEFAULT NULL,
  `pushname` varchar(128) DEFAULT NULL,
  `user_agent` text DEFAULT NULL,
  `last_seen` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_device_sess` (`session_id`)
) ENGINE=InnoDB AUTO_INCREMENT=238 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `gemini_key_metrics`
--

-- DROP TABLE IF EXISTS `gemini_key_metrics`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `gemini_key_metrics` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `api_key_masked` varchar(64) NOT NULL,
  `total_calls` int(11) NOT NULL DEFAULT 0,
  `success_count` int(11) NOT NULL DEFAULT 0,
  `fail_count` int(11) NOT NULL DEFAULT 0,
  `last_model_used` varchar(64) DEFAULT NULL,
  `last_used_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `last_error` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `api_key_masked` (`api_key_masked`),
  KEY `idx_key_usage` (`total_calls`,`last_used_at`)
) ENGINE=InnoDB AUTO_INCREMENT=37 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `groups`
--

-- DROP TABLE IF EXISTS `groups`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `groups` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `group_jid` varchar(128) NOT NULL,
  `subject` varchar(255) NOT NULL,
  `owner` varchar(128) DEFAULT NULL,
  `subject_time` bigint(20) DEFAULT NULL,
  `creation` bigint(20) DEFAULT NULL,
  `desc` text DEFAULT NULL,
  `participants_count` int(11) NOT NULL DEFAULT 0,
  `metadata_json` longtext DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_sess_group` (`session_id`,`group_jid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `ignored_numbers`
--

-- DROP TABLE IF EXISTS `ignored_numbers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `ignored_numbers` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) DEFAULT 1,
  `phone_number` varchar(64) NOT NULL,
  `note` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_user_phone` (`user_id`,`phone_number`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_alert_logs`
--

-- DROP TABLE IF EXISTS `job_alert_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `job_alert_logs` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `subscriber_id` bigint(20) NOT NULL,
  `phone_number` varchar(32) NOT NULL,
  `job_title` varchar(255) NOT NULL,
  `doc_id` int(11) DEFAULT NULL,
  `source_type` varchar(64) NOT NULL DEFAULT 'knowledge_base',
  `sent_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_sub_job` (`subscriber_id`,`job_title`(120)),
  KEY `idx_session_sent` (`session_id`,`sent_at`)
) ENGINE=InnoDB AUTO_INCREMENT=335 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `job_subscribers`
--

-- DROP TABLE IF EXISTS `job_subscribers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `job_subscribers` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `phone_number` varchar(32) NOT NULL,
  `user_jid` varchar(128) NOT NULL,
  `name` varchar(128) DEFAULT NULL,
  `is_active` tinyint(1) NOT NULL DEFAULT 1,
  `subscribed_at` datetime NOT NULL DEFAULT current_timestamp(),
  `unsubscribed_at` datetime DEFAULT NULL,
  `last_alert_sent_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_session_phone` (`session_id`,`phone_number`),
  KEY `idx_session_active` (`session_id`,`is_active`)
) ENGINE=InnoDB AUTO_INCREMENT=39 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `knowledge_base_chunks`
--

-- DROP TABLE IF EXISTS `knowledge_base_chunks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `knowledge_base_chunks` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `document_id` int(11) NOT NULL,
  `document_title` varchar(255) NOT NULL,
  `page_number` int(11) DEFAULT 1,
  `chunk_index` int(11) DEFAULT 0,
  `content` text NOT NULL,
  `embedding_json` longtext NOT NULL,
  `token_count` int(11) DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_kb_chunk_doc` (`document_id`),
  KEY `idx_kb_chunk_page` (`document_id`,`page_number`),
  CONSTRAINT `fk_kb_chunks_doc` FOREIGN KEY (`document_id`) REFERENCES `knowledge_base_documents` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=2040 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `knowledge_base_documents`
--

-- DROP TABLE IF EXISTS `knowledge_base_documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `knowledge_base_documents` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) DEFAULT NULL,
  `is_admin_accessible` tinyint(1) DEFAULT 0,
  `title` varchar(255) NOT NULL,
  `original_filename` varchar(255) NOT NULL,
  `file_path` varchar(500) NOT NULL,
  `source_url` varchar(500) DEFAULT NULL,
  `file_size` bigint(20) DEFAULT 0,
  `doc_type` varchar(20) DEFAULT 'pdf',
  `total_pages` int(11) DEFAULT 1,
  `total_chunks` int(11) DEFAULT 0,
  `status` enum('pending','processing','indexed','failed') DEFAULT 'pending',
  `error_message` text DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `updated_at` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_kb_doc_status` (`status`),
  KEY `idx_kb_doc_type` (`doc_type`),
  KEY `idx_kb_user_id` (`user_id`),
  KEY `idx_kb_admin_acc` (`is_admin_accessible`)
) ENGINE=InnoDB AUTO_INCREMENT=366 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `media_history`
--

-- DROP TABLE IF EXISTS `media_history`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `media_history` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `file_name` varchar(255) NOT NULL,
  `original_name` varchar(255) NOT NULL,
  `mime_type` varchar(128) NOT NULL,
  `file_size` bigint(20) NOT NULL,
  `storage_path` varchar(512) NOT NULL,
  `public_url` varchar(512) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_media_sess_time` (`session_id`,`created_at`),
  KEY `idx_media_created` (`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=7 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `message_templates`
--

-- DROP TABLE IF EXISTS `message_templates`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `message_templates` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `name` varchar(128) NOT NULL,
  `content` text NOT NULL,
  `variables` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `user_id` (`user_id`),
  CONSTRAINT `message_templates_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `messages`
--

-- DROP TABLE IF EXISTS `messages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `messages` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `message_id` varchar(128) NOT NULL,
  `jid` varchar(128) NOT NULL,
  `sender` varchar(128) DEFAULT NULL,
  `from_me` tinyint(1) NOT NULL DEFAULT 0,
  `message_type` varchar(32) NOT NULL DEFAULT 'text',
  `content` text DEFAULT NULL,
  `media_url` varchar(512) DEFAULT NULL,
  `status` enum('PENDING','SENT','DELIVERED','READ','FAILED') NOT NULL DEFAULT 'PENDING',
  `timestamp` bigint(20) NOT NULL,
  `raw_payload` longtext DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_session_msg` (`session_id`,`message_id`),
  KEY `idx_jid` (`jid`),
  KEY `idx_status` (`status`),
  KEY `idx_session_jid_time` (`session_id`,`jid`,`timestamp`),
  KEY `idx_timestamp` (`timestamp`)
) ENGINE=InnoDB AUTO_INCREMENT=5709 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `nsou_archive_chunks`
--

-- DROP TABLE IF EXISTS `nsou_archive_chunks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `nsou_archive_chunks` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `archive_id` bigint(20) NOT NULL,
  `document_title` varchar(500) NOT NULL,
  `page_number` int(11) DEFAULT 1,
  `chunk_index` int(11) DEFAULT 0,
  `content` text NOT NULL,
  `embedding_json` longtext NOT NULL,
  `token_count` int(11) DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_nsou_arch_chunk_doc` (`archive_id`),
  CONSTRAINT `fk_nsou_arch_chunks_doc` FOREIGN KEY (`archive_id`) REFERENCES `nsou_archives` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `nsou_archives`
--

-- DROP TABLE IF EXISTS `nsou_archives`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `nsou_archives` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `original_document_id` int(11) DEFAULT NULL,
  `source_url` varchar(500) DEFAULT NULL,
  `title` varchar(500) NOT NULL,
  `category` varchar(50) DEFAULT 'General',
  `original_filename` varchar(255) DEFAULT NULL,
  `file_path` varchar(500) DEFAULT NULL,
  `file_size` bigint(20) DEFAULT 0,
  `total_chunks` int(11) DEFAULT 0,
  `content` longtext DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `archived_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_nsou_archive_created` (`created_at`),
  KEY `idx_nsou_archive_url` (`source_url`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `pib_archive_chunks`
--

-- DROP TABLE IF EXISTS `pib_archive_chunks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `pib_archive_chunks` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `archive_id` bigint(20) NOT NULL,
  `document_title` varchar(500) NOT NULL,
  `page_number` int(11) DEFAULT 1,
  `chunk_index` int(11) DEFAULT 0,
  `content` text NOT NULL,
  `embedding_json` longtext NOT NULL,
  `token_count` int(11) DEFAULT 0,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_pib_arch_chunk_doc` (`archive_id`),
  CONSTRAINT `fk_pib_arch_chunks_doc` FOREIGN KEY (`archive_id`) REFERENCES `pib_archives` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `pib_archives`
--

-- DROP TABLE IF EXISTS `pib_archives`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `pib_archives` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `original_document_id` int(11) DEFAULT NULL,
  `prid` varchar(50) NOT NULL,
  `title` varchar(500) NOT NULL,
  `original_filename` varchar(255) DEFAULT NULL,
  `file_path` varchar(500) DEFAULT NULL,
  `file_size` bigint(20) DEFAULT 0,
  `total_chunks` int(11) DEFAULT 0,
  `content` longtext DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT current_timestamp(),
  `archived_at` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_pib_archive_prid` (`prid`),
  KEY `idx_pib_archive_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `print_orders`
--

-- DROP TABLE IF EXISTS `print_orders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `print_orders` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `order_id` varchar(32) NOT NULL,
  `session_id` varchar(64) NOT NULL,
  `phone_number` varchar(64) NOT NULL,
  `file_name` varchar(255) NOT NULL,
  `original_name` varchar(255) NOT NULL,
  `mime_type` varchar(128) NOT NULL,
  `file_size` bigint(20) NOT NULL DEFAULT 0,
  `public_url` varchar(512) NOT NULL,
  `storage_path` varchar(512) NOT NULL,
  `notes` text DEFAULT NULL,
  `status` enum('PENDING','PRINTED','COMPLETED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `order_id` (`order_id`),
  KEY `idx_order_phone` (`phone_number`),
  KEY `idx_order_status` (`status`)
) ENGINE=InnoDB AUTO_INCREMENT=113 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `queue_jobs`
--

-- DROP TABLE IF EXISTS `queue_jobs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `queue_jobs` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `job_type` varchar(64) NOT NULL,
  `payload` longtext NOT NULL,
  `priority` int(11) NOT NULL DEFAULT 0,
  `status` enum('PENDING','PROCESSING','PAUSED','COMPLETED','CANCELLED','FAILED') NOT NULL DEFAULT 'PENDING',
  `attempts` int(11) NOT NULL DEFAULT 0,
  `max_attempts` int(11) NOT NULL DEFAULT 3,
  `scheduled_at` datetime NOT NULL DEFAULT current_timestamp(),
  `processed_at` datetime DEFAULT NULL,
  `error_message` text DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_queue_status` (`status`,`scheduled_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `reminders`
--

-- DROP TABLE IF EXISTS `reminders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `reminders` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `user_id` int(11) DEFAULT NULL,
  `user_jid` varchar(128) NOT NULL,
  `phone_number` varchar(64) DEFAULT NULL,
  `task_text` text NOT NULL,
  `remind_at` datetime NOT NULL,
  `remind_at_ms` bigint(20) NOT NULL,
  `is_recurring` tinyint(1) NOT NULL DEFAULT 0,
  `recurrence_pattern` varchar(50) DEFAULT NULL,
  `status` enum('pending','triggered','snoozed','completed','cancelled') NOT NULL DEFAULT 'pending',
  `delivery_mode` enum('text','voice_note') NOT NULL DEFAULT 'text',
  `triggered_at` datetime DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_status_remind_at` (`status`,`remind_at_ms`),
  KEY `idx_user_jid` (`user_jid`),
  KEY `idx_user_id` (`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=24 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `sessions`
--

-- DROP TABLE IF EXISTS `sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `sessions` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `user_id` int(11) NOT NULL,
  `name` varchar(128) NOT NULL,
  `phone_number` varchar(32) DEFAULT NULL,
  `status` enum('DISCONNECTED','CONNECTING','CONNECTED') NOT NULL DEFAULT 'DISCONNECTED',
  `qr_code` text DEFAULT NULL,
  `pairing_code` varchar(16) DEFAULT NULL,
  `webhook_url` varchar(512) DEFAULT NULL,
  `webhook_secret` varchar(128) DEFAULT NULL,
  `auto_reply` tinyint(1) NOT NULL DEFAULT 0,
  `auto_read` tinyint(1) NOT NULL DEFAULT 0,
  `auto_reject_calls` tinyint(1) NOT NULL DEFAULT 0,
  `gemini_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `gemini_api_key` text DEFAULT NULL,
  `job_alert_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `tts_enabled` tinyint(1) NOT NULL DEFAULT 1,
  `custom_prompt` longtext DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `session_id` (`session_id`),
  KEY `user_id` (`user_id`),
  CONSTRAINT `sessions_ibfk_1` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `settings`
--

-- DROP TABLE IF EXISTS `settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `settings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `key_name` varchar(128) NOT NULL,
  `key_value` longtext DEFAULT NULL,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `key_name` (`key_name`)
) ENGINE=InnoDB AUTO_INCREMENT=74 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `special_greeting_logs`
--

-- DROP TABLE IF EXISTS `special_greeting_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `special_greeting_logs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `greeting_id` int(11) NOT NULL,
  `session_id` varchar(64) NOT NULL,
  `phone_number` varchar(64) NOT NULL,
  `sent_date` date NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_greeting_sess_phone_date` (`greeting_id`,`session_id`,`phone_number`,`sent_date`),
  KEY `idx_lookup` (`session_id`,`phone_number`,`sent_date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `special_greetings`
--

-- DROP TABLE IF EXISTS `special_greetings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `special_greetings` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL DEFAULT 1,
  `session_id` varchar(64) NOT NULL DEFAULT 'all',
  `title` varchar(191) NOT NULL,
  `target_date` date NOT NULL,
  `message_text` text DEFAULT NULL,
  `media_url` varchar(512) DEFAULT NULL,
  `delay_minutes` int(11) NOT NULL DEFAULT 0,
  `post_to_status` tinyint(1) NOT NULL DEFAULT 1,
  `status_posted_date` varchar(10) DEFAULT NULL,
  `status` enum('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_target_date` (`target_date`,`status`,`session_id`,`delay_minutes`),
  KEY `idx_user_date` (`user_id`,`target_date`),
  KEY `idx_target_date_delay` (`target_date`,`status`,`session_id`,`delay_minutes`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `status_saver_settings`
--

-- DROP TABLE IF EXISTS `status_saver_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `status_saver_settings` (
  `session_id` varchar(64) NOT NULL,
  `is_enabled` tinyint(1) NOT NULL DEFAULT 1,
  `auto_download_images` tinyint(1) NOT NULL DEFAULT 1,
  `auto_download_videos` tinyint(1) NOT NULL DEFAULT 1,
  `target_mode` enum('all','whitelist') NOT NULL DEFAULT 'all',
  `whitelist_numbers` text DEFAULT NULL,
  `incognito_mode` tinyint(1) NOT NULL DEFAULT 1,
  `auto_delete_days` int(11) NOT NULL DEFAULT 7,
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `user_summaries`
--

-- DROP TABLE IF EXISTS `user_summaries`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `user_summaries` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL DEFAULT '',
  `phone_number` varchar(64) NOT NULL,
  `summary` longtext NOT NULL,
  `message_count` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_session_phone` (`session_id`,`phone_number`),
  KEY `idx_summary_phone` (`phone_number`)
) ENGINE=InnoDB AUTO_INCREMENT=352 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `users`
--

-- DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `users` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `username` varchar(64) NOT NULL,
  `email` varchar(128) NOT NULL,
  `password` varchar(255) NOT NULL,
  `role` enum('admin','user') NOT NULL DEFAULT 'user',
  `country` enum('IN','BD','OTHER') NOT NULL DEFAULT 'IN',
  `phone_number` varchar(32) DEFAULT NULL,
  `subscription_plan` varchar(32) NOT NULL DEFAULT 'trial',
  `trial_ends_at` datetime DEFAULT NULL,
  `subscription_ends_at` datetime DEFAULT NULL,
  `currency` enum('INR','BDT') NOT NULL DEFAULT 'INR',
  `gemini_api_key` text DEFAULT NULL,
  `status` enum('active','inactive','suspended','banned') NOT NULL DEFAULT 'active',
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  `updated_at` datetime NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `email` (`email`)
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `webhook_logs`
--

-- DROP TABLE IF EXISTS `webhook_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `webhook_logs` (
  `id` bigint(20) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `event` varchar(64) NOT NULL,
  `url` varchar(512) NOT NULL,
  `status_code` int(11) DEFAULT NULL,
  `payload` longtext DEFAULT NULL,
  `response` text DEFAULT NULL,
  `duration_ms` int(11) DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  KEY `idx_webhook_sess_time` (`session_id`,`created_at`),
  KEY `idx_webhook_created` (`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=16 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `whatsapp_statuses`
--

-- DROP TABLE IF EXISTS `whatsapp_statuses`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE IF NOT EXISTS `whatsapp_statuses` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `session_id` varchar(64) NOT NULL,
  `message_id` varchar(128) NOT NULL,
  `sender_jid` varchar(128) NOT NULL,
  `sender_phone` varchar(32) NOT NULL,
  `sender_name` varchar(191) DEFAULT NULL,
  `media_type` enum('image','video','text') NOT NULL DEFAULT 'image',
  `file_path` varchar(512) DEFAULT NULL,
  `file_name` varchar(255) DEFAULT NULL,
  `mime_type` varchar(128) DEFAULT NULL,
  `file_size` bigint(20) DEFAULT NULL,
  `caption` text DEFAULT NULL,
  `timestamp` bigint(20) NOT NULL,
  `created_at` datetime NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_session_msg` (`session_id`,`message_id`),
  KEY `idx_session_sender` (`session_id`,`sender_phone`),
  KEY `idx_created_at` (`created_at`),
  KEY `idx_media_type` (`media_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-09-12 22:41:21
