# Workspace Guidelines & Auto-Git Sync

## Automated Git Commit & Push Rule
- **Mandatory Git Sync**: Whenever any code, configuration, or documentation change is made to this repository:
  1. Verify changes with tests/syntax check if applicable (`node -c <file>`).
  2. Stage modified files with `git add <files>` (or `git add .` while respecting `.gitignore`).
  3. Commit changes with a clean, concise descriptive commit message:
     `git commit -m "feat/fix: <description of changes>"`
  4. Automatically push to the remote repository on GitHub:
     `git push origin main`
- **Security Guardrail**:
  - Never commit `.env` or sensitive session/credential directories (`sessions/`, `auth_info/`, `storage/`).
  - Keep `.env` strictly protected and hidden at all times.

## Public Changelog Rule (`/changelog`)
- **Mandatory Changelog Sync**: Whenever any user-facing feature, SaaS improvement, or bug fix is implemented:
  1. Prepend a new versioned entry (`version`, `date`, `category`: `"new" | "improved" | "fixed"`, `title`, `summary`, `highlights`) to `public/changelog.json`.
  2. Keep entries SaaS-focused (do not expose internal admin/Cyber Cafe tools or sensitive infrastructure/security details).
  3. Validate `public/changelog.json` with `JSON.parse` before committing and pushing.

## AI Model Selection & Guidelines
- **Deprecated / Outdated / Zero-Quota Models (কখনোই ব্যবহার বা সাজেস্ট করা যাবে না)**:
  - **Gemini 1.5** (`gemini-1.5-flash`, `gemini-1.5-pro` ইত্যাদি) মডেলগুলো এখন সম্পূর্ণ **আউটডেটেড (Outdated)**। প্রজেক্টে কখনোই Gemini 1.5 রেফার বা ব্যবহার করা যাবে না।
  - **Gemini 2.0** (`gemini-2.0-flash`, `gemini-2.0-flash-lite` ইত্যাদি) মডেলগুলোর ফ্রি টিয়ারে কোনো কোটা নেই (0/0 RPM, 0 RPD)। এগুলো সম্পূর্ণ বাদ।
  - **Gemini 2.5** (`gemini-2.5-flash`, `gemini-2.5-flash-lite` ইত্যাদি) মডেলগুলো গুগল এপিআই থেকে নতুন ব্যবহারকারীদের জন্য বন্ধ করে দিয়েছে (404: No longer available to new users)। গুগল অফিশিয়ালি এদের পরিবর্তে `gemini-3.5-flash-lite` এবং `gemini-3.8-flash` ব্যবহারের নির্দেশ দিয়েছে।

- **Active & Approved Models (সিস্টেমে সক্রিয় ও ফ্রি-টিয়ারে কোটাযুক্ত মডেলসমূহ)**:
  - **Ultra-High Quota Flash-Lite (দৈনন্দিন সাধারণ কাজ ও চ্যাট - 15 RPM / 250K TPM / 500 RPD):**
    - `gemini-3.5-flash-lite` (15 RPM / 500 RPD)
    - `gemini-3.1-flash-lite` (15 RPM / 500 RPD)
    - `gemini-flash-lite-latest` (Dynamic Alias)
  - **Standard Flash Series (দ্রুত রেসপন্স ও মিডিয়া চ্যাট - 5 RPM / 250K TPM / 20 RPD):**
    - `gemini-3.8-flash`
    - `gemini-3.7-flash`
    - `gemini-3.6-flash`
    - `gemini-3.5-flash`
    - `gemini-3-flash-preview`
    - `gemini-flash-latest` (Dynamic Alias)
  - **Intent Classification & Decision Routing (Decisions API - 200 RPM / 50K TPM / 10,000 RPD):**
    - `gemini-decision-1` (Zero output token, 150ms latency)
  - **Offline Analytics & Deep Summary Generation (30 RPM / 16K TPM / 14,400 RPD):**
    - `models/gemma-4-31b-it` (Gemma 4 31B)
  - **Deep Reasoning, Long Context & Document Analysis (1M Context / Adjustable Thinking):**
    - `gemini-4-hydrogen` (5 RPM / 20 RPD)
  - **Audio Transcription (ভয়েস নোট ও অডিও প্রসেসিং):**
    - `gemini-3.5-transcribe` (3 RPM / 25 RPD)
  - **Vector Embeddings (ডকুমেন্ট RAG ও নলেজবেস ইনডেক্সিং):**
    - `gemini-embedding-2` (100 RPM / 1,000 RPD)
