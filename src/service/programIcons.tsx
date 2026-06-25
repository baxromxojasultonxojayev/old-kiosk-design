import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faShower,
  faSoap,
  faWind,
  faSnowflake,
  faWrench,
  faCheck,
  faShieldAlt,
  faBrush,
  faMagic,
  faCar,
  faGauge,
  faDroplet,
  faSprayCanSparkles,
} from "@fortawesome/free-solid-svg-icons";
import { useEffect, useRef } from "react";

const useSmartProgramIcons = () => {
  const iconMappingCache = useRef(new Map());
  const lastAssignedIcons = useRef(new Map());

  useEffect(() => {
    return () => {
      iconMappingCache.current.clear();
      lastAssignedIcons.current.clear();
    };
  }, []);

  const getProgramIcon = (program: any, index: number) => {
    if (!program || !program.id) {
      return <FontAwesomeIcon icon={faCheck} className="w-full h-full" />;
    }

    const programId = program.id;

    // Проверяем кэш для быстрого доступа
    if (iconMappingCache.current.has(programId)) {
      return iconMappingCache.current.get(programId);
    }

    // Если программа уже получала иконку, сохраняем последовательность
    if (lastAssignedIcons.current.has(programId)) {
      const icon = lastAssignedIcons.current.get(programId);
      iconMappingCache.current.set(programId, icon);
      return icon;
    }

    const id = programId;
    const name = (program.name || "").toLowerCase();
    const price = parseFloat(program.price_per_second || "0");

    // Расширенный словарь ключевых слов с группировкой по категориям
    const categoryDetection = [
      // Основная вода / ополаскивание
      {
        category: "water",
        icon: faShower,
        keywords: [
          "water",
          "вода",
          "su",
          "acqua",
          "eau",
          "wasser",
          "ополаск",
          "rinse",
          "споласк",
          "смыв",
          "чист",
          "промыв",
          "поток",
          "струя",
          "душ",
          "мойка",
          "wash",
        ],
        priceHint: "low", // Обычно дешевле других программ
        positionHint: "first", // Часто первая программа
      },

      // Высокое давление / турбо
      {
        category: "highPressure",
        icon: faGauge,
        keywords: [
          "high",
          "pressure",
          "turbo",
          "турбо",
          "высок",
          "давлен",
          "yüksek",
          "basınç",
          "alta",
          "pressione",
          "hochdruck",
          "сила",
          "power",
          "усилен",
          "интенсив",
          "мощн",
          "сильн",
        ],
        priceHint: "high", // Обычно дороже обычной воды
      },

      // Осмос / деминерализация
      {
        category: "osmosis",
        icon: faDroplet,
        keywords: [
          "osmos",
          "осмос",
          "osmoz",
          "osmosi",
          "osmose",
          "фильтр",
          "filter",
          "filtre",
          "деминерал",
          "очищен",
          "pure",
          "чист",
          "финиш",
          "final",
          "deminer",
          "без разводов",
          "spot",
          "free",
          "clear",
        ],
        positionHint: "last", // Часто последняя программа
      },

      // Воск / защита
      {
        category: "wax",
        icon: faShieldAlt,
        keywords: [
          "wax",
          "воск",
          "balmumu",
          "cera",
          "cire",
          "wachs",
          "polish",
          "полир",
          "protect",
          "защит",
          "koruma",
          "nano",
          "нано",
          "покрыт",
          "coat",
          "блеск",
          "shine",
          "gloss",
          "консерв",
        ],
        priceHint: "high",
      },

      // Пена / мыло
      {
        category: "foam",
        icon: faSoap,
        keywords: [
          "foam",
          "пена",
          "köpük",
          "schiuma",
          "mousse",
          "schaum",
          "spuma",
          "мыл",
          "soap",
          "bubbl",
          "пузыр",
          "sabun",
          "основа",
          "base",
        ],
      },

      // Активная пена / химия
      {
        category: "activeFoam",
        icon: faSprayCanSparkles,
        keywords: [
          "active",
          "актив",
          "aktif",
          "attivo",
          "actif",
          "aktiv",
          "intensiv",
          "chemical",
          "хими",
          "kimya",
          "усилен",
          "strong",
          "color",
          "цвет",
          "rainbow",
          "радуг",
          "special",
        ],
      },

      // Шампунь / моющее средство
      {
        category: "shampoo",
        icon: faMagic,
        keywords: [
          "shampoo",
          "шампунь",
          "şampuan",
          "shampooing",
          "champú",
          "schampo",
          "deterg",
          "средство",
          "моющ",
          "жидк",
          "liquid",
          "sıvı",
          "очисти",
        ],
      },

      // Диски / пороги / колеса
      {
        category: "rims",
        icon: faWrench,
        keywords: [
          "rim",
          "sill",
          "диск",
          "колес",
          "jant",
          "cerchio",
          "felge",
          "wheel",
          "порог",
          "шин",
          "tire",
          "tyre",
          "lastik",
          "pneumatico",
          "днищ",
          "under",
          "bottom",
        ],
      },

      // Сушка
      {
        category: "dry",
        icon: faWind,
        keywords: [
          "dry",
          "сушка",
          "kurutma",
          "asciugatura",
          "séchage",
          "trocknung",
          "осуш",
          "воздух",
          "air",
          "blow",
          "обдув",
          "сдув",
        ],
        positionHint: "last",
      },

      // Холодная / зимняя программа
      {
        category: "cold",
        icon: faSnowflake,
        keywords: [
          "cold",
          "холод",
          "soğuk",
          "freddo",
          "froid",
          "kalt",
          "freeze",
          "замороз",
          "зимн",
          "winter",
          "snow",
          "сниж",
          "низк",
          "температ",
        ],
      },

      // Полировка / блеск
      {
        category: "polish",
        icon: faSprayCanSparkles,
        keywords: [
          "polish",
          "полир",
          "parlatma",
          "lucidatura",
          "polieren",
          "глянц",
          "блеск",
          "shine",
          "глянец",
          "сияние",
          "brillante",
          "parlak",
        ],
      },

      // Щетка / механическая чистка
      {
        category: "brush",
        icon: faBrush,
        keywords: [
          "brush",
          "щетк",
          "fırça",
          "spazzola",
          "brosse",
          "bürste",
          "скраб",
          "scrub",
          "механ",
          "mechan",
          "трение",
          "friction",
        ],
      },
    ];

    // Формируем строку для поиска ключевых слов
    const searchString = `${id} ${name}`.toLowerCase();

    // 1. Первичное сопоставление по ID в формате R1, R2, и т.д.
    if (id) {
      const numId = id;
      const icon = getIconByStandardPosition(numId);
      const result = <FontAwesomeIcon icon={icon} className="w-full h-full" />;
      cacheIconMapping(programId, result);
      return result;
    }

    // 2. Сопоставление по ключевым словам с весами
    let bestMatch: any = null;
    let bestScore = 0;

    categoryDetection.forEach((category) => {
      let score = 0;

      // Проверяем каждое ключевое слово
      category.keywords.forEach((keyword) => {
        if (searchString.includes(keyword)) {
          // Базовый балл за совпадение
          score += 10;

          // Дополнительные баллы за полное слово
          if (
            name
              .split(/\s+/)
              .some((word: any) => word.toLowerCase() === keyword)
          ) {
            score += 5;
          }

          // Дополнительные баллы за присутствие в начале имени
          if (name.toLowerCase().startsWith(keyword)) {
            score += 3;
          }
        }
      });

      // Учитываем подсказки по цене
      if (category.priceHint === "low" && price > 0 && price < 0.05) {
        score += 2;
      } else if (category.priceHint === "high" && price > 0.1) {
        score += 2;
      }

      // Учитываем подсказки по позиции
      if (category.positionHint === "first" && index === 0) {
        score += 2;
      } else if (category.positionHint === "last" && index > 0) {
        score += 2;
      }

      if (score > bestScore) {
        bestScore = score;
        bestMatch = category;
      }
    });

    // Если нашли достаточно хорошее совпадение
    if (bestScore >= 10 && bestMatch) {
      const result = (
        <FontAwesomeIcon icon={bestMatch.icon} className="w-full h-full" />
      );
      cacheIconMapping(programId, result);
      return result;
    }

    // 3. Если нет явного совпадения, используем эвристику и историю
    const fallbackIcon = getFallbackIcon(program);
    const result = (
      <FontAwesomeIcon icon={fallbackIcon} className="w-full h-full" />
    );
    cacheIconMapping(programId, result);
    return result;
  };

  // Вспомогательная функция для определения стандартной иконки по номеру позиции
  const getIconByStandardPosition = (position: number) => {
    switch (position) {
      case 1:
        return faShower; // Основная вода
      case 2:
        return faSoap; // Пена
      case 3:
        return faShieldAlt; // Воск
      case 4:
        return faDroplet; // Осмос
      case 5:
        return faGauge; // Турбо
      case 6:
        return faSprayCanSparkles; // Активная пена
      case 7:
        return faMagic; // Шампунь
      case 8:
        return faWrench; // Диски
      case 9:
        return faWind; // Сушка
      default:
        return faCar; // Неизвестная программа
    }
  };

  // Функция для получения запасной иконки при отсутствии совпадений
  const getFallbackIcon = (program: any) => {
    // Стандартный набор иконок
    const fallbackIcons = [
      faShower,
      faSoap,
      faShieldAlt,
      faDroplet,
      faGauge,
      faSprayCanSparkles,
      faMagic,
      faWrench,
      faWind,
    ];

    // Для стабильности используем хеширование имени программы
    let hashCode = 0;
    const str = program.name || "";
    for (let i = 0; i < str.length; i++) {
      hashCode = (hashCode << 5) - hashCode + str.charCodeAt(i);
      hashCode |= 0; // Преобразуем в 32-битное целое
    }

    // Используем либо хеш, либо индекс для выбора иконки
    const iconIndex = Math.abs(hashCode) % fallbackIcons.length;
    return fallbackIcons[iconIndex];
  };

  // Сохраняем сопоставление в кэш
  const cacheIconMapping = (programId: string, iconComponent: any) => {
    iconMappingCache.current.set(programId, iconComponent);

    // Извлекаем иконку из компонента для хранения в lastAssignedIcons
    lastAssignedIcons.current.set(programId, iconComponent);
  };

  return getProgramIcon;
};

export default useSmartProgramIcons;
