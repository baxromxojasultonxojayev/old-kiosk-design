import React from "react";

/* === ICON imports === */
import water from "./icons/water.svg";
import turbo from "./icons/turbo-water.svg";
import nano from "./icons/nano-shampo.svg";
import pena from "./icons/pena.svg";
import wax from "./icons/vosk.svg";
import warm from "./icons/hot-water.svg";
import chemistry from "./icons/active-chemistry.svg";
import osmos from "./icons/osmos.svg";
/** YANGI: пороги / threshold washing */
import threeshold from "./icons/threeshold-washing.svg";

/* === ICON map === */
const ICONS: Record<string, string> = {
  water,
  "turbo-water": turbo,
  turbo, // alias sifatida ham ishlaydi
  nano,
  pena,
  wax,
  warm,
  "warm-water": warm,
  chemistry,
  osmos,
  threeshold, // МОЙКА ПОРОГОВ
  service: water, // fallback
};

/* === Ranglar (kartochka foni) === */
export const COLORS: Record<string, string> = {
  water: "#2F80FF",
  "turbo-water": "#19C7C0",
  chemistry: "#18B36B",
  nano: "#6C4DFF",
  pena: "#6C4DFF",
  wax: "#2F80FF",
  osmos: "#FFA33A",
  threeshold: "#F06464", // МОЙКА ПОРОГОВ uchun rang
  warm: "#F06464",
  service: "#2F80FF",
};

/* === Index bo‘yicha fallback tartibi ===
   (backenddan icon_key/nom kelmasa ishlatiladi)   */
const INDEX_ICONS: string[] = [
  "water", // 0
  "turbo-water", // 1
  "chemistry", // 2
  "nano", // 3
  "pena", // 4
  "wax", // 5
  "osmos", // 6
  "warm", // 7
  "threeshold", // 8 - МОЙКА ПОРОГОВ
  "service", // 9
];

/* === Nomi normalizatsiyasi (kirill/lotin; bo‘sh joy -> tire) === */
function norm(s?: string): string {
  return (s || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

/* === To‘liq nom → kalit (ko‘p uchraydigan aliaslar) === */
const NAME_ALIASES: Record<string, string> = {
  // Suv
  вода: "water",
  suv: "water",
  water: "water",

  // Turbo-voda
  "турбо-вода": "turbo-water",
  "turbo-voda": "turbo-water",
  "turbo-water": "turbo-water",
  turbo: "turbo-water",

  // Aktiv kimyo
  "активная-химия": "chemistry",
  "aktivnaya-himiya": "chemistry",
  "aktiv-kimyo": "chemistry",
  chemistry: "chemistry",

  // Nano
  "нано-шампунь": "nano",
  "nano-shampun": "nano",
  nano: "nano",
  shampoo: "nano",

  // PENA
  пена: "pena",
  pena: "pena",
  foam: "pena",

  // WAX
  воск: "wax",
  vosk: "wax",
  wax: "wax",

  // Issiq suv
  "тёплая-вода": "warm",
  "теплая-вода": "warm",
  "issiq-suv": "warm",
  "hot-water": "warm",
  "warm-water": "warm",
  warm: "warm",

  // OSMOS
  осмос: "osmos",
  osmos: "osmos",

  // Пороги / Threshold washing
  "мойка-порогов": "threeshold",
  пороги: "threeshold",
  порог: "threeshold",
  porogi: "threeshold",
  porog: "threeshold",
  threshold: "threeshold",
  "threshold-washing": "threeshold",
  threeshold: "threeshold",

  // Service
  сервис: "service",
  servis: "service",
  service: "service",
};

/* === Program nomidan kalit topish; bo‘lmasa index fallback === */
export function resolveProgramKey(p: any, index?: number): string {
  // 1) backend bergan icon_key bo‘lsa – ustuvor
  if (p?.icon_key && ICONS[p.icon_key]) return p.icon_key;

  // 2) to‘liq alias-match
  const n = norm(p?.name);
  if (n && NAME_ALIASES[n]) return NAME_ALIASES[n];

  // 3) keng qoidalar (regex bilan)
  if (/(вода|suv|water)/.test(n)) return "water";
  if (/(турбо|turbo)/.test(n)) return "turbo-water";
  if (/(нано|nano|шампун|shampun|shampoo)/.test(n)) return "nano";
  if (/(пена|pena|foam)/.test(n)) return "pena";
  if (/(воск|vosk|wax)/.test(n)) return "wax";
  if (/(тепл|issiq|hot|warm)/.test(n)) return "warm";
  if (/(активн|хими|kimyo|chem)/.test(n)) return "chemistry";
  if (/(осмос|osmos)/.test(n)) return "osmos";
  // МОЙКА ПОРОГОВ (turli yozilishlar)
  if (/(порог|пороги|porog|porogi|threshold|threeshold)/.test(n))
    return "threeshold";
  if (/(сервис|servis|service)/.test(n)) return "service";

  // 4) index fallback
  if (typeof index === "number" && INDEX_ICONS[index])
    return INDEX_ICONS[index];

  // 5) default
  return "water";
}

/* === Public helpers === */
export function getProgramIconLocal(program: any, index?: number) {
  const key = resolveProgramKey(program, index);
  const src = ICONS[key] || water;
  return <img src={src} alt={program?.name || key} className="service-icon" />;
}

export function getProgramIconSrc(program: any, index?: number): string {
  const key = resolveProgramKey(program, index);
  return ICONS[key] || water;
}

export default {
  ICONS,
  COLORS,
  resolveProgramKey,
  getProgramIconLocal,
  getProgramIconSrc,
};
