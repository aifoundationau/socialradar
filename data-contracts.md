# AdRadarHQ Data Contracts

> Single source of truth for every schema and payload. The runtime enforcement lives in
> [`src/lib/contracts.ts`](src/lib/contracts.ts) (Zod, `.strict()` ≡ `additionalProperties: false`).
> Any change here MUST be mirrored there in the same commit.

## Global Rules

- **Strict objects:** every schema rejects unknown keys (`additionalProperties: false`).
- **Integers only:** all token values (`tokenBalance`, `delta`, `balanceAfter`, costs) are integers. Server code wraps every computed value with `Math.round()` and validates with `z.number().int()`.
- **Timestamps:** ISO-8601 UTC strings (`new Date().toISOString()`).
- **Sanitization:** user-supplied free text is trimmed, control characters are stripped, and length is capped. URLs must be `https://`.
- **Australian Privacy Act 1988 (APPs):** collect only what the feature needs (APP 3). No sensitive information (APP 3.3) is stored. Email is the only PII on `UserDoc`. Users can request deletion (APP 13), which cascades to `brands`, `remixes`, and anonymises `token_transactions` (`uid` replaced with a hash, kept for financial record keeping).
- **Write authority:** `users/*`, `users/{uid}/brands/*`, `token_transactions/*`, `radar_cache/*`, `normalized_ads/*` and `remixes/*` are written **only** by the Firebase Admin SDK on the server. Client SDK access is read-only and scoped to the owner via Firestore rules (`firestore.rules`); `radar_cache` and `normalized_ads` are not client-readable at all.
- **Idempotency:** every mutating API call accepts an `x-idempotency-key` header (`^[A-Za-z0-9_-]{8,128}$`). The key becomes the deterministic `txId`, so a retried request never double-charges. A key only replays the identical charge (same uid, action type and `referenceId`); reusing it for anything else, or replaying a refunded key, returns `409`.

## 1. UserAuth & Token Ledger (`users/{uid}` & `token_transactions/{txId}`)

### Roles (`users/{uid}` — not Firebase custom claims)
The Firebase project, and so its Auth accounts and custom claims, is shared with other apps. Ad Radar therefore never reads or writes custom claims for authorization. A caller's roles are the `role` / `roles` (and `isAdAgent`) fields on their `users/{uid}` document in the `ad-radar` database, which only the server writes, and which only Super Admin can set to Main Admin (`admin`). `verifyRequest` reads that document on every API call and the Firestore rules read it in `isMainAdmin()`, so an appointment or removal applies immediately. `verifyRequest` returns the resolved roles in this shape (`caller.claims`):
```json
{
  "role": "superadmin" | "admin" | "ad_agent" | "moderator" | "agency" | "supporter" | "user",
  "roles"?: ("superadmin" | "admin" | "ad_agent" | "moderator" | "agency" | "supporter")[],
  "tier": "supporter" | "starter" | "growth" | "agency",
  "isSuperAdmin"?: boolean,
  "admin"?: boolean,
  "superadmin"?: boolean
}
```
- **Superadmin Authority:** Strictly restricted to the Firebase database admin email (`davidrobertson.info@gmail.com` / `support@aifoundation.net.au` or configured via `FIREBASE_DATABASE_ADMIN_EMAIL`). Super Admin has access to all 8 admin control suites: Currency Controls, Service Pricing, Token Packs (CRUD), Redistributive Ledger, User Messages & 7-Year Archive, RBAC Matrix & Role Assignments, FAQ Development, and Developer Diagnostics.
- **SuperAdmin Free Rule:** SuperAdmin (`isSuperAdmin === true`) never pays for use — every product, service, search filter, AI remix, regeneration, remixed ad text, `.txt` download, Library item unlock, community Brand clone, Customize brief submission, and Customize AI Agent Assistant call has an effective cost of `0` tokens (`Free`) on both the server (`withTokenGate` and `isChargingEnabled`) and the client UI, never deducts tokens, and is never blocked by `INSUFFICIENT_TOKENS` even when `tokenBalance === 0`.
- **Superadmin "Act As Role" Simulation:** The Super Admin can dynamically view and act as all other roles (`admin`, `supporter`) throughout the application:
  - *Super Admin View (`superadmin`):* Full 8-tab governance and control.
  - *Main Admin View (`admin`):* Simulates the exact 5-tab Main Admin Panel, Main Admin badge, and operational controls.
  - *Supporter View (`supporter`):* Simulates the exact 3-tab Supporter Admin Panel (Tokens, Buy More Tokens, Messages only), Supporter badge, and customer navigation.
  - Dynamic notification banner in the top navigation and 1-click "Return to Super Admin" reset in the header, account menu, and modals.
- **Main Admin Authority (`role: "admin"`):** Operational administrators whom Super Admin has manually assigned the `"admin"` role (RBAC → assign roles; recorded on `users/{uid}`). No other path grants it: registering as an Ad Agent only keeps an existing `admin` role, and claims set by other apps are ignored. Main Admin has access to the Main Admin Panel with 5 operational control tabs:
  1. **Currency Controls:** System currency toggles (Token Economy, AUD, USD) and Base Token Price (AUD).
  2. **Service Pricing:** Product and service token amounts (Search, Remix, Regenerate, Customize).
  3. **Token Packs:** Token pack catalog and Stripe pricing management.
  4. **User Messages:** User compliance messaging, Customize service requests, and AI strategy replies.
  5. **FAQ Development:** Creating, editing, reordering, and maintaining customer-facing FAQ questions and answers.
  - *Super Admin-Exclusive Protections:* Main Admin is strictly barred from viewing or mutating the Redistributive Ledger (equity partners, profit distributions, simulated purchases, order refunds, gift tokens), the RBAC Matrix (elevating accounts or altering security permissions), and Developer Diagnostics (flushing query caches, granting admin claims).
- **Supporter Level (Default):** All first-time and standard users start at supporter level `{ "role": "supporter", "tier": "supporter", "isSuperAdmin": false, "admin": false }`.
- A missing `users/{uid}` document or missing role fields fall back to `{ role: "supporter", tier: "supporter" }`.
- UI displays a "Super Admin" badge for database admins, a "Main Admin" badge for main admins, and a "Supporter" badge for standard users.
- The Admin Panel button in the account menu displays "Super Admin Panel" for Super Admin and "Main Admin Panel" for Main Admin. Non-admin supporters see "Supporter Admin Panel".

### `UserDoc`
| Field | Type | Rules |
|---|---|---|
| `uid` | string | `^[A-Za-z0-9]{1,128}$` |
| `email` | string | RFC email, max 254, lower-cased |
| `tokenBalance` | integer | `>= 0`, mutated ONLY via server-side `runTransaction` |
| `activeBrandId` | string | `""` or brandId |
| `stripeCustomerId` | string | `""` or `^cus_[A-Za-z0-9]+$` |
| `role` | enum (optional) | Primary RBAC role (`"superadmin" \| "admin" \| "ad_agent" \| "moderator" \| "agency" \| "supporter"`) |
| `roles` | array (optional) | Multi-role RBAC array (`RbacRole[]`, e.g. `["admin", "ad_agent", "supporter"]`) |
| `updatedAt` | ISO-8601 | |

### `TokenTransactionDoc`
| Field | Type | Rules |
|---|---|---|
| `txId` | string | idempotency key / deterministic id |
| `uid` | string | |
| `type` | enum | `"TOPUP" \| "RADAR_SEARCH" \| "SEARCH_IMAGE_VIEW" \| "AI_REMIX" \| "REGENERATE_VARIATIONS" \| "REFUND" \| "BRAND_CLONE" \| "BRAND_TXT_DOWNLOAD" \| "SEARCHMIX_DOWNLOAD" \| "DECONSTRUCT_DOWNLOAD" \| "CUSTOMIZE_SERVICE" \| "CUSTOMIZE_AI_ASSISTANT"` |
| `delta` | integer | non-zero (e.g. `-2`, `-5`, `+100`) |
| `balanceAfter` | integer | `>= 0` |
| `referenceId` | string | queryHash, adId, stripeSessionId, globalBrandId, or refunded txId; max 256 |
| `createdAt` | ISO-8601 | |

### Token packs (server constants, `src/lib/pricing.ts`)
One-off Stripe Checkout purchases. Tokens never expire.
- **Default Currency & Base Rate:** The default platform currency is **AUD** (`aud`), and the default token price is **1 Token = AUD $1** (`100 cents AUD`, stored in `audCentsPerToken`).
- **SuperAdmin Customization (Role-Tiered Pricing):** From the SuperAdmin Control Panel (`system_config/global`), both `audCentsPerToken` and the token amounts for each product and service (`serviceCosts` for Supporters/standard users and `adAgentServiceCosts` for Ad Agents) are fully customizable.
  - **13 Tiered Service Options** (`searchStandard`, `searchProvenWinners`, `searchExtendedDays`, `searchEliteScore`, `searchImageView`, `aiRemix`, `regenerateVariations`, `buildRemixedAdText`, `libraryItems`, `brandClone`, `brandTxtDownload`, `searchMixDownload`, `deconstructDownload`):
    - **1. Supporters (`serviceCosts`):** Default is **`2` tokens** per option (`searchImageView` defaults to **`1` token**).
    - **2. Ad Agents (`adAgentServiceCosts`):** Default is **`1` token** per option.
  - **Shared Non-Tiered Options (`serviceCosts`):** `customizeService` (default `55`) and `customizeAiAssistant` (default `1`).
- **Base Currency & Invoicing:** All platform token fees and Stripe invoices operate strictly in Australian Dollars (**AUD**) with whole numbers.
- **Geolocation & International Currency Conversion:**
  - If geolocation is in Australia or New Zealand (`AU` or `NZ`), users strictly see **AUD** prices (`$1 AUD` per token) with no currency conversion display.
  - **GST Invariant:** New Zealand (`NZ`) is strictly no GST. Any reference to "+ GST" or "+ 10% GST" is for **Australia (`AU`) only**.
  - For **all nations except Australia and New Zealand**, a currency converter displays the **AUD to USD conversion**, which can show up to 2 decimal places (e.g. `$1 AUD ≈ $0.65 USD`, `$10 AUD ≈ $6.50 USD`), while all formal invoices remain in Australian Dollars (AUD).
- **Pack Sizes:** Packs are offered in 10, 50, 100, and Custom quantities.

| Pack id | Tokens | Default Price in AUD (All Invoices) | International Display (Nations Outside AU & NZ) |
|---|---|---|---|
| `PACK_10` | 10 | $10 AUD | $10 AUD (≈ $6.50 USD) |
| `PACK_50` | 50 | $50 AUD | $50 AUD (≈ $32.50 USD) |
| `PACK_100` | 100 | $100 AUD | $100 AUD (≈ $65 USD) |
| `PACK_CUSTOM` | Custom ($N \ge 1$) | $N \times \text{audCentsPerToken}$ | $\text{AUD} \times 0.65\text{ USD (up to 2 decimal places)}$ |

### `TopupMetadata` (Checkout Session `metadata`, also copied to the PaymentIntent)
| Field | Type | Rules |
|---|---|---|
| `uid` | string | same as `UserDoc.uid`; must equal the session's `client_reference_id` |
| `packId` | enum | `PACK_10 \| PACK_50 \| PACK_100 \| PACK_CUSTOM \| SUB_MONTHLY_1000` (or Admin-configured pack ID matching `^[A-Za-z0-9_:-]{2,64}$`) |
| `tokens` | string | integer `1–1000000` (Stripe metadata values are strings) |
| `buyerCountry` | string (optional) | ISO-2 buyer country code (`maxLength: 8`) detected or selected at checkout |
| `priceExGstAud` | string (optional) | Formatted ex-GST AUD subtotal (`"10.00"`) |
| `webApp` | string (optional) | `"AdRadarHQ"` linking the Stripe charge and invoice to the AdRadarHQ web app |

The webhook credits `tokens` to `uid` with `txId = referenceId = <Checkout Session id>`, so redelivered events are no-ops.

### Action costs & Service surcharges (server constants, `src/lib/pricing.ts`)
Standard Paid Rates for all services, products, and surcharges across the platform are strictly **1 Token** each.

| Action / Surcharge | Standard Paid Rate | Description |
|---|---|---|
| `searchStandard` (Base Radar Search) | 1 token | Base platform search across ad libraries |
| `searchProvenWinners` | +1 token | Proven winners longevity filter (Active 28+ days) |
| `searchExtendedDays` | +1 token | Extended longevity filter (Active 60+ days) |
| `searchEliteScore` | +1 token | Top Winners composite score filter (90%+ score) |
| `searchImageView` (`SEARCH_IMAGE_VIEW`) | 1 token | Optional click-to-view creative image preview on search result cards (`POST /api/radar/view-image`) |
| `aiRemix` (AI Creative Remix) | 1 token | Multimodal AI remix deconstruction & script generation |
| `regenerateVariations` (Regenerate Variations) | 1 token | Regenerate fresh angles & 3 script variations in Remix Studio |
| `buildRemixedAdText` (`BUILD_REMIXED_AD_TEXT`) | 1 token | Build 4 AI remixed social media ad text descriptions (TikTok, Facebook, Instagram & Google Ads, max 150 words each) next to Regenerate Variations |
| `libraryItems` (`LIBRARY_ITEM_PURCHASE`) | 1 token | Purchase price per item in Library (`Previous Search`, `Remix Studio`, or `Remixed Ad Text`), configurable via SuperAdmin `Library Items` |
| `brandClone` (Global Brand Copy) | 1 token | Copying global brand card into personal workspace |
| `brandTxtDownload` (Download Brand Text File `.txt`) | 1 token | Downloading the attached `<Brand Name> - <YYYY-MM-DD>.txt` file from a Brand Postcard |
| `searchMixDownload` (SearchMix Download) | 1 token | Downloading a SearchMix postcard `.txt` file (`<Title> - <YYYY-MM-DD>.txt`) from Radar search results |
| `deconstructDownload` (Deconstructed Anatomy `.txt` Download) | 0 tokens (Free default) | Downloading `<brandname>deconstruct.txt` positioned on the left next to `Regenerate variations` in Remix Studio |
| `customizeAiAssistant` (Customization AI Fee) | 1 token (Super Admin configurable) | Optional AI Agent pop-up assistant that asks 5 guided questions and auto-fills all 10 fields of `1. Complete Your Customize Brief` |

From the SuperAdmin Control Panel, all rates can be dynamically set to free (`0 tokens`) using the "Set All Free (0)" preset or customized individually. A cost of `0` makes the action free: the caller must still be signed in and send an idempotency key, but nothing is written to the ledger and no balance check is made.

### Strict No Refunds Policy & Dispute Process (Terms of Service)
- **Strict No Refunds Policy:** All purchases of digital tokens, token packs, custom token top-ups, and recurring subscriptions are final and strictly non-refundable upon payment completion via Stripe.
- **Immediate Delivery & Perpetual Validity:** Digital tokens are intangible digital units delivered immediately upon transaction and never expire. No refunds, cash redemptions, or account chargebacks are provided for change of mind, unused token balances, or account closure.
- **Automatic Failure Refunds:** If an upstream API provider (SearchApi.io, Gemini) or system operation fails during a search or remix, tokens are automatically refunded atomically via compensating transaction (`<txId>_refund`).
- **Australian Consumer Law (ACL):** Statutory consumer guarantees that cannot be excluded under the Competition and Consumer Act 2010 (Cth) are strictly preserved. Compliance inquiries or statutory disputes are communicated in writing to the Super Admin via the secure in-app messaging interface (`/api/contact`) and preserved for 7 years under statutory recordkeeping rules.

### Superadmin Token Exemption Rule
- If the authenticated caller has custom claim `{ "role": "admin" }` (Superadmin), the effective token cost for **all actions** (`RADAR_SEARCH`, proven winners filters, extended longevity filters, elite winner filters, and `AI_REMIX`) is strictly **0 tokens**.
- Superadmin pays **no tokens** under any circumstance.
- Superadmin incurs zero balance deductions and is never blocked by insufficient token balances.

## 2. Normalized Ad Contract (`normalized_ads/{adId}`)

| Field | Type | Rules |
|---|---|---|
| `adId` | string | `^(meta\|tiktok\|google)_[A-Za-z0-9_-]{1,200}$` |
| `platform` | enum | `"META" \| "TIKTOK" \| "GOOGLE"` |
| `advertiserName` | string | max 300 |
| `advertiserId` | string | max 200 |
| `mediaType` | enum | `"VIDEO" \| "IMAGE" \| "CAROUSEL" \| "TEXT"` (TEXT = Google Search text ads) |
| `mediaUrls` | string[] | https URLs, max 20 |
| `thumbnailUrl` | string | https URL or `""` |
| `primaryCopy` | string | max 5000 |
| `headline` | string | max 500 |
| `ctaText` | string | max 100 |
| `landingPageUrl` | string | https URL or `""` |
| `socialPostUrl` | string | optional https URL linking directly to the social media post or platform ad-library permalink |
| `countryCode` | string | ISO 3166-1 alpha-2, upper-case |
| `firstSeenDate` | ISO-8601 | |
| `lastSeenDate` | ISO-8601 | |
| `activeDaysCount` | integer | `>= 1` |
| `winningScore` | integer | `0–100` |
| `totalViews` | integer | optional, `>= 0` (total verified views or velocity-derived impressions) |
| `totalLikes` | integer | optional, `>= 0` (estimated or observed likes/reactions) |
| `highlightKeywords` | string[] | max 20, resonant keywords overlapping brand profile |
| `matrixScore` | object | optional `{ brandFitScore, hookStrengthScore, longevityScore, compositeScore, resonanceReason, totalViews, totalLikes, highlightKeywords }` |

- **Winning score:** `raw = activeDaysCount × 2.5 + duplicateCreativeCount × 10` (duplicates = Meta `collation_count − 1`, TikTok collated creative count, 0 elsewhere). Results are sorted by `raw` / `compositeScore` descending; the stored value is `min(100, round(raw))`.
- **Feed Sort Keys:**
  - `SCORE`: Winning score (`compositeScore ?? winningScore`) descending.
  - `LIKES`: Most likes (`totalLikes ?? compositeLikes`) descending.
  - `VIEWS`: Most views (`totalViews ?? compositeViews`) descending.
  - `LONGEST`: Longest ad online (`activeDaysCount`) descending.
