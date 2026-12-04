import type { Bi } from "./locale";
import type { ProductId } from "./productState";
import type { Route } from "./router";

/**
 * Ground-truth content for the NNS 3D platform — fully bilingual.
 *
 * Every figure, list, spec and heading below is transcribed from the
 * company profile «النخلة الاهلية الامنية v1.1.pdf» (34 pages, re-extracted
 * 2026-11) — nothing invented. Arabic is the brand's first voice; English
 * strings use the profile's own English pages where they exist (solution
 * names, IVMS event names, hardware components) and faithful translations
 * elsewhere. Mono/uppercase strings are HUD instrument text and stay
 * English in both locales by design.
 */

export const BRAND = {
  nameAr: "النخلة الأمنية",
  nameEn: "ALNAKHLAH SECURITY",
  /** The verbatim site tagline (H1 on nns.com.sa). */
  taglineA: { ar: "تحكم في كل حركة", en: "Command every movement" },
  taglineB: { ar: "وتتبع بكفاءة وأمان", en: "track with efficiency & security" },
  sub: {
    ar: "حلول احترافية لإدارة الأساطيل وتتبع المركبات والكاميرات الذكية وإنترنت الأشياء — تماشيًا مع رؤية المملكة 2030.",
    en: "Professional fleet management, vehicle tracking, smart cameras and IoT solutions — aligned with Saudi Vision 2030.",
  },
  licenses: [
    {
      ar: "مرخصة من هيئة الاتصالات والفضاء والتقنية",
      en: "Licensed by the Communications, Space & Technology Commission",
    },
    {
      ar: "مرخصة من الهيئة العامة للنقل — ترخيص فئة (ب) AVL",
      en: "Licensed by the Transport General Authority — AVL class (B)",
    },
  ],
} as const satisfies {
  nameAr: string;
  nameEn: string;
  taglineA: Bi;
  taglineB: Bi;
  sub: Bi;
  licenses: readonly [Bi, Bi];
};

/** Company figures — verbatim from the profile's numbers page. */
export interface Stat {
  readonly value: number;
  readonly suffix: string;
  /** HUD instrument tag (mono, stays English). */
  readonly tag: string;
  readonly label: Bi;
}

export const STATS: readonly Stat[] = [
  { value: 5000, suffix: "", tag: "CONNECTED UNITS", label: { ar: "جهاز متصل", en: "connected devices" } },
  { value: 1_000_000, suffix: "+", tag: "MSG / DAY", label: { ar: "رسالة تُعالج يوميًا", en: "messages processed daily" } },
  { value: 100, suffix: "", tag: "CLIENTS", label: { ar: "عميل", en: "clients" } },
  { value: 20, suffix: "+", tag: "SPECIALISTS", label: { ar: "موظف محترف", en: "professional specialists" } },
];

/** Device teardown callouts — hardware families from the profile's solution
 *  component lists, each with a spec line sourced from the same pages
 *  (tracker tiers p12, FMS diagnostics p19, satellite failover p24,
 *  violations/alarms p16, panic button & immobilizer p12, harsh-conditions
 *  build p24). */
export interface PartCallout {
  readonly id: string;
  /** Mono label (instrument text, both locales). */
  readonly tag: string;
  readonly desc: Bi;
  /** Mono spec microline (instrument text, both locales). */
  readonly spec: string;
}

export const PART_CALLOUTS: readonly PartCallout[] = [
  {
    id: "gps",
    tag: "GPS MODULE",
    desc: { ar: "متتبع GPS متقدم — تحديد موقع عالي الدقة", en: "Advanced GPS tracker — high-precision positioning" },
    spec: "GPS · ADVANCED · ULTIMATE",
  },
  {
    id: "canbus",
    tag: "CANBUS / FMS",
    desc: { ar: "بوابة FMS وقراءة بيانات المحرك والوقود", en: "FMS gateway — engine, fuel & dashboard data" },
    spec: "ONBOARD DIAGNOSTICS · CO₂",
  },
  {
    id: "antenna",
    tag: "GSM + SAT LINK",
    desc: { ar: "اتصال خلوي وقمر صناعي خارج التغطية", en: "Cellular with satellite failover beyond coverage" },
    spec: "AUTO FAILOVER · GLOBAL",
  },
  {
    id: "pcb",
    tag: "SENSOR BUS",
    desc: { ar: "حرارة ورطوبة ووزن وأبواب وحزام", en: "Temperature, humidity, weight, doors & seatbelt" },
    spec: "15 VIOLATIONS · 25+ ALARMS",
  },
  {
    id: "battery",
    tag: "BACKUP CELL",
    desc: { ar: "بطارية احتياطية وزر طوارئ", en: "Backup battery with panic button" },
    spec: "SOS · IMMOBILIZER",
  },
  {
    id: "shell",
    tag: "SEALED SHELL",
    desc: { ar: "هيكل مقاوم للحرارة والغبار والاهتزاز", en: "Built for heat, dust, moisture & vibration" },
    spec: "ANTI-HARSH CONDITIONS",
  },
];

/** Operating cities (profile: «تغطية لكافة مناطق المملكة») with the same
 *  linear projection used across the project (lon/lat → 400×360 plane). */
export interface City {
  readonly id: string;
  readonly name: Bi;
  /** IATA-style mono code (instrument text). */
  readonly code: string;
  readonly x: number;
  readonly y: number;
  readonly hub?: boolean;
}

export const CITIES: readonly City[] = [
  { id: "riyadh", name: { ar: "الرياض", en: "Riyadh" }, code: "RUH", x: 227, y: 172, hub: true },
  { id: "jeddah", name: { ar: "جدة", en: "Jeddah" }, code: "JED", x: 87, y: 239 },
  { id: "dammam", name: { ar: "الدمام", en: "Dammam" }, code: "DMM", x: 290, y: 132 },
  { id: "abha", name: { ar: "أبها", en: "Abha" }, code: "AHB", x: 149, y: 311 },
  { id: "tabuk", name: { ar: "تبوك", en: "Tabuk" }, code: "TUU", x: 38, y: 90 },
];

/** Simplified Kingdom outline (same hand projection as the production radar). */
export const KSA_OUTLINE: ReadonlyArray<readonly [number, number]> = [
  [7.4, 69.8], [29.2, 72.2], [46.5, 54.5], [64.7, 43.6], [87.4, 8.7],
  [109.7, 13.1], [141.4, 30.5], [189.7, 71.9], [223.2, 74.1], [241.1, 76.3],
  [245.5, 91.6], [267.8, 106.8], [275.3, 119.9], [291.1, 130.8], [290.2, 152.6],
  [312.5, 172.2], [318.1, 179.9], [336.7, 209.3], [383.2, 215.2], [393.6, 228.9],
  [381.3, 272.5], [325.5, 294.3], [271.6, 303], [241.8, 335.7], [202.7, 331.4],
  [186.9, 328.7], [174.8, 346.6], [161.6, 344.4], [154.4, 351], [124.6, 303],
  [116.3, 283.4], [94.9, 255.1], [83.7, 240.9], [74.4, 216.9], [50.2, 179.9],
  [37.2, 154.8], [24.2, 128.6], [12.6, 109], [8.4, 95.9], [2.2, 97], [5.2, 82],
];

/** AI-IVMS detection set — Arabic from the Arabic IVMS page, English names
 *  verbatim from the profile's English "Bus Tracking and IVMS" page (p17). */
export interface AiGroup {
  readonly title: Bi;
  readonly tag: string;
  readonly items: readonly Bi[];
}

export const AI_EVENTS: { readonly dms: AiGroup; readonly adas: AiGroup } = {
  dms: {
    title: { ar: "مراقبة السائق DMS", en: "Driver Monitoring DMS" },
    tag: "IN-CABIN",
    items: [
      { ar: "إجهاد السائق", en: "Fatigue detection" },
      { ar: "التثاؤب", en: "Yawning detection" },
      { ar: "التشتت", en: "Distraction detection" },
      { ar: "استخدام الهاتف", en: "Calls detection" },
      { ar: "التدخين", en: "Smoking detection" },
      { ar: "حزام الأمان", en: "Seatbelt detection" },
      { ar: "غياب السائق", en: "No-driver detection" },
    ],
  },
  adas: {
    title: { ar: "مساعدة السائق ADAS", en: "Driver Assistance ADAS" },
    tag: "ROAD-FACING",
    items: [
      { ar: "مغادرة المسار", en: "Lane departure warning" },
      { ar: "الاصطدام الأمامي", en: "Forward collision warning" },
      { ar: "مسافة التتابع", en: "Following distance warning" },
      { ar: "الاصطدام بالمشاة", en: "Pedestrian collision warning" },
    ],
  },
};

/** Solution domains with the profile's own counts, a brand photo each, and
 *  three example solutions per domain from the profile's solution indexes
 *  (Smart Mobility p13, Industry 4.0 p8/25/26, Smart City p9–10,
 *  Construction p28). */
