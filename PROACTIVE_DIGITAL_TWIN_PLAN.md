# 🔮 Proactive Digital Twin & Predictive AI Architecture Plan
**Target System:** WhatsApp REST API Platform (`wa-main`)  
**AI Engine:** Google Gemini Flash Lite (Free Tier Optimized)  
**Creation Date:** October 2026  
**Status:** Approved for Implementation  

---

## 1. Executive Summary & Paradigm Shift

Current WhatsApp bots are **100% Reactive**: they remain idle in the database until a human customer initiates a conversation. 

The **Proactive Digital Twin & Predictive AI** transforms this into an **Active Lifecycle State Machine**:
* The system silently models each customer's real-world lifecycle events (pending exams, train tickets, document expiries).
* A zero-token background watcher tracks real-time status changes and deadlines.
* The system proactively reaches out via WhatsApp with tailored, warm notifications (text or Edge TTS voice notes) **before the customer even asks**.

---

## 2. Gemini Free Tier Quota & Rate Limit Analysis

Based on Google AI Studio Free Tier telemetry:
* **Gemini 3.5 Flash Lite / 3.1 Flash Lite:**
  * **RPM (Requests Per Minute):** 15 RPM
  * **RPD (Requests Per Day):** 500 RPD
  * **TPM (Tokens Per Minute):** 250,000 TPM
* **Gemini 3.8 Flash:**
  * **RPD:** 20 RPD (Reserved for complex utility reasoning)

### Zero-Waste Hybrid Architecture (Math Breakdown)
| Pipeline Step | Engine | Quota / Token Cost | Explanation |
| :--- | :--- | :--- | :--- |
| **1. Entity Extraction** | Gemini + Regex | **0 Extra RPD** | Piggybacked onto existing `memoryService.summarizeUserMemory()` calls. No extra API requests. |
| **2. Status Monitoring** | Node.js + MySQL | **0 RPD (0 Tokens)** | PNR checks run via HTTP API (`pnr.service.js`); admit card & expiry checks run via MySQL queries. |
| **3. Proactive Delivery** | Gemini Flash Lite | **5 - 15 RPD** | Only triggers when a concrete event changes (e.g., RAC becomes CNF). |
| **Total Daily Cost** | **Hybrid** | **~2% - 3% of 500 RPD** | **485+ RPD (97%)** remains untouched for live customer chat! |

---

## 3. Core Tracked Domains & Entity Recognition

The system recognizes and tracks three primary high-value domains:

### A. Railway PNR & Live Journey Guard (`PNR_TRACKER`)
* **Detection:** 10-digit number matching regex `/\b([2-8]\d{2}[-\s]?\d{7})\b/` coupled with journey/train context keywords.
* **Tracking:** Polled periodically via `services/pnr.service.js` (Zero LLM tokens).
* **Triggers:**
  * Waitlist/RAC status converts to `CNF` (Confirmed) with Coach and Berth allocation.
  * Chart Prepared notification (4 hours before train departure).
  * Significant train delay (> 1 hour) on travel date.

### B. Government Exam & Admit Card Hunter (`EXAM_TRACKER`)
* **Detection:** Mentions of state/national recruitment exams (e.g., WBP Constable, WBPSC Food SI, Clerkship, SSC GD, Primary TET) or existing application tags in `officeCustomer.service.js`.
* **Tracking:** When `pibScraperService` or admin uploads a new notice to the Knowledge Base with category `admit_card` or `exam_date`.
* **Triggers:**
  * Official admit card download link goes live.
  * Exam date announcement and venue guidelines.

### C. Certificate & Document Validity Guard (`CERTIFICATE_VALIDITY`)
* **Detection:** OCR reading of "Date of Issue" via Gemini Vision or customer conversation regarding annual certificates:
  * **OBC-NCL / EWS:** Expires annually on March 31st (financial year renewal).
  * **Trade License:** Annual renewal cycle.
  * **Learner Driving License:** Valid strictly for 6 months.
  * **Vehicle Insurance / PUC:** 6-month / 1-year validity.
* **Tracking:** MySQL daily date comparison (`WHERE expiry_date <= DATE_ADD(CURDATE(), INTERVAL 15 DAY)`).
* **Triggers:**
  * Proactive warning 15 days and 3 days before expiry, offering instant shop renewal assistance.

---