- **Platform Search Volume & Quality Normalization (`CACHE_VERSION = "12"`, `MAX_RESULTS = 100`, `PAGE_SIZE = 18`):**
  - **Strict Platform Isolation Gate (`enforcePlatformIsolation` in `src/lib/radar-relevance.ts`, `src/lib/radar.ts` & `src/components/radar/RadarView.tsx`):**
    - Selecting `META` strictly returns only Meta (Facebook, Instagram, Reels, Messenger, Audience Network) ads (`platform === "META"`, `adId` prefixed `meta_`, blocking TikTok/Google/YouTube domains and media).
    - Selecting `TIKTOK` strictly returns only TikTok ads (`platform === "TIKTOK"`, `adId` prefixed `tiktok_`, blocking Meta/Facebook/Instagram/Google/YouTube domains and media).
    - Selecting `GOOGLE` strictly returns only Google Ads (Search RSA, Google Shopping, Display/Performance Max) and YouTube Video Ads (`platform === "GOOGLE"`, `adId` prefixed `google_`, blocking Meta/Facebook/Instagram/TikTok domains and media).
    - Switching the platform selector in `RadarView.tsx` immediately isolates results to the selected platform and triggers a platform-isolated search when a query is present.
  - **Semantic Ad Search & Relevance Engine (`src/lib/radar-relevance.ts` & `skills/semantic-ad-search-relevance/SKILL.md`):**
    1. *Intent-to-Domain & Vertical Taxonomy Resolver:* Maps generic category queries (e.g., `"car"`, `"running shoes"`, `"skincare"`, `"pet food"`, `"horse"`) to authoritative category domains (such as `carsales.com.au`, `toyota.com.au`, `mazda.com.au`, `drive.com.au` for `"car"`).
    2. *Word-Boundary & Prefix Collision Guard:* Blocks false-positive substring matches on Google advertiser lookups (e.g., blocking `"Cara HO"`, `"Care"`, `"Skincare"`, `"CeraVe"`, `"Carpet"` when searching `"car"`).
    3. *Post-Fetch Semantic Ad Gate:* Purges any off-topic ads matching negative collision patterns before ranking and caching.
    4. *Zero-Downtime Cache Recovery:* Recovers previously cached real upstream ads if SearchApi credits are temporarily exhausted (`HTTP 429`).
  - **Meta Dual-Engine Winner Intelligence System (`src/lib/meta-topads.ts` & `skills/meta-ads-winner-intelligence/SKILL.md`):**
    1. *Engine 1 — Dual-Pass `meta_ad_library` + Optional External Connector:* Runs an exact-phrase commercial pass (`search_type: "keyword_exact_phrase"`, up to 3 pages) supplemented by a broad/category pass when <40 ads return, plus optional `APIFY_META_ADS_ACTOR_ID` / `META_TOPADS_API_URL` ingestion.
    2. *Engine 2 — Deep Snapshot, Advantage+ Omnichannel & Multi-Card DCO Extraction:* Combines `collation_count` with same-page active creative counts (`duplicates`), extracts `publisher_platform` (`Facebook · Instagram · Messenger · Audience Network`), `page_like_count`, `aaa_info.eu_total_reach`, multi-card `snapshot.cards[]` copy, `link_description`, and synthesizes headlines (`buildMetaHeadline`) & CTAs (`inferMetaCta`).
  - **TikTok Dual-Engine Top Ads System (`src/lib/tiktok-topads.ts` & `skills/tiktok-viral-ad-intelligence/SKILL.md`):** Combines SearchApi.io `tiktok_ads_library` (`sort_by: "unique_users_seen_high_to_low"`, exact-phrase + broad pass) with TikTok Creative Center Top Ads (`ads.tiktok.com/business/creativecenter/inspiration/topads/` via `APIFY_API_TOKEN` / `TIKTOK_CREATIVE_CENTER_API_URL`), classifies UGC creative formats, infers CTAs/headlines, and scores daily view velocity ($V_{\text{daily}} = V_{\text{total}} / D_{\text{active}}$).
  - **Google 3-Engine Winner Intelligence System (`src/lib/google-topads.ts` & `skills/google-ads-winner-intelligence/SKILL.md`):**
    1. *Engine 1 — Live SERP Sponsored Search & Shopping Auction (`engine: "google"`):* Captures live Sponsored Responsive Search Ads (`ads`) with sitelink/callout extensions, live Sponsored Google Shopping Ads (`shopping_ads`) with pricing/ratings, and extracts top bidding domains (`discoveredDomains`).
    2. *Engine 2 — Multi-Advertiser Google Ads Transparency Center (`engine: "google_ads_transparency_center"`):* Queries up to 3 verified domains/advertiser IDs in parallel across Search (`TEXT`), YouTube (`VIDEO`), and Display/PMax (`IMAGE`), tracking multi-creative scaling (`duplicates`) and sorting by `total_days_shown`.
    3. *Engine 3 — Deep Winner Detail Enrichment (`engine: "google_ads_transparency_center_ad_details"`):* Automatically enriches top longevity winners with YouTube video links/thumbnails, `long_headline`, `description`, and `call_to_action`, while synthesizing format-aware headlines, copy, and CTAs so no Google Ad card ever renders blank.
- Written by `/api/radar/search` to `normalized_ads/{adId}`; `/api/radar/remix` reads the ad from there and never accepts ad content from the client.

### `RadarCacheDoc` (`radar_cache/{queryHash}`)
`queryHash` = SHA-256 of `platform`, lower-cased `query`, `country` and `mediaType` (`provenWinnersOnly` is applied when serving). Served for 24 hours from `createdAt`.
| Field | Type | Rules |
|---|---|---|
| `queryHash` | string | 64 hex chars |
| `platform`, `query`, `country`, `mediaType` | as in the search request | |
| `ads` | `NormalizedAd[]` | max 100, ranked |
| `notice` | string | max 500, `""` if none |
| `createdAt`, `expiresAt` | ISO-8601 | `expiresAt = createdAt + 24h` |

### Radar Search Quick Recommendations (Top 24 Most Searched Items)
The empty radar view presents a curated, interactive tag cloud of the top 24 most searched consumer & ecommerce items across internet ad libraries (Meta, TikTok, Google):
1. `skincare`
2. `protein powder`
3. `pet food`
4. `meal kit`
5. `running shoes`
6. `activewear`
7. `wireless earbuds`
8. `smart watch`
9. `air purifier`
10. `reusable water bottle`
11. `sunscreen`
12. `hair oil`
13. `teeth whitening`
14. `mushroom coffee`
15. `collagen peptides`
16. `magnesium spray`
17. `massage gun`
18. `weighted blanket`
19. `phone case`
20. `dog harness`
21. `yoga mat`
22. `travel backpack`
23. `blue light glasses`
24. `heatless curler`

Every interactive pill binds `data-agent-id="radar-example-<item>"`, `data-testid="radar-example-<item>"`, and `aria-label="Search ads for <item>"`.

## 3. Brand Profile Contract (`users/{uid}/brands/{brandId}` and `global_brands/{brandId}`)

| Field | Type | Rules |
|---|---|---|
| `brandId` | string | server-generated alphanumeric ID |
| `brandName` | string | 1–100 |
| `productServiceDescription` | string | 1–2000 |
| `targetAudienceAvatar` | string | 1–2000 |
| `corePainPoints` | string[] | 1–10 items, each 1–300 |
| `uniqueMechanismOrOffer` | string | 1–1000 |
| `toneOfVoice` | enum | `"DIRECT_RESPONSE" \| "AUTHORITATIVE" \| "UGC_CASUAL" \| "URGENT"` |
| `destinationUrl` | string | https URL (primary landing page) |
| `landingPageUrls` | string[] | array of https URLs, max 50 (defaults to `[destinationUrl]`) |
| `isGlobal` | boolean | `default: true` — every created brand is placed in `global_brands/{brandId}` and the main Library (`BRAND_CARD`) by default; creator can toggle `false` anytime |
| `version` | string | optional version tag or campaign identifier (e.g. "v1", "v2", "Q4 2026") |
| `authorUid` | string | optional creator UID for attribution |
| `authorEmail` | string | optional creator email for global display |
| `clonedFromBrandId` | string | optional ID of source brand if cloned from community or duplicated |
| `createdAt` | ISO-8601 | creation timestamp |
| `updatedAt` | ISO-8601 | last updated timestamp |
| `brandTextFileName` | string | optional attached `.txt` file name (`<Brand Name> - <YYYY-MM-DD>.txt`, max 260 chars) |
| `brandTextFileContent` | string | optional complete plain-text file containing all brand profile fields (max 50000 chars) |

### Attached Brand Text File Specification (`src/lib/brand-text-file.ts`)
- Every built brand postcard attaches a plain-text file containing all brand information (Brand Name, Version, Brand ID, Date Saved, Visibility, Author, Tone of Voice, Product/Service Description, Target Customer Avatar, Core Customer Pain Points, Unique Mechanism/Offer, Primary Destination URL, and all Landing Page URLs).
- **File Name Format:** `<Brand Name> - <Date Saved (YYYY-MM-DD)>.txt` (e.g., `Acme Coffee Co. - 2026-11-11.txt`).
- **Interactive Postcard Controls:**
  - `data-agent-id="brand-txt-attachment-<brandId>"` / `data-testid="brand-txt-attachment-<brandId>"`
  - `data-agent-id="brand-txt-filename-<brandId>"` / `data-testid="brand-txt-filename-<brandId>"`
  - `data-agent-id="view-brand-txt-btn-<brandId>"` / `data-testid="view-brand-txt-btn-<brandId>"` (toggles inline `<pre>` file preview)
  - `data-agent-id="copy-brand-txt-btn-<brandId>"` / `data-testid="copy-brand-txt-btn-<brandId>"` (copies complete `.txt` content to clipboard)
  - `data-agent-id="download-brand-txt-btn-<brandId>"` / `data-testid="download-brand-txt-btn-<brandId>"` (downloads `<Brand Name> - <YYYY-MM-DD>.txt`)

### Global Brands, Duplication & Brand `.txt` Download Endpoints
- `POST /api/brands/duplicate`: `{ "brandId": string, "versionName"?: string }` clones a personal brand into a new version.
- `GET /api/brands/global`: `?q=...&tone=...&limit=...` searches public community brands in `global_brands` and returns `{ brands, brandCloneFee, brandTxtDownloadFee, audCentsPerToken }`. When charging is active (`brandCloneFee > 0` or `brandTxtDownloadFee > 0`), full `.txt` attachments (`brandTextFileContent`), `uniqueMechanismOrOffer`, full copy/pain points, and extra landing URLs are redacted to teasers for non-owners (unless Super Admin) so paid clone/download fees cannot be bypassed by inspecting the free listing.
- `POST /api/brands/clone`: `{ "globalBrandId": string }` copies a global brand into the caller's personal `users/{uid}/brands`.
- `POST /api/brands/download-txt`: `{ "brandId": string, "isGlobalSource"?: boolean }` (token-gated with action `"BRAND_TXT_DOWNLOAD"`, fee configured via `serviceCosts.brandTxtDownload`, default `1` token) returns `{ brandId, brandName, fileName, savedDate, content, balanceAfter }` and triggers the download of `<Brand Name> - <YYYY-MM-DD>.txt`.

## 4. AI Deconstruction & Remix Contract (`remixes/{remixId}`)

| Field | Type |
|---|---|
| `remixId` | string |
| `uid` | string |
| `sourceAdId` | string |
| `brandId` | string |
| `deconstruction.hookAnalysis` | string (0–3s visual & verbal pattern interrupt) |
| `deconstruction.pacingStructure` | string[] (timestamped beat breakdown) |
| `deconstruction.persuasionFramework` | `"PAS" \| "AIDA" \| "UGC_STORY" \| "US_VS_THEM" \| "SOCIAL_PROOF_STACK"` |
| `deconstruction.whyItWorks` | string |
| `variations` | exactly 3 × `{ angleName, primaryCopy, headline, ctaButton, videoStoryboard[], imageGenerationPrompt }` |
| `variations[].videoStoryboard[]` | `{ timestamp, visualAction, spokenAudio, onScreenText }` |

### Remixed Social Media Ad Text (`remixed_ad_texts/{id}` & `RemixedAdTextItem`)
- Generates 4 platform cards (`TIKTOK`, `FACEBOOK`, `INSTAGRAM`, `GOOGLE_ADS`).
- `adText`: pure direct-response copy strictly `<= 150` words with **zero `#hashtags`** embedded inside `adText`.
- `aiImagePromptWithText`: optional plain-text visual generation prompt (`10–1500` chars) ready to copy into Google Gemini to generate an advertisement image **with a clean title for the product the user wishes to sell** (`AI Image Prompt (Use in Google Gemini with text)`), rendered right under **Hashtags**.
- `aiImagePrompt`: optional plain-text visual generation prompt (`10–1500` chars) ready to copy into Google Gemini to generate a pure visual advertisement image **without text** (`AI Image Prompt (Use in Google Gemini and without text)`), rendered beneath the with-text prompt.
- `hashtags`: dedicated array (`6–8` validated `#PascalCase` tags matching `/^#[A-Za-z0-9_]{2,48}$/`) rendered directly under **Ad Text Description** and before the Google Gemini **AI Image Prompts**, generated by the 4-Pillar Brand & Remix Hashtag Algorithm (`src/lib/hashtag-engine.ts`: Brand Signature, Remix Hook & Unique Mechanism, Audience & Pain-Point Solution, and Platform Discovery).

## 5. API Request Payloads

### `POST /api/radar/search`
```json
{ "platform": "META|TIKTOK|GOOGLE", "query": "string 2-100", "country": "AU", "mediaType": "ALL|VIDEO|IMAGE", "provenWinnersOnly": true, "extendedLongevity": false, "eliteWinnersOnly": false, "brandId": "string" }
```
Requires `x-idempotency-key`; the body is validated before any charge. `provenWinnersOnly` keeps ads with `activeDaysCount >= 28` (default). `extendedLongevity` filters for `activeDaysCount >= 60`. `eliteWinnersOnly` filters for `compositeScore >= 90`. Engines: Meta `meta_ad_library` (active ads); TikTok `tiktok_ads_library` (sorted by reach); Google `google_ads_transparency_center` (Search, YouTube and Display). Google is searched by advertiser: a query that isn't a domain goes through `..._advertiser_search` (the whole query, then its longest word; a matching domain is used when no advertiser matches). Credits per search: Meta 1, TikTok 1, Google by domain 1, Google by keyword 2 (3 when the whole phrase matches nothing), cache hits 0. Google results carry no creative or copy; `/api/radar/remix` fetches `..._ad_details` once (1 credit) and saves it to `normalized_ads`. The cache key includes a version that is bumped whenever normalization changes.
Returns `{ ads: NormalizedAd[], unfilteredCount, cached, queryHash, fetchedAt, notice, balanceAfter }` (`unfilteredCount` = ads before the proven-winners filter). The UI shows 9 per page.