export interface Domain {
  readonly name: Bi;
  /** Mono tag (instrument text). */
  readonly tag: string;
  readonly count: number;
  readonly image: string;
  readonly solutions: readonly Bi[];
}

export const DOMAINS: readonly Domain[] = [
  {
    name: { ar: "النقل الذكي", en: "Smart Mobility" },
    tag: "SMART MOBILITY",
    count: 12,
    image: "/images/highway-pins.webp",
    solutions: [
      { ar: "تتبع الحافلات و IVMS", en: "Bus tracking & IVMS" },
      { ar: "مراقبة سلسلة التبريد", en: "Cold-chain monitoring" },
      { ar: "تتبع عبر الأقمار الصناعية والطاقة الشمسية", en: "Satellite & solar tracking" },
    ],
  },
  {
    name: { ar: "القطاع الصناعي 4.0", en: "Industry 4.0" },
    tag: "INDUSTRY 4.0",
    count: 4,
    image: "/images/industry-robot.webp",
    solutions: [
      { ar: "منع اصطدام الرافعات الشوكية", en: "Forklift collision prevention" },
      { ar: "إدارة المستودعات وساحات التشغيل", en: "Warehouse & yard management" },
      { ar: "مراقبة جودة الهواء والإشغال", en: "Air quality & occupancy" },
    ],
  },
  {
    name: { ar: "المدينة الذكية", en: "Smart City" },
    tag: "SMART CITY",
    count: 8,
    image: "/images/smart-city-night.webp",
    solutions: [
      { ar: "إضاءة الشارع الذكية", en: "Smart street lighting" },
      { ar: "الموقف الذكي بالذكاء الاصطناعي", en: "AI smart parking" },
      { ar: "القياس الذكي وإدارة المخلفات", en: "Smart metering & waste management" },
    ],
  },
  {
    name: { ar: "تقنيات البناء والتشييد", en: "Construction Tech" },
    tag: "CONSTRUCTION TECH",
    count: 6,
    image: "/images/construction-site.webp",
    solutions: [
      { ar: "الخوذة الذكية والعمال المتصلون", en: "Smart helmet & connected workers" },
      { ar: "سلامة الموقع بالذكاء الاصطناعي", en: "AI site-safety monitoring" },
      { ar: "نظام التحذير من الاقتراب PWAS", en: "Proximity warning alerts (PWAS)" },
    ],
  },
];

export const CONTACT = {
  phone: "920035355",
  email: "info@nns.com.sa",
  site: "alnakhlah.com.sa",
  address: {
    ar: "طريق الدائري الشرقي الفرعي، حي الريان، الرياض",
    en: "Eastern Ring Branch Rd, Ar Rayyan, Riyadh, Saudi Arabia",
  },
  labels: {
    call: { ar: "اتصل بنا", en: "Call us" },
    mail: { ar: "راسلنا", en: "Email us" },
    group: { ar: "المجموعة", en: "The group" },
  },
} as const;

/** Narrative copy per scroll section. */
export const COPY = {
  teardown: {
    kicker: "02 // HARDWARE TEARDOWN",
    h2a: { ar: "جهاز واحد.", en: "One device." },
    h2b: { ar: "منظومة كاملة.", en: "A complete system." },
    lead: {
      ar: "كل وحدة تتبع تحمل بداخلها عتاد المنصة بأكمله — موقع، محرك، حمولة، حرارة، واتصال لا ينقطع حتى خارج التغطية الخلوية.",
      en: "Every tracking unit carries the platform's full hardware — position, engine, load, temperature, and a link that holds beyond cellular coverage.",
    },
  },
  collar: {
    kicker: "03 // FIELD UNIT · ANIMAL TRACKING",
    h2a: { ar: "طوق التتبع الميداني.", en: "The field tracking collar." },
    h2b: { ar: "صُنع ليتحمّل.", en: "Built to endure." },
    lead: {
      ar: "تتبع لحظي للحيوانات والأصول في البيئات القاسية — سياج جغرافي، ومراقبة عن بُعد، واتصال بالأقمار الصناعية والطاقة الشمسية خارج التغطية.",
      en: "Real-time tracking for animals and assets in harsh environments — geo-fencing, remote monitoring, and satellite + solar connectivity beyond coverage.",
    },
  },
  city: {
    kicker: "04 // SMART CITY · IOT",
    h2a: { ar: "مدينة كاملة،", en: "An entire city," },
    h2b: { ar: "تُدار بذكاء.", en: "managed intelligently." },
    lead: {
      ar: "إنترنت الأشياء في كل زاوية — مبانٍ تُحسّن طاقتها، مواقف تُرشد سائقيها، إنارة تُدار عن بُعد، ومخلفات وعدادات تُراقب لحظيًا.",
      en: "IoT on every corner — buildings optimizing their energy, parking guiding drivers, remotely managed lighting, and waste & meters monitored in real time.",
    },
  },
  network: {
    kicker: "05 // KINGDOM NETWORK",
    h2: { ar: "تغطية لكافة مناطق المملكة", en: "Coverage across the whole Kingdom" },
    lead: {
      ar: "خمس مدن تشغيل، ومركز قيادة واحد في الرياض.",
      en: "Five operating cities, one command center in Riyadh.",
    },
  },
  ai: {
    kicker: "06 // AI VISION · IVMS",
    h2a: { ar: "رؤية ترصد الخطر", en: "Vision that catches danger" },
    h2b: { ar: "قبل وقوعه.", en: "before it strikes." },
  },
  outro: {
    kicker: "07 // SOLUTIONS",
    h2: { ar: "ثلاثون حلًا في أربعة مجالات", en: "Thirty solutions across four domains" },
  },
  /** Scroll invitation under the Home hero (the depth film's cue). */
  cue: { ar: "مرّر للاستكشاف", en: "Scroll to explore" },
  /** Keyboard skip link — the first stop in every route's tab ring. */
  skipToContent: { ar: "تخطَّ إلى المحتوى", en: "Skip to content" },
  /** Shown if the WebGL context is lost and the browser can't restore it. */
  glLost: { ar: "توقّف العرض ثلاثي الأبعاد — اضغط لإعادة التحميل", en: "3D view paused — tap to reload" },
  /** Home hero: the emblem is draggable, so it needs an accessible name.
   *  The visible hint reuses showroom.rotateHint - same gesture, same
   *  words, so the site only teaches it once. */
  heroRotateLabel: { ar: "تدوير الشعار", en: "Rotate the emblem" },
  /** Products page UI microcopy (interface text, not product claims).
   *  Gate 11 removed the explode toggle's labels and the strip's a11y
   *  name with the showroom that hosted them. */
  showroom: {
    rotateHint: { ar: "اسحب للتدوير", en: "Drag to rotate" },
    /** The stage band's persistent caption (UI microcopy, not a product
     *  claim) — the rotate hint plus the zoom affordance, as the
     *  reference gallery words it. */
    viewerCaption: { ar: "اسحب للتدوير، وقرّب للتفاصيل", en: "Drag to rotate — zoom for details" },
    quoteCta: { ar: "طلب عرض سعر", en: "Request a quote" },
  },
} as const;

/** Smart security collar — the Wild Animal Tracking field unit. Modeled on
 *  the profile's own product photo (camel collar, p21 infographic): leather
 *  strap with rivets, metal buckle, curved tracking module. Specs from
 *  p21 (geo-fencing, sensor integration) and p12 (GPS · Solar · Satellite)
 *  and p24 (anti-harsh build factors). */
export const COLLAR_CALLOUTS: readonly PartCallout[] = [
  {
    id: "strap",
    tag: "LEATHER STRAP",
    desc: { ar: "سير جلدي مقوّى يتحمل البيئات القاسية", en: "Rugged leather strap for harsh environments" },
    spec: "FIELD-READY · ANTI-HARSH",
  },
  {
    id: "module",
    tag: "TRACKING UNIT",
    desc: { ar: "وحدة تتبع GPS بخيار الأقمار الصناعية والطاقة الشمسية", en: "GPS unit with satellite & solar options" },
    spec: "GPS · SOLAR · SATELLITE",
  },
  {
    id: "buckle",
    tag: "SECURE BUCKLE",
    desc: { ar: "إبزيم معدني محكم للتثبيت الآمن", en: "Secure metal buckle for safe fastening" },
    spec: "GEO-FENCE ALERTS",
  },
  {
    id: "plate",
    tag: "ARMOR PLATE",
    desc: { ar: "صفيحة معدنية مثبتة بمسامير للتقوية", en: "Riveted metal reinforcement plate" },
    spec: "VIBRATION · DUST · MOISTURE",
  },
];

/** Collar sensor-integration chips — verbatim set from the profile's Wild
 *  Animal Tracking page. */
export const COLLAR_SENSORS: readonly Bi[] = [
  { ar: "مستشعر التسارع", en: "Accelerometer" },
  { ar: "درجة الحرارة", en: "Temperature" },
  { ar: "معدل نبض القلب", en: "Heart rate" },
  { ar: "سياج جغرافي", en: "Geo-fencing" },
];

