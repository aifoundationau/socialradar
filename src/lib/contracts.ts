/**
 * Runtime mirror of /data-contracts.md. Every object is `.strict()`
 * (equivalent to JSON Schema `additionalProperties: false`).
 */
import { z } from "zod";

// ---------- Shared primitives ----------
// Strip ASCII control chars (except \n and \t) and trim.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
export const sanitizeText = (s: string) => s.replace(CONTROL_CHARS, "").trim();

export const safeText = (min: number, max: number) =>
  z.string().transform(sanitizeText).pipe(z.string().min(min).max(max));

export const httpsUrl = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https:\/\/[^\s<>"']+$/, "Must be an https:// URL");

export const isoDate = z.iso.datetime({ offset: true });
export const tokenInt = z.number().int();
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);

// ---------- 1. UserAuth & Token Ledger ----------
export const RoleSchema = z.enum(["admin", "superadmin", "ad_agent", "moderator", "agency", "supporter", "user"]);
export const TierSchema = z.enum(["supporter", "starter", "growth", "agency"]);
export const CustomClaimsSchema = z
  .object({
    role: RoleSchema,
    roles: z.array(RoleSchema).optional(),
    tier: TierSchema,
    isSuperAdmin: z.boolean().optional(),
    admin: z.boolean().optional(),
    superadmin: z.boolean().optional(),
  })
  .passthrough();
export type CustomClaims = z.infer<typeof CustomClaimsSchema>;

export const UserDocSchema = z
  .object({
    uid: z.string().regex(/^[A-Za-z0-9]{1,128}$/),
    email: z.email().max(254),
    role: RoleSchema.optional(),
    roles: z.array(RoleSchema).optional(),
    tier: z.string().max(32).optional(),
    isAdAgent: z.boolean().optional(),
    adAgentId: z.string().max(128).optional(),
    roleUpdatedBy: z.string().max(254).optional(),
    tokenBalance: tokenInt.min(0),
    activeBrandId: z.string().max(128),
    stripeCustomerId: z.union([z.literal(""), z.string().regex(/^cus_[A-Za-z0-9]+$/)]),
    subscriptionStatus: z.enum(["none", "active", "canceled", "past_due"]).optional(),
    stripeSubscriptionId: z.string().max(128).optional(),
    subscriptionPackId: z.string().max(64).optional(),
    subscriptionTokensPerMonth: tokenInt.min(0).optional(),
    subscriptionPriceAudCents: tokenInt.min(0).optional(),
    subscriptionStartedAt: isoDate.optional(),
    updatedAt: isoDate,
  })
  .strict();
export type UserDoc = z.infer<typeof UserDocSchema>;

export const TokenTxTypeSchema = z.enum([
  "TOPUP",
  "GIFT",
  "RADAR_SEARCH",
  "SEARCH_IMAGE_VIEW",
  "AI_REMIX",
  "REGENERATE_VARIATIONS",
  "BUILD_REMIXED_AD_TEXT",
  "LIBRARY_ITEM_PURCHASE",
  "REFUND",
  "BRAND_CLONE",
  "BRAND_TXT_DOWNLOAD",
  "SEARCHMIX_DOWNLOAD",
  "DECONSTRUCT_DOWNLOAD",
  "CUSTOMIZE_SERVICE",
  "CUSTOMIZE_AI_ASSISTANT",
  "ADMIN_DEDUCT",
  "ADMIN_RESET",
]);
export type TokenTxType = z.infer<typeof TokenTxTypeSchema>;

export const TokenTransactionDocSchema = z
  .object({
    txId: z.string().min(1).max(160),
    uid: z.string().min(1).max(128),
    email: z.string().max(254).optional(),
    type: TokenTxTypeSchema,
    delta: tokenInt,
    balanceAfter: tokenInt.min(0),
    referenceId: z.string().max(256),
    refunded: z.boolean().optional(),
    refundTxId: z.string().max(160).optional(),
    createdAt: isoDate,
  })
  .strict();
export type TokenTransactionDoc = z.infer<typeof TokenTransactionDocSchema>;

// ---------- 2. Normalized Ad ----------
export const PlatformSchema = z.enum(["META", "TIKTOK", "GOOGLE"]);
export type Platform = z.infer<typeof PlatformSchema>;

export const MatrixScoreBreakdownSchema = z
  .object({
    brandFitScore: tokenInt.min(0).max(100),
    hookStrengthScore: tokenInt.min(0).max(100),
    longevityScore: tokenInt.min(0).max(100),
    compositeScore: tokenInt.min(0).max(100),
    resonanceReason: z.string().max(500),
    totalViews: tokenInt.min(0).optional(),
    totalLikes: tokenInt.min(0).optional(),
    highlightKeywords: z.array(z.string().max(60)).max(20).default([]),
  })
  .strict();
export type MatrixScoreBreakdown = z.infer<typeof MatrixScoreBreakdownSchema>;

export const NormalizedAdSchema = z
  .object({
    adId: z.string().regex(/^(meta|tiktok|google)_[A-Za-z0-9_-]{1,200}$/),
    platform: PlatformSchema,
    advertiserName: z.string().max(300),
    advertiserId: z.string().max(200),
    mediaType: z.enum(["VIDEO", "IMAGE", "CAROUSEL", "TEXT"]),
    mediaUrls: z.array(httpsUrl).max(20),
    thumbnailUrl: z.union([z.literal(""), httpsUrl]),
    primaryCopy: z.string().max(5000),
    headline: z.string().max(500),
    ctaText: z.string().max(100),
    landingPageUrl: z.union([z.literal(""), httpsUrl]),
    socialPostUrl: z.union([z.literal(""), httpsUrl]).optional(),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    firstSeenDate: isoDate,
    lastSeenDate: isoDate,
    activeDaysCount: tokenInt.min(1),
    winningScore: tokenInt.min(0).max(100),
    totalViews: tokenInt.min(0).optional(),
    totalLikes: tokenInt.min(0).optional(),
    highlightKeywords: z.array(z.string().max(60)).max(20).default([]),
    matrixScore: MatrixScoreBreakdownSchema.optional(),
  })
  .strict();
export type NormalizedAd = z.infer<typeof NormalizedAdSchema>;

// ---------- 3. Brand Profile ----------
export const ToneOfVoiceSchema = z.enum(["DIRECT_RESPONSE", "AUTHORITATIVE", "UGC_CASUAL", "URGENT"]);

export const BrandProfileInputSchema = z
  .object({
    brandName: safeText(1, 100),
    productServiceDescription: safeText(1, 2000),
    targetAudienceAvatar: safeText(1, 2000),
    corePainPoints: z.array(safeText(1, 300)).min(1).max(10),
    uniqueMechanismOrOffer: safeText(1, 1000),
    toneOfVoice: ToneOfVoiceSchema,
    destinationUrl: httpsUrl,
    landingPageUrls: z.array(httpsUrl).max(50).default([]),
    isGlobal: z.boolean().default(true),
    version: z.string().max(50).optional(),
    authorUid: z.string().optional(),
    authorEmail: z.string().optional(),
    clonedFromBrandId: z.string().optional(),
    createdAt: isoDate.optional(),
    updatedAt: isoDate.optional(),
    brandTextFileName: z.string().max(260).optional(),
    brandTextFileContent: z.string().max(50000).optional(),
  })
  .strict();
export const BrandIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
export const BrandProfileSchema = BrandProfileInputSchema.extend({ brandId: BrandIdSchema }).strict();
export type BrandProfile = z.infer<typeof BrandProfileSchema>;

export const BrandDuplicateRequestSchema = z
  .object({
    brandId: BrandIdSchema,
    versionName: safeText(1, 100).optional(),
  })
  .strict();
export type BrandDuplicateRequest = z.infer<typeof BrandDuplicateRequestSchema>;

export const BrandCloneRequestSchema = z
  .object({
    globalBrandId: BrandIdSchema,
  })
  .strict();
export type BrandCloneRequest = z.infer<typeof BrandCloneRequestSchema>;

export const BrandTxtDownloadRequestSchema = z
  .object({
    brandId: BrandIdSchema,
    isGlobalSource: z.boolean().optional(),
  })
  .strict();
export type BrandTxtDownloadRequest = z.infer<typeof BrandTxtDownloadRequestSchema>;

export const GlobalBrandSearchQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    tone: ToneOfVoiceSchema.optional(),
    limit: tokenInt.min(1).max(100).default(50),
  })
  .strict();
export type GlobalBrandSearchQuery = z.infer<typeof GlobalBrandSearchQuerySchema>;

// ---------- 4. AI Deconstruction & Remix ----------
export const PersuasionFrameworkSchema = z.enum([
  "PAS",
  "AIDA",
  "UGC_STORY",
  "US_VS_THEM",
  "SOCIAL_PROOF_STACK",
]);