### `POST /api/radar/remix`
```json
{ "adId": "meta_123", "brandId": "string" }
```
Requires `x-idempotency-key`. Sends the stored ad (with its creative inline, or a YouTube link by reference) and the brand profile to Gemini (`GEMINI_MODEL`, pinned default `gemini-3.8-flash`) with `responseMimeType: "application/json"` and the `AdRemixBlueprint` schema, validates the reply, and stores it at `remixes/{txId}`. Returns `{ remix: RemixDoc, ad?: NormalizedAd, balanceAfter }` (`ad` is the source ad as remixed, so the client can show a Google ad's newly loaded creative). Upstream failures return `502 UPSTREAM_FAILURE` and refund any charge.

### `POST /api/radar/download-txt` (SearchMix Download)
```json
{ "adId": "meta_123", "query": "optional keyword", "fetchedAt": "optional ISO-8601", "rank": 1, "adSnapshot": NormalizedAd }
```
Requires `x-idempotency-key` and is token-gated via `withTokenGate` (`SEARCHMIX_DOWNLOAD`) at the SuperAdmin-configured `serviceCosts.searchMixDownload` rate (default `1` token). Generates and returns `{ adId, fileName, savedDate, content, balanceAfter }` where `fileName` is `<Title> - <YYYY-MM-DD>.txt` (`src/lib/searchmix-text-file.ts`), containing all search postcard metrics, copy, destination links, and any generated AI remix variations.

### `POST /api/radar/download-deconstruct` (Deconstructed Anatomy `.txt` Download)
```json
{ "remixId": "string", "brandName": "string", "remixSnapshot": RemixDoc, "adSnapshot": NormalizedAd }
```
Requires `x-idempotency-key` and is token-gated via `withTokenGate` (`DECONSTRUCT_DOWNLOAD`) at the SuperAdmin-configured `serviceCosts.deconstructDownload` rate (default `0` tokens / Free). Generates and returns `{ remixId, fileName, content, balanceAfter }` where `fileName` is `<brandname>deconstruct.txt` (`src/lib/deconstruct-text-file.ts`), positioned on the left next to `Regenerate variations` in `RemixStudio.tsx`.

### `POST|PUT|DELETE|PATCH /api/brands`
Body for POST: Brand Profile without `brandId` (→ `201 { brand }`; replaying the same `x-idempotency-key` returns `200` with the same brand). PUT: full Brand Profile (`404 NOT_FOUND` if missing). DELETE: `{ "brandId": "string" }`. PATCH: `{ "activeBrandId": "" | brandId }` selects the active brand. Max 25 brands per user. The first brand created becomes active; deleting the active brand clears `activeBrandId`. Reads use the client's Firestore listener, so there is no GET.

### `POST /api/me`
No body. Creates `users/{uid}` on first sign-in (balance 0) and returns `{ user, claims }`.

### `POST /api/wallet/checkout`
```json
{ "packId": "PACK_10|PACK_50|PACK_100|PACK_1000|PACK_CUSTOM|SUB_MONTHLY_1000|<custom-pack-id>", "customTokens": 25, "buyerCountry": "AU" }
```
`packId` accepts any enabled pack ID configured in `system_config/global.tokenPacks` (e.g., `PACK_10`, `PACK_50`, `PACK_100`, `PACK_1000` / `Mega Pack (1000)`), `"PACK_CUSTOM"`, or `"SUB_MONTHLY_1000"`. `customTokens` is required when `packId` is `"PACK_CUSTOM"` (integer $\ge 1$). `buyerCountry` (optional 2-letter ISO country code, fallback to IP geo headers) governs tax treatment:
- **Super Admin Token Pack Catalog CRUD (`superadmin` only):** Creating (`Create New Token Pack` inside the top-panel `Token Packs (CRUD) — Token Pack Catalog` box of the `Token Controls & Ledger` (`LEDGER`) tab in `SuperAdminModal.tsx`), inline editing (`name`, `tokens`, `priceCents`, `enabled`), and deletion of `system_config/global.tokenPacks` via `PUT /api/admin/config` are strictly enforced for `superadmin` (`caller.claims.isSuperAdmin === true`).
- **Australia (`AU`):** 10% exclusive GST is added on top (`tax_behavior: "exclusive"` via native Stripe Tax `automatic_tax: { enabled: true }`).
- **New Zealand (`NZ`) & International:** Strictly no GST / $0 tax added or deducted. All purchases outside Australia pay the exact base AUD price with no tax.
Requires `x-idempotency-key` (reused as the Stripe idempotency key). Returns `{ "url": "https://checkout.stripe.com/..." }`.

### `POST /api/webhooks/stripe`
Stripe only (verified by `Stripe-Signature` + `STRIPE_WEBHOOK_SECRET`). Handles `checkout.session.completed` and `checkout.session.async_payment_succeeded` when `payment_status = "paid"`. Returns `500` only when the ledger write fails, so Stripe retries.

### Standard Error Envelope
```json
{ "error": { "code": "UNAUTHENTICATED|FORBIDDEN|NOT_FOUND|INVALID_INPUT|INSUFFICIENT_TOKENS|RATE_LIMITED|UPSTREAM_FAILURE|INTERNAL", "message": "string" } }
```

## 6. Redistributive Ledger & Equity Partners

### `EquityPartner` (`system_config/global.equityPartners` or `equity_partners/{partnerId}`)
| Field | Type | Rules |
|---|---|---|
| `partnerId` | string | Unique partner identifier |
| `name` | string | Optional partner name / display label, max 100 (defaults to email username) |
| `email` | string | Partner email address (required), RFC format |
| `percentage` | number | Percentage share (0.01 - 100), total across all active partners <= 100% |
| `notes` | string | Optional description or account reference, max 500 |
| `status` | enum | `"active" | "inactive"` |
| `createdAt` | ISO-8601 | Creation date |
| `claimedTokens` | integer | Cumulative tokens claimed/cleared via Individual Reset (Strict integer) |
| `claimedAudCents` | integer | Cumulative AUD cents claimed/cleared via Individual Reset |
| `claimedUsdCents` | integer | Cumulative USD cents claimed/cleared via Individual Reset |
| `claimedBasis` | `"exGst"` | optional. Set when the claimed amounts are on ex-GST revenue; absent = recorded on GST-inclusive totals (scaled to ex-GST when the ledger is calculated) |
| `lastResetAt` | ISO-8601 | optional, timestamp of last reset to 0 tokens |
| `lastResetBy` | string | optional, email of admin who performed the reset |

### `StripePurchaseRecord` (`stripe_purchases/{purchaseId}`)
| Field | Type | Rules |
|---|---|---|
| `purchaseId` | string | Stripe Checkout Session id |
| `uid` | string | Buyer User ID |
| `email` | string | Optional buyer email |
| `packId` | string | Token pack id purchased |
| `tokens` | integer | Tokens purchased (positive integer) |
| `amountCents` | integer | Amount paid in cents (AUD/USD), GST included |
| `taxCents` | integer | GST Stripe charged (0 outside Australia). Purchases recorded before this field existed are back-filled from Stripe the first time the ledger is loaded |
| `amountExGstCents` | integer | `amountCents - taxCents`: the revenue the redistributive ledger shares out |
| `currency` | string | `"aud" | "usd"` |
| `createdAt` | ISO-8601 | |
| `refundedAt` | ISO-8601 | optional. Set by Super Admin with **Mark Refunded** after a manual refund or lost chargeback; the purchase is then left out of every ledger figure. Cleared by **Undo** |
| `refundedBy` | string | optional. Email of the Super Admin who marked it refunded |

### Redistributive Calculation Rules
- **Total Tokens from Stripe Pool (Strict Integers Only)**: Sum of `tokens` across all recorded Stripe purchases in `stripe_purchases` (`totalTokens`). Strict integers only (`Math.round`).
- **Gifted Tokens Exclusion**: Gifted tokens (added at no charge via `giftTokensToUser` or logged with `type: "GIFT"` in `token_transactions`) **NEVER** show in the Redistributive Ledger and are **NEVER** counted in `totalTokens` or partner distributions. Only legitimate Stripe-purchased tokens are aggregated.
- **Total Revenue Pool (Dual Currency, excluding GST)**: GST collected on Australian sales is owed to the ATO, so it is never shared out. The field names keep the word "Gross" for compatibility.
  - `totalGrossAudCents`: Sum of `amountExGstCents` across all Stripe purchases in AUD cents (USD amounts converted at standard FX `0.65`).
  - `totalGrossUsdCents`: Sum of `amountExGstCents` across all Stripe purchases in USD cents (AUD amounts converted at standard FX `0.65`).
  - A purchase whose GST couldn't be looked up yet counts at its GST-inclusive amount until the lookup succeeds.
  - **Refunds and chargebacks are handled manually.** After refunding in Stripe (or losing a chargeback), Super Admin marks the purchase refunded in the ledger's Stripe purchases list (`PUT /api/admin/config` action `MARK_PURCHASE_REFUNDED` `{ purchaseId, refunded }`, Super Admin only; two-step **Mark Refunded** → **Confirm Refunded**, reversible with **Undo**). Refunded purchases are excluded from `totalTokens`, revenue and `totalPurchasesCount` (reported separately as `refundedPurchasesCount`). If a partner had already been paid a share of it, that share is deducted from what they're owed next. Tokens are not touched: take them back with Remove Tokens. The list shows the 200 most recent purchases.
  - Claimed amounts recorded before GST was excluded (`claimedBasis` absent) are scaled by the ex-GST / GST-inclusive ratio of the purchases made up to the partner's `lastResetAt`.
- **Partner Entitlement**:
  - `grossTokens = Math.round(totalTokens * (percentage / 100))` (Strict integer)
  - `ownedTokens = Math.max(0, grossTokens - (claimedTokens || 0))` (Strict integer)
  - `ownedAudCents = Math.max(0, Math.round(totalGrossAudCents * (percentage / 100)) - (claimedAudCents || 0))`
  - `ownedUsdCents = Math.max(0, Math.round(totalGrossUsdCents * (percentage / 100)) - (claimedUsdCents || 0))`
- **Individual Partner Refresh to 0 (`PUT /api/admin/config` action `RESET_PARTNER_TOKENS`)**:
  - Sets `claimedTokens = grossTokens`, `claimedAudCents = grossAudCents`, `claimedUsdCents = grossUsdCents`, `lastResetAt = now`, `lastResetBy = caller.email`.
  - Resets that partner's row in `Owner Redistribution Breakdown` to `⚡ 0` tokens on `system_config/global` **without** emptying or modifying their personal `users/{uid}.tokenBalance` wallet.
  - Requires two-step UI confirmation (`reset-partner-tokens-{partnerId}` -> `confirm-reset-partner-{partnerId}`).
- **Treasury Retained**:
  - `treasuryPercentage = 100% - sum(active partners percentage)`.
  - `treasuryTokens = Math.round(totalTokens * (treasuryPercentage / 100))`
  - `treasuryAudCents = Math.round(totalGrossAudCents * (treasuryPercentage / 100))`
  - `treasuryUsdCents = Math.round(totalGrossUsdCents * (treasuryPercentage / 100))`

### Tokens Never Expire Rule (Platform Business Rule)
1. **Indefinite Ledger Lifetime:** All tokens purchased through Stripe, custom token amounts, bonus allocations, or automatic failure refunds have **zero expiration date** and remain permanently credited to `users/{uid}.tokenBalance`.
2. **Zero Inactivity Penalties:** User token balances never decay, depreciate, or suffer periodic maintenance charges or forfeiture.
3. **No Drop-Off on New Calendar Cycles:** Unlike restrictive SaaS subscriptions that forfeit unused searches at the end of each billing month, top-up tokens carry forward indefinitely.
4. **Deterministic Token Consumption:** Tokens are deducted strictly on approved customer actions (1 credit per base search/remix, 55 credits per customize order) or via deliberate user confirmation (`wallet-refresh-tokens-zero-btn`). Failed requests automatically refund tokens in full.

## 7. Admin Messaging (7-Year Plain Text Retention)

### `AdminMessage` (`admin_messages/{messageId}`)
| Field | Type | Rules |
|---|---|---|
| `messageId` | string | Unique message identifier |
| `uid` | string | Sender user ID |
| `senderEmail` | string | Sender email |
| `recipientEmail` | string | optional, Recipient email (for Superadmin messaging anyone or targeted notifications) |
| `recipientUid` | string | optional, Recipient user ID |
| `direction` | enum | `"user_to_admin" \| "admin_to_user"`, default `"user_to_admin"` |
| `subject` | string | Message subject, max 150 chars. Plain text only, strictly NO URLs or upload links. |
| `body` | string | Plain text message body, max 10000 chars. **STRICTLY PLAIN TEXT ONLY: NO ATTACHMENTS, NO UPLOAD LINKS, NO URLS**. |
| `status` | enum | `"unread" \| "read" \| "archived"` |
| `createdAt` | ISO-8601 | Date message sent |
| `retentionUntil` | ISO-8601 | **7-year retention target date** (`createdAt + 7 years`). Administrative messages are retained for up to 7 years unless permanently deleted earlier by Super Admin. |

### Statutory Compliance & Super Admin Retention Controls
- **Plain Text Only:** Zero HTML tags and zero links/URLs (`https?://`, `ftp://`, `www.`, `data:`, markdown `[text](url)`). Any message containing links or upload URLs is rejected.
- **Up to 7-Year Retention:** Messages are stamped with `retentionUntil` set 7 years from creation and archived for up to 7 years unless permanently deleted earlier by Super Admin.
- **Superadmin Authority:** Superadmin can message **anyone** (any email or registered user).

### `POST /api/contact`
Body: `{ "subject": "string (1-150)", "body": "string (1-10000)" }`.
Requires authenticated user. Validates plain text only, rejects file upload links & URLs, sets `retentionUntil = now + 7 years`, sets `direction = "user_to_admin"`.

### `GET /api/contact`
Requires authenticated user. Returns messages where caller is either sender (`uid == caller.uid`) or recipient (`recipientEmail == caller.email` or `recipientUid == caller.uid`).

### `POST /api/admin/messages`
Body: `{ "recipientEmail": "email", "subject": "string (1-150)", "body": "string (1-10000)" }`.
Requires Admin / Superadmin. Allows Superadmin to message anyone. Validates plain text only, rejects file upload links & URLs, sets `direction = "admin_to_user"`, sets `retentionUntil = now + 7 years`.

### `PATCH /api/admin/messages`
Body: `{ "messageId": "string", "status": "unread|read|archived" }` (`additionalProperties: false`).
Requires Admin / Superadmin. Updates message status in `admin_messages/{messageId}`.

### `DELETE /api/admin/messages`
Body: `{ "messageId": "string" }` (`additionalProperties: false`).
Requires Admin / Superadmin (`verifyRequest(req, { requireRole: "admin" })`). Permanently deletes `admin_messages/{messageId}` from the Firestore database after two-step UI confirmation (`viewer-delete-message-btn` → `viewer-confirm-delete-message-btn`).

## 8. Role-Based Access Control (RBAC) Matrix (`system_config/rbac`)

### System Roles
- `superadmin`: Permanent Firebase database admin email (`davidrobertson.info@gmail.com` / `support@aifoundation.net.au`). Cannot be demoted or edited. Permanently holds all permissions.
- `admin`: Co-administrator with delegated management access.
- `moderator`: Operational manager (messages, analytics, cache inspection).
- `agency`: Advanced agency tier (multiple brands, elite searches).
- `supporter`: Default baseline tier for all authenticated users.

### Permissions List
- `view_analytics`: View global search and remix metrics
- `manage_config`: Adjust token packs, pricing, and system currencies
- `manage_ledger`: Modify redistributive equity ledger & partners
- `flush_cache`: Flush radar cache and temporary indexes
- `manage_messages`: Read, update, and archive compliance messages
- `manage_rbac`: Modify the RBAC matrix and assign user roles
- `manage_users`: Inspect registered users and adjust token balances
- `search_radar`: Execute Meta ad library intelligence searches
- `ai_remix`: Generate AI remixes using Gemini 2.5 Flash
- `manage_brands`: Create and manage brand profiles
- `submit_rag_translations`: Create and submit mandatory human-edited translations in Website Sentences, AI Works & Multilingual FAQ RAG Studio (enabled by default for all 6 RBAC roles)
- `approve_rag_translations`: Review, approve, or reject pending RAG translations before active storage (enabled by default for `superadmin`, `admin`, and `ad_agent`; hard role-gated to those 3 roles)

### `RbacConfigDoc` (`system_config/rbac`)
| Field | Type | Rules |
|---|---|---|
| `matrix` | object | Mapping of role to array of granted `RbacPermission` |
| `updatedAt` | ISO-8601 | Last updated timestamp |
| `updatedBy` | string | Email of superadmin who made the change |

### Default Knowledge Base Seed Items
1. `faq_base_radar_search`: *"What is Base Radar Search?"* — *"It is the core platform search that queries the ad libraries (Meta, TikTok, and Google) for any keyword, hook, or competitor brand to find winning ad creatives and performance data."* (`category: "Radar"`, `order: 1`).
2. `faq_proven_winners`: *"What is Proven (28+d)?"* — *"In performance marketing, unprofitable ads get turned off quickly. The Proven (28+d) filter isolates ads that have run continuously for 28 days or longer across the ad libraries. This strips away short-lived split tests and noise, showing you only the high-converting, profitable creatives that brands continue to fund—ready to deconstruct and remix for your own brand."* (`category: "Radar"`, `order: 2`).
3. `faq_extended_longevity`: *"What is Extended (60+d)?"* — *"The Extended (60+d) filter uncovers rare 'evergreen' ads that have run continuously for more than two months. While most ad creatives suffer audience fatigue within weeks, 60+ day ads are high-performing flagship winners with proven, fatigue-resistant hooks and massive multi-month ad spend behind them—making them prime candidates to study and remix."* (`category: "Radar"`, `order: 3`).
4. `faq_elite_winners`: *"What is Top Winners (90%+)?* — *"Top Winners (90%+) isolates the elite top 1% of ad campaigns that score 90 out of 100 or higher on our multi-factor scoring algorithm. The score evaluates longevity, view volume, and horizontal ad set scaling (where an advertiser runs multiple duplicate collations of the same creative across massive budgets). Filtering for 90%+ gives you immediate access to category-dominating ads with unmatched conversion power."* (`category: "Radar"`, `order: 4`).
5. `faq_remix_studio`: *"What is AI Creative Remix Studio & how do I use it?"* — *"AI Creative Remix Studio deconstructs the persuasion DNA of any winning competitor ad—its 3-second hook, pacing, and emotional triggers—and remixes it specifically for your brand profile. To use it: 1. On any ad card in the Radar Feed, click 'Model this ad ⚡' to open the workbench. 2. Click 'Generate remix ✨' to generate 3 complete script variations (including scene directions, voiceover, and text overlays) ready to copy or export to CSV for your video creators."* (`category: "Radar"`, `order: 5`).
6. `faq_radar_overview`: *"What is Radar Feed?"* — Ad intelligence engine searching live ads (`category: "Radar"`, `order: 6`).
7. `faq_brands_overview`: *"What is My Brands?"* — Brand configuration for tailored AI remixes (`category: "Brands"`, `order: 7`).
8. `faq_tokens_overview`: *"How do Token Deductions Work?"* — Strict integer token ledger, 1 token standard paid rates, and refund request rules (`category: "General"`, `order: 8`).
9. `faq_payment_gateways_phone_numbers`: *"Why might payment gateways reject my phone number during Stripe checkout?"* — *"Payment gateways may not allow new phone numbers, especially from low cost or pre-pay carriers, so it is best to not select save information for next time on Stripe or use a mobile phone from a contract carrier."* (`category: "Tokens & Wallet"`, `order: 22`).

### Header & Superadmin Integration
- **Footer FAQs Button (`footer-btn-faqs`):** Displays in the bottom footer (`AppFooter.tsx`) across all routes. Opens the user-facing `FaqModal` featuring live search, categorized chips, and expandable accordion items.
- **Superadmin FAQ Development Suite:** Accessible directly from the Super Admin Panel (`SuperAdminModal` tab `FAQS`) and via the highlighted "FAQ Development Suite" action in `FaqModal` for superadmins. Supports real-time Q&A authoring, live inline editing, priority ordering, draft visibility toggling, and confirmation-protected deletion.

### Super Admin RBAC Tab UI (`SuperAdminModal.tsx`, `tab === "RBAC"`)
- Renders two collapsible sections controlled by `rbac-expand-all-btn`:
  1. **`1. Feature Permission Matrix`** (`rbac_matrix`): Displays immutable `superadmin` locks alongside editable capability checkboxes and `Save Role` triggers for `admin`, `ad_agent`, `moderator`, `agency`, and `supporter`.
  2. **`2. User Multi-Role Assignments`** (`rbac_assignments`): Provides role-level multi-role assignment controls for registered accounts.
- The standalone **`Strict Database Superadmin Gate`** informational banner (`rbac_gate`) has been removed from the UI while backend database superadmin enforcement (`isDatabaseAdminEmail`, `requireRole`, Firebase custom claims) remains strictly enforced server-side.

### API Endpoints
- `GET /api/admin/rbac`: Requires `admin` or `superadmin` role. Returns matrix, all permissions, roles, and user list.
- `PUT /api/admin/rbac`:
  - Action `UPDATE_ROLE_PERMISSIONS` (requires `superadmin`): `{ "action": "UPDATE_ROLE_PERMISSIONS", "role": "admin"|"ad_agent"|"moderator"|"agency"|"supporter", "permissions": RbacPermission[] }`
  - Action `ASSIGN_USER_ROLE` (requires `admin` or `superadmin`): `{ "action": "ASSIGN_USER_ROLE", "email": "valid-email", "role"?: AssignableRbacRole, "roles"?: AssignableRbacRole[], "actingRole"?: "superadmin"|"admin" }`. Main Admin (`admin`) can only approve `"supporter"`, `"ad_agent"`, `"agency"`, and `"moderator"` and cannot make people `"admin"` (Main Admin).

## 9. Frequently Asked Questions (FAQs) (`system_config/faqs`)

### `FaqItem`
| Field | Type | Rules |
|---|---|---|
| `faqId` | string | `^[A-Za-z0-9_-]{1,64}$` |
| `question` | string | Question text, max 200 chars |
| `answer` | string | Answer text, max 2000 chars |
| `category` | string | Category label (e.g. "Brands", "Radar", "General") |
| `order` | integer | Display sorting integer |
| `enabled` | boolean | Toggle whether shown to users |
| `createdAt` | ISO-8601 | Creation timestamp |
| `updatedAt` | ISO-8601 | Last updated timestamp |

### Default Knowledge Base Seed Items
1. `faq_base_radar_search`: *"What is Base Radar Search?"* — *"It is the core platform search that queries the ad libraries (Meta, TikTok, and Google) for any keyword, hook, or competitor brand to find winning ad creatives and performance data."* (`category: "Radar"`, `order: 1`).
2. `faq_proven_winners`: *"What is Proven (28+d)?"* — *"In performance marketing, unprofitable ads get turned off quickly. The Proven (28+d) filter isolates ads that have run continuously for 28 days or longer across the ad libraries. This strips away short-lived split tests and noise, showing you only the high-converting, profitable creatives that brands continue to fund—ready to deconstruct and remix for your own brand."* (`category: "Radar"`, `order: 2`).
3. `faq_extended_longevity`: *"What is Extended (60+d)?"* — *"The Extended (60+d) filter uncovers rare 'evergreen' ads that have run continuously for more than two months. While most ad creatives suffer audience fatigue within weeks, 60+ day ads are high-performing flagship winners with proven, fatigue-resistant hooks and massive multi-month ad spend behind them—making them prime candidates to study and remix."* (`category: "Radar"`, `order: 3`).
4. `faq_elite_winners`: *"What is Top Winners (90%+)?* — *"Top Winners (90%+) isolates the elite top 1% of ad campaigns that score 90 out of 100 or higher on our multi-factor scoring algorithm. The score evaluates longevity, view volume, and horizontal ad set scaling (where an advertiser runs multiple duplicate collations of the same creative across massive budgets). Filtering for 90%+ gives you immediate access to category-dominating ads with unmatched conversion power."* (`category: "Radar"`, `order: 4`).
5. `faq_remix_studio`: *"What is AI Creative Remix Studio & how do I use it?"* — *"AI Creative Remix Studio deconstructs the persuasion DNA of any winning competitor ad—its 3-second hook, pacing, and emotional triggers—and remixes it specifically for your brand profile. To use it: 1. On any ad card in the Radar Feed, click 'Model this ad ⚡' to open the workbench. 2. Click 'Generate remix ✨' to generate 3 complete script variations (including scene directions, voiceover, and text overlays) ready to copy or export to CSV for your video creators."* (`category: "Radar"`, `order: 5`).
6. `faq_radar_overview`: *"What is Radar Feed?"* — Ad intelligence engine searching live ads (`category: "Radar"`, `order: 6`).
7. `faq_brands_overview`: *"What is My Brands?"* — Brand configuration for tailored AI remixes (`category: "Brands"`, `order: 7`).
8. `faq_tokens_overview`: *"How do Token Deductions Work?"* — Strict integer token ledger, 1 token standard paid rates, and refund request rules (`category: "General"`, `order: 8`).
9. `faq_payment_gateways_phone_numbers`: *"Why might payment gateways reject my phone number during Stripe checkout?"* — *"Payment gateways may not allow new phone numbers, especially from low cost or pre-pay carriers, so it is best to not select save information for next time on Stripe or use a mobile phone from a contract carrier."* (`category: "Tokens & Wallet"`, `order: 22`).

### Header & Superadmin Integration
- **Footer FAQs Button (`footer-btn-faqs`):** Displays in the bottom footer (`AppFooter.tsx`) across all routes. Opens the user-facing `FaqModal` featuring live search, categorized chips, and expandable accordion items.
- **Superadmin FAQ Development Suite:** Accessible directly from the Super Admin Panel (`SuperAdminModal` tab `FAQS`) and via the highlighted "FAQ Development Suite" action in `FaqModal` for superadmins. Supports real-time Q&A authoring, live inline editing, priority ordering, draft visibility toggling, and confirmation-protected deletion.

### API Endpoints
- `GET /api/faqs`: Open to all authenticated users. Returns enabled FAQs sorted by `order`.
- `GET /api/admin/faqs`: Requires `superadmin` role. Returns all FAQs (including disabled).
- `POST /api/admin/faqs`: Requires `superadmin` role. Creates a new FAQ item.
- `PUT /api/admin/faqs`: Requires `superadmin` role. Updates an existing FAQ item.
- `DELETE /api/admin/faqs`: Requires `superadmin` role. Deletes a FAQ item (requires confirmation).

## 10. Platform Governance, Footer & Geolocation

### Mandatory Footer Elements
- **Copyright Button:** Interactive link button `2026 AI Foundation` navigating to `https://aifoundation.net.au/` (new tab, `rel="noopener noreferrer"`) with `· All rights reserved.`
- **FAQs (`footer-btn-faqs`):** Bottom footer button opening `FaqModal` (featuring live search, language selector with RAG/Google translation, and SuperAdmin/MainAdmin shortcuts when signed in).
- **Founder Welcome (`policy-btn-founder`):** Footer button labeled strictly `Founder Welcome` (no founder name attached on the button itself); clicking opens the `Founder Welcome` modal briefing introducing Founder David Robertson (Griffith University higher degree in research in AI and digital transformation; opening the AI Centre in Phnom Penh for development of regional AI infrastructure in Southeast Asia), stating solely that his web apps operate on a token system (with zero mention of token cost), and explaining that visitors can contact him by registering as a Supporter and sending a message from their admin panel.
- **Privacy Policy:** Australian Privacy Principles (APPs) and Privacy Act 1988 (Cth) compliance, 7-year statutory retention on financial transaction logs/ledgers, up to 7-year retention on administrative messages (unless deleted earlier by Super Admin), zero selling of personal data.
- **Terms of Service:** Commercial contract specifying that all invoices are in Australian Dollars (AUD), the default currency is AUD, **contains zero references to any specific token price**, explicitly states that *"The price of Tokens can change at any time without notice"* (with product & service token requirements customizable by SuperAdmin), that the business never uses decimals, operating strictly on whole numbers, and that currency conversion can show up to 2 decimal places. Explains what tokens are: *"You exchange money for a token; tokens mean more flexible payment options, as a payment may be distributed to multiple service providers."* Specifies strict No Refunds policy on digital tokens and subscriptions (with automatic technical failure token refunds and Australian Consumer Law non-excludable guarantees). Explains independent contractor status of Ad Agents: Ad Agents are independent contractors with no official employment by Ad Radar; their role is purely in an outsourced capacity with no long-term contractual arrangement; **their individual pricing structure is theirs alone, and Ad Radar HQ does not have any control over their specialization and expert services**; and their advice, recommendations, strategies, and opinions are strictly their own and do not represent Ad Radar HQ. Enforces sole proprietary ownership: all development, source code, and assets remain the sole proprietary ownership of AI Foundation, ABN 36 339 516 584, and no part of this web app can be used without express written prior consent of the developer. Nations outside Australia and New Zealand view an AUD to USD currency conversion.
- **AI Policy (ISO/IEC 42001):** Artificial Intelligence Management System compliance, model ethics, bias mitigations, and human-in-the-loop oversight.
- **Security Policy (ISO/IEC 27001):** Information Security Management System standards, defense-in-depth, RBAC matrix, and encrypted storage.

### Geo, Time & Frankfurter Currency Widget Specifications
- **Display:** Embedded thin bar displaying user suburb, state, weather temperature & condition, active currency indicator chip (`AUD $1.00 / Token (AU/NZ Local Currency)`), and live real-time clock.
- **Position Preservation:** The currency indicator chip position remains strictly stationary in the footer layout.
- **Interactive Frankfurter Currency Converter Modal (`GET /api/currency`):**
  - Clicking the currency chip triggers a centered modal (`CurrencyConverterModal`) without scrollbars.
  - Queries real-time European Central Bank (ECB) AUD → USD exchange rates via the open Frankfurter API (`https://api.frankfurter.dev/v1/latest?from=AUD&to=USD` and `https://api.frankfurter.app/latest?from=AUD&to=USD`, cached 1h with fallback to 0.65).
  - Interactive conversion calculator converts user-entered Token amounts or AUD dollars into USD with 2 decimal places.
  - Quick token preset buttons: `1`, `10`, `50`, `100`, `500` tokens.
  - Invoicing & tax notice: clarifies that AI Foundation is an Australian registered business, all formal checkouts/invoices settle in AUD, Australia charges 10% GST, while New Zealand and international orders incur 0% GST.
- **Interactive Geo/Time Configuration:** Clicking the clock/configure widget opens a centered popup dialog (with no scrollbar) enabling the user to configure suburb, state/region, country, date format, and clock mode (12h / 24h).
- **Geolocation Currency Gate:** When country is Australia (`AU`) or New Zealand (`NZ`), visitors strictly view AUD prices. Visitors in all other nations view AUD prices alongside the AUD $1.00 converted to USD indicator.

## 11. Semantic Ad Search & Strict Real-Ads-Only Policy (`CACHE_VERSION = "8"`)

### Strict Real-Ads-Only & Real-Media-Only Contract
- **No Synthetic Ads or Stock Photos:** The platform strictly stores and displays genuine upstream ad creatives and genuine upstream ad media (`fbcdn.net`, `tiktokcdn.com`, `googlesyndication.com`, `gstatic.com`, `ytimg.com`, or pure `TEXT` ads when `format === "text"`) returned by Meta Ad Library, TikTok Commercial Content Library, and Google Ads Transparency Center. Synthetic/benchmark ad generation and third-party stock images (`images.unsplash.com`) are strictly prohibited.
- **Semantic Relevance Filtering (`src/lib/radar-relevance.ts`):**
  1. `resolveSearchIntent(rawQuery)` resolves category queries (e.g. `"car"`) to authoritative domains (`carsales.com.au`, `toyota.com.au`, etc.) and positive/negative collision tokens.
  2. `isRelevantGoogleAdvertiser(candidate, intent)` enforces word-boundary checks and blocks prefix collisions (such as `"Cara HO"` or `"Skin Care"` when searching `"car"`).
  3. `filterRelevantDrafts(drafts, intent)` purges off-topic upstream ads prior to scoring and Firestore caching.
- **Upstream Quota Exhaustion (`HTTP 429`):** When `SEARCHAPI_API_KEY` hits its monthly plan quota on SearchApi.io (`HTTP 429`), `runRadarSearch` serves previously cached *real* ads from Firestore `radar_cache` if available, or throws a clear `UpstreamError` in `src/lib/searchapi.ts` so `withTokenGate` automatically refunds the user's token.

## 12. Professional Customize Service & Staff AI Reply Designer (`custom-brand-strategist-reply`)

### Overview & Pricing Contract
- **Navigation & Route:** Top header and mobile navigation include `'Customize'` (`/customize`).
- **Token Fee (`customizeService`):** Default is **`45` tokens** (integer-only), configurable by SuperAdmin in the Admin Panel (`Service Pricing` tab) and enforced via `withTokenGate` (`CUSTOMIZE_SERVICE` transaction type).
- **Customer Input Contract (`CustomizeRequestInputSchema`):**
  - `brandName`: string (1..100)
  - `toneOfVoice`: `"DIRECT_RESPONSE" | "AUTHORITATIVE" | "UGC_CASUAL" | "URGENT"`
  - `productServiceDescription`: string (1..2000)
  - `targetAudienceAvatar`: string (1..2000)
  - `corePainPoints`: string[] (1..10 items, 1..300 chars each)
  - `uniqueMechanismOrOffer`: string (1..1000)
  - `destinationUrl`: https URL
  - `landingPageUrls`: https URL[] (up to 50)
  - `version`: optional string (up to 50)
  - `extraDetailsAndNotes`: string (1..2000) — extra strategic details & descriptions to think about
  - `sourceBrandId`: optional string (up to 128)
- **Routing to `SuperAdmin` and `Main Admin` (`admin` role):**
  - Submitting `/api/customize` stores `customize_requests/{requestId}`, creates an `admin_messages` entry (`requestType: "customize_request"`) visible to both `SuperAdmin` (`superadmin`) and `Main Admin` (`admin`), and immediately sends a customized confirmation message (`requestType: "customize_reply"`) to the customer's Message Panel.
- **Automated Staff AI Reply Process (`POST /api/admin/messages/ai-draft`):**
  - Uses pinned `GEMINI_MODEL` (default `gemini-3.8-flash`, `src/lib/customize-ai.ts`) to draft a 7-year-archive-compliant plain-text 4-pillar strategy reply (`AiCustomizeReplyDraftResponse`: `{ subject, body, isFallback?, fallbackReason? }`). When the AI model is unavailable and a deterministic template is returned instead, `isFallback: true` and `fallbackReason` are set so Admin / Ad Agent staff see an explicit warning before sending.
- **Optional Customer AI Agent Customize Assistant (`POST /api/customize/ai-assist`, [`skills/customize-brief-ai-assistant/SKILL.md`](skills/customize-brief-ai-assistant/SKILL.md)):**
  - Triggered from `customize-open-ai-assistant-btn` inside `1. Complete Your Customize Brief` (`CustomizeView.tsx` → `CustomizeAiAssistantModal.tsx`).
  - Token-gated with `CUSTOMIZE_AI_ASSISTANT` at the Super Admin-configured **`Customization AI Fee`** (`system_config/global.serviceCosts.customizeAiAssistant`, default `1` token; excluded from Timed Free Access Windows, requires `x-idempotency-key`, caches replays in `customize_ai_drafts/{txId}`, auto-refunds on failure).
  - Accepts `CustomizeAiAssistInputSchema` (5 guided interview questions, `additionalProperties: false`) and returns `CustomizeAiAssistResponseSchema` (populated values for all 10 Customize form fields across Gemini 3.5 Flash-Lite, Claude Haiku 4.5, gpt-6-luna, and pinned Gemini 3.8 Flash with deterministic fallback).

## 13. Master Order Ledger, Token Refunds & SuperAdmin / Main Admin Token Controls (`/api/admin/orders`)

### Master Order Ledger (`TokenTransactionDocSchema`)
- **Collection:** `token_transactions/{txId}` (Firestore rules: `allow read: if ownsDoc() || isAdmin(); allow write: if false;`)
- **Transaction Types (`TokenTxTypeSchema`):**
  - `"TOPUP"` (Stripe purchase credit)
  - `"GIFT"` (SuperAdmin / Main Admin no-charge complimentary token gift)
  - `"ADMIN_DEDUCT"` (SuperAdmin / Main Admin token deduction with explicit confirmation)
  - `"ADMIN_RESET"` (SuperAdmin / Main Admin token balance reset to 0 with explicit confirmation)
  - `"RADAR_SEARCH"` (Every AdRadarHQ search order, including 0-token superadmin searches)
  - `"AI_REMIX"`
  - `"REGENERATE_VARIATIONS"`
  - `"BRAND_CLONE"`
  - `"CUSTOMIZE_SERVICE"`
  - `"CUSTOMIZE_AI_ASSISTANT"`
  - `"REFUND"`
- **Fields (`additionalProperties: false` via `.strict()`):**
  - `txId`: string (1..128)
  - `uid`: string (1..128)
  - `email`: optional string (up to 320)
  - `type`: `TokenTxType`
  - `delta`: integer (`Math.round()`, negative for deductions, `0` for 0-token superadmin orders, positive for `TOPUP`, `GIFT`, and `REFUND`)
  - `balanceAfter`: non-negative integer
  - `idempotencyKey`: string (`^[a-zA-Z0-9_-]{8,128}$`)
  - `description`: string (1..240)
  - `refunded`: optional boolean (set to `true` when refunded by admin or system)
  - `refundTxId`: optional string (1..128)
  - `createdAt`: ISO 8601 datetime

### Order Refund Contract (`AdminRefundOrderRequestSchema`)
- **Endpoint:** `POST /api/admin/orders` (`action: "REFUND_ORDER"`)
- **Fields (`additionalProperties: false`):**
  - `action`: `"REFUND_ORDER"`
  - `txId`: string (1..128)
- **Behavior:** Requires `Confirm Refund` confirmation in UI; atomically credits `Math.abs(delta)` integer tokens back to `users/{uid}.tokenBalance`, writes a `REFUND` record in `token_transactions`, and marks the original order `refunded: true`.

### SuperAdmin & Main Admin Gift Tokens Contract (`AdminGiftTokensRequestSchema`)
- **Endpoint:** `POST /api/admin/orders` (`action: "GIFT_TOKENS"`) — authorized for `superadmin` and `admin` roles.
- **Fields (`additionalProperties: false`):**
  - `action`: `"GIFT_TOKENS"`
  - `recipientEmail`: valid email string (up to 254 chars)
  - `tokens`: positive integer (`1..1,000,000`, `Math.round()`)
  - `note`: optional string (up to 200 chars)
- **Behavior:** Credits integer tokens at `$0` charge (`type: "GIFT"`) to the recipient's wallet without creating a `stripe_purchases` revenue record.

### SuperAdmin & Main Admin Deduct Tokens Contract (`AdminDeductTokensRequestSchema`)
- **Endpoint:** `POST /api/admin/orders` (`action: "DEDUCT_TOKENS"`) — authorized for `superadmin` and `admin` roles.
- **Fields (`additionalProperties: false`):**
  - `action`: `"DEDUCT_TOKENS"`
  - `recipientEmail`: valid email string (up to 254 chars)
  - `tokens`: positive integer (`1..1,000,000`, `Math.round()`)
  - `note`: optional string (up to 200 chars)
- **Behavior:** Deducts specified integer tokens (clamped to 0 so balance never becomes negative, `type: "ADMIN_DEDUCT"`). Mandatory 2-step confirmation with explicit confirmation button required in UI.

### SuperAdmin & Main Admin Reset Tokens Contract (`AdminResetTokensRequestSchema`)
- **Endpoint:** `POST /api/admin/orders` (`action: "RESET_TOKENS"`) — authorized for `superadmin` and `admin` roles.
- **Fields (`additionalProperties: false`):**
  - `action`: `"RESET_TOKENS"`
  - `recipientEmail`: valid email string (up to 254 chars)
  - `note`: optional string (up to 200 chars)
- **Behavior:** Clears the user's token balance completely to `0` (`delta = -currentBalance`, `type: "ADMIN_RESET"`). Mandatory 2-step confirmation with explicit confirmation button required in UI before execution.

### SuperAdmin & Main Admin Reset Redistributive Ledger Contract (`AdminResetRedistributiveLedgerRequestSchema`)
- **Endpoint:** `PUT /api/admin/config` (`action: "RESET_REDISTRIBUTIVE_LEDGER"`) — authorized for `superadmin` and `admin` roles.
- **Fields (`additionalProperties: false`):**
  - `action`: `"RESET_REDISTRIBUTIVE_LEDGER"`
- **Behavior:** Safely archives all active records from `stripe_purchases` into `archived_stripe_purchases` (with `archivedAt` timestamp and admin UID) and clears `stripe_purchases`. Resets Total Tokens, Sum Amount (AUD), Sum Amount (USD), transaction count, and partner distribution amounts completely to `0`. Mandatory 2-step confirmation with explicit confirmation button required in UI before execution.

## 14. Permanent Supporter Role, Human-Readable Search Recording & Supporter Admin Panel

### Permanent Supporter Role
- **First-Time Login Assignment:** When a user logs in for the first time, they are permanently assigned `role: "supporter"` (tier: `"supporter"`). They remain supporters indefinitely across all sessions unless granted `superadmin` / `admin` authority.
- **Authority Scope:** Supporters have full access to Radar Search, Remix Studio, Brand Cards, Token Wallet, Customize Service, Message Super Admin, and their own **Supporter Admin Panel**.

### Database Search Recording (`type: "RADAR_SEARCH"`)
- **Collection:** `token_transactions/{txId}`
- **Logging Trigger:** Every search executed on Meta Ad Library, TikTok Creative Center, or Google Ads Transparency Center is recorded atomically via `withTokenGate`.
- **Human-Readable Query Description:** The `referenceId` field stores the descriptive search metadata rather than an opaque hash, e.g.:
  `${platform} Search: "${query}" (${country}${provenWinnersOnly ? ", 28+d" : ""})`
- **Zero-Token Tracking:** Even searches conducted at 0 tokens (e.g. when `searchStandard === 0` or executed by admins) are recorded with `delta: 0` so supporters have a complete historical search log.

### Supporter Admin Panel (`SupporterModal`) & Role-Specific Account Menu
- **Google Sign-In Account Menu (`account-menu-popover`):** Shows only the signed-in Google account identity, **`Act As Role View`** (for `superadmin` to view all Admin Panels based on role), the single active role's Admin Panel button directly below (`Super Admin Panel`, `Main Admin Panel`, `Ad Agent Admin Panel`, or `Supporter Admin Panel` via `open-supporter-button`), and `Sign out`.
- **Trigger:** Accessible for supporters from the top-navigation Account Menu via the "Supporter Admin Panel" button (`data-testid="open-supporter-button"`).
- **Navigation & Architectural Structure (Strictly 3 tabs: Tokens, Buy More Tokens, Messages, only):**
  1. **Tokens (`TOKENS`):**
     - Live integer token balance card (`1 Token = $1.00 AUD` default rate, non-expiring, integer economy).
     - Direct "Buy More Tokens" action button.
     - Chronological activity & search ledger from `token_transactions` (query details, country code, longevity filter, tokens deducted/credited, balance after, delivery status).
     - Search and platform filters (`ALL`, `META`, `TIKTOK`, `GOOGLE`, and action types).
  2. **Buy More Tokens (`BUY_TOKENS`):**
     - Embedded token pack catalog (`PACK_10`, `PACK_50`, `PACK_100`, `PACK_CUSTOM`) powered by Stripe Checkout.
     - AUD platform pricing with USD indicative estimate for non-AU/NZ supporters.
     - Statutory Australian Consumer Law 100% money-back guarantee.
  3. **Messages (`MESSAGES`):**
     - Direct communications and message history with Super Admin (`/api/contact`).
     - Plain-text message composer (subject, body, 0 tokens / free).
     - Statutory 7-year compliance archive and customized strategy deliverable replies.

### Global FAQ & Navigation Rules
- **Universal Top Header FAQ:**
  - "FAQs" is permanently and unconditionally rendered at the top of the header navigation across all viewports (desktop nav button and mobile header action button) and in the Account Menu for all user states (unauthenticated, supporter, main admin, super admin).
- **For all admin roles (`superadmin`, `admin`):**
  - Admins can open FAQs directly from the top header or manage full FAQ CRUD via the `FAQ Development` tab in the Admin Panel.
  - "Message Super Admin" is accessed strictly behind the Admin Panel (`User Messages` tab).
- **For supporters (`supporter`):**
  - The Account Menu provides single-click access to the Supporter Admin Panel containing Tokens, Buy More Tokens, and Messages only.

## 15. Main Admin Authority Scope & Superadmin Multi-Role View Simulation

### Main Admin Panel (`role === "admin"`)
- **Permitted Admin Tabs (Strictly 5 Tabs):**
  1. `CURRENCY` (Currency Controls: `isTokenSystemEnabled`, `isAudEnabled`, `isUsdEnabled`, `audToUsdRate`, `baseTokenRateAudCents`)
  2. `PRICING` (Service Pricing: integer token fees across all 7 platform actions)
  3. `PACKS` (Token Packs: `PACK_10`, `PACK_50`, `PACK_100` integer pricing)
  4. `MESSAGES` (User Messages: customer threads, 45-token Customize briefs, and AI Strategy Reply Designer)
  5. `FAQS` (FAQ Development: full CRUD over `system_config/faqs` via `/api/admin/faqs` with `requireRole: "admin"`)
- **Restricted SuperAdmin Exclusive Privileges:**
  - `LEDGER` (Redistributive Pool, Master Order Ledger, Token Refunds, SuperAdmin Gift Tokens)
  - `RBAC` (Role-Based Access Control matrix mutations & user tier assignments)
  - `DIAGNOSTICS` (Developer Diagnostics & system health telemetry)

### Superadmin Multi-Role View Simulation (`actingAsRole`)
- **State Contract (`SessionValue` in `src/components/auth/SessionProvider.tsx`):**
  - `isActualSuperadmin`: boolean (`true` strictly when authenticated user holds `superadmin` authority)
  - `actingAsRole`: `"superadmin" | "admin" | "supporter" | null`
  - `setActingRole(role)`: switches active UI role, permissions, navigation bar, and admin modal view in real time
  - `resetRole()`: immediately restores `superadmin` authority and clears simulation state
- **DOM Automation Bindings:**
  - `data-testid="act-as-role-superadmin"`, `data-testid="act-as-role-admin"`, `data-testid="act-as-role-supporter"`
  - `data-testid="acting-as-banner"`, `data-testid="reset-acting-role-button"`

## 16. 100% DOM Automation & Website User Assistant Contract (`window.__AD_RADAR_AGENT__`)

### 16.1 Universal Interactive Element Contract
- Every interactive element (`<button>`, `<a href>`, `<input>`, `<select>`, `<textarea>`, `[role="button"]`, `[role="tab"]`, `[role="radio"]`, `[role="switch"]`) across the application carries:
  - `data-agent-id`: Deterministic automation selector ID.
  - `data-testid`: Matching test selector ID.
  - `aria-label` (or `aria-labelledby`): Accessible label describing the element's purpose.
- `<AgentDomBridge />` (`src/components/agent/AgentDomBridge.tsx`) renders a non-visual `<script id="ad-radar-agent-manifest" type="application/json">` tag and maintains a runtime `MutationObserver` that guarantees any dynamically mounted modal or popover interactive element has synchronized `data-agent-id`, `data-testid`, and `aria-label` attributes with zero visual UI impact.

### 16.2 AI Assistant Slot-Filling & DOM Execution Engine (`src/lib/dom-agent-bridge.ts`)
- **Supported `AgentTaskId` Workflows:**
  1. `SEARCH_ADS`: Requires `query` (2–100 chars); optional `platform`, `country`, `mediaType`, `provenWinnersOnly`, `extendedLongevity`, `eliteWinnersOnly`.
  2. `MODEL_AND_REMIX_AD`: Requires `adId`.
  3. `CREATE_BRAND`: Requires `brandName`, `productServiceDescription`, `targetAudienceAvatar`, `corePainPoints`, `uniqueMechanismOrOffer`, `destinationUrl`; optional `toneOfVoice`.
  4. `SWITCH_ACTIVE_BRAND`: Requires `brandId`.
  5. `DUPLICATE_BRAND`: Requires `brandId`, `versionName`.
  6. `CLONE_GLOBAL_BRAND`: Requires `globalBrandId`.
  7. `DELETE_BRAND`: Requires `brandId` and explicit `userConfirmedDelete: true` (mandatory 2-step confirmation).
  8. `SUBMIT_CUSTOMIZE_BRIEF`: Requires `brandName`, `productServiceDescription`, `targetAudienceAvatar`, `corePainPoints`, `uniqueMechanismOrOffer`, `destinationUrl`, `extraDetailsAndNotes`.
  9. `BUY_TOKEN_PACK`: Requires `packId` (`PACK_10` | `PACK_50` | `PACK_100` | `PACK_CUSTOM`) and integer `customTokens` when `PACK_CUSTOM`.
  10. `SEND_SUPERADMIN_MESSAGE`: Requires plain-text `subject` and `body` (no external URLs/links).
  11. `SEARCH_FAQS`: Optional `searchQuery`.
  12. `CONFIGURE_GEO_TIME`: Requires `suburb`, `state`; optional `country`, `timeFormat`.
- **Pre-Check & Post-Mutation Verification:**
  - `preCheckElement(agentId)` and `waitForLayoutStability(agentId)` verify DOM presence, non-zero bounding box, computed visibility, enabled state, and two-frame layout stability before any click or fill.
  - `click(agentId)` and `fill(agentId, value)` verify post-action DOM mutation (`MutationObserver` + React-controlled value verification).

## 17. Monthly Search Subscription Contract (SuperAdmin & MainAdmin)

- **Current Availability Status (Hidden For Now):** Monthly Search Subscriptions are currently hidden across the UI and forced `enabled: false` in `normalizeConfig` via the master feature flag `ENABLE_MONTHLY_SUBSCRIPTIONS_FEATURE = false` in `src/lib/pricing.ts` (`TopNavWallet`, `FaqModal` via `AppFooter`, `SuperAdminModal`, and landing copy in `src/app/page.tsx`). All underlying data contracts, modal components, and Stripe webhook/checkout handlers remain preserved for future reintroduction.

### 17.1 Subscription Specification
- **Allowance:** 1,000 monthly tokens (1,000 tokens/month).
- **Pricing:** AUD $500/month default (50,000 AUD cents). Zero decimal places for platform AUD pricing.
- **Value Proposition:** Options for every search: Every option is one token. This gives you 1,000 of those. Get Access to 'Free to Use' Times (e.g. 1,000 base searches, or combinations of Proven winners, Extended days, Top winners, and AI remix tokens). Can also be used to pay for Customize your Brand Strategy with Professional Experts.
- **SuperAdmin & MainAdmin Exclusive:**
  - Only visible and accessible when `role === "superadmin"` or `role === "admin"`.
  - Only advertised strictly next to "FAQs" in the top header (`TopNavWallet.tsx` desktop nav and mobile header) and inside the Admin FAQ panel.
  - **SuperAdmin On/Off Toggle (Default is Off):** SuperAdmin can turn on and off subscriptions for Subscription (1K) directly in the Admin Control Panel under Service Pricing (`toggle-subscription-1k-btn`).
  - **Conditional Visibility:** If toggled OFF, Subscription (1K) is hidden from both desktop and mobile header navigation bars and FAQ modal, and checkout is disabled. If toggled ON, Subscription (1K) is shown.
  - The monthly AUD price can be changed at any time through the SuperAdmin / MainAdmin panel under the "PRICING" tab with instant debounced Firestore synchronization (`system_config/global.monthlySubscription.priceAud`).

### 17.2 Schema & State Contract
```json
{
  "monthlySubscription": {
    "enabled": false,
    "priceAud": 500,
    "searchesPerMonth": 1000,
    "name": "Monthly Search Subscription",
    "description": "1,000 monthly tokens for AUD $500/month. Options for every search: Every option is one token. This gives you 1,000 of those. Get Access to 'Free to Use' Times."
  }
}
```

### 17.3 Interactive DOM Bindings
- `data-agent-id="toggle-subscription-1k-btn"`, `data-testid="toggle-subscription-1k-btn"`
- `data-agent-id="subscription-1k-toggle-panel"`, `data-testid="subscription-1k-toggle-panel"`
- `data-agent-id="nav-link-subscription"`, `data-testid="nav-link-subscription"`
- `data-agent-id="mobile-header-subscription"`, `data-testid="mobile-header-subscription"`
- `data-agent-id="monthly-subscription-modal"`, `data-testid="monthly-subscription-modal"`
- `data-agent-id="subscribe-monthly-button"`, `data-testid="subscribe-monthly-button"`
- `data-agent-id="admin-grant-subscription-button"`, `data-testid="admin-grant-subscription-button"`
- `data-agent-id="sub-price-input"`, `data-testid="sub-price-input"`
- `data-agent-id="sub-option-base-search"`, `data-testid="sub-option-base-search"`, `data-agent-id="sub-tooltip-base-search"`
- `data-agent-id="sub-option-proven-winners"`, `data-testid="sub-option-proven-winners"`, `data-agent-id="sub-tooltip-proven-winners"`
- `data-agent-id="sub-option-extended-days"`, `data-testid="sub-option-extended-days"`, `data-agent-id="sub-tooltip-extended-days"`
- `data-agent-id="sub-option-top-winners"`, `data-testid="sub-option-top-winners"`, `data-agent-id="sub-tooltip-top-winners"`
- `data-agent-id="sub-option-ai-remix"`, `data-testid="sub-option-ai-remix"`, `data-agent-id="sub-tooltip-ai-remix"`
- `data-agent-id="sub-option-regenerate-variations"`, `data-testid="sub-option-regenerate-variations"`, `data-agent-id="sub-tooltip-regenerate-variations"`
- `data-agent-id="sub-option-customize-strategy"`, `data-testid="sub-option-customize-strategy"`, `data-agent-id="sub-tooltip-customize-strategy"`

## 18. Stripe Sandbox AUD Payments (Native Automatic Tax & Exclusive GST) & Subscription Fulfillment Contract

### 18.1 Zero Pre-Created Stripe Products & Native Automatic Stripe Tax
- **No Static Stripe Products:** All Checkout Sessions use dynamic inline `price_data` and `product_data` so SuperAdmin and MainAdmin price/token modifications in `system_config/global` apply immediately without creating or editing products in the Stripe Dashboard.
- **Currency & Tax Invariant:** Strictly settled in Australian Dollars (`currency: "aud"`).
- **Native Automatic Stripe Tax (`automatic_tax: { enabled: true }`, `tax_behavior: "exclusive"`):**
  - Stripe automatically calculates and adds 10% Australian GST for Australian buyers (`country === "AU"`).
  - New Zealand (`NZ`) has no GST. All buyers outside Australia (including New Zealand and international) pay $0 tax.
  - Zero manual `tax_rates` (`txr_...`) or `ensureAuGstTaxRateId` logic.
- **Two Payment Modes:**
  1. **Buy Tokens (`PACK_10`, `PACK_50`, `PACK_100`, `PACK_CUSTOM`):**
     - `mode: "payment"`, `invoice_creation: { enabled: true, invoice_data: { description, custom_fields, footer, rendering_options: { amount_tax_display: "exclude_tax" }, metadata } }`, `automatic_tax: { enabled: true }`
     - `invoice_data.description`, `payment_intent_data.description`, and `product_data.description` explicitly link the charge to **AdRadarHQ Web App (`adradarhq.com`)**, the **token purchase quantity**, and the **ex-GST AUD subtotal** (`+10% GST` added exclusively if customer is in Australia; `$0` tax outside Australia). `custom_fields` include `Web App`, `Token Purchase`, `Subtotal (ex-GST)`, and `AI Foundation ABN`.
     - `price_data`: `{ currency: "aud", tax_behavior: "exclusive", unit_amount: pack.priceCents, product_data: { name, description, metadata } }`
     - Upon payment confirmation, the purchased integer tokens are atomically distributed to `users/{uid}.tokenBalance` and logged in `token_transactions/{sessionId}` and `stripe_purchases/{sessionId}`.
  2. **Buy Monthly Search Subscription (`SUB_MONTHLY_1000`):**
     - `mode: "subscription"`, `automatic_tax: { enabled: true }`, `subscription_data: { description, metadata }`
     - `price_data`: `{ currency: "aud", tax_behavior: "exclusive", unit_amount: pack.priceCents, recurring: { interval: "month" }, product_data: { name, description, metadata } }` (explicitly linking to `AdRadarHQ Web App (adradarhq.com)`, monthly token quantity, and ex-GST AUD subtotal).
     - Upon payment confirmation, the subscription starts (`subscriptionStatus: "active"`, `stripeSubscriptionId`, `subscriptionTokensPerMonth: 1000`) and 1,000 tokens are atomically distributed to `users/{uid}.tokenBalance`.

### 18.2 Direct Session Confirmation Endpoint (`POST /api/wallet/confirm`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "ConfirmCheckoutSessionRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["sessionId"],
  "properties": {
    "sessionId": {
      "type": "string",
      "pattern": "^cs_(test|live)_[A-Za-z0-9_]+$"
    }
  }
}
```
- **Idempotency Guarantee:** Both `POST /api/wallet/confirm` (triggered on return to `/wallet?checkout=success&session_id={CHECKOUT_SESSION_ID}`) and `POST /api/webhooks/stripe` (`checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`) share `fulfillCheckoutSession(session)` with deterministic `txId = session.id`, preventing any possibility of double-crediting.

## 19. Dual-Engine TikTok Top-Performing Ads & `tiktok-viral-ad-intelligence` Skill Contract (`CACHE_VERSION = "9"`)

### 19.1 Dual-Engine Ingestion (`src/lib/tiktok-topads.ts` & `src/lib/radar.ts`)
- **Engine 1 — TikTok Creative Center Top Ads (`fetchTikTokCreativeCenterTopAds`):**
  - Connects to `https://ads.tiktok.com/business/creativecenter/inspiration/topads/` via Apify REST API (`APIFY_API_TOKEN` + `APIFY_TIKTOK_TOPADS_ACTOR_ID`) or custom endpoint (`TIKTOK_CREATIVE_CENTER_API_URL`).
  - Supports native global countries (`AU`, `NZ`, `US`, `CA`, `GB`), CTR percentile badges (`Top 1% CTR`, `Top 5% CTR`), campaign objectives (`Conversions`, `Product Sales`), and verified engagement (`totalLikes`, `totalViews`).
  - Gracefully returns `[]` when no optional token is configured, ensuring zero-config reliability.