/** Smart City pillars — from the profile's Smart City pages (p9–10, p26):
 *  smart building energy/lighting, AI parking with guidance + mobile app,
 *  remotely scheduled street lighting, waste fill-level + route
 *  optimization, metering and inspection-chamber monitoring. */
export const CITY_CALLOUTS: readonly PartCallout[] = [
  {
    id: "building",
    tag: "SMART BUILDING",
    desc: { ar: "إنترنت الأشياء لرفع كفاءة المبنى وترشيد الطاقة", en: "IoT raising building efficiency & saving energy" },
    spec: "ENERGY · SMART LIGHTING",
  },
  {
    id: "parking",
    tag: "SMART PARKING",
    desc: { ar: "رؤية لحظية للمواقف الشاغرة وتقليل الازدحام", en: "Real-time occupancy view, less congestion" },
    spec: "AI GUIDANCE · MOBILE APP",
  },
  {
    id: "lighting",
    tag: "STREET LIGHTING",
    desc: { ar: "تحكم عن بُعد بالإنارة وجدولة التشغيل", en: "Remote lighting control & scheduling" },
    spec: "REMOTE · SUSTAINABLE",
  },
  {
    id: "waste",
    tag: "WASTE + METERING",
    desc: { ar: "مراقبة الحاويات والعدادات وغرف التفتيش لحظيًا", en: "Bins, meters & inspection chambers monitored live" },
    spec: "FILL LEVEL · ROUTE OPT",
  },
];

/** The remaining Smart City services, as section chips (p9–10). */
export const CITY_FEATURES: readonly Bi[] = [
  { ar: "جودة الهواء الداخلي", en: "Indoor air quality" },
  { ar: "محطة الطقس والبيئة", en: "Weather & environment" },
  { ar: "غرف التفتيش", en: "Inspection chambers" },
  { ar: "القياس الذكي", en: "Smart metering" },
];

/* ════════════════════════════════════════════════════════════════════════
   Multi-page app content — navigation, the three sub-pages, and the forms.
   Same ground rules as everything above: bilingual throughout, specs and
   figures only from the company profile; the offers below package REAL
   solutions from the profile's indexes and deliberately carry no invented
   prices (quotes go through the request form).
   ════════════════════════════════════════════════════════════════════════ */

export interface NavItem {
  readonly route: Route;
  readonly label: Bi;
  /** Mono index chip (instrument text). */
  readonly tag: string;
}

export const NAV: readonly NavItem[] = [
  { route: "home", label: { ar: "الرئيسية", en: "Home" }, tag: "01" },
  { route: "products", label: { ar: "المنتجات", en: "Products" }, tag: "02" },
  { route: "support", label: { ar: "الدعم الفني", en: "Support" }, tag: "03" },
  { route: "requests", label: { ar: "الطلبات والعروض", en: "Requests & About" }, tag: "04" },
];

/** A route's human name, straight from its nav item: the nav link, the
 *  Requests page's page-level heading and anything else that needs to name
 *  a route all read this ONE string, so they can never drift apart. */
export function routeLabel(route: Route): Bi {
  return NAV.find((item) => item.route === route)?.label ?? { ar: "", en: "" };
}

export const PAGE_TITLES: Record<Route, Bi> = {
  home: { ar: "النخلة الأمنية — الرئيسية", en: "ALNAKHLAH SECURITY — Home" },
  products: { ar: "النخلة الأمنية — المنتجات", en: "ALNAKHLAH SECURITY — Products" },
  support: { ar: "النخلة الأمنية — الدعم الفني", en: "ALNAKHLAH SECURITY — Support" },
  requests: {
    ar: "النخلة الأمنية — الطلبات والعروض ومن نحن",
    en: "ALNAKHLAH SECURITY — Requests, Offers & About",
  },
};

/** The Home map block narrates the Kingdom network (same profile page the
 *  old network act used). */
export const HOME_MAP = {
  kicker: "02 // KINGDOM NETWORK",
  h2: { ar: "تغطية لكافة مناطق المملكة", en: "Coverage across the whole Kingdom" },
  lead: {
    ar: "خمس مدن تشغيل، ومركز قيادة واحد في الرياض — بنية تتبع واحدة من الخليج إلى البحر الأحمر.",
    en: "Five operating cities and one command center in Riyadh — a single tracking fabric from the Gulf to the Red Sea.",
  },
} as const;

/* ── Home hero showcase (Gate 9) ──────────────────────────────────────
   The scroll sequence's chips and feature card. Every fact below is
   transcribed from the company profile PDF («النخلة الاهلية الامنية
   v1.1», pages cited per line) or reuses a string already sourced from
   it — nothing invented. The mono tag/spec lines are HUD instrument
   text and stay English in both locales, like every other instrument
   string in this file. */

export interface HeroChip {
  readonly id: string;
  /** Mono instrument tag. */
  readonly tag: string;
  readonly desc: Bi;
  /** Mono spec microline. */
  readonly spec: string;
}

export const HERO_CHIPS: readonly HeroChip[] = [
  {
    id: "chip-cst",
    tag: "CST LICENSE",
    desc: BRAND.licenses[0], // profile p2: مرخصة من هيئة الاتصالات والفضاء والتقنية
    spec: "AVL · TYPE (B)", // profile p2: الخدمات الفئوية من النوع (ب) … AVL
  },
  {
    id: "chip-tga",
    tag: "TGA LICENSE",
    desc: BRAND.licenses[1], // profile p2–p3: مرخصة من الهيئة العامة للنقل
    spec: "BUS · EDU · SPECIAL · RENTAL", // profile p2: الباصات بكافة أنواعها التعليمي والمتخصص والتأجيري
  },
  {
    id: "chip-coverage",
    tag: "KSA COVERAGE",
    desc: HOME_MAP.h2, // profile p2: تغطية لكافة مناطق المملكة
    spec: "RUH · JED · DMM · AHB · TUU", // profile p2 city list (codes = CITIES)
  },
];

/** The feature card the sequence settles on. Non-interactive — the CTAs
 *  stay in the curtain. */
export const HERO_SHOWCASE = {
  /** Mono eyebrow — the brand's English lockup (BRAND.nameEn). */
  eyebrow: BRAND.nameEn,
  /** Profile p2 ¶1: «مزود للحلول الأمنية الخاصة بالمركبات وإدارة الأساطيل». */
  title: {
    ar: "حلول أمنية للمركبات وإدارة الأساطيل",
    en: "Vehicle security & fleet-management solutions",
  },
  bullets: [
    // profile p2: «تأسست … في عام 2024 … الرياض» + «فريق عمل متخصص وخبرات وطنية محترفة»
    {
      ar: "تأسست عام 2024 في الرياض — فريق وخبرات وطنية محترفة",
      en: "Founded 2024 in Riyadh — a professional national team",
    },
    // profile p2: «5 ألف جهاز متصل» + «معالجة أكثر من 1 مليون رسالة باليوم» (= STATS)
    {
      ar: "+5000 جهاز متصل وأكثر من مليون رسالة تُعالج يوميًا",
      en: "5,000+ connected devices, 1M+ messages processed daily",
    },
    // profile p2: «وتماشيًا مع رؤية المملكة 2030» (= BRAND.sub tail)
    {
      ar: "تماشيًا مع رؤية المملكة 2030",
      en: "Aligned with Saudi Vision 2030",
    },
  ],
} as const satisfies { eyebrow: string; title: Bi; bullets: readonly Bi[] };

/* ── Home Act 3: the connected-bus tour (Gate 12) ─────────────────────
   One bus, eight stops, each naming devices that the company profile
   («النخلة الاهلية الامنية v1.1») lists — page cited per line. The bus is a
   SHOWCASE: the profile's own Bus Tracking & IVMS bundle (p12) is the
   advanced tracker + IVMS cameras + the driver/parents/teacher app; the
   other stops borrow devices from sibling solutions on the same page, and
   the lead says so ("from our own solution catalogue").

   SAMPLE CONTRACT: every `samples[].value` is ILLUSTRATIVE. The UI must
   render them under `sampleTag` + `sampleNote`, never with a "live" dot,
   a timestamp, an "x s ago" or any precise coordinate. Values are kept
   round and generic on purpose so they cannot pass for real telemetry.

   Mono `tag` strings are HUD instrument text (English in both locales),
   like every other instrument string in this file. */

export interface FleetSample {
  readonly label: Bi;
  /** ILLUSTRATIVE — see the sample contract above. */
  readonly value: Bi;
}

export interface FleetCallout {
  /** Anchor id on the procedural bus (fleetGeometry.ts). */
  readonly part: string;
  /** Mono instrument tag drawn on the in-canvas label. */
  readonly tag: string;
}

export interface FleetStop {
  readonly id: string;
  /** Mono instrument tag (card eyebrow). */
  readonly tag: string;
  /** Short label for the stop rail. */
  readonly rail: Bi;
  readonly title: Bi;
  readonly body: Bi;
  /** Exactly three illustrative rows. */
  readonly samples: readonly [FleetSample, FleetSample, FleetSample];
  /** 1–2 in-canvas labels on the parts this stop narrates. */
  readonly callouts: readonly FleetCallout[];
}

