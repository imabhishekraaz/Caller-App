import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { assertHttpsUrl } from './CallLogModule';

export type BrandKey = 'samsung' | 'xiaomi' | 'realme' | 'oppo' | 'vivo' | 'pixel';

export interface BrandFolderConfig {
  brand: BrandKey;
  label: string;
  paths: string[];
  filePatterns: string[];
  androidMinVersion: number;
  notes: string;
  setupSteps: string[];
  updatedAt: string;
}

const CACHE_KEY = '@leadline/brand_folder_configs_v1';

export const FALLBACK_BRAND_CONFIGS: BrandFolderConfig[] = [
  {
    brand: 'samsung',
    label: 'Samsung (One UI)',
    paths: ['/storage/emulated/0/Recordings/Call', '/storage/emulated/0/Call'],
    filePatterns: ['Call recording {name}_{YYMMDD}_{HHMMSS}.m4a'],
    androidMinVersion: 11,
    notes: 'One UI 4+ stores call audio inside Recordings/Call.',
    setupSteps: ['Phone -> Settings -> Record calls -> Auto record calls (All numbers).'],
    updatedAt: '',
  },
  {
    brand: 'xiaomi',
    label: 'Xiaomi / Redmi / POCO',
    paths: ['/storage/emulated/0/MIUI/sound_recorder/call_rec', '/storage/emulated/0/Recordings/Call'],
    filePatterns: ['Call@{number}_{YYYYMMDDHHMMSS}.mp3'],
    androidMinVersion: 11,
    notes: 'MIUI Dialer writes MP3 files in MIUI/sound_recorder/call_rec.',
    setupSteps: ['Phone -> Settings -> Call recording -> Record calls automatically.'],
    updatedAt: '',
  },
  {
    brand: 'realme',
    label: 'Realme',
    paths: ['/storage/emulated/0/Music/Recordings/Call Recordings', '/storage/emulated/0/Recordings/Call Recordings'],
    filePatterns: ['{number}-{YYMMDDHHMM}.amr'],
    androidMinVersion: 11,
    notes: 'Realme UI stores recordings in Music/Recordings/Call Recordings.',
    setupSteps: ['Phone -> Settings -> Call Recording -> Record All Calls.'],
    updatedAt: '',
  },
  {
    brand: 'oppo',
    label: 'Oppo (ColorOS)',
    paths: ['/storage/emulated/0/Music/Recordings/Call Recordings', '/storage/emulated/0/Recordings'],
    filePatterns: ['{number}_{YYYYMMDD}_{HHMMSS}.amr'],
    androidMinVersion: 11,
    notes: 'ColorOS uses Music/Recordings/Call Recordings.',
    setupSteps: ['Phone -> Settings -> Call Recording -> Record all calls.'],
    updatedAt: '',
  },
  {
    brand: 'vivo',
    label: 'Vivo / iQOO',
    paths: ['/storage/emulated/0/Record/Call', '/storage/emulated/0/Recordings/Call'],
    filePatterns: ['{number}_{YYYYMMDDHHMMSS}.amr'],
    androidMinVersion: 11,
    notes: 'Funtouch OS writes call audio to /Record/Call.',
    setupSteps: ['Phone -> Settings -> Call Recording -> Record all calls automatically.'],
    updatedAt: '',
  },
  {
    brand: 'pixel',
    label: 'Google Pixel / Stock',
    paths: ['/storage/emulated/0/Recordings/Call', '/storage/emulated/0/Music/Recordings'],
    filePatterns: ['call_{YYYYMMDD}_{HHMMSS}_{number}.wav'],
    androidMinVersion: 12,
    notes: 'Export or use manual picker if Google Dialer keeps files internal.',
    setupSteps: ['Phone -> Settings -> Call Recording -> Always record numbers not in contacts.'],
    updatedAt: '',
  },
];

export function detectDeviceBrand(): BrandKey {
  const brand = String((Platform.constants as { Brand?: string })?.Brand || '').toLowerCase();
  if (brand.includes('samsung')) return 'samsung';
  if (brand.includes('xiaomi') || brand.includes('redmi') || brand.includes('poco')) return 'xiaomi';
  if (brand.includes('realme')) return 'realme';
  if (brand.includes('oppo') || brand.includes('oneplus')) return 'oppo';
  if (brand.includes('vivo') || brand.includes('iqoo')) return 'vivo';
  return 'pixel';
}

export async function syncBrandConfigsFromServer(
  apiBaseUrl: string,
  authToken: string
): Promise<BrandFolderConfig[]> {
  assertHttpsUrl(apiBaseUrl);
  try {
    const res = await fetch(`${apiBaseUrl}/api/config/brands`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { brands: BrandFolderConfig[] };
      await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(data.brands));
      return data.brands;
    }
  } catch {
    // Offline: read cached server config
  }

  const cached = await AsyncStorage.getItem(CACHE_KEY);
  if (cached) {
    return JSON.parse(cached) as BrandFolderConfig[];
  }
  return FALLBACK_BRAND_CONFIGS;
}