## 4. Database Schema Upgrade

Expand the existing `user_summaries` table (`database/schema.sql`, line 725):

```sql
-- Add structured digital twin events JSON column to user_summaries
ALTER TABLE `user_summaries` 
ADD COLUMN `active_events_json` JSON NULL 
AFTER `summary`;

-- Fast lookup index for active tracking phone numbers
CREATE INDEX `idx_summary_events` ON `user_summaries` (`phone_number`);
```

### Structured JSON Data Specification (`active_events_json`)
```json
{
  "pnr_trackers": [
    {
      "pnr": "6524189021",
      "train_name": "Puri Express",
      "travel_date": "2026-11-04",
      "last_status": "RAC 12",
      "is_active": true
    }
  ],
  "exam_trackers": [
    {
      "exam_name": "WBP Constable 2026",
      "application_no": "WBP876543",
      "status": "WAITING_FOR_ADMIT",
      "is_active": true
    }
  ],
  "certificate_validity": [
    {
      "doc_type": "OBC_NCL",
      "issue_date": "2023-05-14",
      "expiry_date": "2024-03-31",
      "status": "EXPIRED_NEEDS_RENEWAL",
      "notified": false
    }
  ]
}
```

---

## 5. Architectural Implementation Blueprint

```mermaid
flowchart TD
    subgraph Ingestion["1. Piggybacked Ingestion"]
        Chat["Customer Regular WhatsApp Chat"] --> GeminiSummary["memoryService.summarizeUserMemory()"]
        GeminiSummary -->|Outputs Summary + JSON Block| ParseJSON["Parse Twin Entities"]
        ParseJSON --> SaveDB[("MySQL: user_summaries.active_events_json")]
    end

    subgraph Watcher["2. Autonomous Zero-Token Watcher"]
        CronTicker["predictiveTwin.service.js (Runs 3x Daily)"]
        CronTicker --> CheckPNR["HTTP PNR API (pnr.service.js)"]
        CronTicker --> CheckKB["Match KB New Notices against exam_trackers"]
        CronTicker --> CheckExpiry["SQL Check: expiry_date <= NOW + 15 Days"]
    end

    subgraph Delivery["3. Proactive Dispatch Engine"]
        EventDetected{"Event Condition Triggered?"}
        CheckPNR --> EventDetected
        CheckKB --> EventDetected
        CheckExpiry --> EventDetected
        
        EventDetected -->|No| Sleep["Do Nothing (0 Tokens Used)"]
        EventDetected -->|Yes| JitterQueue["Jitter Delay Queue (10s - 15s)"]
        JitterQueue --> QuotaGuard{"Daily Calls < 450?"}
        QuotaGuard -->|Yes| GeminiDraft["Gemini 3.5 Flash Lite Drafts Warm Bengali Message"]
        QuotaGuard -->|No - Safe Mode| FallbackTemplate["Standard Formatted Template (0 Tokens)"]
        GeminiDraft --> BaileysSend["Baileys sendTextMessage() / Voice Note"]
        FallbackTemplate --> BaileysSend
        BaileysSend --> UserWA["Customer Receives WhatsApp Alert"]
    end
```

---

## 6. SRE & Safety Guardrails

1. **RPM Rate Limit Guard:**
   * Gemini 3.5 Flash Lite allows 15 RPM.
   * Proactive messages are spaced out with a **10s to 15s random jitter delay**, capping outbound AI calls to **2–4 requests per minute** (well beneath 15 RPM).
2. **Fail-Safe Quota Circuit Breaker:**
   * If daily total API calls reach **450 / 500 (90%)**, proactive background generation pauses and seamlessly switches to static templates. Live customer chat is never interrupted.
3. **Anti-Spam & WhatsApp Reputation Guard:**
   * Messages are strictly 1-to-1, highly relevant, and capped at a maximum of **1 proactive message per customer per 48 hours**.
   * Promotes high customer engagement (thank you replies and reactions), elevating the WhatsApp sender's reputation score.

---

## 7. Business & Operational Value

* **Customer Retention:** Transforms a standard transactional chat system into a personalized AI assistant.
* **Direct Revenue Generation:** Automatically drives paid renewals for certificates, trade licenses, and form submissions without marketing expense.
* **Operator Relief:** Eliminates repetitive inquiry phone calls regarding admit card availability and ticket confirmation status.