export const FLEET_TOUR = {
  kicker: "03 // FLEET TOUR",
  h2: { ar: "جولة داخل حافلة متصلة", en: "A tour of a connected bus" },
  // profile p12: the bus bundle + the component lists the other stops draw on
  lead: {
    ar: "ثماني محطات، من هوائي السطح إلى تطبيق أولياء الأمور. كل جهاز في هذه الجولة من كتالوج حلولنا نفسه.",
    en: "Eight stops, from the roof antenna to the parents' app. Every device on this tour comes from our own solution catalogue.",
  },
  /** Mono badge over every sample block. */
  sampleTag: "SAMPLE DATA",
  sampleNote: {
    ar: "قيم توضيحية للعرض فقط، وليست بيانات حية من مركبة حقيقية.",
    en: "Illustrative values for display only, not live data from a real vehicle.",
  },
  /** Card links — real destinations only (no per-solution pages exist). */
  links: {
    details: { label: { ar: "استعرض الأجهزة", en: "See the devices" }, route: "products" },
    ask: { label: { ar: "اسأل عن هذا الحل", en: "Ask about this" }, route: "requests" },
  },
  stops: [
    {
      // p12: Advanced / Ultimate GPS Tracker · p24: automatic cellular↔satellite
      // failover, built for extreme temperatures, vibration, moisture, dust
      id: "gps",
      tag: "GPS · SAT FAILOVER",
      rail: { ar: "الموقع والأقمار", en: "GPS & satellite" },
      title: { ar: "تتبع لا ينقطع خارج التغطية", en: "Tracking that holds beyond coverage" },
      body: {
        ar: "جهاز تتبع GPS متقدم يحدد موقع الحافلة، ويتحول تلقائيًا بين الشبكة الخلوية والأقمار الصناعية بحسب التوفر، وهو مبني لتحمّل الحرارة والغبار والاهتزاز.",
        en: "An advanced GPS tracker positions the bus and switches automatically between cellular and satellite networks as availability changes. It is built for heat, dust and vibration.",
      },
      samples: [
        { label: { ar: "الشبكة", en: "Network" }, value: { ar: "خلوية", en: "Cellular" } },
        { label: { ar: "السرعة", en: "Speed" }, value: { ar: "60 كم/س", en: "60 km/h" } },
        { label: { ar: "المنطقة", en: "Area" }, value: { ar: "الرياض", en: "Riyadh" } },
      ],
      callouts: [
        { part: "roof-antenna", tag: "GPS · SAT LINK" },
        { part: "dash-unit", tag: "GPS TRACKER" },
      ],
    },
    {
      // p19: FMS gateway with advanced on-board diagnostics, or GPS device +
      // external CANbus reader; platform analyses fuel consumption and CO2
      id: "canbus",
      tag: "CANBUS · FMS",
      rail: { ar: "بيانات المحرك", en: "Engine data" },
      title: { ar: "بيانات المحرك من لوحة القيادة", en: "Engine data, straight from the dashboard" },
      body: {
        ar: "بوابة FMS بنظام تشخيص متقدم، أو قارئ CAN bus خارجي مع جهاز التتبع، تقرأ بيانات المركبة لتحلل المنصة استهلاك الوقود وتقدّر انبعاثات CO₂.",
        en: "An FMS gateway with on-board diagnostics, or an external CAN bus reader paired with the tracker, reads the vehicle's data so the platform can analyse fuel use and estimate CO₂ emissions.",
      },
      samples: [
        { label: { ar: "المحرك", en: "Ignition" }, value: { ar: "يعمل", en: "On" } },
        { label: { ar: "استهلاك الوقود", en: "Fuel use" }, value: { ar: "28 لتر/100 كم", en: "28 L/100 km" } },
        { label: { ar: "تقدير CO₂ اليوم", en: "CO₂ estimate today" }, value: { ar: "70 كغ", en: "70 kg" } },
      ],
      callouts: [{ part: "can-port", tag: "CANBUS / FMS" }],
    },
    {
      // p17: DMS — fatigue, yawning, distraction, calls, smoking, seatbelt,
      // no-driver detection (= AI_EVENTS.dms)
      id: "dms",
      tag: "DMS CAMERA",
      rail: { ar: "مراقبة السائق", en: "Driver camera" },
      title: { ar: "عين على السائق داخل المقصورة", en: "An eye on the driver, inside the cab" },
      body: {
        ar: "كاميرا DMS بالذكاء الاصطناعي ترصد الإجهاد والتثاؤب والتشتت واستخدام الهاتف والتدخين وعدم ربط الحزام وغياب السائق.",
        en: "An AI DMS camera detects fatigue, yawning, distraction, phone calls, smoking, an unfastened seatbelt and a missing driver.",
      },
      samples: [
        { label: { ar: "الإجهاد", en: "Fatigue" }, value: { ar: "لا تنبيه", en: "No alert" } },
        { label: { ar: "استخدام الهاتف", en: "Phone use" }, value: { ar: "لا تنبيه", en: "No alert" } },
        { label: { ar: "حزام السائق", en: "Driver seatbelt" }, value: { ar: "مربوط", en: "Fastened" } },
      ],
      callouts: [{ part: "cabin-camera", tag: "DMS · IN-CABIN" }],
    },
    {
      // p17: ADAS — lane departure, forward collision, following distance,
      // pedestrian collision warnings (= AI_EVENTS.adas)
      id: "adas",
      tag: "ADAS CAMERA",
      rail: { ar: "كاميرا الطريق", en: "Road camera" },
      title: { ar: "تحذير مبكر على الطريق", en: "Early warnings on the road" },
      body: {
        ar: "كاميرا ADAS أمامية تنبّه عند مغادرة المسار، وخطر الاصطدام الأمامي، وقِصر مسافة التتابع، وخطر الاصطدام بالمشاة.",
        en: "A forward ADAS camera warns of lane departure, forward collision, short following distance and pedestrian collision risk.",
      },
      samples: [
        { label: { ar: "المسار", en: "Lane" }, value: { ar: "ضمن المسار", en: "In lane" } },
        { label: { ar: "مسافة التتابع", en: "Following distance" }, value: { ar: "آمنة", en: "Safe" } },
        { label: { ar: "الاصطدام الأمامي", en: "Forward collision" }, value: { ar: "لا تنبيه", en: "No alert" } },
      ],
      callouts: [{ part: "road-camera", tag: "ADAS · ROAD-FACING" }],
    },
    {
      // p12: RFID Reader + RFID Tag · p16: Driver Identification
      id: "driver-id",
      tag: "RFID · DRIVER ID",
      rail: { ar: "هوية السائق", en: "Driver ID" },
      title: { ar: "كل رحلة باسم سائقها", en: "Every trip, tied to its driver" },
      body: {
        ar: "قارئ وبطاقة RFID يتعرفان على السائق عند بدء الرحلة، فتُسجَّل كل رحلة باسم السائق الصحيح.",
        en: "An RFID reader and tag identify the driver at the start of a trip, so every trip is recorded against the right driver.",
      },
      samples: [
        { label: { ar: "السائق", en: "Driver" }, value: { ar: "سائق 07", en: "Driver 07" } },
        { label: { ar: "البطاقة", en: "Card" }, value: { ar: "تم التعرف", en: "Recognised" } },
        { label: { ar: "بداية الوردية", en: "Shift start" }, value: { ar: "06:30", en: "06:30" } },
      ],
      callouts: [{ part: "rfid-reader", tag: "RFID READER" }],
    },
    {
      // p12: Door open/close · Seat belt / door sensor · p16: seat belt usage
      id: "doors",
      tag: "DOOR · SEATBELT",
      rail: { ar: "الأبواب والأحزمة", en: "Doors & belts" },
      title: { ar: "الأبواب والأحزمة تحت المراقبة", en: "Doors and seatbelts, accounted for" },
      body: {
        ar: "حساسات فتح وإغلاق الأبواب وحساسات حزام الأمان ترسل حالتها إلى المنصة طوال الرحلة.",
        en: "Door open/close sensors and seatbelt sensors report their state to the platform throughout the trip.",
      },
      samples: [
        { label: { ar: "الباب الأمامي", en: "Front door" }, value: { ar: "مغلق", en: "Closed" } },
        { label: { ar: "الباب الخلفي", en: "Rear door" }, value: { ar: "مغلق", en: "Closed" } },
        { label: { ar: "الأحزمة", en: "Seatbelts" }, value: { ar: "مربوطة", en: "Fastened" } },
      ],
      callouts: [
        { part: "door-front", tag: "DOOR SENSOR" },
        { part: "seat-row", tag: "SEATBELT SENSOR" },
      ],
    },
    {
      // p12: Panic Button · Immobilizer
      id: "safety",
      tag: "SOS · IMMOBILIZER",
      rail: { ar: "الطوارئ والإيقاف", en: "Panic & immobilizer" },
      title: { ar: "زر طوارئ ومانع تشغيل", en: "A panic button and an immobilizer" },
      body: {
        ar: "زر طوارئ في متناول السائق يرسل تنبيهًا إلى المنصة، ومانع تشغيل يحمي المركبة.",
        en: "A panic button within the driver's reach sends an alert to the platform, and an immobilizer protects the vehicle.",
      },
      samples: [
        { label: { ar: "زر الطوارئ", en: "Panic button" }, value: { ar: "جاهز", en: "Ready" } },
        { label: { ar: "مانع التشغيل", en: "Immobilizer" }, value: { ar: "غير مفعّل", en: "Not engaged" } },
        { label: { ar: "تنبيهات اليوم", en: "Alerts today" }, value: { ar: "0", en: "0" } },
      ],
      callouts: [
        { part: "panic-button", tag: "PANIC BUTTON" },
        { part: "immobilizer", tag: "IMMOBILIZER" },
      ],
    },
    {
      // p12: Bus Tracking & IVMS = Advanced GPS Tracker + IVMS Cameras
      // (ADAS-DMS) + Driver/Parents/Teacher App · p16: 15 violations,
      // 25+ alarm conditions. (Kingdom coverage is a p2 COMPANY claim and
      // is deliberately NOT attached to the alarm capability.)
      id: "app",
      tag: "APP · PLATFORM",
      rail: { ar: "التطبيق والخريطة", en: "App & map" },
      title: { ar: "تطبيقات للسائق وأولياء الأمور والمعلم", en: "Apps for the driver, parents and teacher" },
      body: {
        ar: "حل تتبع الحافلات و IVMS يجمع جهاز التتبع المتقدم وكاميرات IVMS وتطبيقات السائق وأولياء الأمور والمعلم، فيما ترصد المنصة 15 نوعًا من المخالفات وأكثر من 25 حالة تنبيه.",
        en: "Our bus tracking & IVMS solution brings together the advanced tracker, IVMS cameras and apps for the driver, parents and teacher, while the platform covers 15 violation types and 25+ alarm conditions.",
      },
      samples: [
        { label: { ar: "الرحلة", en: "Trip" }, value: { ar: "في الطريق", en: "On route" } },
        { label: { ar: "تنبيهات اليوم", en: "Alerts today" }, value: { ar: "0", en: "0" } },
        { label: { ar: "المنطقة", en: "Region" }, value: { ar: "الرياض", en: "Riyadh" } },
      ],
      callouts: [{ part: "whole-bus", tag: "15 VIOLATIONS · 25+ ALARMS" }],
    },
  ],
} as const satisfies {
  kicker: string;
  h2: Bi;
  lead: Bi;
  sampleTag: string;
  sampleNote: Bi;
  links: { details: { label: Bi; route: Route }; ask: { label: Bi; route: Route } };
  stops: readonly FleetStop[];
};