- **Engine 2 — TikTok Commercial Content Library (`searchApi("tiktok_ads_library")`):**
  - Multi-pass query strategy: Pass 1 queries exact quoted phrase `"${cleanQuery}"` sorted by `unique_users_seen_high_to_low` (up to 4 pages); Pass 2 supplements with unquoted keywords when Pass 1 yields fewer than 30 raw ads.
  - Enriches every TikTok ad with extracted/inferred `headline` (`buildTikTokHeadline`), `ctaText` (`inferTikTokCta`), UGC format classification (`detectTikTokUgcFormat`), `landingPageUrl`, and calibrated `totalLikes`.

### 19.2 4-Pillar TikTok Viral Winner Matrix (`src/lib/radar-matrix.ts`)
- **View Velocity (`viewsPerDay`):** `Math.round(totalViews / Math.max(1, activeDaysCount))` awards up to `+15` scale points to high-velocity breakout ads alongside evergreen longevity (`28+d`, `60+d`, `90+d`).
- **Universal Hook & UGC Evaluation:** Evaluates 9 direct-response and TikTok UGC pattern groups across both brand-scoped and unbranded searches.
- **Skill Specification:** Documented in [`skills/tiktok-viral-ad-intelligence/SKILL.md`](skills/tiktok-viral-ad-intelligence/SKILL.md) with strict `additionalProperties: false` schemas compatible with Gemini 2.5 Flash-Lite, Claude Haiku 4.5, and gpt-6-luna.

