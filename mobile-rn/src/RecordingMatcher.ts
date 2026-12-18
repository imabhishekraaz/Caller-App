import { NativeModules } from 'react-native';
import { pick, types } from '@react-native-documents/picker';
import { normalizePhoneDigits } from './CallLogModule';
import { BrandFolderConfig } from './BrandFolderConfig';

export interface ScannedAudioFile {
  id: string;
  name: string;
  fullPath: string;
  sizeBytes: number;
  mtimeMs: number;
  durationSec: number;
  mimeType: string;
}

export interface MatchCandidateDebug {
  file: ScannedAudioFile;
  withinWindow: boolean;
  deltaFromStartSec: number;
  deltaFromEndSec: number;
  timeScore: number;
  numberMatch: boolean;
  totalScore: number;
  reason: string;
  selected: boolean;
}

export interface MatchResult {
  matched: boolean;
  matchedBy: 'time' | 'number' | 'manual' | null;
  selectedFile: ScannedAudioFile | null;
  confidenceNote: string;
  candidates: MatchCandidateDebug[];
}

const { LeadLineCallRecording } = NativeModules;
const TWO_MINUTES_MS = 2 * 60 * 1000;

export async function scanBrandFoldersForCall(
  brandConfig: BrandFolderConfig,
  callStartedAtMs: number
): Promise<ScannedAudioFile[]> {
  const lookbackMs = callStartedAtMs - 5 * 60 * 1000;
  return LeadLineCallRecording.scanRecordingFolder(brandConfig.paths, lookbackMs);
}

/**
 * Matches an OEM recording file to a finished call record.
 * Prioritizes timestamp window [start - 15s, end + 120s] first,
 * and phone number in filename second.
 */
export function matchRecordingToCall(
  call: { phone: string; startedAtMs: number; endedAtMs: number; durationSec: number },
  files: ScannedAudioFile[]
): MatchResult {
  const targetDigits = normalizePhoneDigits(call.phone);
  const windowStart = call.startedAtMs - 15_000;
  const windowEnd = call.endedAtMs + TWO_MINUTES_MS;

  const candidates: MatchCandidateDebug[] = files
    .filter((f) => f.sizeBytes > 0)
    .map((file) => {
      const deltaFromStartSec = Math.round((file.mtimeMs - call.startedAtMs) / 1000);
      const deltaFromEndSec = Math.round((file.mtimeMs - call.endedAtMs) / 1000);
      const withinWindow = file.mtimeMs >= windowStart && file.mtimeMs <= windowEnd;
      const timeScore = withinWindow
        ? Math.max(10, 100 - Math.min(90, Math.abs(deltaFromEndSec) * 0.7))
        : 0;

      const fileDigits = file.name.replace(/\D/g, '');
      const numberMatch =
        targetDigits.length >= 7 &&
        (fileDigits.includes(targetDigits) || fileDigits.includes(targetDigits.slice(-8)));

      let durationBonus = 0;
      if (call.durationSec > 0 && file.durationSec > 0) {
        const diff = Math.abs(call.durationSec - file.durationSec);
        if (diff <= 5) durationBonus = 15;
        else if (diff <= 15) durationBonus = 8;
      }

      let totalScore = 0;
      let reason = '';
      if (withinWindow) {
        totalScore = timeScore + durationBonus + (numberMatch ? 20 : 0);
        reason = numberMatch
          ? `Matched window (${deltaFromEndSec}s) + phone suffix`
          : `Matched window (${deltaFromEndSec}s from call end)`;
      } else if (numberMatch && Math.abs(deltaFromEndSec) <= 300) {
        totalScore = 45 + durationBonus;
        reason = `Matched by phone number in filename (${deltaFromEndSec}s)`;
      } else {
        reason = `Outside window (${deltaFromEndSec}s)`;
      }

      return {
        file,
        withinWindow,
        deltaFromStartSec,
        deltaFromEndSec,
        timeScore: Math.round(timeScore),
        numberMatch,
        totalScore: Math.round(totalScore),
        reason,
        selected: false,
      };
    })
    .sort((a, b) => b.totalScore - a.totalScore);

  const winner = candidates.find((c) => c.totalScore > 0) || null;
  if (!winner) {
    return {
      matched: false,
      matchedBy: null,
      selectedFile: null,
      confidenceNote: 'No recording matched within +120s window or by phone number.',
      candidates,
    };
  }

  winner.selected = true;
  return {
    matched: true,
    matchedBy: winner.withinWindow ? 'time' : 'number',
    selectedFile: winner.file,
    confidenceNote: winner.reason,
    candidates,
  };
}

/**
 * Copies matched OEM file into app-private storage so background upload
 * remains reliable even if the user cleans external storage.
 */
export async function copyRecordingToAppStorage(
  sourcePath: string,
  callId: string
): Promise<string> {
  return LeadLineCallRecording.copyToAppStorage(sourcePath, callId);
}

/**
 * Fallback when recording is missing: lets the executive pick the file manually.
 */
export async function pickRecordingManually(callId: string): Promise<{
  localPath: string;
  fileName: string;
  sizeBytes: number;
  mimeType: string;
} | null> {
  const [picked] = await pick({
    type: [types.audio],
    allowMultiSelection: false,
  });
  if (!picked?.uri) return null;

  const localPath = await LeadLineCallRecording.copyToAppStorage(picked.uri, callId);
  return {
    localPath,
    fileName: picked.name || `manual_${callId}.m4a`,
    sizeBytes: picked.size || 0,
    mimeType: picked.type || 'audio/mp4',
  };
}