/* ── Products page ──────────────────────────────────────────────────── */

/** FMC130 — the compact vehicle terminal. Its GLB ships four REAL part
 *  nodes (front/back housings, side port, base rail), so the products
 *  page runs a true scroll-driven exploded view on it. Part descriptions
 *  state what the 3D parts physically are; every spec microline is a
 *  [TODO] placeholder until the content owner supplies profile-sourced
 *  figures. */
export const FMC130_CALLOUTS: readonly PartCallout[] = [
  {
    id: "f130-front",
    tag: "FRONT HOUSING",
    desc: { ar: "الغطاء الأمامي — يحمل لوحة بيانات الجهاز", en: "Front housing — carries the device label plate" },
    spec: "[TODO] SPEC",
  },
  {
    id: "f130-back",
    tag: "BACK HOUSING",
    desc: { ar: "الغطاء الخلفي محكم الإغلاق", en: "Sealed back housing" },
    spec: "[TODO] SPEC",
  },
  {
    id: "f130-port",
    tag: "SIDE PORT",
    desc: { ar: "منفذ جانبي للتوصيل والصيانة", en: "Side connector & service port" },
    spec: "[TODO] SPEC",
  },
  {
    id: "f130-rail",
    tag: "BASE RAIL",
    desc: { ar: "قاعدة التثبيت السفلية", en: "Bottom mounting rail" },
    spec: "[TODO] SPEC",
  },
];

/** FMC920 — THE FMC920 since Gate 10: the dual-state asset baked from
 *  3d_model/FMC920_new (the original single-state product was deleted). A
 *  closed `assembled` mesh plus a REAL three-layer teardown (front housing
 *  with the device label plate, the main circuit board, the sealed back
 *  housing carrying the power harness — all three visible in the source
 *  renders, no invented component names). Only three layers exist, so the
 *  labels narrate layers, not components; every spec is [TODO] until the
 *  content owner supplies real figures. */
export const FMC920_CALLOUTS: readonly PartCallout[] = [
  {
    id: "f920-front",
    tag: "FRONT HOUSING",
    desc: { ar: "الغطاء الأمامي — يحمل لوحة بيانات الجهاز", en: "Front housing — carries the device label plate" },
    spec: "[TODO] SPEC",
  },
  {
    id: "f920-board",
    tag: "CIRCUIT BOARD",
    desc: { ar: "اللوحة الإلكترونية الرئيسية", en: "The main circuit board" },
    spec: "[TODO] SPEC",
  },
  {
    id: "f920-back",
    tag: "BACK HOUSING",
    desc: { ar: "الغطاء الخلفي مع ضفيرة التوصيل", en: "Back housing with the power harness" },
    spec: "[TODO] SPEC",
  },
];

/** Galileosky — the GLB ships SIX mesh nodes, but they are three distinct
 *  things: one main housing, four identical fittings on one end face, and
 *  a single fitting on the opposite end. All six separate in the exploded
 *  view; only the three real types carry a callout (the three duplicate
 *  fittings travel without a chip, exactly as FMC920's fourth node does).
 *  Part names describe what is observably in the model — every spec is a
 *  [TODO] until the content owner supplies profile-sourced figures. */
export const GALILEOSKY_CALLOUTS: readonly PartCallout[] = [
  {
    id: "gsky-housing",
    tag: "[TODO] HOUSING",
    desc: { ar: "[TODO] الهيكل الرئيسي للجهاز", en: "[TODO] Main device housing" },
    spec: "[TODO] SPEC",
  },
  {
    id: "gsky-fitting",
    tag: "[TODO] END FITTINGS",
    desc: { ar: "[TODO] أربع وصلات في أركان الطرف الخلفي", en: "[TODO] Four fittings at the rear end corners" },
    spec: "[TODO] SPEC",
  },
  {
    id: "gsky-connector",
    tag: "[TODO] FRONT CONNECTOR",
    desc: { ar: "[TODO] وصلة الطرف الأمامي", en: "[TODO] Front end connector" },
    spec: "[TODO] SPEC",
  },
];

/** Galileosky 10 — Gate 10's NEW dual-state asset (3d_model/
 *  galileosky10_new): a closed `assembled` mesh plus a REAL four-part
 *  teardown authored as an opened vertical stack. The four nodes are
 *  physically: the base tray (root.0), the mid deck (root.1) and two top
 *  layers (root.2 / root.3). Descriptions name only what the baked
 *  renders show (confirmed against the exploded showroom render and the
 *  posters); every spec is [TODO] until the content owner supplies
 *  figures. */
export const GALILEOSKY10_CALLOUTS: readonly PartCallout[] = [
  {
    id: "gsky10-base",
    tag: "BASE TRAY",
    desc: { ar: "القاعدة السفلية للوحدة", en: "The unit's base tray" },
    spec: "[TODO] SPEC",
  },
  {
    id: "gsky10-mid",
    tag: "MID DECK",
    desc: { ar: "الطبقة الوسطى — اللوحة الإلكترونية", en: "The mid deck — the circuit board" },
    spec: "[TODO] SPEC",
  },
  {
    id: "gsky10-top",
    tag: "TOP COVER",
    desc: { ar: "الغطاء العلوي بشريط الحالة المضيء", en: "The top cover with the glowing status strip" },
    spec: "[TODO] SPEC",
  },
];

export interface Product {
  readonly id: ProductId;
  readonly name: Bi;
  /** Mono spec strip under the name. */
  readonly tag: string;
  /** Mono kicker WITHOUT its number — the leading "NN // " is composed from
   *  the product's position in VISIBLE_PRODUCTS at render time, so the
   *  kickers, the rail and the "NN / NN" counter can never disagree and
   *  hiding or adding a product renumbers the lineup by itself. */
  readonly kickerLabel: string;
  readonly blurb: Bi;
  /** Spec table rows (the same hardware families the 3D callouts cite). */
  readonly callouts: readonly PartCallout[];
  /** Optional capability chips. */
  readonly chips?: readonly Bi[];
  /**
   * THE SWITCH. Set to true to take a product off the site completely:
   * it leaves the browse sequence, the rail, the counter, the support
   * ticket picker and the set of valid `#/products/<id>` routes, and its
   * 3D scene is never mounted. Nothing is deleted — flip the flag back
   * and the product returns, renumbered automatically.
   */
  readonly hidden?: boolean;
}