## 20. Website Sentences, AI Works & Multilingual FAQ RAG Studio Across All Admin Panels (`/api/rag`, `/api/rag/translate`)

### 20.1 RAG Sentence Item Schema (`RagSentenceItemSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "RagSentenceItem",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "ragId",
    "sourceType",
    "section",
    "originalText",
    "languageCode",
    "languageName",
    "translatedText",
    "keywords",
    "isHumanVerified",
    "approvalStatus",
    "contributorEmail",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "ragId": { "type": "string", "minLength": 1, "maxLength": 128 },
    "sourceType": {
      "type": "string",
      "enum": ["FAQ", "WEBSITE_UI", "RADAR_SEARCH", "AI_REMIX", "CUSTOMIZE_AI"]
    },
    "sourceId": { "type": "string", "maxLength": 128 },
    "section": { "type": "string", "minLength": 1, "maxLength": 120 },
    "originalText": { "type": "string", "minLength": 1, "maxLength": 4000 },
    "question": { "type": "string", "maxLength": 500 },
    "answer": { "type": "string", "maxLength": 4000 },
    "languageCode": { "type": "string", "minLength": 2, "maxLength": 16, "default": "en" },
    "languageName": { "type": "string", "minLength": 1, "maxLength": 64, "default": "English" },
    "translatedQuestion": { "type": "string", "maxLength": 500 },
    "translatedText": { "type": "string", "minLength": 1, "maxLength": 4000 },
    "keywords": {
      "type": "array",
      "maxItems": 40,
      "items": { "type": "string", "maxLength": 64 }
    },
    "isHumanVerified": { "type": "boolean", "default": true },
    "approvalStatus": { "type": "string", "enum": ["pending", "approved"], "default": "approved" },
    "contributorUid": { "type": "string", "maxLength": 128 },
    "contributorEmail": { "type": "string", "maxLength": 254 },
    "contributorRole": { "type": "string", "maxLength": 32 },
    "approvedByEmail": { "type": "string", "maxLength": 254 },
    "approvedByRole": { "type": "string", "maxLength": 32 },
    "approvedAt": { "type": "string", "format": "date-time" },
    "createdAt": { "type": "string", "format": "date-time" },
    "updatedAt": { "type": "string", "format": "date-time" }
  }
}
```

### 20.2 Instant Google Translate Request Schema (`POST /api/rag/translate`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "GoogleTranslateRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["text", "targetLang"],
  "properties": {
    "text": { "type": "string", "minLength": 1, "maxLength": 4000 },
    "question": { "type": "string", "maxLength": 500 },
    "sourceLang": { "type": "string", "minLength": 2, "maxLength": 16, "default": "en" },
    "targetLang": { "type": "string", "minLength": 2, "maxLength": 16 }
  }
}
```
- **All Admin Panels Coverage:** **Website Sentences, AI Works & Multilingual FAQ RAG Studio** (`GlobalRagCorpusSection`) is embedded in all 4 Admin Panels — Super Admin Panel (`SuperAdminModal`), Main Admin Panel (`SuperAdminModal`), Ad Agent Admin Panel (`AdAgentModal` tab `RAG_STUDIO`), and Supporter Admin Panel (`SupporterModal` tab `RAG_STUDIO`).
- **Mandatory Human-Edit Gate (Anti-Auto-Translation Rule):** `POST /api/rag/translate` requires `submit_rag_translations` and returns a Google Translate draft. Both client validation and server-side `assertHumanEditedTranslation` in `src/lib/rag-engine.ts` reject unedited auto-translations (`normalized translatedText === autoTranslatedText` or fresh Google Translate output) and untranslated copies (`translatedText === originalText` for non-English entries). Registered users must edit a translation before storing it in Firestore.
- **Natural Human Sentences Only Rule (`src/lib/rag-validation.ts`):** All submitted, approved, edited, and retrieved RAG sentences (`originalText`, `translatedText`, `question`, `translatedQuestion`) must read as real sentences in normal human writing (`validateNaturalHumanSentence` / `isNaturalHumanSentence`). Automated security probe strings (`SEC_PROBE_*`, `XSS_PROBE`, `SQLI_PROBE`), underscore identifiers (`foo_bar_123`), programming syntax/code/HTML/SQL (`<script>`, `SELECT ... FROM`, `const x = ...`, `{ ... }`, `=>`, `===`), and single-word test noise (`"hi"`, `"hello"`) are strictly rejected (`400 INVALID_INPUT`) and filtered out before entering the queue or corpus.
- **Multi-Role Approval Workflow:**
  - Submissions from `supporter`, `agency`, or `moderator` (or roles without `approve_rag_translations`) store as `approvalStatus: "pending"` in `rag_custom_entries` and remain excluded from public FAQ lookups (`GET /api/rag?approvedOnly=1`) until approved.
  - Only **Main Admin (`admin`)**, **Super Admin (`superadmin`)**, or **Ad Agent (`ad_agent`)** with `approve_rag_translations` can approve pending entries via `PUT /api/rag` (`action: "APPROVE_ENTRY"`), promoting `approvalStatus: "approved"` with approver audit fields (`approvedByEmail`, `approvedByRole`, `approvedAt`).