export const StoryboardBeatSchema = z
  .object({
    timestamp: z.string().max(40),
    visualAction: z.string().max(1000),
    spokenAudio: z.string().max(1000),
    onScreenText: z.string().max(300),
  })
  .strict();

export const VariationSchema = z
  .object({
    angleName: z.string().max(200),
    primaryCopy: z.string().max(5000),
    headline: z.string().max(300),
    ctaButton: z.string().max(60),
    videoStoryboard: z.array(StoryboardBeatSchema).min(1).max(20),
    imageGenerationPrompt: z.string().max(3000),
  })
  .strict();

export const AdRemixBlueprintSchema = z
  .object({
    deconstruction: z
      .object({
        hookAnalysis: z.string().max(3000),
        pacingStructure: z.array(z.string().max(500)).min(1).max(30),
        persuasionFramework: PersuasionFrameworkSchema,
        whyItWorks: z.string().max(3000),
      })
      .strict(),
    variations: z.array(VariationSchema).length(3),
  })
  .strict();
export type AdRemixBlueprint = z.infer<typeof AdRemixBlueprintSchema>;

export const RemixDocSchema = AdRemixBlueprintSchema.extend({
  remixId: z.string().min(1).max(160),
  uid: z.string().min(1).max(128),
  sourceAdId: NormalizedAdSchema.shape.adId,
  brandId: BrandIdSchema,
  brandName: z.string().max(100).optional(),
  sourceAdvertiser: z.string().max(200).optional(),
  platform: PlatformSchema.optional(),
  createdAt: isoDate.optional(),
  /** Public by default unless the creator makes it private. */
  isPublic: z.boolean().default(true).optional(),
  publishedAt: isoDate.optional(),
}).strict();
export type RemixDoc = z.infer<typeof RemixDocSchema>;

export const RemixedAdTextPlatformSchema = z.enum([
  "TIKTOK",
  "FACEBOOK",
  "INSTAGRAM",
  "GOOGLE_ADS",
]);
export type RemixedAdTextPlatform = z.infer<typeof RemixedAdTextPlatformSchema>;

export const RemixedAdTextDraftSchema = z
  .object({
    headline: z.string().min(2).max(160),
    adText: z.string().min(5).max(2000),
    aiImagePrompt: z.string().min(10).max(1500).optional(),
    aiImagePromptWithText: z.string().min(10).max(1500).optional(),
    hashtags: z.array(z.string().min(1).max(60)).max(12).optional(),
    cta: z.string().min(2).max(80),
  })
  .strict();

export const RemixedAdTextGenerationSchema = z
  .object({
    tiktok: RemixedAdTextDraftSchema,
    facebook: RemixedAdTextDraftSchema,
    instagram: RemixedAdTextDraftSchema,
    googleAds: RemixedAdTextDraftSchema,
  })
  .strict();
export type RemixedAdTextGeneration = z.infer<typeof RemixedAdTextGenerationSchema>;

export const countAdWords = (text: string): number => {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
};