export const PRODUCTS: readonly Product[] = [
  {
    id: "tracker",
    name: { ar: "جهاز التتبع المتقدم", en: "Advanced Tracking Unit" },
    tag: "AVL · FMS · SATELLITE",
    kickerLabel: "TRACKING HARDWARE",
    blurb: COPY.teardown.lead,
    callouts: PART_CALLOUTS,
  },
  {
    // ── HIDDEN (reversible) ──────────────────────────────────────────
    // Delete the `hidden` line below to bring the field collar back. Its
    // content, callouts, sensor chips, theme tokens and the procedural
    // Collar3D scene are all still here and still referenced — nothing
    // was removed, and the lineup renumbers itself on the way back in.
    hidden: true,
    id: "collar",
    name: { ar: "طوق التتبع الميداني", en: "Field Tracking Collar" },
    tag: "GPS · SOLAR · SATELLITE",
    kickerLabel: "FIELD UNIT",
    blurb: COPY.collar.lead,
    callouts: COLLAR_CALLOUTS,
    chips: COLLAR_SENSORS,
  },
  {
    id: "city",
    name: { ar: "منظومة المدينة الذكية", en: "Smart City Platform" },
    tag: "IOT · CITY OPERATIONS",
    kickerLabel: "SMART CITY",
    blurb: COPY.city.lead,
    callouts: CITY_CALLOUTS,
    chips: CITY_FEATURES,
  },
  {
    id: "fmc130",
    name: { ar: "جهاز FMC130", en: "FMC130 Terminal" },
    tag: "[TODO] TAG LINE",
    kickerLabel: "VEHICLE TERMINAL",
    blurb: {
      ar: "[TODO] وصف تعريفي قصير لجهاز FMC130 — مرّر للأسفل لتدوير الجهاز واستعراضه من كل جانب.",
      en: "[TODO] Short introduction for the FMC130 terminal — scroll to turn the unit and view every side.",
    },
    callouts: FMC130_CALLOUTS,
  },
  {
    // THE FMC920 since Gate 10 — the redesigned dual-state model promoted
    // over the deleted original. Its GLB carries BOTH states: the closed
    // unit plus the three-layer teardown, cross-faded by the explode
    // toggle (FmcDevice's dual-state mode). Presented with Galileosky 10
    // in the paired V2 teardown on its detail page.
    id: "fmc920",
    name: { ar: "جهاز FMC920", en: "FMC920 Tracker" },
    tag: "[TODO] TAG LINE",
    kickerLabel: "COMPACT TRACKER",
    blurb: {
      ar: "[TODO] وصف تعريفي قصير لجهاز FMC920 — مرّر للأسفل لتفكيك الجهاز قطعةً قطعة.",
      en: "[TODO] Short introduction for the FMC920 tracker — scroll to take the unit apart piece by piece.",
    },
    callouts: FMC920_CALLOUTS,
  },
  {
    id: "galileosky",
    name: { ar: "جهاز Galileosky", en: "Galileosky Terminal" },
    tag: "[TODO] TAG LINE",
    kickerLabel: "[TODO] GALILEOSKY",
    blurb: {
      ar: "[TODO] وصف تعريفي قصير لجهاز Galileosky — مرّر للأسفل لتدوير الجهاز واستعراضه من كل جانب.",
      en: "[TODO] Short introduction for the Galileosky terminal — scroll to turn the unit and view every side.",
    },
    callouts: GALILEOSKY_CALLOUTS,
  },
  {
    id: "galileosky10",
    name: { ar: "جهاز Galileosky 10", en: "Galileosky 10" },
    tag: "[TODO] TAG LINE",
    kickerLabel: "[TODO] GALILEOSKY 10",
    blurb: {
      ar: "[TODO] وصف تعريفي قصير لجهاز Galileosky 10 — مرّر للأسفل لتفكيك الجهاز قطعةً قطعة.",
      en: "[TODO] Short introduction for the Galileosky 10 — scroll to take the unit apart piece by piece.",
    },
    callouts: GALILEOSKY10_CALLOUTS,
  },
];

/** The lineup the site actually shows. EVERY list derives from this one:
 *  the browse sequence, the rail, the "NN / NN" counter, the support
 *  ticket picker, the valid `#/products/<id>` routes and which 3D scene
 *  may mount. Hidden products keep their data and their scene — they are
 *  simply not in here. */
export const VISIBLE_PRODUCTS: readonly Product[] = PRODUCTS.filter((p) => p.hidden !== true);

/** A hidden product's id is not a route: `#/products/collar` takes exactly
 *  the same path as `#/products/not-a-thing` and lands on the sequence. */
export function isVisibleProductId(value: string): value is ProductId {
  return VISIBLE_PRODUCTS.some((p) => p.id === value);
}

/* ── The V2 teardown pair (Gate 10) ──────────────────────────────────────
   DOM-side data for the paired presentation — lives HERE (three-free) so
   ProductsPage never imports from the 3D graph. The sanitized part keys
   must match FmcDevice's CONFIGS (partKey convention: lowercase
   alphanumerics of the node name). */

export type PairId = "fmc920" | "galileosky10";

export function isPairId(id: ProductId): id is PairId {
  return id === "fmc920" || id === "galileosky10";
}

/** Who stands beside whom on the pair pages. */
export const PAIR_SIBLING: Record<PairId, PairId> = {
  fmc920: "galileosky10",
  galileosky10: "fmc920",
};

/** Narration order of the V2 steps: opening sequence per device (front →
 *  board → back for the FMC920; top → mid → base for the Galileosky 10). */
const PAIR_NARRATION: Record<PairId, ReadonlyArray<{ key: string; calloutId: string }>> = {
  fmc920: [
    { key: "root1", calloutId: "f920-front" },
    { key: "root0", calloutId: "f920-board" },
    { key: "root2", calloutId: "f920-back" },
  ],
  galileosky10: [
    { key: "root2", calloutId: "gsky10-top" },
    { key: "root1", calloutId: "gsky10-mid" },
    { key: "root0", calloutId: "gsky10-base" },
  ],
};

export interface PairStep {
  /** Sanitized node key — what `pairShow.focus` carries to the canvas. */
  readonly key: string;
  readonly callout: PartCallout;
}

/** The ordered narrated steps for one pair product (intro step excluded —
 *  the page prepends it). */
export function pairSteps(id: PairId): readonly PairStep[] {
  const product = PRODUCTS.find((p) => p.id === id);
  if (product === undefined) return [];
  const out: PairStep[] = [];
  for (const n of PAIR_NARRATION[id]) {
    const callout = product.callouts.find((c) => c.id === n.calloutId);
    if (callout !== undefined) out.push({ key: n.key, callout });
  }
  return out;
}

/* ── The long products page's shape (Gate 11) ────────────────────────────
   Which product each section stages, in scroll order. Lives here (and so
   stays three-free) because both the DOM page and the canvas need it. The
   V1 process section's mapping is the owner's: the tracker leads stops
   01–02 and the Smart City system takes over for 03–04. */

/** The five sections, in document order. Headings are EXISTING strings —
 *  see each entry's `heading` note; Gate 11 authored no new copy. */
export const PAGE_SECTIONS = [
  { id: "intro", products: [] as readonly ProductId[] },
  { id: "process", products: ["tracker", "tracker", "city", "city"] as readonly ProductId[] },
  { id: "devices", products: ["fmc130", "galileosky"] as readonly ProductId[] },
  { id: "inside", products: ["fmc920", "galileosky10"] as readonly ProductId[] },
  { id: "cta", products: [] as readonly ProductId[] },
] as const;

/** §4's narration, in order: each band is one device's one layer. The
 *  `key`s are FmcDevice's sanitized node keys; `owner` tells a mount
 *  whether the step is about IT (only the owner ghosts). */
export function insideBands(): ReadonlyArray<{
  readonly owner: PairId;
  readonly key: string;
  readonly callout: PartCallout;
}> {
  const out: Array<{ owner: PairId; key: string; callout: PartCallout }> = [];
  for (const owner of ["fmc920", "galileosky10"] as const) {
    for (const step of pairSteps(owner)) out.push({ owner, key: step.key, callout: step.callout });
  }
  return out;
}

/** Retired product ids → their successors. Gate 10 deleted the original
 *  FMC920 and promoted the redesigned model to its id; links minted while
 *  both existed ("fmc920-new" — the ONE allowed occurrence of that string
 *  in the codebase) must keep landing somewhere sensible. Applied by every
 *  reader of a product id from a URL (router detail segment, showroom
 *  `?p=`, the requests form's `?product=`). */
const PRODUCT_ALIASES: Readonly<Record<string, ProductId>> = {
  "fmc920-new": "fmc920",
};

/** Resolve a URL-supplied product id: alias first, then visibility.
 *  Returns null for anything that is not a visible product. */