## 21. User Self-Service Token Refresh to 0 (`POST /api/wallet/reset`)

### 21.1 Request Schema (`WalletSelfResetRequestSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "WalletSelfResetRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["confirmForfeit"],
  "properties": {
    "confirmForfeit": { "type": "boolean", "const": true }
  }
}
```
- **Permanent Forfeit Confirmation:** Clicking `Refresh Tokens to 0` opens a centered confirmation pop-up modal (`wallet-confirm-refresh-zero-box` in `WalletView.tsx`, `supporter-confirm-refresh-zero-box` in `SupporterModal.tsx`) explaining that clearing unused tokens to `0` permanently forfeits them and **cannot be undone**, requiring explicit confirmation (`confirmForfeit: true`). Atomically updates `users/{uid}.tokenBalance` to `0` and logs an immutable `ADMIN_RESET` transaction in `token_transactions`.

## 22. Super Admin Exclusive Token Controls (`POST /api/admin/orders`)
- **Strict Super Admin Authorization (`requireRole: "superadmin"`):** Only `role === "superadmin"` is authorized to execute token ledger mutations via `POST /api/admin/orders`.
- **Permitted Actions Only:**
  1. **Add Tokens (`GIFT_TOKENS` / `ADD_TOKENS`)**: Validated via `AdminGiftTokensRequestSchema` (with mandatory confirmation in the **All Users & Multi-Role RBAC Directory Table**).
  2. **Remove / Minus Tokens (`DEDUCT_TOKENS` / `REMOVE_TOKENS`)**: Validated via `AdminDeductTokensRequestSchema` with mandatory confirmation and hard non-negative enforcement (`tokenBalance >= 0`).
  3. **Reset to Zero (`RESET_TOKENS`)**: Validated via `AdminResetTokensRequestSchema` with mandatory confirmation to reset a user's token balance to `0`.
  4. **Refund Tokens (`REFUND_ORDER`)**: Validated via `AdminRefundOrderRequestSchema` with mandatory confirmation in the **Master Order Ledger** to restore deducted tokens to the customer wallet.
- **Consolidated User Token Controls (`SuperAdminModal.tsx`):**
  - `Super Admin Token Controls` (`user-token-management-card`) and `All Users Token Balances` (`all-users-token-balances-section`) have been removed from the `LEDGER` tab.
  - The **Master Order Ledger** (`data-agent-id="master-order-ledger-section"`) remains collapsible (`data-agent-id="toggle-master-order-ledger-btn"`) and provides inline **`Refund Tokens` -> `Confirm Refund`** on deduction orders.
  - In **All Users & Multi-Role RBAC Assignment (`USERS` tab)**:
    - The standalone **`Super Admin Quick Assign Multiple Roles by Email`** panel (`users-tab-quick-assign-card`) has been removed from the `USERS` tab; all user search and multi-role assignment controls live inside the **All Users & Multi-Role RBAC Directory Table** (`data-agent-id="all-users-rbac-table"`).
    - Inside the expanded **All Users & Multi-Role RBAC Directory Table**, an integrated **Email & Name Search Bar** (`data-agent-id="all-users-search-input"`, `placeholder="Search by email or name..."`, clear button `data-agent-id="clear-all-users-search-btn"`, and live counter `data-agent-id="all-users-match-count"`) filters users across `email`, resolved `displayName` (hydrated in `getRbacUsersList()` from the Firebase Auth record of each Ad Radar user, `users` `displayName`/`name`, and `ad_agents` `name` plus live `adAgentLedger` studio names), `uid`, and assigned RBAC roles, with an empty-state row (`data-agent-id="all-users-empty-row"`).
    - Every user row displays live non-negative integer `tokenBalance` (`tokenBalance >= 0`) alongside Super Admin inline controls with mandatory confirmation: **`+ Add Tokens` -> `Confirm Add`**, **`- Tokens` -> `Confirm`**, and **`Reset to Zero` -> `Confirm Reset to Zero`**.
  - **User Deletion with Mandatory Confirmation (`DELETE /api/admin/rbac`, `DeleteUserRequestSchema`):**
    - Every deletable user row in **All Users** renders **`Delete`** (`data-agent-id="delete-user-btn-<uid>"`) which expands a mandatory two-step **`Confirm Delete`** (`data-agent-id="confirm-delete-user-btn-<uid>"`) + **`Cancel`** (`data-agent-id="cancel-delete-user-btn-<uid>"`) prompt.
    - Validated strictly via `DeleteUserRequestSchema` (`action: "DELETE_USER"`, `uid`, optional `email`, `confirmDelete: true`, `additionalProperties: false`).
    - Permanently blocks deleting the permanent database Super Admin account or the caller's own active session. Main Admin can't delete a Main Admin (roles read from `users/{uid}`).
    - Removes the person from **Ad Radar only**: recursively deletes their `users/{uid}` record(s) with all subcollections (`brands`, `library_purchases`), deletes the `global_brands` copies they authored, and deactivates any Ad Agent routing entry (`inActiveLedger: false`, `status: "inactive"`). Preserves the statutory 7-year compliance records (`token_transactions`, `stripe_purchases`, `admin_messages`, `customize_requests`).
    - Their **Firebase Auth account is never deleted and its sessions are never revoked**: the Firebase project is shared with other apps, so that would remove them from those apps too. If they sign in to Ad Radar again, they start over as a new Supporter.
  - **Who appears in the table:** only people with a `users/{uid}` record in the `ad-radar` database (signed in to Ad Radar, or given a role or tokens here). `getRbacUsersList()` reads that collection and looks up Auth names/photos for those users only (`getUsers`, 100 per call); it never lists the shared project's Auth users.

## 23. Hard Non-Negative Token Balance & Zero-Balance Purchase Requirement Contract (`tokenBalance >= 0`)
- **Hard Non-Negative Rule (`tokenBalance >= 0`):**
  - No account can ever have a negative token balance in Firestore (`users/{uid}.tokenBalance`), API responses, or client state.
  - `ensureUserDoc` in `src/lib/token-ledger.ts` automatically clamps and heals any negative `tokenBalance` in Firestore to `0`.
  - `deductTokens` in `src/lib/token-ledger.ts` and `deductTokensFromUser` in `src/lib/admin.ts` reject any deduction or Super Admin token removal that would reduce a user's balance below `0`, and write explicit integer `tokenBalance: balanceAfter` (`Math.max(0, currentBalance - cost)`) values inside Firestore transactions.
- **Zero-Balance Purchase Requirement (All Roles):**
  - All role exemptions (`0 tokens (Admin)`) are removed from `withTokenGate`, `RadarFilterBar`, and `CostTag`.
  - When an account's `tokenBalance` is `0` (or less than the action cost), **all users** (including Super Admin, Admin, Moderator, Agency, and Supporter) are blocked from executing paid actions (`RADAR_SEARCH`, `AI_REMIX`, `REGENERATE_VARIATIONS`, `BRAND_CLONE`, `CUSTOMIZE_SERVICE`) with HTTP `402 INSUFFICIENT_TOKENS` and must buy more tokens.

## 24. Ad Agent RBAC Role (`ad_agent`), Geolocation Customize Matching & Ad Agent Distribution Ledger (`/api/ad-agent`, `/api/customize`)

### 24.1 Ad Agent Profile & Geolocation Schema (`AdAgentProfileSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AdAgentProfile",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "agentId",
    "uid",
    "name",
    "email",
    "phone",
    "location",
    "redistributionPercent",
    "status",
    "isSuperAdminBuiltIn",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "agentId": { "type": "string", "minLength": 1, "maxLength": 128 },
    "uid": { "type": "string", "maxLength": 128 },
    "name": { "type": "string", "minLength": 2, "maxLength": 120 },
    "email": { "type": "string", "format": "email", "maxLength": 254 },
    "phone": { "type": "string", "minLength": 3, "maxLength": 40 },
    "location": {
      "type": "object",
      "additionalProperties": false,
      "required": ["suburb", "state", "country", "latitude", "longitude"],
      "properties": {
        "suburb": { "type": "string", "minLength": 1, "maxLength": 120 },
        "state": { "type": "string", "minLength": 1, "maxLength": 64 },
        "country": { "type": "string", "minLength": 1, "maxLength": 64 },
        "latitude": { "type": "number", "minimum": -90, "maximum": 90 },
        "longitude": { "type": "number", "minimum": -180, "maximum": 180 }
      }
    },
    "bankOrPayIdDetails": { "type": "string", "maxLength": 500 },
    "redistributionPercent": {
      "type": "integer",
      "enum": [10, 20, 30, 40, 50, 60, 70]
    },
    "status": {
      "type": "string",
      "enum": ["active", "inactive"]
    },
    "inActiveLedger": { "type": "boolean", "default": true },
    "isSuperAdminBuiltIn": { "type": "boolean" },
    "claimedCustomizationsTokens": { "type": "integer", "minimum": 0 },
    "claimedTokens": { "type": "integer", "minimum": 0 },
    "claimedAudCents": { "type": "integer", "minimum": 0 },
    "claimedUsdCents": { "type": "integer", "minimum": 0 },
    "lastResetAt": { "type": "string", "format": "date-time" },
    "lastResetBy": { "type": "string" },
    "createdAt": { "type": "string", "format": "date-time" },
    "updatedAt": { "type": "string", "format": "date-time" }
  }
}
```
- **Role Rules & Self-Service Status Toggle (`ON` / `OFF`):**
  - **Super Admin (`superadmin`):** Automatically provisioned as an active Ad Agent (`isSuperAdminBuiltIn: true`, `inActiveLedger: true`) — **no registration required**.
  - **Main Admin (`admin`):** Can register as an Ad Agent via `AdAgentModal.tsx` while retaining their `admin` role.
  - **Approved Ad Agents (`ad_agent`):** Everyone who registers as an agent and is approved with the `"ad_agent"` RBAC role (via `PUT /api/admin/rbac` `ASSIGN_USER_ROLE` or `POST /api/ad-agent` `REGISTER_AD_AGENT`) is automatically saved in the `ad_agents` records pool (`inActiveLedger: false`, `status: "inactive"` until activated by Super Admin) and can be activated one-by-one into the active `Ad Agent & Customizations Value` list directly from the Super Admin panel.
  - **Ad Agent Self-Service Status Toggle (`POST /api/ad-agent` with `action: "AGENT_TOGGLE_OWN_STATUS"` / `ToggleOwnAdAgentStatusRequestSchema`):**
    - Any Ad Agent currently in the active list (`inActiveLedger !== false`) can turn their Ad Agent status **OFF** (`status: "inactive"`) or back **ON** (`status: "active"`) inside `AdAgentModal.tsx`.
    - When turned **OFF** (`"inactive"`) or when `inActiveLedger === false`, the Ad Agent is excluded from `findClosestAdAgent` and `publicAgents` so no new Customize orders are routed to them until active in the ledger.
- **Closest Ad Agent Matching & Customer Choice When Multiple Ad Agents Are Available (`POST /api/customize`):**
  - Customers enter/auto-detect their geolocation (`customerLocation`) on the **Customize your Brand Strategy with Professional Experts** form and pay the Super Admin-configured `customizeService` token cost (`config.serviceCosts.customizeService`).
  - `findClosestAdAgent` calculates the Haversine great-circle distance in kilometers to every active Ad Agent (`status === "active" && inActiveLedger !== false`). When more than one active Ad Agent is available, all active Ad Agents are displayed sorted by proximity so the customer can choose their preferred Ad Agent (`selectedAgentId`, max 128 chars), or default to the closest Ad Agent.
  - The customer is immediately informed which Ad Agent is handling their customization, and the assigned Ad Agent receives the Customize order in their **Ad Agent Panel** (`AdAgentModal.tsx`).
- **One-by-One Add, Remove & Permanent Record Retention in Ad Agent Distribution Ledger (`SuperAdminModal.tsx`):**
  - **Active List (`liveAdAgentLedger`, `inActiveLedger !== false`):** Renders the **Ad Agent & Customizations Value** table (`ad-agent-distribution-ledger-table`). Every row supports one-by-one removal via a mandatory two-step confirmation (`delete-ad-agent-<agentId>` -> `confirm-delete-ad-agent-<agentId>` / `cancel-delete-ad-agent-<agentId>`).
  - **Soft-Removal Preserves 100% of Records (`POST /api/ad-agent` `SUPERADMIN_DELETE_AGENT` / `SuperAdminRemoveAdAgentFromActiveRequestSchema`):** Removing an Ad Agent from the active `Ad Agent & Customizations Value` table sets `inActiveLedger: false` and `status: "inactive"` in `ad_agents/{agentId}` **without deleting their Firestore document or revoking their RBAC approval**. All personal details, phone, geolocation, `bankOrPayIdDetails`, `redistributionPercentage`, payout reset history, and customizations value remain permanently stored.
  - **Registered & Approved Ad Agent Records Pool (`ad-agent-saved-records-panel`, `inActiveLedger === false`):** Displays every registered and RBAC-approved Ad Agent record not currently in the active table, with one-by-one **`+ Activate`** (`activate-saved-ad-agent-<agentId>`, `POST /api/ad-agent` `SUPERADMIN_ACTIVATE_AGENT` / `SuperAdminActivateAdAgentRequestSchema`) and **`Edit / View`** (`edit-saved-ad-agent-<agentId>`) controls, plus full auto-fill selection in `select-registered-ad-agent-dropdown` and manual one-by-one agent creation (`quick-new-ad-agent-btn` / `SUPERADMIN_UPSERT_AGENT`).

### 24.4 Ad Agent `'Distributions'` Tab & Distribution Item Schemas (`AdAgentDistributionPricingMetaSchema`, `AdAgentDistributionItemSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AdAgentDistributionPricingMeta",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "audCentsPerToken",
    "customizeServiceTokens",
    "isTokenSystemEnabled",
    "isAudEnabled",
    "isUsdEnabled"
  ],
  "properties": {
    "audCentsPerToken": { "type": "integer", "minimum": 1 },
    "customizeServiceTokens": { "type": "integer", "minimum": 0 },
    "isTokenSystemEnabled": { "type": "boolean" },
    "isAudEnabled": { "type": "boolean" },
    "isUsdEnabled": { "type": "boolean" }
  }
}
```
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AdAgentDistributionItem",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "agentId",
    "uid",
    "name",
    "email",
    "phone",
    "locationLabel",
    "latitude",
    "longitude",
    "customizationsCount",
    "totalCustomizationsTokens",
    "totalCustomizationsAudCents",
    "totalCustomizationsUsdCents",
    "redistributionPercentage",
    "redistributionTokens",
    "redistributionAudCents",
    "redistributionUsdCents",
    "status",
    "isSuperAdminBuiltIn"
  ],
  "properties": {
    "agentId": { "type": "string", "minLength": 1, "maxLength": 128 },
    "uid": { "type": "string", "maxLength": 128 },
    "name": { "type": "string", "minLength": 1, "maxLength": 120 },
    "email": { "type": "string", "format": "email", "maxLength": 254 },
    "phone": { "type": "string", "maxLength": 40 },
    "bankOrPayIdDetails": { "type": "string", "maxLength": 500 },
    "locationLabel": { "type": "string", "maxLength": 240 },
    "latitude": { "type": "number", "minimum": -90, "maximum": 90 },
    "longitude": { "type": "number", "minimum": -180, "maximum": 180 },
    "customizationsCount": { "type": "integer", "minimum": 0 },
    "totalCustomizationsTokens": { "type": "integer", "minimum": 0 },
    "totalCustomizationsAudCents": { "type": "integer", "minimum": 0 },
    "totalCustomizationsUsdCents": { "type": "integer", "minimum": 0 },
    "redistributionPercentage": {
      "type": "integer",
      "enum": [10, 20, 30, 40, 50, 60, 70]
    },
    "redistributionTokens": { "type": "integer", "minimum": 0 },
    "redistributionAudCents": { "type": "integer", "minimum": 0 },
    "redistributionUsdCents": { "type": "integer", "minimum": 0 },
    "status": { "type": "string", "enum": ["active", "inactive"] },
    "inActiveLedger": { "type": "boolean" },
    "isSuperAdminBuiltIn": { "type": "boolean" },
    "lastResetAt": { "type": "string", "format": "date-time" }
  }
}
```
- **Ad Agent Exclusive `'Distributions'` Tab (`SupporterModal.tsx`, `AdAgentModal.tsx`, `AdAgentDistributionsPanel.tsx`):**
  - Regular Supporters see 3 tabs (`Tokens`, `Buy More Tokens`, `Messages`) in `SupporterModal.tsx`. Whenever a user holds the `ad_agent` role (`role === "ad_agent"` or `ad_agent` in `profile.roles` / `claims`, unless Super Admin is explicitly previewing pure `Supporter`), they see one extra tab: **`Distributions`** (`supporter-tab-distributions`), plus **`Distributions`** (`ad-agent-tab-distributions`) in `AdAgentModal.tsx`.
  - Displays only the signed-in Ad Agent's own record from Super Admin's **Ad Agent & Customizations Value** ledger (`visibleLedger` strictly enforces `row.email === viewer.email || row.uid === viewer.uid` on the server): **Ad Agent Name**, **Redistribution Percentage**, **Customizations Total** (strict integer tokens `⚡` + AUD/USD hover estimate), and **Redistribution Amount** (AUD/USD payouts calculated on net customization revenue after deducting Stripe processing fees `1.75% + $0.30 AUD` per order via `netAudCentsAfterStripeFee`).
  - **Live Reset-to-Zero Sync (`SUPERADMIN_RESET_AGENT_ZERO` & `computeAdAgentDisplayItem`):** Super Admin uses `Reset 0 ⚡` -> `Confirm Reset 0 ⚡` after settling an Ad Agent payout (updating `claimed*` and `lastResetAt` on `ad_agents/{agentId}` without touching the Ad Agent's personal wallet). Subscribes to `ad_agents/{agentId}` via Firestore `onSnapshot` and `ad-agent-ledger-updated` events so the Ad Agent's **Redistribution Amount** immediately updates to `⚡ 0` (`Refreshed to 0`), and only new unpaid customizations completed after `lastResetAt` accrue toward the unpaid redistribution balance.

### 24.5 Terms of Service Independent Contractor & Account in Good Standing Clause
- **Independent Contractor Status:** Ad Agents are outsourced independent contractors who are only associated with Ad Radar HQ by the way of independent contractors.
- **No Legal Representation:** Ad Agents are neither employees, partners, agents, nor authorized legal representatives of Ad Radar HQ or AI Foundation.
- **Account in Good Standing:** An account in Good Standing is an Ad Agent account that is regularly used, building customizations on a routine basis, and free of conflict with other Ad Agents and affiliates.
- **Individual Pricing & Specialization:** Each Ad Agent's individual pricing structure is theirs alone, and Ad Radar HQ does not have any control over their specialization and expert services.
- **Independent Opinions & Advice:** All advice, campaign strategies, creative directions, contractor recommendations, and opinions expressed or provided by Ad Agents (and their subcontractors) are strictly their own independent views and do not represent Ad Radar HQ.

### 24.6 Ad Agent Memorandum of Agreement (`.txt`) Download (`AdAgentMoaDocumentSchema`, `src/lib/ad-agent-moa.ts` & `SuperAdminModal.tsx`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "AdAgentMoaDocument",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "agentId",
    "name",
    "email",
    "phone",
    "locationLabel",
    "latitude",
    "longitude",
    "redistributionPercentage",
    "status"
  ],
  "properties": {
    "agentId": { "type": "string", "minLength": 1, "maxLength": 128 },
    "name": { "type": "string", "minLength": 1, "maxLength": 120 },
    "email": { "type": "string", "format": "email", "maxLength": 254 },
    "phone": { "type": "string", "minLength": 1, "maxLength": 60 },
    "suburb": { "type": "string", "maxLength": 120 },
    "state": { "type": "string", "maxLength": 120 },
    "country": { "type": "string", "maxLength": 8 },
    "locationLabel": { "type": "string", "minLength": 1, "maxLength": 240 },
    "latitude": { "type": "number", "minimum": -90, "maximum": 90 },
    "longitude": { "type": "number", "minimum": -180, "maximum": 180 },
    "bankOrPayIdDetails": { "type": "string", "maxLength": 500 },
    "redistributionPercentage": {
      "type": "integer",
      "enum": [10, 20, 30, 40, 50, 60, 70]
    },
    "status": { "type": "string", "enum": ["active", "inactive"] }
  }
}
```
- **UI & DOM Bindings (`SuperAdminModal.tsx`):** Every Ad Agent row inside **Ad Agent Distribution Ledger -> Ad Agent & Customizations Value** (`ad-agent-distribution-ledger-table`) includes an **`MOA`** button (`data-agent-id="download-ad-agent-moa-<agentId>"`, `data-testid="download-ad-agent-moa-<agentId>"`, `aria-label="Download Memorandum of Agreement text file for <name>"`).
- **Generated `.txt` Output (`ad-agent-moa-<safeName>-<YYYY-MM-DD>.txt`):** Sanitizes and validates the Ad Agent record via `AdAgentMoaDocumentSchema` (with deterministic fallback) and downloads the complete Memorandum of Agreement containing the Ad Agent's Name, the 6-part Ad Agent MOU terms (1. Fulfilling Customer Customization Orders, 2. Profile/Availability/Geolocation, 3. Earnings & Redistribution Ledger including locked-in distribution percentage while the account remains in good standing, AUD pricing for Australian Ad Agents, international payout methods, and on-demand payouts with the generally accepted $1000 payout threshold guideline, 4. Contractor Directory Management, 5. Legal & Operational Status including independent contractor status, mutual-agreement termination at any time, and that it is not a legally binding contract, and 6. Proof of Work covering 30-day web app login/contract work inactivity suspension and lifting of suspension at Super Admin's discretion upon notice), full Ad Agent contact & payout details, and counterparty details (**David Robertson**, **The AI Foundation**, **ABN 36 339 516 584**).

## 25. Super Admin Timed Free Access Window (`system_config/global.freeAccessWindow` & `PUT /api/admin/config`)

### `FreeAccessWindow` (`FreeAccessWindowSchema`)
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["enabled", "durationMinutes", "startedAt", "expiresAt", "activatedByEmail", "allowedCountries"],
  "properties": {
    "enabled": { "type": "boolean" },
    "durationMinutes": { "type": ["integer", "null"], "enum": [15, 30, 60, 1440, null] },
    "startedAt": { "type": ["string", "null"], "format": "date-time" },
    "expiresAt": { "type": ["string", "null"], "format": "date-time" },
    "activatedByEmail": { "type": ["string", "null"], "format": "email" },
    "allowedCountries": {
      "type": "array",
      "items": { "type": "string", "minLength": 2, "maxLength": 8 }
    }
  }
}
```
- **Super Admin Exclusive Control & World Country Selector (`PUT /api/admin/config` with `action: "SET_FREE_ACCESS_WINDOW"`):**
  - Strictly enforces `{ requireRole: "superadmin" }` (`role === "superadmin"`). Main Admin (`admin`) and all other roles are rejected with `403 FORBIDDEN`.
  - Top panel under **Service Pricing** in `SuperAdminModal.tsx` (`feature-card-pricing-free-access`) provides:
    1. **All Countries Dropdown (`free-access-country-dropdown`):** Lists `"ALL"` (`🌐 All Countries (Worldwide)`) plus all 249 ISO 3166-1 alpha-2 world countries (`WORLD_COUNTRIES` in `src/lib/countries.ts`) so Super Admin can select which countries receive free use and remove or reset countries at any time.
    2. **Four Timed Toggle Buttons:** **Free 15 Minutes** (`15`), **Free 30 Minutes** (`30`), **Free Hour** (`60`), and **Free 24 Hours** (`1440`), plus **Turn Off Free Access Now** (`null`).
  - While `enabled === true` and `Date.parse(expiresAt) > Date.now()`, `isChargingEnabled(config, nowMs, userData, isSuperAdmin, userCountry)` returns `false` for **ALL Subscribers in the selected countries** (`isCountryEligibleForFreeAccess(config.freeAccessWindow, userCountry)`), and `withTokenGate` forces `effectiveCost = 0` across self-serve actions (`RADAR_SEARCH`, `AI_REMIX`, `REGENERATE_VARIATIONS`, `BUILD_REMIXED_AD_TEXT`, `LIBRARY_ITEM_PURCHASE`, `BRAND_CLONE`, `BRAND_TXT_DOWNLOAD`, `SEARCHMIX_DOWNLOAD`). **Exception:** `CUSTOMIZE_SERVICE` is never free and is excluded from Timed Free Access Windows and free-mode waivers (always requires >= 1 token).
  - **Country check (server-side only, `resolveRequestCountry` in `src/lib/request-geo.ts`):** the platform's trusted edge header, otherwise an ipwho.is lookup of the visitor's trusted IP. Which headers are trusted is set by `GEO_TRUST` (`vercel` | `cloudflare` | `none`; default `vercel` on Vercel, `none` elsewhere), because a header is only trustworthy where the platform overwrites it. Browser-supplied headers (`x-user-country`, or `x-vercel-ip-country` / `cf-ipcountry` on a host that doesn't set them) are never used. **Fail closed:** when the country can't be determined, a country-limited window doesn't apply and actions are charged normally. Windows open to `"ALL"` countries need no country check.
- **Global Top Red Banner (`src/components/layout/FreeAccessTopBanner.tsx` & `src/app/layout.tsx`):**
  - Mounted at the root of `<body>` in `src/app/layout.tsx` (`data-agent-id="free-access-red-top-banner"`).
  - Queries public `GET /api/wallet/checkout` (`no-store`) and checks `isCountryEligibleForFreeAccess(freeAccessWindow, serverCountry)` using the server-resolved `serverCountry` from `resolveRequestCountry(req)` (never browser-supplied `localStorage` or headers), ensuring banner visibility and client fee labels match server enforcement in `withTokenGate`. When active for the user's country, a full-width Red Banner (`bg-gradient-to-r from-red-700 via-red-600 to-red-700`) is displayed across the top of the entire web app — including the front start page (`/`) and before logging in — stating `"AdRadarHQ is currently FREE TO USE for ALL Subscribers!"` along with the active countries badge and live countdown timer (`hh:mm:ss` / `mm:ss`).

## 26. Ad Agent Contractors Directory (`ad_agent_contractors` & `/api/contractors`)

### `AdAgentContractor` (`AdAgentContractorSchema`)
```json
{
  "type": "object",
  "additionalProperties": false,
  "required": [
    "contractorId",
    "agentUid",
    "agentEmail",
    "name",
    "location",
    "email",
    "phone",
    "expertise",
    "payIdPaymentDetails",
    "averageRates",
    "notes",
    "createdAt",
    "updatedAt"
  ],
  "properties": {
    "contractorId": { "type": "string", "maxLength": 64 },
    "agentUid": { "type": "string", "maxLength": 128 },
    "agentEmail": { "type": "string", "format": "email", "maxLength": 254 },
    "name": { "type": "string", "minLength": 1, "maxLength": 100 },
    "location": { "type": "string", "minLength": 1, "maxLength": 150 },
    "email": { "type": "string", "format": "email", "maxLength": 254 },
    "phone": { "type": "string", "minLength": 1, "maxLength": 50 },
    "expertise": { "type": "string", "minLength": 1, "maxLength": 100 },
    "payIdPaymentDetails": { "type": "string", "maxLength": 300 },
    "averageRates": { "type": "string", "maxLength": 300 },
    "notes": { "type": "string", "maxLength": 500 },
    "createdAt": { "type": "string", "format": "date-time" },
    "updatedAt": { "type": "string", "format": "date-time" }
  }
}
```

### Endpoints
- `GET /api/contractors`: Approved Ad Agent or Admin retrieves their saved contractor directory (ordered newest first; `403 FORBIDDEN` for non-Ad-Agent supporters).
- `POST /api/contractors`: Restricted to approved Ad Agents or Admins (`403 FORBIDDEN` otherwise), rate-limited to 15 mutations per 60s per UID (`429 RATE_LIMITED`), and capped at 50 contractors per Ad Agent (`409 INVALID_INPUT`):
  - `action: "CREATE_CONTRACTOR"`: Validates and saves a new contractor to `ad_agent_contractors`.
  - `action: "UPDATE_CONTRACTOR"`: Updates contractor details (with caller ownership verification).
  - `action: "DELETE_CONTRACTOR"`: Deletes contractor (requires explicit UI confirm delete confirmation).

### Integration Points
- **Supporter Admin Panel (`SupporterModal.tsx` under `CONTRACTORS` Tab):** Ad Agents can add as many contractors as they want, manage their directory with search, live rates box, PayID/banking notes, editing, and deletion with mandatory confirmation.
- **Service Provider Box (`AdAgentModal.tsx`):** Direct "⚡ Pick Contractor" quick dropdowns on **Custom Ad Graphic Art** and **Custom Video Work**, plus "+ Insert Contractor" on **Other Recommended Services**, automatically populating contractor name, location, phone, and average pricing.

## 27. Universal Progressive Web App (PWA) & Multi-Platform Download App Architecture (`/manifest.json`, `src/app/manifest.ts`, `/sw.js`, `InstallAppModal.tsx`)

### 27.1 PWA Core Specification & Manifest
- **Dynamic Manifest Route (`src/app/manifest.ts`) & Static Fallback (`/manifest.json`):**
  - `name`: `"AdRadarHQ - AI Competitor Ad Spy & Creative Remix"`
  - `short_name`: `"AdRadarHQ"`
  - `start_url`: `"/radar"`
  - `display`: `"standalone"` (fullscreen app mode without browser URL address bar)
  - `theme_color`: `"#0a0e17"`
  - `background_color`: `"#0a0e17"`
  - `icons`: Scalable SVG (`/icon.svg`), 192x192 PNG (`/icon-192.png`), 512x512 PNG (`/icon-512.png`), maskable 512x512 PNG, and Apple touch icon (`/apple-touch-icon.png`).
  - `shortcuts`: 1-click launchers for Search Radar (`/radar`), My Brands (`/brands`), Customize Strategy (`/customize`), and Wallet (`/wallet`).
- **Service Worker (`public/sw.js`):**
  - Registers under scope `/` with asset caching for static icons and manifest, providing instant launch and offline fallback capabilities satisfying Chromium desktop and Android PWA criteria.

### 27.2 Device-Specific Download & Installation Protocols
1. **Google Chrome on Laptop / Desktop (macOS, Windows, Linux, ChromeOS):**
   - Intercepts `beforeinstallprompt` event and exposes 1-click install button (`data-agent-id="install-pwa-direct-btn"`).
   - Provides step-by-step guidance for installing via the Chrome address bar monitor icon (next to bookmark star ⭐️) or Chrome Menu `(⋮) -> Cast, save, and share -> Install AdRadarHQ`.
2. **Android (Samsung Galaxy, Google Pixel, etc.):**
   - Triggers native Web App install prompt via `deferredPrompt.prompt()` (`data-agent-id="install-pwa-android-btn"`).
   - Provides fallback instructions for Chrome on Android: `Menu (⋮) -> Add to Home screen / Install app`.
3. **Apple iPhone & iPad (iOS Safari & Chrome):**
   - Implements Apple web app meta tags (`apple-mobile-web-app-capable: yes`, `apple-mobile-web-app-status-bar-style: black-translucent`, and `apple-touch-icon`).
   - Presents a 3-step visual iOS installation walkthrough:
     1. Tap **Share** button (`⎋`) in Safari bottom bar or Chrome toolbar.
     2. Scroll down and tap **"Add to Home Screen"** (`⊕`).
     3. Tap **"Add"** in the top-right corner to create the official fullscreen home screen launcher.

### 27.3 Interactive DOM Bindings
- `data-agent-id="header-download-app-btn"`, `data-testid="header-download-app-btn"`
- `data-agent-id="start-navbar-download-app-btn"`, `data-testid="start-navbar-download-app-btn"`
- `data-agent-id="install-app-modal"`, `data-testid="install-app-modal"`
- `data-agent-id="tab-device-desktop"`, `data-agent-id="tab-device-android"`, `data-agent-id="tab-device-ios"`
- `data-agent-id="install-pwa-direct-btn"`, `data-agent-id="install-pwa-android-btn"`

## 28. High-Quality SEO Package, Structured Data JSON-LD, Robots, Sitemap & Social Preview Contract (`SeoRouteMetadataInputSchema`, `src/lib/seo.ts`)

### 28.1 Route Metadata Contract (`SeoRouteMetadataInputSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "SeoRouteMetadataInput",
  "type": "object",
  "additionalProperties": false,
  "required": ["title", "description", "canonicalPath", "keywords"],
  "properties": {
    "title": { "type": "string", "minLength": 1, "maxLength": 160 },
    "description": { "type": "string", "minLength": 1, "maxLength": 320 },
    "canonicalPath": { "type": "string", "pattern": "^/[a-zA-Z0-9\\-/]*$" },
    "keywords": {
      "type": "array",
      "minItems": 1,
      "maxItems": 30,
      "items": { "type": "string", "minLength": 1, "maxLength": 80 }
    }
  }
}
```

### 28.2 Non-Visual SEO Endpoints & Head Metadata
- **Preservation Rule:** Existing `title`, `description`, `keywords`, `icons`, `appleWebApp`, `manifest`, `openGraph`, `twitter`, `robots`, and `viewport` definitions in `src/app/layout.tsx`, `src/app/manifest.ts`, and `(dashboard)` route pages are preserved verbatim with zero visual or UI layout changes.
- **Additive Root Metadata (`src/app/layout.tsx`):** Adds `classification`, `referrer: "origin-when-cross-origin"`, `formatDetection` (`email: false`, `address: false`, `telephone: false`), `alternates.languages` (`en-AU`, `en-NZ`, `en-US`, `en-GB`, `x-default`), custom `other` tags (`geo.region`, `geo.placename`, `copyright`, `rating`, `distribution`), and sanitized Schema.org `@graph` JSON-LD (`Organization`, `WebSite`, `SoftwareApplication`) via `<script type="application/ld+json">`.
- **Route-Specific Canonical, Keywords & Social Cards (`/radar`, `/brands`, `/customize`, `/wallet`):** Validated via `buildRouteSeoMetadata()` (`SeoRouteMetadataInputSchema`) to attach route-level `keywords`, `alternates.canonical`, `openGraph` (`url`, `title`, `description`, `images`), and `twitter` (`summary_large_image`, `images`) while keeping existing page `title` and `description` strings unchanged.
- **Crawler Directives & Sitemap (`src/app/robots.ts`, `src/app/sitemap.ts`):**
  - `GET /robots.txt`: Allows indexing of `/`, `/radar`, `/brands`, `/customize`, `/wallet`, disallows `/api/`, and declares `Host` + `Sitemap: <SITE_URL>/sitemap.xml`.
  - `GET /sitemap.xml`: Outputs deterministic XML sitemap entries for `/`, `/radar`, `/customize`, `/brands`, and `/wallet`.
- **Generated Social Preview Cards (`src/app/opengraph-image.tsx`, `src/app/twitter-image.tsx`):** Serves `1200x630` `image/png` Open Graph and Twitter/X preview cards via `next/og` `ImageResponse`.

## 29. Landing Page Value, Features & Functions Collapsible Postcards (`HomeValuePostcardSchema`, `src/components/home/HomeValuePostcards.tsx`)

### 29.1 Postcard Item Contract (`HomeValuePostcardSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "HomeValuePostcard",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "id",
    "numberLabel",
    "category",
    "title",
    "teaser",
    "description",
    "bullets",
    "valueTakeaway",
    "icon"
  ],
  "properties": {
    "id": { "type": "string", "pattern": "^[a-z0-9-]+$" },
    "numberLabel": { "type": "string", "pattern": "^\\d{2}$" },
    "category": { "type": "string", "minLength": 1, "maxLength": 40 },
    "title": { "type": "string", "minLength": 1, "maxLength": 100 },
    "teaser": { "type": "string", "minLength": 1, "maxLength": 220 },
    "description": { "type": "string", "minLength": 1, "maxLength": 600 },
    "bullets": {
      "type": "array",
      "minItems": 2,
      "maxItems": 5,
      "items": { "type": "string", "minLength": 1, "maxLength": 220 }
    },
    "valueTakeaway": { "type": "string", "minLength": 1, "maxLength": 200 },
    "icon": {
      "type": "string",
      "enum": [
        "shield",
        "flame",
        "clock",
        "radar",
        "sliders",
        "sparkles",
        "layers",
        "mapPin",
        "fileText",
        "wallet",
        "refresh",
        "smartphone"
      ]
    }
  }
}
```

### 29.2 Responsive Layout & Initial Collapsed Behavior
- Placed immediately underneath the `01 / 02 / 03` overview steps in `src/app/page.tsx` without altering the hero section or steps `01`–`03`.
- Uses native HTML `<details>` + `<summary>` disclosure elements (`04`–`15`, 12 postcards total), strictly **all collapsed on initial load** (`open={false}`, empty initial `openMap`) across desktop, laptop, tablet, Android, and iPhone.
- Responsive grid (`grid-cols-1 items-start gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3`): **3 postcards across** on laptop/desktop, **2 across** on tablets, and **1 stacked column** on Android/iPhone.
- **Interactive DOM Bindings:**
  - `data-agent-id="home-value-postcards-section"`, `data-testid="home-value-postcards-section"`
  - `data-agent-id="home-postcards-toggle-all-btn"`, `data-testid="home-postcards-toggle-all-btn"` (`aria-expanded`)
  - `data-agent-id="home-value-postcards-grid"`, `data-testid="home-value-postcards-grid"`
  - `data-agent-id="home-postcard-<id>"`, `data-testid="home-postcard-<id>"`
  - `data-agent-id="home-postcard-trigger-<id>"`, `data-testid="home-postcard-trigger-<id>"`
  - `data-agent-id="home-postcard-body-<id>"`, `data-testid="home-postcard-body-<id>"`

## 30. Build Remixed Ad Text (`POST /api/radar/remix-ad-text`, `RemixedAdTextDocSchema`)

### 30.1 API Request Contract (`BuildRemixedAdTextRequestSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "BuildRemixedAdTextRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["adId", "brandId"],
  "properties": {
    "adId": { "type": "string", "pattern": "^(meta|tiktok|google)_[A-Za-z0-9_-]{1,200}$" },
    "brandId": { "type": "string", "pattern": "^[A-Za-z0-9_-]{1,128}$" },
    "remixId": { "type": "string", "minLength": 1, "maxLength": 160 }
  }
}
```

### 30.2 Generated Document & Item Contract (`RemixedAdTextDocSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "RemixedAdTextDoc",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "remixedAdTextId",
    "uid",
    "sourceAdId",
    "brandId",
    "brandName",
    "sourceAdvertiser",
    "items",
    "createdAt"
  ],
  "properties": {
    "remixedAdTextId": { "type": "string", "minLength": 1, "maxLength": 160 },
    "uid": { "type": "string", "minLength": 1, "maxLength": 128 },
    "sourceAdId": { "type": "string", "pattern": "^(meta|tiktok|google)_[A-Za-z0-9_-]{1,200}$" },
    "brandId": { "type": "string", "pattern": "^[A-Za-z0-9_-]{1,128}$" },
    "brandName": { "type": "string", "minLength": 1, "maxLength": 100 },
    "sourceAdvertiser": { "type": "string", "maxLength": 200 },
    "items": {
      "type": "array",
      "minItems": 4,
      "maxItems": 4,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["platform", "platformLabel", "headline", "adText", "cta", "wordCount"],
        "properties": {
          "platform": { "type": "string", "enum": ["TIKTOK", "FACEBOOK", "INSTAGRAM", "GOOGLE_ADS"] },
          "platformLabel": { "type": "string", "minLength": 2, "maxLength": 40 },
          "headline": { "type": "string", "minLength": 2, "maxLength": 160 },
          "adText": { "type": "string", "minLength": 5, "maxLength": 2000, "description": "Strictly <= 150 words" },
          "aiImagePrompt": { "type": "string", "minLength": 10, "maxLength": 1500, "description": "Google Gemini AI image prompt without text, rendered under Ad Text Description" },
          "aiImagePromptWithText": { "type": "string", "minLength": 10, "maxLength": 1500, "description": "Google Gemini AI image prompt with the product title text, rendered beneath the no-text prompt" },
          "cta": { "type": "string", "minLength": 2, "maxLength": 80 },
          "wordCount": { "type": "integer", "minimum": 1, "maximum": 150 }
        }
      }
    },
    "createdAt": { "type": "string", "format": "date-time" }
  }
}
```

### 30.3 SuperAdmin Fee, Hover Tooltip, Word Cap & DOM Bindings
- **Token Gate & SuperAdmin Fee (`serviceCosts.buildRemixedAdText`):** Default cost is `1` token (`ACTION_COSTS.BUILD_REMIXED_AD_TEXT = 1`, `BUILD_REMIXED_AD_TEXT` transaction type, RBAC permission `ai_remix`), customizable as an integer `>= 0` in the SuperAdmin Panel (`SuperAdminModal`) and propagated live to `TokenPacks` and `RemixStudio`. Gated with `x-idempotency-key` and automatic full token refund on AI/upstream failures.
- **Persistence:** Saved in Cloud Firestore under `remixed_ad_texts/{txId}` (written exclusively via Firebase Admin SDK; replayed idempotency keys return the cached document with zero extra charge).
- **UI Placement & Unchanged Neighbor:** Placed strictly to the left of the untouched `Regenerate variations` button (`remix-regenerate-variations-button`) inside `RemixStudio` (`src/components/radar/RemixStudio.tsx`).
- **Accessible Hover Tooltip & Strict 150-Word Cap:** Hovering or focusing `remix-build-ad-text-button` opens `remix-build-ad-text-tooltip` (`role="tooltip"`, `aria-describedby`, `Escape`-dismissible) explaining that the output generates remixed text ad descriptions ready for social media platforms (`TikTok`, `Facebook`, `Instagram`, `Google Ads` — max `150` words each) alongside the AUD/USD token price estimate. Server post-processing (`enforceMaxAdWords`) deterministically clamps every platform's `adText` to `<= 150` words before validation and storage.
- **Interactive DOM Bindings:**
  - `data-agent-id="remix-build-ad-text-button"`, `data-testid="remix-build-ad-text-button"`
  - `data-agent-id="remix-build-ad-text-tooltip"`, `data-testid="remix-build-ad-text-tooltip"`
  - `data-agent-id="remixed-ad-texts-loading"`, `data-testid="remixed-ad-texts-loading"`
  - `data-agent-id="remixed-ad-texts-panel"`, `data-testid="remixed-ad-texts-panel"`
  - `data-agent-id="copy-all-remixed-ad-texts-button"`, `data-testid="copy-all-remixed-ad-texts-button"`
  - `data-agent-id="remixed-ad-text-card-<platform>"`, `data-testid="remixed-ad-text-card-<platform>"` (`tiktok`, `facebook`, `instagram`, `google_ads`)
  - `data-agent-id="remixed-ad-text-words-<platform>"`, `data-testid="remixed-ad-text-words-<platform>"`
  - `data-agent-id="copy-remixed-ad-text-<platform>"`, `data-testid="copy-remixed-ad-text-<platform>"`

## 31. Library & `'Library Items'` Purchase Contract (`GET /api/library`, `POST /api/library/purchase`)

### 31.1 Library Sources & Automatic Archiving
- Top Navbar button **`Library`** (`/library`) appears in both the dashboard navbar (`src/components/layout/nav.ts` -> `TopNavWallet.tsx` and 4-tab `MobileTabBar.tsx`: `/brands`, `/radar`, `/customize`, `/library`) and `PublicStartNavbar.tsx`. The dedicated `Wallet` top-navbar link is omitted, while the `tokens / Top-up` `TokenPill` (`header-token-pill` -> `/wallet` & `/wallet#packs`) remains on the far right of `TopNavWallet.tsx`.
- Library sources:
  1. **Previous Searches (`PREVIOUS_SEARCH`, `search_<id>`):** Archived permanently in `library_searches/{archiveId}` on every search returning `>= 1` result alongside existing `radar_cache` entries (queried newest-first by `updatedAt` / `createdAt` up to 80 per source, plus any caller-purchased searches; deduplicated by platform + query + country + mediaType). These are public ad library results and are always for sale.
  2. **Remix Studio (`REMIX_STUDIO`, `remix_<id>`):** Saved in `remixes/{txId}` (including `brandName`, `sourceAdvertiser`, `platform`, and `createdAt`, with fallback resolution for historical remixes).
  3. **Remixed Ad Text (`REMIXED_AD_TEXT`, `adtext_<id>`):** Generated by `Build Remixed Ad Text` and saved in `remixed_ad_texts/{txId}`.
