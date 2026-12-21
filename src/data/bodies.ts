import type { BodyId, BodyMetadata } from '../types/cosmos';

export interface IAURotationalElements {
  /** J2000 Right Ascension of North Pole (degrees) */
  alpha0Deg: number;
  /** J2000 Declination of North Pole (degrees) */
  delta0Deg: number;
  /** Prime meridian angle at J2000.0 (degrees) */
  w0Deg: number;
  /** Sidereal rotation rate (degrees per Julian day; negative = retrograde) */
  wDotDegPerDay: number;
}

/**
 * Physical & rendering metadata for all 14 celestial bodies in J-Cosmos V1.0.
 * Mean radii and orbital periods follow NASA Planetary Fact Sheets & IAU 2015/2018 reports.
 */
export const BODIES: Record<BodyId, BodyMetadata> = {
  sun: {
    id: 'sun',
    nameZh: '太陽',
    nameEn: 'Sun',
    category: 'star',
    radiusKm: 696340,
    orbitRadiusDesc: '太陽系質心',
    orbitalPeriodDays: 0,
    rotationPeriodHours: 609.12,
    obliquityDeg: 7.25,
    viewingRadius: 10.0,
    viewingOrbitDistance: 0,
    accentColor: '#F5B864',
    descriptionZh: 'G2V 主序星，驅動整個太陽系光影與引力運行的核心光源。',
  },
  mercury: {
    id: 'mercury',
    nameZh: '水星',
    nameEn: 'Mercury',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 2439.7,
    orbitRadiusDesc: '0.387 AU',
    orbitalPeriodDays: 87.969,
    rotationPeriodHours: 1407.6,
    obliquityDeg: 0.034,
    viewingRadius: 0.78,
    viewingOrbitDistance: 25,
    accentColor: '#B5AFA6',
    descriptionZh: '最靠近太陽的類地行星，遍布古老隕石坑與極端日夜溫差。',
  },
  venus: {
    id: 'venus',
    nameZh: '金星',
    nameEn: 'Venus',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 6051.8,
    orbitRadiusDesc: '0.723 AU',
    orbitalPeriodDays: 224.701,
    rotationPeriodHours: -5832.5,
    obliquityDeg: 177.36,
    viewingRadius: 1.48,
    viewingOrbitDistance: 38,
    accentColor: '#E5C687',
    descriptionZh: '被濃厚硫酸雲層包覆的逆向自轉行星，呈現柔和金白散射光輝。',
  },
  earth: {
    id: 'earth',
    nameZh: '地球',
    nameEn: 'Earth',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 6371.0,
    orbitRadiusDesc: '1.000 AU',
    orbitalPeriodDays: 365.256,
    rotationPeriodHours: 23.9345,
    obliquityDeg: 23.439,
    viewingRadius: 1.75,
    viewingOrbitDistance: 56,
    accentColor: '#6EB5FF',
    descriptionZh: '蔚藍海洋、流動雲層、南北極光與夜間城市燈火交織的生命之星。',
  },
  moon: {
    id: 'moon',
    nameZh: '月球',
    nameEn: 'Moon',
    category: 'moon',
    parentId: 'earth',
    radiusKm: 1737.4,
    orbitRadiusDesc: '384,400 km',
    orbitalPeriodDays: 27.32166,
    rotationPeriodHours: 655.72,
    obliquityDeg: 6.687,
    viewingRadius: 0.48,
    viewingOrbitDistance: 6.2,
    accentColor: '#D6D4CE',
    descriptionZh: '地球的天然衛星，潮汐鎖定並依真實天文時間呈現精準月相。',
  },
  mars: {
    id: 'mars',
    nameZh: '火星',
    nameEn: 'Mars',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 3389.5,
    orbitRadiusDesc: '1.524 AU',
    orbitalPeriodDays: 686.98,
    rotationPeriodHours: 24.6229,
    obliquityDeg: 25.19,
    viewingRadius: 1.22,
    viewingOrbitDistance: 78,
    accentColor: '#D97B54',
    descriptionZh: '氧化鐵紅土覆蓋的沙漠行星，擁有稀薄大氣邊緣與極地冰冠。',
  },
  jupiter: {
    id: 'jupiter',
    nameZh: '木星',
    nameEn: 'Jupiter',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 69911,
    orbitRadiusDesc: '5.204 AU',
    orbitalPeriodDays: 4332.589,
    rotationPeriodHours: 9.925,
    obliquityDeg: 3.13,
    viewingRadius: 5.4,
    viewingOrbitDistance: 140,
    accentColor: '#DFB68A',
    descriptionZh: '太陽系最大氣態巨行星，以高速多層雲帶與大紅斑風暴著稱。',
  },
  io: {
    id: 'io',
    nameZh: '木衛一',
    aliasZh: '（埃歐）',
    nameEn: 'Io',
    category: 'moon',
    parentId: 'jupiter',
    radiusKm: 1821.6,
    orbitRadiusDesc: '421,700 km',
    orbitalPeriodDays: 1.7691,
    rotationPeriodHours: 42.459,
    obliquityDeg: 0.05,
    viewingRadius: 0.36,
    viewingOrbitDistance: 8.4,
    accentColor: '#E5CA6A',
    descriptionZh: '太陽系地質活動最劇烈的火山衛星，表面覆蓋硫磺與熔岩平原。',
  },
  europa: {
    id: 'europa',
    nameZh: '木衛二',
    aliasZh: '（歐羅巴）',
    nameEn: 'Europa',
    category: 'moon',
    parentId: 'jupiter',
    radiusKm: 1560.8,
    orbitRadiusDesc: '671,100 km',
    orbitalPeriodDays: 3.5512,
    rotationPeriodHours: 85.228,
    obliquityDeg: 0.1,
    viewingRadius: 0.31,
    viewingOrbitDistance: 11.0,
    accentColor: '#C8D4DE',
    descriptionZh: '光滑冰殼交織紅褐色裂紋，冰層之下蘊藏全球性液態海洋。',
  },
  ganymede: {
    id: 'ganymede',
    nameZh: '木衛三',
    aliasZh: '（蓋尼米德）',
    nameEn: 'Ganymede',
    category: 'moon',
    parentId: 'jupiter',
    radiusKm: 2634.1,
    orbitRadiusDesc: '1,070,400 km',
    orbitalPeriodDays: 7.1546,
    rotationPeriodHours: 171.709,
    obliquityDeg: 0.2,
    viewingRadius: 0.46,
    viewingOrbitDistance: 14.2,
    accentColor: '#B5ABA0',
    descriptionZh: '太陽系體積最大的衛星，比水星更龐大，兼具暗古老地形與明亮溝槽。',
  },
  callisto: {
    id: 'callisto',
    nameZh: '木衛四',
    aliasZh: '（卡利斯托）',
    nameEn: 'Callisto',
    category: 'moon',
    parentId: 'jupiter',
    radiusKm: 2410.3,
    orbitRadiusDesc: '1,882,700 km',
    orbitalPeriodDays: 16.689,
    rotationPeriodHours: 400.536,
    obliquityDeg: 0.2,
    viewingRadius: 0.42,
    viewingOrbitDistance: 18.2,
    accentColor: '#8F8A83',
    descriptionZh: '太陽系最古老、隕石坑最密集的冰岩衛星，靜默環繞木星外側。',
  },
  saturn: {
    id: 'saturn',
    nameZh: '土星',
    nameEn: 'Saturn',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 58232,
    orbitRadiusDesc: '9.582 AU',
    orbitalPeriodDays: 10759.22,
    rotationPeriodHours: 10.656,
    obliquityDeg: 26.73,
    viewingRadius: 4.5,
    viewingOrbitDistance: 196,
    accentColor: '#E5CFA0',
    descriptionZh: '以細緻壯闊的多層冰岩行星環聞名，展現極致逆光與環影層次。',
  },
  uranus: {
    id: 'uranus',
    nameZh: '天王星',
    nameEn: 'Uranus',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 25362,
    orbitRadiusDesc: '19.201 AU',
    orbitalPeriodDays: 30688.5,
    rotationPeriodHours: -17.24,
    obliquityDeg: 97.77,
    viewingRadius: 2.7,
    viewingOrbitDistance: 248,
    accentColor: '#98D9E3',
    descriptionZh: '軸傾角高達 97.8° 的冰巨行星，幾乎橫躺著沿公轉軌道緩慢滾動。',
  },
  neptune: {
    id: 'neptune',
    nameZh: '海王星',
    nameEn: 'Neptune',
    category: 'planet',
    parentId: 'sun',
    radiusKm: 24622,
    orbitRadiusDesc: '30.047 AU',
    orbitalPeriodDays: 60182,
    rotationPeriodHours: 16.11,
    obliquityDeg: 28.32,
    viewingRadius: 2.6,
    viewingOrbitDistance: 298,
    accentColor: '#5B88E5',
    descriptionZh: '太陽系最外側的深藍冰巨行星，吹拂著超音速甲烷高空風暴。',
  },
};