export function resolveProductId(value: string | null): ProductId | null {
  if (value === null) return null;
  const mapped = PRODUCT_ALIASES[value] ?? value;
  return isVisibleProductId(mapped) ? mapped : null;
}

/** The showroom's three short feature lines: capability chips when the
 *  product has them, else its first three spec-row descriptions. Existing
 *  copy only — [TODO] rows surface as [TODO] until real text lands. */
export function productFeatures(p: Product): readonly Bi[] {
  const source = p.chips ?? p.callouts.map((c) => c.desc);
  return source.slice(0, 3);
}

/** "03 // VEHICLE TERMINAL" — the number comes from the VISIBLE position,
 *  never from the data, so it cannot drift out of step with the rail. */
export function productKicker(product: Product): string {
  const index = VISIBLE_PRODUCTS.findIndex((p) => p.id === product.id);
  return `${String(index + 1).padStart(2, "0")} // ${product.kickerLabel}`;
}

export const PRODUCTS_PAGE = {
  kicker: "02 // PRODUCT LINEUP",
  h2: { ar: "عتاد المنصة، قطعةً قطعة", en: "The platform's hardware, piece by piece" },
  /** Deliberately carries NO product count: a literal number here goes
   *  stale every time a product is hidden or added. */
  lead: {
    ar: "عتاد يغطي المركبة والمدينة — اختر منتجًا لاستكشافه ثلاثي الأبعاد.",
    en: "Hardware covering vehicle and city — pick a product to inspect it in 3D.",
  },
  /** Gate 11: no longer a control's a11y name — this is §3's HEADING on
   *  the long page ("choose the device"), reused rather than re-authored. */
  switchLabel: { ar: "اختيار المنتج", en: "Select product" },
  specsTitle: { ar: "المواصفات", en: "Specifications" },
  /** Scroll invitation + a11y name for the FMC exploded-view track. */
  explodeCue: { ar: "مرّر لتفكيك الجهاز — والعودة تعيد تجميعه", en: "Scroll to take it apart — scroll back to reassemble" },
  viewerLabel: { ar: "عرض ثلاثي الأبعاد تفاعلي يتفكك مع التمرير", en: "Interactive 3D exploded view driven by scroll" },
  /** Alt text for the baked poster WHEN IT IS THE CONTENT — i.e. the WebGL
   *  layer failed and the still render is all there is to see. While the
   *  live canvas is up the poster is pure decoration and keeps alt="". */
  posterAlt: { ar: "صورة ثلاثية الأبعاد للمنتج", en: "3D product render" },

  /* ── Gate 10 presentation chrome (UI microcopy, not product claims) ── */
  /** V2 paired-teardown section. */
  pair: {
    kicker: "INSIDE THE DEVICES",
    heading: { ar: "داخل الجهاز، طبقةً طبقة", en: "Inside the device, layer by layer" },
    /** Step 0 — the assembled state, before any layer narration. */
    introTitle: { ar: "الجهاز كما يصلك", en: "The device as it arrives" },
    introDesc: {
      ar: "وحدة مُدمجة تُركَّب وتعمل — مرّر لنفتحها طبقةً طبقة.",
      en: "A compact unit, installed and running — scroll to open it layer by layer.",
    },
    /** Caption under the sibling device / poster. */
    siblingLabel: { ar: "يُعرض معه", en: "Shown alongside" },
    siblingCta: { ar: "استكشف هذا الجهاز", en: "Explore this device" },
    cue: { ar: "مرّر لفتح الجهاز — والعودة تعيد إغلاقه", en: "Scroll to open it — scroll back to close" },
  },
  /** V3 scroll-rotate presentation. */
  v3: {
    cue: { ar: "مرّر لتدوير الجهاز", en: "Scroll to turn the device" },
    siblingTabsLabel: { ar: "أجهزة أخرى", en: "Other devices" },
  },
  /** V1 process pages (tracker + smart city). The four step labels are
   *  DERIVED from profile p3 («حلول متكاملة تشمل مكونات الأجهزة والمنصات
   *  الإلكترونية وخدمات التركيب والتطوير والإدارة») — flagged for owner
   *  sign-off; V1's own mock copy is not used. */
  process: {
    kicker: "HOW IT WORKS",
    heading: { ar: "من الجهاز إلى المنصة، خطوةً خطوة", en: "From device to platform, step by step" },
    steps: [
      {
        title: { ar: "مكونات الأجهزة", en: "The hardware" },
        desc: {
          ar: "عتاد التتبع والمستشعرات المناسبة لحالتك — من قائمة مكونات الحلول في ملف الشركة.",
          en: "The tracking hardware and sensors your case needs — from the profile's solution component lists.",
        },
      },
      {
        title: { ar: "التركيب", en: "Installation" },
        desc: {
          ar: "خدمات التركيب ضمن الحل المتكامل، في موقعك.",
          en: "Installation services as part of the integrated solution, on your site.",
        },
      },
      {
        title: { ar: "الربط بالمنصة", en: "Platform connection" },
        desc: {
          ar: "المنصات الإلكترونية التي تجمع البيانات وتعرضها في الوقت الفعلي.",
          en: "The electronic platforms that collect and present the data in real time.",
        },
      },
      {
        title: { ar: "الإدارة والتطوير", en: "Management & development" },
        desc: {
          ar: "خدمات الإدارة والتطوير المستمرة ضمن الحل.",
          en: "Ongoing management and development services within the solution.",
        },
      },
    ],
  },
} as const;

/* ── Technical Support page ─────────────────────────────────────────── */

export const SUPPORT_PAGE = {
  kicker: "03 // TECHNICAL SUPPORT",
  h2: { ar: "الدعم الفني", en: "Technical Support" },
  lead: {
    ar: "فريق متخصص يرافقك من التركيب إلى التشغيل — قنوات مباشرة، وأسئلة شائعة، ونموذج تذكرة يصل إلى فريق العمليات.",
    en: "A specialist team from installation to operations — direct channels, FAQs, and a ticket form that reaches our operations desk.",
  },
  channelsTitle: { ar: "قنوات مباشرة", en: "Direct channels" },
  faqTitle: { ar: "أسئلة شائعة", en: "Frequently asked questions" },
  formTitle: { ar: "فتح تذكرة دعم", en: "Open a support ticket" },
  formLead: {
    ar: "عبّئ البيانات التالية وسيتولى الفريق المختص تذكرتك بحسب أولويتها.",
    en: "Fill in the details below and the right team will pick up your ticket by priority.",
  },
} as const;

/** FAQs — every answer restates profile facts (coverage, failover, IVMS,
 *  licensing, anti-harsh build, team). */
export const FAQS: ReadonlyArray<{ readonly q: Bi; readonly a: Bi }> = [
  {
    q: { ar: "ما نطاق التغطية داخل المملكة؟", en: "What is the coverage across Saudi Arabia?" },
    a: {
      ar: "تغطية لكافة مناطق المملكة عبر خمس مدن تشغيل — الرياض وجدة والدمام وأبها وتبوك — ومركز قيادة واحد في الرياض.",
      en: "Coverage across all regions through five operating cities — Riyadh, Jeddah, Dammam, Abha and Tabuk — with one command center in Riyadh.",
    },
  },
  {
    q: { ar: "ماذا يحدث خارج التغطية الخلوية؟", en: "What happens beyond cellular coverage?" },
    a: {
      ar: "أجهزتنا تدعم التحويل التلقائي إلى الاتصال عبر الأقمار الصناعية، مع خيارات الطاقة الشمسية لوحدات الميدان — فلا ينقطع التتبع.",
      en: "Our units fail over automatically to satellite connectivity, with solar options for field units — tracking never drops.",
    },
  },
  {
    q: { ar: "ما الذي ترصده المنصة من مخالفات وتنبيهات؟", en: "What violations and alarms does the platform detect?" },
    a: {
      ar: "١٥ نوع مخالفة وأكثر من ٢٥ تنبيهًا — من السرعة والحرارة إلى أحداث رؤية السائق DMS/ADAS مثل الإجهاد ومغادرة المسار.",
      en: "15 violation types and 25+ alarms — from speed and temperature to DMS/ADAS vision events like fatigue and lane departure.",
    },
  },
  {
    q: { ar: "هل تتحمل الأجهزة البيئات القاسية؟", en: "Do the devices survive harsh environments?" },
    a: {
      ar: "نعم — تصميم مقاوم للحرارة والغبار والرطوبة والاهتزاز، مثبت ميدانيًا في مواقع الإنشاء والصحراء والمناطق الصناعية.",
      en: "Yes — built against heat, dust, moisture and vibration, field-proven on construction, desert and industrial sites.",
    },
  },
  {
    q: { ar: "هل الشركة مرخصة؟", en: "Is the company licensed?" },
    a: {
      ar: "مرخصة من هيئة الاتصالات والفضاء والتقنية، ومن الهيئة العامة للنقل بترخيص فئة (ب) لخدمات التتبع AVL.",
      en: "Licensed by the Communications, Space & Technology Commission, and by the Transport General Authority with an AVL class (B) license.",
    },
  },
  {
    q: { ar: "من يتولى التركيب والتفعيل؟", en: "Who handles installation and activation?" },
    a: {
      ar: "فريقنا — أكثر من ٢٠ موظفًا محترفًا يتولون التركيب والتفعيل وربط الأجهزة بالمنصة وتدريب فريقك عليها.",
      en: "Our team — 20+ professional specialists handle installation, activation, platform onboarding and training.",
    },
  },
];