- **Remixes and remixed ad texts are private unless their creator makes them public** (they're written from the creator's private brand profile). The `isPublic` flag (with `publishedAt`) is set only by the creator via `PATCH /api/library` `{ itemKey, isPublic }` (the **Make public / Make private** button, `data-agent-id="library-visibility-<itemKey>"`). Records without the flag, including all created before it existed, are private.
- `GET /api/library` lists Previous Searches, plus remixes / ad texts that are public, the caller's own (`isOwn: true`, opened free with a `Yours · Public|Private` badge), and the caller's purchases. `POST /api/library/purchase` refuses private items (`403`) and never charges a creator for their own item. A buyer keeps access to a purchased item even if its creator later makes it private. The platform keeps the full Library fee; creators are not paid for sales.
- When a user is removed from Ad Radar, their public remixes and ad texts are made private.

### 31.2 Summary & Purchase Data Contracts (`additionalProperties: false`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "LibraryPurchaseRequest",
  "type": "object",
  "additionalProperties": false,
  "required": ["itemKey"],
  "properties": {
    "itemKey": {
      "type": "string",
      "pattern": "^(search|remix|adtext)_[A-Za-z0-9_-]{1,180}$"
    }
  }
}
```
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "LibraryItemSummary",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "itemKey",
    "sourceId",
    "kind",
    "kindLabel",
    "title",
    "subtitle",
    "teaser",
    "tags",
    "metricsLabel",
    "createdAt",
    "purchased"
  ],
  "properties": {
    "itemKey": { "type": "string", "pattern": "^(search|remix|adtext)_[A-Za-z0-9_-]{1,180}$" },
    "sourceId": { "type": "string", "minLength": 1, "maxLength": 180 },
    "kind": { "type": "string", "enum": ["PREVIOUS_SEARCH", "REMIX_STUDIO", "REMIXED_AD_TEXT"] },
    "kindLabel": { "type": "string", "enum": ["Previous Search", "Remix Studio", "Remixed Ad Text"] },
    "title": { "type": "string", "minLength": 1, "maxLength": 200 },
    "subtitle": { "type": "string", "maxLength": 240 },
    "teaser": { "type": "string", "maxLength": 500 },
    "platform": { "type": "string", "enum": ["META", "TIKTOK", "GOOGLE"] },
    "country": { "type": "string", "maxLength": 8 },
    "tags": { "type": "array", "maxItems": 8, "items": { "type": "string", "maxLength": 80 } },
    "metricsLabel": { "type": "string", "maxLength": 120 },
    "createdAt": { "type": "string", "format": "date-time" },
    "purchased": { "type": "boolean" }
  }
}
```

