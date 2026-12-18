import type {
  DeviceCallLogEntry,
  MatchCandidateDebug,
  MatchResult,
  ScannedAudioFile,
} from '../types/callRecording.ts';

export const RECORDING_WINDOW_TOLERANCE_MS = 2 * 60 * 1000; // +2 minutes tolerance

const SUPPORTED_AUDIO_EXT = /\.(m4a|mp3|amr|wav|aac|3gp|ogg)$/i;

/**
 * Normalizes any phone string to its trailing 10 digits for reliable
 * matching across +91 / 0-prefixed / hyphenated OEM dialer filenames.
 */
export function normalizePhoneDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits;
}

export function isSupportedAudioFilename(name: string): boolean {
  return SUPPORTED_AUDIO_EXT.test(name.trim());
}

/**
 * Matches a device CallLog entry to the best call recording file found
 * in the configured OEM folder.
 *
 * Rules:
 * 1. Only consider files modified/created within:
 *    [callStartMs - 15s clock drift, callEndMs + 120s tolerance].
 * 2. Prioritize time proximity first (closest to call end time / duration match).
 * 3. Use phone number in filename as a secondary signal / tie-breaker,
 *    or fallback match if time window is slightly off (within +/- 5 min)
 *    and filename explicitly contains the last 10 digits of the phone number.
 */
export function matchRecordingToCall(
  call: {
    phone: string;
    startedAtMs: number;
    endedAtMs: number;
    durationSec: number;
  },
  files: ScannedAudioFile[],
  toleranceMs = RECORDING_WINDOW_TOLERANCE_MS
): MatchResult {
  const normalizedTarget = normalizePhoneDigits(call.phone);
  const windowStartMs = call.startedAtMs - 15_000; // 15s allowance for recorder startup
  const windowEndMs = call.endedAtMs + toleranceMs;

  const audioFiles = files.filter((f) => isSupportedAudioFilename(f.name) && f.sizeBytes > 0);

  const candidates: MatchCandidateDebug[] = audioFiles.map((file) => {
    const deltaFromStartSec = Math.round((file.mtimeMs - call.startedAtMs) / 1000);
    const deltaFromEndSec = Math.round((file.mtimeMs - call.endedAtMs) / 1000);
    const withinWindow = file.mtimeMs >= windowStartMs && file.mtimeMs <= windowEndMs;

    // OEM recorders write mtime when the file closes (around callEndMs)
    const absEndDeltaSec = Math.abs(deltaFromEndSec);
    const timeScore = withinWindow ? Math.max(10, 100 - Math.min(90, absEndDeltaSec * 0.7)) : 0;

    // Check if normalized phone digits appear in filename
    const fileDigits = file.name.replace(/\D/g, '');
    const numberMatch =
      normalizedTarget.length >= 7 &&
      (fileDigits.includes(normalizedTarget) ||
        (normalizedTarget.length === 10 && fileDigits.includes(normalizedTarget.slice(-8))));

    // Duration proximity bonus when audio metadata duration is available
    let durationBonus = 0;
    if (call.durationSec > 0 && file.durationSec > 0) {
      const durDiff = Math.abs(call.durationSec - file.durationSec);
      if (durDiff <= 5) durationBonus = 15;
      else if (durDiff <= 15) durationBonus = 8;
    }

    // Total score prioritizes time window first, number second
    let totalScore = 0;
    let reason = '';

    if (withinWindow) {
      totalScore = timeScore + durationBonus + (numberMatch ? 20 : 0);
      reason = numberMatch
        ? `Within window (${deltaFromEndSec >= 0 ? '+' : ''}${deltaFromEndSec}s from call end) and filename contains number`
        : `Within window (${deltaFromEndSec >= 0 ? '+' : ''}${deltaFromEndSec}s from call end)`;
    } else if (numberMatch && Math.abs(deltaFromEndSec) <= 300) {
      // Fallback: outside 2m window (up to 5m), but exact phone number present in filename
      totalScore = 45 + durationBonus;
      reason = `Outside 2m window (${deltaFromEndSec}s), matched by phone number in filename`;
    } else {
      reason = `Outside time window (${deltaFromEndSec}s from call end)`;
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
  });

  candidates.sort((a, b) => b.totalScore - a.totalScore);

  const winner = candidates.find((c) => c.totalScore > 0) || null;
  if (winner) {
    winner.selected = true;
    const matchedBy = winner.withinWindow ? 'time' : 'number';
    return {
      matched: true,
      matchedBy,
      selectedFile: winner.file,
      confidenceNote: winner.reason,
      candidates,
    };
  }

  return {
    matched: false,
    matchedBy: null,
    selectedFile: null,
    confidenceNote:
      audioFiles.length === 0
        ? 'No audio files found in configured recording folder.'
        : `Scanned ${audioFiles.length} file(s); none matched time window (+120s) or phone number.`,
    candidates,
  };
}

/**
 * Matches an initiated app call record to an Android CallLog entry
 * by normalized phone suffix and start time proximity.
 */
export function matchCallLogEntry(
  initiatedCall: { phone: string; startedAtMs: number },
  entries: DeviceCallLogEntry[]
): DeviceCallLogEntry | null {
  const target = normalizePhoneDigits(initiatedCall.phone);
  const matching = entries
    .filter((entry) => {
      if (entry.callType !== 'OUTGOING') return false;
      const entryNorm = normalizePhoneDigits(entry.phoneNumber);
      const phoneMatches = entryNorm === target || entryNorm.endsWith(target.slice(-8));
      const deltaMs = entry.startedAtMs - initiatedCall.startedAtMs;
      // Dialer opens 0s..45s after app POST /calls
      return phoneMatches && deltaMs >= -15_000 && deltaMs <= 90_000;
    })
    .sort(
      (a, b) =>
        Math.abs(a.startedAtMs - initiatedCall.startedAtMs) -
        Math.abs(b.startedAtMs - initiatedCall.startedAtMs)
    );

  return matching[0] || null;
}