/* ── Shared form vocabulary ─────────────────────────────────────────── */

export const FORM = {
  name: { ar: "الاسم الكامل", en: "Full name" },
  company: { ar: "الشركة / الجهة", en: "Company / organization" },
  email: { ar: "البريد الإلكتروني", en: "Email" },
  phone: { ar: "رقم الجوال (اختياري)", en: "Phone (optional)" },
  product: { ar: "المنتج / الجهاز", en: "Product / device" },
  category: { ar: "نوع المشكلة", en: "Issue category" },
  priority: { ar: "الأولوية", en: "Priority" },
  message: { ar: "وصف الحالة", en: "Describe the issue" },
  messagePlaceholder: {
    ar: "رقم الوحدة إن وُجد، ومتى بدأت المشكلة، وما الذي جربته…",
    en: "Unit number if any, when it started, what you tried…",
  },
  submitTicket: { ar: "إرسال التذكرة", en: "Submit ticket" },
  submitRequest: { ar: "إرسال الطلب", en: "Submit request" },
  required: { ar: "هذا الحقل مطلوب", en: "This field is required" },
  badEmail: { ar: "يرجى إدخال بريد إلكتروني صحيح", en: "Please enter a valid email" },
  select: { ar: "اختر…", en: "Select…" },
  otherProduct: { ar: "أخرى / غير مدرج", en: "Other / not listed" },
  refLabel: "REF",
  /** Nothing is stored anywhere in this build: the mailto IS the transport,
   *  so the confirmation says what actually happened — the message is
   *  composed and waiting to be sent — never that it was "recorded". */
  confirmTicketTitle: { ar: "تذكرتك جاهزة للإرسال", en: "Your ticket is ready to send" },
  confirmRequestTitle: { ar: "طلبك جاهز للإرسال", en: "Your request is ready to send" },
  confirmBody: {
    ar: "احتفظ بالمرجع أدناه، ثم أكمل الإرسال عبر البريد ليصل مباشرة إلى الفريق المختص.",
    en: "Keep the reference below, then finish by sending it via email so it lands with the right team.",
  },
  mailCta: { ar: "إرسال عبر البريد", en: "Send via email" },
  resetTicket: { ar: "تذكرة جديدة", en: "New ticket" },
  resetRequest: { ar: "طلب جديد", en: "New request" },
} as const;

export const TICKET_CATEGORIES: readonly Bi[] = [
  { ar: "التركيب والتفعيل", en: "Installation & activation" },
  { ar: "المنصة والتقارير", en: "Platform & reports" },
  { ar: "الإشارة والتتبع", en: "Signal & tracking" },
  { ar: "الفوترة والاشتراك", en: "Billing & subscription" },
  { ar: "أخرى", en: "Other" },
];

export const TICKET_PRIORITIES: readonly Bi[] = [
  { ar: "منخفضة", en: "Low" },
  { ar: "عادية", en: "Normal" },
  { ar: "عالية", en: "High" },
  { ar: "حرجة", en: "Critical" },
];

/* ── Requests, Offers & About page ──────────────────────────────────── */

export const ABOUT = {
  kicker: "04 // ABOUT US",
  h2: { ar: "من نحن", en: "About us" },
  mission: {
    ar: "النخلة الأهلية الأمنية شركة سعودية متخصصة في إدارة الأساطيل وتتبع المركبات والكاميرات الذكية وإنترنت الأشياء — نبني منظومات تتبع احترافية تمنح عملاءنا تحكمًا كاملًا في كل حركة، تماشيًا مع رؤية المملكة 2030.",
    en: "ALNAKHLAH Security is a Saudi company specialized in fleet management, vehicle tracking, smart cameras and IoT — building professional tracking systems that give our clients command of every movement, in line with Saudi Vision 2030.",
  },
  body: {
    ar: "من مركز القيادة في الرياض يدير فريقنا — أكثر من ٢٠ مختصًا — آلاف الأجهزة المتصلة عبر خمس مدن تشغيل، على عتاد مصمم للبيئات القاسية واتصال لا ينقطع حتى خارج التغطية الخلوية.",
    en: "From the Riyadh command center our team of 20+ specialists operates thousands of connected devices across five cities, on hardware engineered for harsh environments with connectivity that holds beyond cellular coverage.",
  },
  capsTitle: { ar: "بالأرقام", en: "By the numbers" },
  domainsTitle: { ar: "مجالات الحلول", en: "Solution domains" },
} as const;

export interface Offer {
  readonly tag: string;
  readonly name: Bi;
  readonly desc: Bi;
  readonly features: readonly Bi[];
}

export const OFFERS_PAGE = {
  kicker: "05 // OFFERS",
  h2: { ar: "العروض والباقات", en: "Offers & packages" },
  lead: {
    ar: "باقات مبنية من حلول المنصة الفعلية — الأسعار بحسب حجم الأسطول ومدة الاشتراك، واطلب عرضًا مخصصًا من النموذج أدناه.",
    en: "Packages built from the platform's real solutions — pricing follows fleet size and term; request a tailored quote below.",
  },
  cta: { ar: "اطلب عرض سعر", en: "Request a quote" },
} as const;

export const OFFERS: readonly Offer[] = [
  {
    tag: "FLEET STARTER",
    name: { ar: "الأسطول الناشئ", en: "Fleet Starter" },
    desc: {
      ar: "حتى ٢٥ مركبة — انطلاقة سريعة إلى التتبع الاحترافي.",
      en: "Up to 25 vehicles — a fast start into professional tracking.",
    },
    features: [
      { ar: "جهاز تتبع متقدم لكل مركبة", en: "Advanced tracker per vehicle" },
      { ar: "منصة المراقبة والتقارير", en: "Monitoring & reports platform" },
      { ar: "تنبيهات المخالفات لحظيًا", en: "Real-time violation alerts" },
    ],
  },
  {
    tag: "ENTERPRISE FLEET",
    name: { ar: "أسطول المؤسسات", en: "Enterprise Fleet" },
    desc: {
      ar: "للأساطيل الكبيرة — رؤية كاملة وسلامة سائقين بالذكاء الاصطناعي.",
      en: "For large fleets — full visibility and AI driver safety.",
    },
    features: [
      { ar: "كاميرات IVMS بتقنيتي DMS و ADAS", en: "IVMS cameras with DMS & ADAS" },
      { ar: "تحويل تلقائي للأقمار الصناعية خارج التغطية", en: "Satellite failover beyond coverage" },
      { ar: "مراقبة سلسلة التبريد", en: "Cold-chain monitoring" },
      { ar: "دعم مخصص", en: "Dedicated support" },
    ],
  },
  {
    tag: "SMART SITE & CITY",
    name: { ar: "المواقع والمدن الذكية", en: "Smart Site & City" },
    desc: {
      ar: "إنترنت الأشياء للمنشآت والمدن — من الإنارة إلى العدادات.",
      en: "IoT for facilities and cities — from lighting to metering.",
    },
    features: [
      { ar: "إضاءة شوارع ومواقف ذكية", en: "Smart street lighting & parking" },
      { ar: "قياس ذكي وإدارة مخلفات", en: "Smart metering & waste management" },
      { ar: "الخوذة الذكية وسلامة المواقع", en: "Smart helmets & site safety" },
    ],
  },
];

export const REQUESTS_PAGE = {
  kicker: "06 // SUBMIT A REQUEST",
  h2: { ar: "تقديم الطلبات", en: "Submit a request" },
  lead: {
    ar: "عرض سعر، طلب كمية، أو مقترح شراكة — عبّئ النموذج وسيصلك رد الفريق التجاري.",
    en: "A quote, a bulk order, or a partnership proposal — fill in the form and our commercial team will respond.",
  },
  typeLabel: { ar: "نوع الطلب", en: "Request type" },
  types: [
    { ar: "عرض سعر", en: "Quote" },
    { ar: "طلب كمية / تجاري", en: "Bulk / commercial order" },
    { ar: "شراكة", en: "Partnership" },
  ] as readonly Bi[],
  fleetLabel: { ar: "حجم الأسطول / الوحدات", en: "Fleet / unit count" },
  fleetSizes: ["1–10", "11–50", "51–200", "200+"] as readonly string[],
  domainLabel: { ar: "مجال الحل", en: "Solution domain" },
  detailsLabel: { ar: "تفاصيل الطلب", en: "Request details" },
  detailsPlaceholder: {
    ar: "نوع المركبات أو المواقع، المدن، الجدول الزمني المتوقع…",
    en: "Vehicle or site types, cities, expected timeline…",
  },
} as const;
