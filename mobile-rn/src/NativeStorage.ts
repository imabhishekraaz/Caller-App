import { NativeModules } from 'react-native';

const { LeadLineCallRecording } = NativeModules;

/**
 * Pure TypeScript UUID v4 generator (uses native SecureRandom when available
 * or timestamp+entropy fallback so zero native crypto polyfills are needed).
 */
export function generateUuidV4(): string {
  const bytes = new Uint8Array(16);
  const g = globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => void } };
  if (g.crypto?.getRandomValues) {
    g.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const NativeStorage = {
  async getItem(key: string): Promise<string | null> {
    return LeadLineCallRecording.storageGetItem(key);
  },
  async setItem(key: string, value: string): Promise<void> {
    await LeadLineCallRecording.storageSetItem(key, value);
  },
};