export const BODY_ORDER: BodyId[] = [
  'sun',
  'mercury',
  'venus',
  'earth',
  'moon',
  'mars',
  'jupiter',
  'io',
  'europa',
  'ganymede',
  'callisto',
  'saturn',
  'uranus',
  'neptune',
];

export const PLANET_IDS: BodyId[] = [
  'mercury',
  'venus',
  'earth',
  'mars',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
];

export const GALILEAN_MOON_IDS: BodyId[] = ['io', 'europa', 'ganymede', 'callisto'];

/**
 * Mean semi-major axis in AU for viewing-scale eccentricity preservation.
 */
export const PLANET_SEMI_MAJOR_AU: Record<string, number> = {
  mercury: 0.387098,
  venus: 0.723332,
  earth: 1.000001,
  mars: 1.523679,
  jupiter: 5.2044,
  saturn: 9.5826,
  uranus: 19.2184,
  neptune: 30.1104,
};

/**
 * Mean orbital radius in AU for moons (for viewing-scale eccentricity preservation).
 */
export const MOON_MEAN_ORBIT_AU: Record<string, number> = {
  moon: 384400 / 149597870.7,
  io: 421700 / 149597870.7,
  europa: 671100 / 149597870.7,
  ganymede: 1070400 / 149597870.7,
  callisto: 1882700 / 149597870.7,
};