### 31.3 SuperAdmin `'Library Items'` Fee, Security & DOM Bindings
- **Configurable Fee (`serviceCosts.libraryItems`):** Managed in SuperAdmin Panel (`service-cost-card-libraryItems`, labeled **`Library Items`**, default `1` integer token). Recorded in `token_transactions` under `type: "LIBRARY_ITEM_PURCHASE"`.
- **Redaction & Permanent Unlock Guarantee:** `GET /api/library` never exposes unpurchased full search ad arrays, remix scripts/storyboards, or 4-platform ad text bodies, and never exposes creator emails (remix item keys do contain the creator's opaque uid). `POST /api/library/purchase` records permanent unlocks under `users/{uid}/library_purchases/{itemKey}` via Firebase Admin SDK (`firestore.rules` default-deny blocks all direct client writes/reads outside owner-scoped documents), so already-purchased items open via `GET /api/library?itemKey=...` at `0` additional tokens, while missing items return `404` with automatic token refund.
- **Interactive DOM Bindings:**
  - `data-agent-id="nav-link-library"`, `data-testid="nav-link-library"`, `data-agent-id="start-navbar-library-link"`, `data-testid="mobile-tab-library"`
  - `data-agent-id="library-price-badge"`, `data-agent-id="library-refresh-button"`
  - `data-agent-id="library-filter-all"`, `library-filter-previous_search`, `library-filter-remix_studio`, `library-filter-remixed_ad_text`
  - `data-agent-id="library-search-input"`, `data-agent-id="library-platform-filter"`
  - `data-agent-id="library-buy-<itemKey>"`, `data-agent-id="library-view-<itemKey>"`
  - `data-agent-id="library-detail-modal"`, `library-open-in-radar-btn`, `library-modal-download-txt-btn`, `library-modal-copy-btn`, `library-modal-close-btn`

## 32. Radar Process Walkthrough Postcards (`RadarProcessPostcardSchema`, `src/components/radar/RadarProcessPostcards.tsx`)

### 32.1 Postcard Item Contract (`RadarProcessPostcardSchema`)
```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "RadarProcessPostcard",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "id",
    "stepNumber",
    "category",
    "title",
    "shortExplanation",
    "hoverExplanation",
    "icon"
  ],
  "properties": {
    "id": { "type": "string", "pattern": "^[a-z0-9-]+$" },
    "stepNumber": { "type": "string", "pattern": "^\\d{2}$" },
    "category": { "type": "string", "minLength": 1, "maxLength": 40 },
    "title": { "type": "string", "minLength": 1, "maxLength": 120 },
    "chips": {
      "type": "array",
      "minItems": 1,
      "maxItems": 6,
      "items": { "type": "string", "minLength": 1, "maxLength": 40 }
    },
    "shortExplanation": { "type": "string", "minLength": 1, "maxLength": 240 },
    "hoverExplanation": { "type": "string", "minLength": 1, "maxLength": 600 },
    "icon": {
      "type": "string",
      "enum": [
        "tag",
        "sliders",
        "search",
        "chevronsUpDown",
        "zap",
        "sparkles",
        "film",
        "image",
        "fileText",
        "refresh"
      ]
    }
  }
}
```

### 32.2 Placement, Responsive Layout, Hover Explanation & DOM Bindings
- Rendered on `/radar` inside `RadarView.tsx` **above** the Radar icon and `Find ads that are already winning` heading in the initial empty-search view (`grid-cols-1 sm:grid-cols-2 xl:grid-cols-5`: `1×10` on mobile, `2×5` on tablets/foldables, `5×2` on wide desktops), covering the 10 workflow steps (`01`–`10`): `Add your brands to My Brands`, `Choose your combination` [`Proven (28+d)`, `Extended (60+d)`, `Top Winners (90%+)`], `Perform your search`, `Sort by` [`Winning score`, `Most likes`, `Most views`, `Longest ad online`], `Choose which ad to remix your brand with the model ad`, `Remix the ad`, `Receive the three versions for your video ad`, `Receive the image prompts for your remix`, `Option to build a remixed ad text for social media text posts`, and `Option to regenerate variations again`.
- Underneath the `"Search the Meta, TikTok and Google ad libraries..."` subheading, the 24 keyword category buttons render in a responsive grid (`radar-category-examples-grid`: `grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6`) with tactile press/hover states, `aria-pressed` active selection state, and automatic search-bar focus + mobile scroll alignment.
- Each postcard displays a concise `shortExplanation` and reveals its `hoverExplanation` tooltip (`role="tooltip"`) strictly **inside each postcard's own bounded box** (`col-start-1 row-start-1` in-place grid layer reveal) on hover, keyboard focus (`focus-within`), or touch tap (`aria-expanded`), avoiding any external floating overflow or clipping.
- **Interactive DOM Bindings:**
  - `data-agent-id="radar-process-postcards-section"`, `data-testid="radar-process-postcards-section"`
  - `data-agent-id="radar-process-postcards-grid"`, `data-testid="radar-process-postcards-grid"`
  - `data-agent-id="radar-process-postcard-<id>"`, `data-testid="radar-process-postcard-<id>"`
  - `data-agent-id="radar-process-trigger-<id>"`, `data-testid="radar-process-trigger-<id>"` (`aria-expanded`, `aria-describedby`)
  - `data-agent-id="radar-process-tooltip-<id>"`, `data-testid="radar-process-tooltip-<id>"` (`role="tooltip"`)
  - `data-agent-id="radar-category-examples-grid"`, `data-testid="radar-category-examples-grid"`
  - `data-agent-id="radar-example-<slug>"`, `data-testid="radar-example-<slug>"` (`aria-pressed`)

## 33. Ad Agent Completed Search Leads & First-to-Respond Claim Contract (`ad_agent_search_leads/{leadId}`)
- **Trigger:** Every newly completed `POST /api/radar/search` (`!replayed`) records an `AdAgentSearchLeadDoc` (`status: "open"`) and notifies active Ad Agents (`requestType: "search_lead_alert"` in `admin_messages`).
- **Australia Targeting:** For `searchCountry === "AU"` or `customerCountry === "AU"`, messages are routed to active Australian Ad Agents (`location.country === "AU"`).
- **First-to-Respond Rule:** Unclaimed leads mask `customerEmail`, `customerUid`, and `brandSummary` across `GET /api/ad-agent`. The **first** Ad Agent to invoke `POST /api/ad-agent` (`action: "CLAIM_SEARCH_LEAD"`) atomically claims the lead (`status: "claimed"`), receives the unredacted customer details in both the Ad Agent Panel and their Message Panel (`requestType: "search_lead_claim"`), and can dispatch direct customization messages (`action: "SEND_SEARCH_LEAD_OUTREACH"`, `requestType: "search_lead_outreach"`). Subsequent claim attempts return `409`.