export const RemixedAdTextItemSchema = z
  .object({
    platform: RemixedAdTextPlatformSchema,
    platformLabel: safeText(2, 40),
    headline: safeText(2, 160),
    adText: safeText(5, 2000)
      .refine((val) => countAdWords(val) <= 150, "Ad text description must not exceed 150 words")
      .refine(
        (val) => !/(?:^|\s)#[A-Za-z0-9_]{2,}/.test(val),
        "Ad text description must not contain hashtags",
      ),
    aiImagePrompt: safeText(10, 1500).optional(),
    aiImagePromptWithText: safeText(10, 1500).optional(),
    hashtags: z
      .array(z.string().regex(/^#[A-Za-z0-9_]{2,48}$/))
      .max(12)
      .default([]),
    cta: safeText(2, 80),
    wordCount: tokenInt.min(1).max(150),
  })
  .strict();
export type RemixedAdTextItem = z.infer<typeof RemixedAdTextItemSchema>;

export const RemixedAdTextDocSchema = z
  .object({
    remixedAdTextId: z.string().min(1).max(160),
    uid: z.string().min(1).max(128),
    sourceAdId: NormalizedAdSchema.shape.adId,
    brandId: BrandIdSchema,
    brandName: safeText(1, 100),
    sourceAdvertiser: z.string().max(200),
    items: z.array(RemixedAdTextItemSchema).length(4),
    createdAt: isoDate,
    /** Public by default unless the creator makes it private. */
    isPublic: z.boolean().default(true).optional(),
    publishedAt: isoDate.optional(),
  })
  .strict();
export type RemixedAdTextDoc = z.infer<typeof RemixedAdTextDocSchema>;

// ---------- 5. API Request Payloads ----------
/** "Proven winners" are ads that have been running for at least this many days. */
export const PROVEN_WINNER_DAYS = 28;
export const EXTENDED_WINNER_DAYS = 60;
export const ELITE_SCORE_THRESHOLD = 90;

export const MediaFilterSchema = z.enum(["ALL", "VIDEO", "IMAGE"]);
export type MediaFilter = z.infer<typeof MediaFilterSchema>;

export const RadarSearchRequestSchema = z
  .object({
    platform: PlatformSchema,
    query: safeText(2, 100),
    country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
    mediaType: MediaFilterSchema,
    provenWinnersOnly: z.boolean().default(true),
    extendedLongevity: z.boolean().default(false),
    eliteWinnersOnly: z.boolean().default(false),
    brandId: z.string().trim().max(128).default(""),
  })
  .strict();
export type RadarSearchRequest = z.infer<typeof RadarSearchRequestSchema>;

export interface RadarSearchResponse {
  ads: NormalizedAd[];
  /** How many ads matched before the "proven winners" filter. */
  unfilteredCount: number;
  cached: boolean;
  queryHash: string;
  fetchedAt: string;
  /** Plain-language caveat about the results (e.g. TikTok only covers Europe), or "". */
  notice: string;
  balanceAfter: number;
}

/** `radar_cache/{queryHash}`: the normalized results of one upstream search, served for 24 hours. */
export const RadarCacheDocSchema = z
  .object({
    queryHash: z.string().regex(/^[a-f0-9]{64}$/),
    platform: PlatformSchema,
    query: z.string().max(100),
    country: z.string().regex(/^[A-Z]{2}$/),
    mediaType: MediaFilterSchema,
    ads: z.array(NormalizedAdSchema).max(100),
    notice: z.string().max(500),
    createdAt: isoDate,
    expiresAt: isoDate,
  })
  .strict();
export type RadarCacheDoc = z.infer<typeof RadarCacheDocSchema>;

export const RemixRequestSchema = z
  .object({
    adId: NormalizedAdSchema.shape.adId,
    brandId: BrandIdSchema,
    isRegenerate: z.boolean().default(false).optional(),
  })
  .strict();
export type RemixRequest = z.infer<typeof RemixRequestSchema>;

export const SearchMixDownloadRequestSchema = z
  .object({
    adId: NormalizedAdSchema.shape.adId,
    query: z.string().max(100).optional(),
    fetchedAt: z.string().max(64).optional(),
    rank: tokenInt.min(1).max(1000).optional(),
    adSnapshot: NormalizedAdSchema.optional(),
  })
  .strict();
export type SearchMixDownloadRequest = z.infer<typeof SearchMixDownloadRequestSchema>;

export const SearchImageViewRequestSchema = z
  .object({
    adId: NormalizedAdSchema.shape.adId,
    query: z.string().max(100).optional(),
    advertiserName: z.string().max(300).optional(),
  })
  .strict();
export type SearchImageViewRequest = z.infer<typeof SearchImageViewRequestSchema>;

export const DeconstructDownloadRequestSchema = z
  .object({
    remixId: z.string().min(1).max(160),
    brandName: z.string().max(100).optional(),
    remixSnapshot: RemixDocSchema.optional(),
    adSnapshot: NormalizedAdSchema.optional(),
  })
  .strict();
export type DeconstructDownloadRequest = z.infer<typeof DeconstructDownloadRequestSchema>;

export interface RemixResponse {
  remix: RemixDoc;
  /** The source ad as remixed (Google ads gain their creative and copy here). Absent on replays. */
  ad?: NormalizedAd;
  balanceAfter: number;
}

export const BuildRemixedAdTextRequestSchema = z
  .object({
    adId: NormalizedAdSchema.shape.adId,
    brandId: BrandIdSchema,
    remixId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();
export type BuildRemixedAdTextRequest = z.infer<typeof BuildRemixedAdTextRequestSchema>;

export interface BuildRemixedAdTextResponse {
  remixedAdText: RemixedAdTextDoc;
  ad?: NormalizedAd;
  balanceAfter: number;
}

export const BrandDeleteRequestSchema = z.object({ brandId: BrandIdSchema }).strict();

export const ActiveBrandRequestSchema = z
  .object({ activeBrandId: z.union([z.literal(""), BrandIdSchema]) })
  .strict();

export const TokenPackIdSchema = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Must be a valid Token Pack ID");
export type TokenPackId =
  | "PACK_10"
  | "PACK_50"
  | "PACK_100"
  | "PACK_1000"
  | "PACK_CUSTOM"
  | "SUB_MONTHLY_1000"
  | (string & {});

export const CheckoutRequestSchema = z
  .object({
    packId: TokenPackIdSchema,
    customTokens: tokenInt.min(1).max(1_000_000).optional(),
    buyerCountry: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).optional(),
  })
  .strict()
  .refine(
    (data) => data.packId !== "PACK_CUSTOM" || (typeof data.customTokens === "number" && data.customTokens >= 1),
    { message: "customTokens is required when packId is PACK_CUSTOM" }
  );
export type CheckoutRequest = z.infer<typeof CheckoutRequestSchema>;

/** Metadata the server stamps on every Checkout Session; the webhook trusts nothing else. */
export const TopupMetadataSchema = z
  .object({
    uid: UserDocSchema.shape.uid,
    packId: TokenPackIdSchema,
    tokens: z.coerce.number().pipe(tokenInt.min(1).max(1_000_000)),
    buyerCountry: z.string().max(8).optional(),
    taxApplied: z.enum(["true", "false"]).optional(),
    priceExGstAud: z.string().max(64).optional(),
    gstTaxAud: z.string().max(64).optional(),
    totalIncGstAud: z.string().max(64).optional(),
    taxType: z.string().max(64).optional(),
    webApp: z.string().max(64).optional(),
  })
  .strict();

export const ConfirmCheckoutSessionRequestSchema = z
  .object({
    sessionId: z.string().trim().regex(/^cs_(test|live)_[A-Za-z0-9_]+$/, "Must be a valid Stripe Checkout Session ID"),
  })
  .strict();
export type ConfirmCheckoutSessionRequest = z.infer<typeof ConfirmCheckoutSessionRequestSchema>;

export const ErrorCodeSchema = z.enum([
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "INVALID_INPUT",
  "INSUFFICIENT_TOKENS",
  "RATE_LIMITED",
  "UPSTREAM_FAILURE",
  "INTERNAL",
]);
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

// ---------- 6. Super Admin & System Config ----------
export const TIERED_SERVICE_COST_KEYS = [
  "searchStandard",
  "searchProvenWinners",
  "searchExtendedDays",
  "searchEliteScore",
  "searchImageView",
  "aiRemix",
  "regenerateVariations",
  "buildRemixedAdText",
  "libraryItems",
  "brandClone",
  "brandTxtDownload",
  "searchMixDownload",
  "deconstructDownload",
] as const;
export type TieredServiceCostKey = (typeof TIERED_SERVICE_COST_KEYS)[number];

export const ServiceCostsSchema = z
  .object({
    searchStandard: tokenInt.min(0).default(2),
    searchProvenWinners: tokenInt.min(0).default(2),
    searchExtendedDays: tokenInt.min(0).default(2),
    searchEliteScore: tokenInt.min(0).default(2),
    searchImageView: tokenInt.min(0).default(1),
    aiRemix: tokenInt.min(0).default(2),
    regenerateVariations: tokenInt.min(0).default(2),
    buildRemixedAdText: tokenInt.min(0).default(2),
    libraryItems: tokenInt.min(0).default(2),
    brandClone: tokenInt.min(0).default(2),
    brandTxtDownload: tokenInt.min(0).default(2),
    searchMixDownload: tokenInt.min(0).default(2),
    deconstructDownload: tokenInt.min(0).default(2),
    customizeService: tokenInt.min(0).default(55),
    customizeAiAssistant: tokenInt.min(0).default(1),
  })
  .strict();
export type ServiceCosts = z.infer<typeof ServiceCostsSchema>;

export const AdAgentServiceCostsSchema = z
  .object({
    searchStandard: tokenInt.min(0).default(1),
    searchProvenWinners: tokenInt.min(0).default(1),
    searchExtendedDays: tokenInt.min(0).default(1),
    searchEliteScore: tokenInt.min(0).default(1),
    searchImageView: tokenInt.min(0).default(1),
    aiRemix: tokenInt.min(0).default(1),
    regenerateVariations: tokenInt.min(0).default(1),
    buildRemixedAdText: tokenInt.min(0).default(1),
    libraryItems: tokenInt.min(0).default(1),
    brandClone: tokenInt.min(0).default(1),
    brandTxtDownload: tokenInt.min(0).default(1),
    searchMixDownload: tokenInt.min(0).default(1),
    deconstructDownload: tokenInt.min(0).default(1),
  })
  .strict();
export type AdAgentServiceCosts = z.infer<typeof AdAgentServiceCostsSchema>;

export const MonthlySubscriptionConfigSchema = z
  .object({
    enabled: z.boolean().default(false),
    priceAud: tokenInt.min(1).default(500),
    searchesPerMonth: tokenInt.min(1).default(1000),
    name: z.string().default("Monthly Search Subscription"),
    description: z.string().default(
      "1,000 monthly tokens for AUD $500/month. Options for every search: Every option is one token. This gives you 1,000 of those. Get Access to 'Free to Use' Times."
    ),
  })
  .strict();
export type MonthlySubscriptionConfig = z.infer<typeof MonthlySubscriptionConfigSchema>;

export const FreeAccessDurationMinutesSchema = z.union([
  z.literal(15),
  z.literal(30),
  z.literal(60),
  z.literal(1440),
]);
export type FreeAccessDurationMinutes = z.infer<typeof FreeAccessDurationMinutesSchema>;

export const FreeAccessWindowSchema = z
  .object({
    enabled: z.boolean().default(false),
    durationMinutes: FreeAccessDurationMinutesSchema.nullable().default(null),
    startedAt: z.string().nullable().default(null),
    expiresAt: z.string().nullable().default(null),
    activatedByEmail: z.string().nullable().default(null),
    allowedCountries: z.array(z.string().trim().toUpperCase().min(2).max(8)).default(["ALL"]),
  })
  .strict();
export type FreeAccessWindow = z.infer<typeof FreeAccessWindowSchema>;

export const SystemConfigSchema = z
  .object({
    isTokenSystemEnabled: z.boolean(),
    isAudEnabled: z.boolean(),
    isUsdEnabled: z.boolean(),
    audCentsPerToken: tokenInt.min(1).default(100),
    usdCentsPerToken: tokenInt.min(1).optional(),
    serviceCosts: ServiceCostsSchema,
    adAgentServiceCosts: AdAgentServiceCostsSchema.optional(),
    monthlySubscription: MonthlySubscriptionConfigSchema.optional(),
    freeAccessWindow: FreeAccessWindowSchema.optional(),
    updatedAt: isoDate,
  })
  .strict();
export type SystemConfig = z.infer<typeof SystemConfigSchema>;

// ---------- 6b. Admin config updates (PUT /api/admin/config) ----------
// Patch schemas use plain optional fields with no defaults: in Zod 4, `.partial()` fills missing keys
// with their defaults, which would silently overwrite values the admin didn't touch.
const RESERVED_PACK_IDS = new Set(["PACK_CUSTOM", "SUB_MONTHLY_1000"]);
const serviceCostValue = tokenInt.min(0).max(100_000);

export const TokenPackConfigSchema = z.object({
  id: TokenPackIdSchema.refine((id) => !RESERVED_PACK_IDS.has(id), {
    message: "PACK_CUSTOM and SUB_MONTHLY_1000 are reserved pack IDs",
  }),
  name: z.string().trim().min(1).max(100),
  tokens: tokenInt.min(1).max(1_000_000),
  // Stripe's maximum single charge is AUD 999,999.99.
  priceCents: tokenInt.min(100).max(99_999_999),
  enabled: z.boolean().default(true),
});

/** Fields a plain config save may change. Free access, equity partners and the ledger have their own actions. */
export const AdminConfigPatchSchema = z
  .object({
    isTokenSystemEnabled: z.boolean().optional(),
    isAudEnabled: z.boolean().optional(),
    isUsdEnabled: z.boolean().optional(),
    audCentsPerToken: tokenInt.min(1).max(1_000_000).optional(),
    usdCentsPerToken: tokenInt.min(1).max(1_000_000).optional(),
    serviceCosts: z
      .object({
        searchStandard: serviceCostValue.optional(),
        searchProvenWinners: serviceCostValue.optional(),
        searchExtendedDays: serviceCostValue.optional(),
        searchEliteScore: serviceCostValue.optional(),
        searchImageView: serviceCostValue.optional(),
        aiRemix: serviceCostValue.optional(),
        regenerateVariations: serviceCostValue.optional(),
        buildRemixedAdText: serviceCostValue.optional(),
        libraryItems: serviceCostValue.optional(),
        brandClone: serviceCostValue.optional(),
        brandTxtDownload: serviceCostValue.optional(),
        searchMixDownload: serviceCostValue.optional(),
        deconstructDownload: serviceCostValue.optional(),
        customizeService: serviceCostValue.optional(),
        customizeAiAssistant: serviceCostValue.optional(),
      })
      .optional(),
    adAgentServiceCosts: z
      .object({
        searchStandard: serviceCostValue.optional(),
        searchProvenWinners: serviceCostValue.optional(),
        searchExtendedDays: serviceCostValue.optional(),
        searchEliteScore: serviceCostValue.optional(),
        searchImageView: serviceCostValue.optional(),
        aiRemix: serviceCostValue.optional(),
        regenerateVariations: serviceCostValue.optional(),
        buildRemixedAdText: serviceCostValue.optional(),
        libraryItems: serviceCostValue.optional(),
        brandClone: serviceCostValue.optional(),
        brandTxtDownload: serviceCostValue.optional(),
        searchMixDownload: serviceCostValue.optional(),
        deconstructDownload: serviceCostValue.optional(),
      })
      .optional(),
    tokenPacks: z
      .array(TokenPackConfigSchema)
      .max(50)
      .refine((packs) => new Set(packs.map((p) => p.id)).size === packs.length, {
        message: "Token pack IDs must be unique",
      })
      .optional(),
    monthlySubscription: z
      .object({
        enabled: z.boolean().optional(),
        priceAud: tokenInt.min(1).max(999_999).optional(),
        searchesPerMonth: tokenInt.min(1).max(1_000_000).optional(),
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().trim().max(1000).optional(),
      })
      .optional(),
  })
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, { message: "Nothing to update" });
export type AdminConfigPatch = z.infer<typeof AdminConfigPatchSchema>;

// ---------- 7. Redistributive Ledger & Equity Partners ----------
export const EquityPartnerSchema = z
  .object({
    partnerId: z.string().min(1).max(64),
    name: z.string().trim().max(100).default(""),
    email: z.string().trim().toLowerCase().email().max(254),
    percentage: z.number().min(0.01).max(100),
    notes: z.string().trim().max(500).default(""),
    status: z.enum(["active", "inactive"]).default("active"),
    createdAt: isoDate,
    claimedTokens: z.number().int().nonnegative().optional(),
    claimedAudCents: z.number().int().nonnegative().optional(),
    claimedUsdCents: z.number().int().nonnegative().optional(),
    /** "exGst" once claimed amounts are recorded on the ex-GST revenue; absent = recorded on GST-inclusive totals. */
    claimedBasis: z.literal("exGst").optional(),
    lastResetAt: z.string().optional(),
    lastResetBy: z.string().optional(),
  })
  .strict();
export type EquityPartner = z.infer<typeof EquityPartnerSchema>;

/** Body of ADD_EQUITY_PARTNER. */
export const EquityPartnerInputSchema = z
  .object({
    name: z.string().trim().max(100).default(""),
    email: z.string().trim().toLowerCase().email().max(254),
    percentage: z.number().min(0.01).max(100),
    notes: z.string().trim().max(500).default(""),
    status: z.enum(["active", "inactive"]).default("active"),
  })
  .strict();

/** Body of UPDATE_EQUITY_PARTNER: no defaults, so untouched fields stay as they are. */
export const EquityPartnerPatchSchema = z
  .object({
    name: z.string().trim().max(100).optional(),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    percentage: z.number().min(0.01).max(100).optional(),
    notes: z.string().trim().max(500).optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .strict();
export const PartnerIdSchema = z.string().trim().min(1).max(64);

export const StripePurchaseRecordSchema = z
  .object({
    purchaseId: z.string().min(1).max(128),
    uid: z.string().min(1).max(128),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    packId: z.string().min(1).max(64),
    tokens: tokenInt.positive(),
    /** What the customer paid, GST included. */
    amountCents: z.number().int().nonnegative(),
    /** GST Stripe charged (0 outside Australia). Absent on purchases recorded before it was stored. */
    taxCents: z.number().int().nonnegative().optional(),
    /** amountCents minus taxCents: the revenue the redistributive ledger shares out. */
    amountExGstCents: z.number().int().nonnegative().optional(),
    currency: z.string().trim().toLowerCase().min(3).max(4).default("aud"),
    createdAt: isoDate,
    /** Set by Super Admin ("Mark Refunded") after a manual refund or chargeback: excluded from the ledger. */
    refundedAt: isoDate.optional(),
    refundedBy: z.string().max(254).optional(),
  })
  .strict();
export type StripePurchaseRecord = z.infer<typeof StripePurchaseRecordSchema>;

export const PartnerDistributionSchema = z
  .object({
    partnerId: z.string(),
    name: z.string(),
    email: z.string(),
    percentage: z.number(),
    ownedTokens: tokenInt,
    ownedCents: z.number().int(),
    ownedAudCents: z.number().int(),
    ownedUsdCents: z.number().int(),
    status: z.enum(["active", "inactive"]),
  })
  .strict();
export type PartnerDistribution = z.infer<typeof PartnerDistributionSchema>;

/** All money figures exclude GST (the "Gross" field names are kept for compatibility). */
export const RedistributiveLedgerSummarySchema = z
  .object({
    totalTokens: tokenInt,
    totalGrossCents: z.number().int(),
    totalGrossAudCents: z.number().int(),
    totalGrossUsdCents: z.number().int(),
    /** Purchases counted in the totals (refunded ones excluded). */
    totalPurchasesCount: z.number().int(),
    /** Purchases marked refunded by Super Admin, left out of every figure. */
    refundedPurchasesCount: z.number().int().optional(),
    allocatedPercentage: z.number(),
    treasuryPercentage: z.number(),
    treasuryTokens: tokenInt,
    treasuryCents: z.number().int(),
    treasuryAudCents: z.number().int(),
    treasuryUsdCents: z.number().int(),
    distributions: z.array(PartnerDistributionSchema),
  })
  .strict();
export type RedistributiveLedgerSummary = z.infer<typeof RedistributiveLedgerSummarySchema>;

export const AdminResetRedistributiveLedgerRequestSchema = z
  .object({
    action: z.literal("RESET_REDISTRIBUTIVE_LEDGER"),
  })
  .strict();
export type AdminResetRedistributiveLedgerRequest = z.infer<typeof AdminResetRedistributiveLedgerRequestSchema>;

// ---------- 8. Admin Messaging (7-Year Plain Text Retention) ----------
/**
 * Plain-text policy: no links. Matches http(s):// and ftp:// URLs, "www." followed by a domain, data: URIs
 * (data:<type>/<subtype>) and Markdown links. Ordinary text such as "Customer data: ..." or a stray "www."
 * is not treated as a link.
 */
export const LINK_URL_PATTERN = /(?:https?:\/\/|ftp:\/\/|\bwww\.[a-z0-9-]+\.[a-z]{2,}|\bdata:[a-z]+\/[a-z0-9.+-]+|\[[^\]]+\]\(\s*(?:https?:\/\/|ftp:\/\/|www\.)[^)]+\))/i;

export const AdminMessageRequestTypeSchema = z.enum([
  "general",
  "customize_request",
  "customize_reply",
  "search_lead_alert",
  "search_lead_claim",
  "search_lead_outreach",
]);
export type AdminMessageRequestType = z.infer<typeof AdminMessageRequestTypeSchema>;

export const AdminMessageSchema = z
  .object({
    messageId: z.string().min(1).max(128),
    uid: z.string().min(1).max(128),
    senderEmail: z.string().trim().toLowerCase().email().max(254),
    recipientEmail: z.string().trim().toLowerCase().email().max(254).optional(),
    recipientUid: z.string().max(128).optional(),
    direction: z.enum(["user_to_admin", "admin_to_user"]).default("user_to_admin"),
    subject: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(10000), // strictly plain text only, no attachments, no upload links
    status: z.enum(["unread", "read", "archived"]).default("unread"),
    requestType: AdminMessageRequestTypeSchema.optional(),
    customizeRequestId: z.string().max(128).optional(),
    searchLeadId: z.string().max(128).optional(),
    createdAt: isoDate,
    retentionUntil: isoDate, // strictly 7 years from createdAt for statutory compliance
  })
  .strict();
export type AdminMessage = z.infer<typeof AdminMessageSchema>;

export const CreateAdminMessageRequestSchema = z
  .object({
    subject: z
      .string()
      .trim()
      .min(1, "Subject is required")
      .max(150)
      .refine((s) => !LINK_URL_PATTERN.test(s), {
        message: "Plain text only. Links, URLs, and file uploads are strictly prohibited.",
      }),
    body: z
      .string()
      .trim()
      .min(1, "Message text is required")
      .max(10000)
      .refine((b) => !LINK_URL_PATTERN.test(b), {
        message: "Plain text only. Links, URLs, and file uploads are strictly prohibited.",
      }),
  })
  .strict();
export type CreateAdminMessageRequest = z.infer<typeof CreateAdminMessageRequestSchema>;

export const SendAdminMessageRequestSchema = z
  .object({
    recipientEmail: z.string().trim().toLowerCase().email("Valid recipient email is required").max(254),
    requestType: AdminMessageRequestTypeSchema.optional(),
    customizeRequestId: z.string().max(128).optional(),
    searchLeadId: z.string().max(128).optional(),
    subject: z
      .string()
      .trim()
      .min(1, "Subject is required")
      .max(150)
      .refine((s) => !LINK_URL_PATTERN.test(s), {
        message: "Plain text only. Links, URLs, and file uploads are strictly prohibited.",
      }),
    body: z
      .string()
      .trim()
      .min(1, "Message text is required")
      .max(10000)
      .refine((b) => !LINK_URL_PATTERN.test(b), {
        message: "Plain text only. Links, URLs, and file uploads are strictly prohibited.",
      }),
  })
  .strict();
export type SendAdminMessageRequest = z.infer<typeof SendAdminMessageRequestSchema>;

// ---------- 9. Role-Based Access Control (RBAC) Matrix ----------
export const RbacPermissionSchema = z.enum([
  "view_analytics",
  "manage_config",
  "manage_ledger",
  "flush_cache",
  "manage_messages",
  "manage_rbac",
  "manage_users",
  "search_radar",
  "ai_remix",
  "manage_brands",
  "submit_rag_translations",
  "approve_rag_translations",
]);
export type RbacPermission = z.infer<typeof RbacPermissionSchema>;

export const RBAC_PERMISSIONS_LIST: RbacPermission[] = [
  "view_analytics",
  "manage_config",
  "manage_ledger",
  "flush_cache",
  "manage_messages",
  "manage_rbac",
  "manage_users",
  "search_radar",
  "ai_remix",
  "manage_brands",
  "submit_rag_translations",
  "approve_rag_translations",
];

export const RBAC_ROLES_LIST = [
  "superadmin",
  "admin",
  "ad_agent",
  "moderator",
  "agency",
  "supporter",
] as const;
export type RbacRole = (typeof RBAC_ROLES_LIST)[number];

export const RbacMatrixSchema = z.record(
  z.string(),
  z.array(RbacPermissionSchema)
);
export type RbacMatrix = Record<RbacRole, RbacPermission[]>;

export const RbacConfigDocSchema = z
  .object({
    matrix: RbacMatrixSchema,
    seededPermissions: z.array(z.string()).optional(),
    updatedAt: isoDate,
    updatedBy: z.string().max(254),
  })
  .strict();
export type RbacConfigDoc = z.infer<typeof RbacConfigDocSchema>;

export const UpdateRolePermissionsRequestSchema = z
  .object({
    action: z.literal("UPDATE_ROLE_PERMISSIONS"),
    role: z.enum(["admin", "ad_agent", "moderator", "agency", "supporter"]),
    permissions: z.array(RbacPermissionSchema),
  })
  .strict();
export type UpdateRolePermissionsRequest = z.infer<typeof UpdateRolePermissionsRequestSchema>;

export const AssignableRbacRoleSchema = z.enum([
  "admin",
  "ad_agent",
  "moderator",
  "agency",
  "supporter",
]);
export type AssignableRbacRole = z.infer<typeof AssignableRbacRoleSchema>;

export const MAIN_ADMIN_APPROVABLE_ROLES_LIST = [
  "supporter",
  "ad_agent",
  "agency",
  "moderator",
] as const;
export const MainAdminApprovableRoleSchema = z.enum(MAIN_ADMIN_APPROVABLE_ROLES_LIST);
export type MainAdminApprovableRole = z.infer<typeof MainAdminApprovableRoleSchema>;

export const AssignUserRoleRequestSchema = z
  .object({
    action: z.literal("ASSIGN_USER_ROLE"),
    email: z.string().trim().toLowerCase().email().max(254),
    role: AssignableRbacRoleSchema.optional(),
    roles: z.array(AssignableRbacRoleSchema).min(1).max(6).optional(),
    actingRole: z.enum(["superadmin", "admin"]).optional(),
  })
  .strict()
  .refine((d) => Boolean(d.role || (d.roles && d.roles.length > 0)), {
    message: "At least one RBAC role is required",
  });
export type AssignUserRoleRequest = z.infer<typeof AssignUserRoleRequestSchema>;

export const DeleteUserRequestSchema = z
  .object({
    action: z.literal("DELETE_USER"),
    uid: z.string().trim().min(1).max(128),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    confirmDelete: z.literal(true),
    actingRole: z.enum(["superadmin", "admin"]).optional(),
  })
  .strict();
export type DeleteUserRequest = z.infer<typeof DeleteUserRequestSchema>;

// ---------- 10. Frequently Asked Questions (FAQs) ----------
export const FaqItemSchema = z
  .object({
    faqId: z.string().min(1).max(64),
    question: z.string().trim().min(1, "Question is required").max(200),
    answer: z.string().trim().min(1, "Answer is required").max(2000),
    category: z.string().trim().max(64).default("General"),
    order: z.number().int().default(0),
    enabled: z.boolean().default(true),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();
export type FaqItem = z.infer<typeof FaqItemSchema>;

export const CreateFaqRequestSchema = z
  .object({
    question: z.string().trim().min(1).max(200),
    answer: z.string().trim().min(1).max(2000),
    category: z.string().trim().max(64).default("General"),
    order: z.number().int().default(0),
    enabled: z.boolean().default(true),
  })
  .strict();
export type CreateFaqRequest = z.infer<typeof CreateFaqRequestSchema>;

export const UpdateFaqRequestSchema = z
  .object({
    faqId: z.string().min(1).max(64),
    patch: z
      .object({
        question: z.string().trim().min(1).max(200).optional(),
        answer: z.string().trim().min(1).max(2000).optional(),
        category: z.string().trim().max(64).optional(),
        order: z.number().int().optional(),
        enabled: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();
export type UpdateFaqRequest = z.infer<typeof UpdateFaqRequestSchema>;

// ---------- 10.5 Ad Agent Registration, Geolocation & Distribution Ledger ----------
export const AD_AGENT_REDISTRIBUTION_PERCENTS = [10, 20, 30, 40, 50, 60, 70] as const;
export type AdAgentRedistributionPercent = (typeof AD_AGENT_REDISTRIBUTION_PERCENTS)[number];

export const AdAgentRedistributionPercentSchema = z
  .number()
  .int()
  .refine((v): v is AdAgentRedistributionPercent => [10, 20, 30, 40, 50, 60, 70].includes(v), {
    message: "Redistribution percentage must be one of 10%, 20%, 30%, 40%, 50%, 60%, or 70%",
  });

export const AdAgentLocationSchema = z
  .object({
    suburb: safeText(1, 100),
    state: safeText(1, 50),
    country: z.string().trim().toUpperCase().min(2).max(8).default("AU"),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    label: z.string().trim().max(200).optional(),
  })
  .strict();
export type AdAgentLocation = z.infer<typeof AdAgentLocationSchema>;

export const AdAgentProfileSchema = z
  .object({
    agentId: z.string().min(1).max(128),
    uid: z.string().max(128).optional(),
    name: safeText(1, 100),
    phone: safeText(1, 40),
    email: z.string().trim().toLowerCase().email().max(254),
    location: AdAgentLocationSchema,
    bankOrPayIdDetails: z.string().trim().max(500).optional(),
    redistributionPercentage: z.number().int().min(10).max(70).default(30),
    status: z.enum(["active", "inactive"]).default("active"),
    inActiveLedger: z.boolean().default(true).optional(),
    isSuperAdminBuiltIn: z.boolean().default(false).optional(),
    claimedCustomizationsTokens: z.number().int().nonnegative().optional(),
    claimedTokens: z.number().int().nonnegative().optional(),
    claimedAudCents: z.number().int().nonnegative().optional(),
    claimedUsdCents: z.number().int().nonnegative().optional(),
    lastResetAt: z.string().optional(),
    lastResetBy: z.string().optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();
export type AdAgentProfile = z.infer<typeof AdAgentProfileSchema>;

export const RegisterAdAgentRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    name: safeText(1, 100),
    phone: safeText(3, 40),
    location: AdAgentLocationSchema,
    bankOrPayIdDetails: z.string().trim().max(500).optional(),
    status: z.enum(["active", "inactive"]).optional(),
  })
  .strict();
export type RegisterAdAgentRequest = z.infer<typeof RegisterAdAgentRequestSchema>;

export const ToggleOwnAdAgentStatusRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    status: z.enum(["active", "inactive"]),
  })
  .strict();
export type ToggleOwnAdAgentStatusRequest = z.infer<typeof ToggleOwnAdAgentStatusRequestSchema>;

export const SuperAdminAddAdAgentRequestSchema = z
  .object({
    name: safeText(1, 100),
    email: z.string().trim().toLowerCase().email("Valid email address is required").max(254),
    phone: safeText(0, 40).optional(),
    bankOrPayIdDetails: z.string().trim().max(500).optional(),
    redistributionPercentage: AdAgentRedistributionPercentSchema.default(30),
    location: AdAgentLocationSchema.optional(),
  })
  .strict();
export type SuperAdminAddAdAgentRequest = z.infer<typeof SuperAdminAddAdAgentRequestSchema>;

// ---------- Ad Agent Contractors Registry ----------
export const AdAgentContractorSchema = z
  .object({
    contractorId: z.string().min(1).max(64),
    agentUid: z.string().min(1).max(128),
    agentEmail: z.string().trim().toLowerCase().email().max(254),
    name: safeText(1, 100),
    location: safeText(1, 150),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: safeText(1, 50),
    expertise: safeText(1, 100),
    payIdPaymentDetails: z.string().trim().max(300).default(""),
    averageRates: z.string().trim().max(300).default(""),
    notes: z.string().trim().max(500).default(""),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();
export type AdAgentContractor = z.infer<typeof AdAgentContractorSchema>;

export const CreateContractorRequestSchema = z
  .object({
    name: safeText(1, 100),
    location: safeText(1, 150),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: safeText(1, 50),
    expertise: safeText(1, 100),
    payIdPaymentDetails: z.string().trim().max(300).optional().default(""),
    averageRates: z.string().trim().max(300).optional().default(""),
    notes: z.string().trim().max(500).optional().default(""),
  })
  .strict();
export type CreateContractorRequest = z.infer<typeof CreateContractorRequestSchema>;

export const UpdateContractorRequestSchema = z
  .object({
    contractorId: z.string().min(1).max(64),
    patch: z.lazy(() => ContractorPatchSchema),
  })
  .strict();
export type UpdateContractorRequest = z.infer<typeof UpdateContractorRequestSchema>;

/**
 * Patch for UPDATE_CONTRACTOR. Plain optional fields with no defaults: CreateContractorRequestSchema.partial()
 * would fill missing payIdPaymentDetails / averageRates / notes with "" and wipe them on a partial update.
 */
export const ContractorPatchSchema = z
  .object({
    name: safeText(1, 100).optional(),
    location: safeText(1, 150).optional(),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    phone: safeText(1, 50).optional(),
    expertise: safeText(1, 100).optional(),
    payIdPaymentDetails: z.string().trim().max(300).optional(),
    averageRates: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const SuperAdminUpdateAdAgentPercentRequestSchema = z
  .object({
    agentId: z.string().min(1).max(128),
    redistributionPercentage: AdAgentRedistributionPercentSchema,
  })
  .strict();

export const SuperAdminUpdateAdAgentBankDetailsRequestSchema = z
  .object({
    agentId: z.string().min(1).max(128),
    bankOrPayIdDetails: z.string().trim().max(500),
  })
  .strict();

export const SuperAdminActivateAdAgentRequestSchema = z
  .object({
    agentId: z.string().trim().min(1).max(128),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
    name: safeText(1, 100).optional(),
  })
  .strict();
export type SuperAdminActivateAdAgentRequest = z.infer<typeof SuperAdminActivateAdAgentRequestSchema>;

export const SuperAdminRemoveAdAgentFromActiveRequestSchema = z
  .object({
    agentId: z.string().trim().min(1).max(128),
    email: z.string().trim().toLowerCase().email().max(254).optional(),
  })
  .strict();
export type SuperAdminRemoveAdAgentFromActiveRequest = z.infer<
  typeof SuperAdminRemoveAdAgentFromActiveRequestSchema
>;

export const AdAgentDistributionPricingMetaSchema = z
  .object({
    audCentsPerToken: z.number().int().min(1).max(1_000_000),
    customizeServiceTokens: z.number().int().min(0).max(1_000_000),
    isTokenSystemEnabled: z.boolean(),
    isAudEnabled: z.boolean(),
    isUsdEnabled: z.boolean(),
  })
  .strict();
export type AdAgentDistributionPricingMeta = z.infer<typeof AdAgentDistributionPricingMetaSchema>;

export const AdAgentDistributionItemSchema = z
  .object({
    agentId: z.string().min(1).max(128),
    uid: z.string().min(1).max(128).optional(),
    name: z.string().min(1).max(120),
    phone: z.string().min(1).max(60),
    email: z.string().email().max(254),
    suburb: z.string().max(120).optional(),
    state: z.string().max(120).optional(),
    country: z.string().max(8).optional(),
    locationLabel: z.string().max(240),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    bankOrPayIdDetails: z.string().max(500).optional(),
    status: z.enum(["active", "inactive"]),
    inActiveLedger: z.boolean().optional(),
    isSuperAdminBuiltIn: z.boolean().optional(),
    customizationsCount: z.number().int().min(0),
    totalCustomizationsTokens: z.number().int().min(0),
    totalCustomizationsAudCents: z.number().int().min(0),
    totalCustomizationsUsdCents: z.number().int().min(0),
    redistributionPercentage: z.number().int().min(10).max(70),
    redistributionTokens: z.number().int().min(0),
    redistributionAudCents: z.number().int().min(0),
    redistributionUsdCents: z.number().int().min(0),
    lastResetAt: z.string().max(64).optional(),
  })
  .strict();

export interface AdAgentDistributionItem {
  agentId: string;
  uid?: string;
  name: string;
  phone: string;
  email: string;
  suburb?: string;
  state?: string;
  country?: string;
  locationLabel: string;
  latitude: number;
  longitude: number;
  bankOrPayIdDetails?: string;
  status: "active" | "inactive";
  inActiveLedger?: boolean;
  isSuperAdminBuiltIn?: boolean;
  customizationsCount: number;
  totalCustomizationsTokens: number;
  totalCustomizationsAudCents: number;
  totalCustomizationsUsdCents: number;
  redistributionPercentage: number;
  redistributionTokens: number;
  redistributionAudCents: number;
  redistributionUsdCents: number;
  lastResetAt?: string;
}

export const AdAgentMoaDocumentSchema = z
  .object({
    agentId: safeText(1, 128),
    name: safeText(1, 120),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: safeText(1, 60),
    suburb: safeText(0, 120).optional(),
    state: safeText(0, 120).optional(),
    country: z.string().trim().toUpperCase().max(8).optional(),
    locationLabel: safeText(1, 240),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    bankOrPayIdDetails: safeText(0, 500).optional(),
    redistributionPercentage: AdAgentRedistributionPercentSchema,
    status: z.enum(["active", "inactive"]),
  })
  .strict();
export type AdAgentMoaDocument = z.infer<typeof AdAgentMoaDocumentSchema>;

export const AdAgentSearchLeadDocSchema = z
  .object({
    leadId: z.string().min(1).max(128),
    txId: z.string().min(1).max(160),
    customerUid: z.string().max(128),
    customerEmail: z.string().trim().toLowerCase().email().max(254),
    customerMask: z.string().min(1).max(160),
    customerRole: z.string().max(40).default("supporter"),
    customerCountry: z.string().max(12).default("AU"),
    platform: PlatformSchema,
    query: safeText(1, 100),
    searchCountry: z.string().min(2).max(8),
    mediaType: z.enum(["ALL", "VIDEO", "IMAGE"]).default("ALL"),
    provenWinnersOnly: z.boolean().default(true),
    extendedLongevity: z.boolean().default(false),
    eliteWinnersOnly: z.boolean().default(false),
    resultsCount: tokenInt.min(0),
    tokensCharged: tokenInt.min(0),
    brandId: z.string().max(128).default(""),
    brandName: z.string().max(100).default(""),
    brandSummary: z.string().max(1500).default(""),
    status: z.enum(["open", "claimed"]).default("open"),
    notifiedAgentEmails: z.array(z.string().max(254)).max(200).default([]),
    claimedByAgentId: z.string().max(128).optional(),
    claimedByAgentUid: z.string().max(128).optional(),
    claimedByAgentName: z.string().max(120).optional(),
    claimedByAgentEmail: z.string().max(254).optional(),
    claimedByAgentPhone: z.string().max(60).optional(),
    claimedAt: isoDate.optional(),
    initialOutreachMessageId: z.string().max(128).optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();
export type AdAgentSearchLeadDoc = z.infer<typeof AdAgentSearchLeadDocSchema>;

export const ClaimSearchLeadRequestSchema = z
  .object({
    action: z.literal("CLAIM_SEARCH_LEAD"),
    leadId: z.string().trim().min(1).max(128),
    outreachMessage: safeText(0, 2000).optional(),
  })
  .strict();

export const SendSearchLeadOutreachRequestSchema = z
  .object({
    action: z.literal("SEND_SEARCH_LEAD_OUTREACH"),
    leadId: z.string().trim().min(1).max(128),
    subject: safeText(1, 150),
    body: safeText(1, 8000),
  })
  .strict();

// ---------- 11. Professional Customize Service & Staff AI Reply ----------
export const CustomizeRequestInputSchema = z
  .object({
    brandName: safeText(1, 100),
    productServiceDescription: safeText(1, 2000),
    targetAudienceAvatar: safeText(1, 2000),
    corePainPoints: z.array(safeText(1, 300)).min(1).max(10),
    uniqueMechanismOrOffer: safeText(1, 1000),
    toneOfVoice: ToneOfVoiceSchema,
    destinationUrl: httpsUrl,
    landingPageUrls: z.array(httpsUrl).max(50).default([]),
    version: z.string().max(50).optional(),
    extraDetailsAndNotes: safeText(1, 2000),
    sourceBrandId: z.string().max(128).optional(),
    customerLocation: AdAgentLocationSchema.optional(),
    selectedAgentId: z.string().max(128).optional(),
  })
  .strict();
export type CustomizeRequestInput = z.infer<typeof CustomizeRequestInputSchema>;

export const CustomizeRequestDocSchema = CustomizeRequestInputSchema.extend({
  requestId: z.string().min(1).max(128),
  uid: z.string().min(1).max(128),
  userEmail: z.string().trim().toLowerCase().email().max(254),
  tokensCharged: tokenInt.min(0),
  status: z.enum(["pending", "in_progress", "completed"]).default("pending"),
  adminMessageId: z.string().min(1).max(128),
  customerReplyMessageId: z.string().min(1).max(128),
  staffCompletedMessageId: z.string().max(128).optional(),
  assignedAgentId: z.string().max(128).optional(),
  assignedAgentUid: z.string().max(128).optional(),
  assignedAgentName: z.string().max(100).optional(),
  assignedAgentEmail: z.string().max(254).optional(),
  assignedAgentPhone: z.string().max(40).optional(),
  assignedAgentLocation: z.string().max(200).optional(),
  assignedDistanceKm: z.number().nonnegative().optional(),
  createdAt: isoDate,
  updatedAt: isoDate,
}).strict();
export type CustomizeRequestDoc = z.infer<typeof CustomizeRequestDocSchema>;

export const AiCustomizeReplyDraftRequestSchema = z
  .object({
    messageId: z.string().max(128).optional(),
    customizeRequestId: z.string().max(128).optional(),
    customerEmail: z.string().trim().toLowerCase().email().max(254),
    subject: z.string().trim().max(150).optional(),
    customerBriefText: z.string().trim().min(1).max(10000),
    staffNotes: z.string().trim().max(2000).optional(),
  })
  .strict();
export type AiCustomizeReplyDraftRequest = z.infer<typeof AiCustomizeReplyDraftRequestSchema>;

export const AiCustomizeReplyDraftResponseSchema = z
  .object({
    subject: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(10000),
    isFallback: z.boolean().optional(),
    fallbackReason: z.string().max(240).optional(),
  })
  .strict();
export type AiCustomizeReplyDraftResponse = z.infer<typeof AiCustomizeReplyDraftResponseSchema>;

export const CustomizeAiAssistInputSchema = z
  .object({
    brandNameHint: safeText(1, 100),
    whatYouSell: safeText(2, 1500),
    preferredTone: z.union([z.literal("AUTO"), ToneOfVoiceSchema]).default("AUTO"),
    idealCustomerAndPains: safeText(2, 1500),
    uniqueOfferOrMechanism: safeText(2, 1000),
    landingPageUrls: z.array(httpsUrl).min(1).max(10),
    versionHint: z.string().trim().max(50).optional(),
    location: AdAgentLocationSchema,
    strategistGoalsAndNotes: safeText(2, 1500),
  })
  .strict();
export type CustomizeAiAssistInput = z.infer<typeof CustomizeAiAssistInputSchema>;

export const CustomizeAiAssistResponseSchema = z
  .object({
    brandName: safeText(1, 100),
    toneOfVoice: ToneOfVoiceSchema,
    productServiceDescription: safeText(1, 2000),
    targetAudienceAvatar: safeText(1, 2000),
    corePainPoints: z.array(safeText(1, 300)).min(1).max(10),
    uniqueMechanismOrOffer: safeText(1, 1000),
    destinationUrl: httpsUrl,
    landingPageUrls: z.array(httpsUrl).min(1).max(10),
    version: z.string().trim().max(50).optional(),
    customerLocation: AdAgentLocationSchema,
    extraDetailsAndNotes: safeText(1, 2000),
    isFallback: z.boolean().optional(),
  })
  .strict();
export type CustomizeAiAssistResponse = z.infer<typeof CustomizeAiAssistResponseSchema>;

// ---------- 12. Master Order Ledger, Token Refunds & SuperAdmin Gift Tokens ----------
export const AdminGiftTokensRequestSchema = z
  .object({
    recipientEmail: z.string().trim().toLowerCase().email("Valid email address is required").max(254),
    tokens: tokenInt.min(1, "Tokens must be at least 1").max(1_000_000),
    note: safeText(0, 200).optional(),
  })
  .strict();
export type AdminGiftTokensRequest = z.infer<typeof AdminGiftTokensRequestSchema>;

export const AdminDeductTokensRequestSchema = z
  .object({
    recipientEmail: z.string().trim().toLowerCase().email("Valid email address is required").max(254),
    tokens: tokenInt.min(1, "Tokens must be at least 1").max(1_000_000),
    note: safeText(0, 200).optional(),
  })
  .strict();
export type AdminDeductTokensRequest = z.infer<typeof AdminDeductTokensRequestSchema>;

export const AdminResetTokensRequestSchema = z
  .object({
    recipientEmail: z.string().trim().toLowerCase().email("Valid email address is required").max(254),
    note: safeText(0, 200).optional(),
  })
  .strict();
export type AdminResetTokensRequest = z.infer<typeof AdminResetTokensRequestSchema>;

export const AdminRefundOrderRequestSchema = z
  .object({
    txId: z.string().trim().min(1).max(160),
  })
  .strict();
export type AdminRefundOrderRequest = z.infer<typeof AdminRefundOrderRequestSchema>;

// ---------- 13. FAQ & Website Sentence RAG Corpus + Multilingual Translation ----------
export const RagSourceTypeSchema = z.enum([
  "FAQ",
  "WEBSITE_UI",
  "RADAR_SEARCH",
  "AI_REMIX",
  "CUSTOMIZE_AI",
]);
export type RagSourceType = z.infer<typeof RagSourceTypeSchema>;

export const RagApprovalStatusSchema = z.enum(["pending", "approved"]);
export type RagApprovalStatus = z.infer<typeof RagApprovalStatusSchema>;

export const RagSentenceItemSchema = z
  .object({
    ragId: z.string().trim().min(1).max(128),
    sourceType: RagSourceTypeSchema,
    sourceId: z.string().trim().max(128).optional(),
    section: z.string().trim().min(1).max(120),
    originalText: z.string().trim().min(1).max(4000),
    question: z.string().trim().max(500).optional(),
    answer: z.string().trim().max(4000).optional(),
    languageCode: z.string().trim().min(2).max(16).default("en"),
    languageName: z.string().trim().min(1).max(64).default("English"),
    translatedQuestion: z.string().trim().max(500).optional(),
    translatedText: z.string().trim().min(1).max(4000),
    keywords: z.array(z.string().trim().max(64)).max(40).default([]),
    isHumanVerified: z.boolean().default(true),
    approvalStatus: RagApprovalStatusSchema.default("approved"),
    contributorUid: z.string().trim().max(128).optional(),
    contributorEmail: z.string().trim().max(254).default("system@adradarhq.com"),
    contributorRole: z.string().trim().max(32).optional(),
    approvedByEmail: z.string().trim().max(254).optional(),
    approvedByRole: z.string().trim().max(32).optional(),
    approvedAt: isoDate.optional(),
    createdAt: isoDate,
    updatedAt: isoDate,
  })
  .strict();
export type RagSentenceItem = z.infer<typeof RagSentenceItemSchema>;

export const GoogleTranslateFaqBatchItemSchema = z
  .object({
    faqId: z.string().trim().min(1).max(64),
    question: z.string().trim().min(1).max(500),
    answer: z.string().trim().min(1).max(4000),
  })
  .strict();

export const GoogleTranslateRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(4000).optional(),
    question: z.string().trim().max(500).optional(),
    items: z.array(GoogleTranslateFaqBatchItemSchema).max(100).optional(),
    sourceLang: z.string().trim().min(2).max(16).default("en"),
    targetLang: z.string().trim().min(2).max(16),
  })
  .strict();
export type GoogleTranslateRequest = z.infer<typeof GoogleTranslateRequestSchema>;

const RagActingRoleSchema = z.enum([
  "superadmin",
  "admin",
  "ad_agent",
  "moderator",
  "agency",
  "supporter",
]);

export const CreateRagEntryRequestSchema = z
  .object({
    action: z.enum(["ADD_ENTRY", "SYNC_CORPUS"]).default("ADD_ENTRY"),
    sourceType: RagSourceTypeSchema.optional(),
    sourceId: z.string().trim().max(128).optional(),
    section: z.string().trim().min(1).max(120).optional(),
    originalText: z.string().trim().min(1).max(4000).optional(),
    question: z.string().trim().max(500).optional(),
    answer: z.string().trim().max(4000).optional(),
    languageCode: z.string().trim().min(2).max(16).optional(),
    languageName: z.string().trim().min(1).max(64).optional(),
    translatedQuestion: z.string().trim().max(500).optional(),
    translatedText: z.string().trim().min(1).max(4000).optional(),
    autoTranslatedQuestion: z.string().trim().max(500).optional(),
    autoTranslatedText: z.string().trim().max(4000).optional(),
    category: z.string().trim().max(64).optional(),
    publishAsFaq: z.boolean().optional(),
    actingRole: RagActingRoleSchema.optional(),
  })
  .strict();
export type CreateRagEntryRequest = z.infer<typeof CreateRagEntryRequestSchema>;

export const UpdateRagEntryRequestSchema = z
  .object({
    action: z.enum(["UPDATE_ENTRY", "APPROVE_ENTRY"]).default("UPDATE_ENTRY"),
    ragId: z.string().trim().min(1).max(128),
    translatedQuestion: z.string().trim().max(500).optional(),
    translatedText: z.string().trim().min(1).max(4000).optional(),
    autoTranslatedText: z.string().trim().max(4000).optional(),
    section: z.string().trim().min(1).max(120).optional(),
    actingRole: RagActingRoleSchema.optional(),
  })
  .strict();
export type UpdateRagEntryRequest = z.infer<typeof UpdateRagEntryRequestSchema>;

export const DeleteRagEntryRequestSchema = z
  .object({
    ragId: z.string().trim().min(1).max(128),
    actingRole: RagActingRoleSchema.optional(),
  })
  .strict();
export type DeleteRagEntryRequest = z.infer<typeof DeleteRagEntryRequestSchema>;

// ---------- 14. User Self-Service Token Refresh to 0 ----------
export const WalletSelfResetRequestSchema = z
  .object({
    confirmForfeit: z.literal(true),
  })
  .strict();
export type WalletSelfResetRequest = z.infer<typeof WalletSelfResetRequestSchema>;

// ---------- 15. SEO Route Metadata Contract ----------
export const SeoRouteMetadataInputSchema = z
  .object({
    title: safeText(1, 160),
    description: safeText(1, 320),
    canonicalPath: z
      .string()
      .trim()
      .regex(/^\/[a-z0-9\-/]*$/i, "Canonical path must start with '/'"),
    keywords: z.array(safeText(1, 80)).min(1).max(30),
  })
  .strict();
export type SeoRouteMetadataInput = z.infer<typeof SeoRouteMetadataInputSchema>;

// ---------- 16. Landing Page Value, Features & Functions Postcards Contract ----------
export const HomeValuePostcardIconSchema = z.enum([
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
  "smartphone",
]);
export type HomeValuePostcardIcon = z.infer<typeof HomeValuePostcardIconSchema>;

export const HomeValuePostcardSchema = z
  .object({
    id: z.string().trim().regex(/^[a-z0-9-]+$/),
    numberLabel: z.string().trim().regex(/^\d{2}$/),
    category: safeText(1, 40),
    title: safeText(1, 100),
    teaser: safeText(1, 220),
    description: safeText(1, 600),
    bullets: z.array(safeText(1, 220)).min(2).max(5),
    valueTakeaway: safeText(1, 200),
    icon: HomeValuePostcardIconSchema,
  })
  .strict();
export type HomeValuePostcard = z.infer<typeof HomeValuePostcardSchema>;

// ---------- 17. Library Items Catalog & Purchase Contracts ----------
export const LibraryItemKindSchema = z.enum([
  "PREVIOUS_SEARCH",
  "REMIX_STUDIO",
  "REMIXED_AD_TEXT",
  "BRAND_CARD",
]);
export type LibraryItemKind = z.infer<typeof LibraryItemKindSchema>;

export const LibraryItemKeySchema = z
  .string()
  .trim()
  .regex(/^(search|remix|adtext|brand)_[A-Za-z0-9_-]{1,180}$/, "Invalid Library item key");

export const LibraryItemSummarySchema = z
  .object({
    itemKey: LibraryItemKeySchema,
    sourceId: z.string().min(1).max(180),
    kind: LibraryItemKindSchema,
    kindLabel: z.enum(["Previous Search", "Remix Studio", "Remixed Ad Text", "Brand Card"]),
    title: safeText(1, 200),
    subtitle: z.string().max(240),
    teaser: z.string().max(500),
    platform: PlatformSchema.optional(),
    country: z.string().max(8).optional(),
    tags: z.array(z.string().max(80)).max(8),
    metricsLabel: z.string().max(120),
    createdAt: isoDate,
    purchased: z.boolean(),
    /** The caller created this remix / ad text / brand card (they can view it free and choose whether it's public). */
    isOwn: z.boolean().optional(),
    /** Remixes, ad texts, and brand cards: whether the creator has made it public in the Library. */
    isPublic: z.boolean().optional(),
  })
  .strict();
export type LibraryItemSummary = z.infer<typeof LibraryItemSummarySchema>;

export const LibraryListQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    kind: z
      .enum(["ALL", "PREVIOUS_SEARCH", "REMIX_STUDIO", "REMIXED_AD_TEXT", "BRAND_CARD"])
      .default("ALL"),
    platform: z.enum(["ALL", "META", "TIKTOK", "GOOGLE"]).default("ALL"),
    limit: tokenInt.min(1).max(200).default(120),
  })
  .strict();
export type LibraryListQuery = z.infer<typeof LibraryListQuerySchema>;

export const LibraryPurchaseRequestSchema = z
  .object({
    itemKey: LibraryItemKeySchema,
  })
  .strict();
export type LibraryPurchaseRequest = z.infer<typeof LibraryPurchaseRequestSchema>;

/** The creator makes one of their remixes / remixed ad texts / brand cards public (for sale in the Library) or private. */
export const LibraryVisibilityRequestSchema = z
  .object({
    itemKey: LibraryItemKeySchema.refine((key) => !key.startsWith("search_"), {
      message: "Only remixes, remixed ad texts, and brand cards can be made public or private",
    }),
    isPublic: z.boolean(),
  })
  .strict();
export type LibraryVisibilityRequest = z.infer<typeof LibraryVisibilityRequestSchema>;

export const LibraryPurchaseDocSchema = z
  .object({
    itemKey: LibraryItemKeySchema,
    sourceId: z.string().min(1).max(180),
    kind: LibraryItemKindSchema,
    uid: z.string().min(1).max(128),
    txId: z.string().min(1).max(160),
    tokensPaid: tokenInt.min(0),
    purchasedAt: isoDate,
  })
  .strict();
export type LibraryPurchaseDoc = z.infer<typeof LibraryPurchaseDocSchema>;

export type LibraryUnlockedDetail =
  | {
      kind: "PREVIOUS_SEARCH";
      query: string;
      platform: Platform;
      country: string;
      mediaType: MediaFilter;
      ads: NormalizedAd[];
    }
  | {
      kind: "REMIX_STUDIO";
      remix: RemixDoc;
      brandName: string;
      sourceAd: NormalizedAd | null;
    }
  | {
      kind: "REMIXED_AD_TEXT";
      remixedAdText: RemixedAdTextDoc;
      sourceAd: NormalizedAd | null;
    }
  | {
      kind: "BRAND_CARD";
      brand: BrandProfile;
    };

export interface LibraryListResponse {
  items: LibraryItemSummary[];
  counts: {
    total: number;
    previousSearch: number;
    remixStudio: number;
    remixedAdText: number;
    brandCard?: number;
  };
  libraryItemFee: number;
  audCentsPerToken: number;
}

export interface LibraryPurchaseResponse {
  item: LibraryItemSummary;
  detail: LibraryUnlockedDetail;
  fileName: string;
  txtContent: string;
  balanceAfter: number;
  alreadyPurchased: boolean;
}

// ---------- 18. Radar Process Walkthrough Postcards Contract ----------
export const RadarProcessPostcardIconSchema = z.enum([
  "tag",
  "sliders",
  "search",
  "chevronsUpDown",
  "zap",
  "sparkles",
  "film",
  "image",
  "fileText",
  "refresh",
]);
export type RadarProcessPostcardIcon = z.infer<typeof RadarProcessPostcardIconSchema>;

export const RadarProcessPostcardSchema = z
  .object({
    id: z.string().trim().regex(/^[a-z0-9-]+$/),
    stepNumber: z.string().trim().regex(/^\d{2}$/),
    category: safeText(1, 40),
    title: safeText(1, 120),
    chips: z.array(safeText(1, 40)).min(1).max(6).optional(),
    shortExplanation: safeText(1, 240),
    hoverExplanation: safeText(1, 600),
    icon: RadarProcessPostcardIconSchema,
  })
  .strict();
export type RadarProcessPostcard = z.infer<typeof RadarProcessPostcardSchema>;