/**
 * IAU Working Group on Cartographic Coordinates and Rotational Elements (Archinal et al. 2018).
 * Defines North Pole (alpha0, delta0) in J2000 Equatorial coordinates and prime meridian W(d) = W0 + Wdot * d.
 */
export const IAU_ROTATION: Record<string, IAURotationalElements> = {
  sun: {
    alpha0Deg: 286.13,
    delta0Deg: 63.87,
    w0Deg: 84.176,
    wDotDegPerDay: 14.1844,
  },
  mercury: {
    alpha0Deg: 281.0097,
    delta0Deg: 61.4143,
    w0Deg: 329.5988,
    wDotDegPerDay: 6.1385108,
  },
  venus: {
    alpha0Deg: 272.76,
    delta0Deg: 67.16,
    w0Deg: 160.2,
    wDotDegPerDay: -1.4813688,
  },
  mars: {
    alpha0Deg: 317.68143,
    delta0Deg: 52.8865,
    w0Deg: 176.63,
    wDotDegPerDay: 350.89198226,
  },
  jupiter: {
    alpha0Deg: 268.056595,
    delta0Deg: 64.495303,
    w0Deg: 284.95,
    wDotDegPerDay: 870.536,
  },
  saturn: {
    alpha0Deg: 40.589,
    delta0Deg: 83.537,
    w0Deg: 38.9,
    wDotDegPerDay: 810.7939024,
  },
  uranus: {
    alpha0Deg: 257.311,
    delta0Deg: -15.175,
    w0Deg: 203.81,
    wDotDegPerDay: -501.1600928,
  },
  neptune: {
    alpha0Deg: 299.36,
    delta0Deg: 43.46,
    w0Deg: 253.18,
    wDotDegPerDay: 536.3128492,
  },
};

/**
 * Physical Saturn ring bounds in units of Saturn equatorial radius.
 * C Ring starts ~1.235 R, B Ring 1.525–1.95 R, Cassini Division 1.95–2.025 R, A Ring 2.025–2.27 R.
 */
export const SATURN_RING_INNER_MULT = 1.24;
export const SATURN_RING_OUTER_MULT = 2.34;

export const URANUS_RING_INNER_MULT = 1.48;
export const URANUS_RING_OUTER_MULT = 2.02;
