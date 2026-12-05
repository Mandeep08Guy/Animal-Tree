/**
 * TerraFauna // Client-Side Bioacoustic DSP & Microphone Capture
 * Real radix-2 FFT spectral feature extraction, frequency band matching,
 * and browser MediaRecorder capture with automatic track cleanup.
 */

const FFT_SIZE = 2048;

function fftRadix2(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const stepAngle = (-2 * Math.PI) / len;
    const wCosStep = Math.cos(stepAngle);
    const wSinStep = Math.sin(stepAngle);
    for (let start = 0; start < n; start += len) {
      let wCos = 1;
      let wSin = 0;
      for (let k = 0; k < half; k++) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const tRe = wCos * re[oddIdx] - wSin * im[oddIdx];
        const tIm = wCos * im[oddIdx] + wSin * re[oddIdx];
        re[oddIdx] = re[evenIdx] - tRe;
        im[oddIdx] = im[evenIdx] - tIm;
        re[evenIdx] += tRe;
        im[evenIdx] += tIm;
        const nextCos = wCos * wCosStep - wSin * wSinStep;
        wSin = wCos * wSinStep + wSin * wCosStep;
        wCos = nextCos;
      }
    }
  }
}

export function formatHz(hz) {
  const val = Math.round(Number(hz) || 0);
  if (val >= 1000) {
    const khz = val / 1000;
    return `${khz >= 10 ? khz.toFixed(1) : khz.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')} kHz`;
  }
  return `${Math.max(1, val)} Hz`;
}

export function formatFrequencyBand(minHz, maxHz) {
  const lo = Math.max(1, Math.round(Number(minHz) || 0));
  const hi = Math.max(lo, Math.round(Number(maxHz) || lo));
  if (hi - lo < 15) return formatHz(lo);
  return `${formatHz(lo)} - ${formatHz(hi)}`;
}

/**
 * Pure PCM FFT analyzer (usable both on decoded AudioBuffers and unit tests)
 */
export function analyzePcmSignal(samples, sampleRate = 44100) {
  if (!samples || samples.length === 0 || !sampleRate) {
    return null;
  }

  const length = samples.length;
  const durationSec = length / sampleRate;
  const hop = FFT_SIZE >> 1;
  const windowFn = new Float32Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    windowFn[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
  }

  const halfBins = FFT_SIZE >> 1;
  const frameRms = [];
  const frameStarts = [];

  for (let start = 0; start < length; start += hop) {
    let sumSq = 0;
    const limit = Math.min(FFT_SIZE, length - start);
    for (let i = 0; i < limit; i++) {
      const v = samples[start + i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, limit));
    frameRms.push(rms);
    frameStarts.push(start);
    if (start + FFT_SIZE >= length) break;
  }

  const maxRms = frameRms.reduce((acc, v) => Math.max(acc, v), 0);
  if (maxRms <= 1e-6) {
    return {
      durationSec: Number(durationSec.toFixed(2)),
      dominantHz: 0,
      minHz: 0,
      maxHz: 0,
      bandwidthHz: 0,
      centroidHz: 0,
      pulseRatePerSec: 0,
      peakRms: 0,
      label: 'Silent clip'
    };
  }

  const activeThreshold = maxRms * 0.16;
  const avgMag = new Float64Array(halfBins);
  let activeFrames = 0;

  const re = new Float64Array(FFT_SIZE);
  const im = new Float64Array(FFT_SIZE);

  for (let fIdx = 0; fIdx < frameStarts.length; fIdx++) {
    if (frameRms[fIdx] < activeThreshold) continue;
    activeFrames += 1;
    const start = frameStarts[fIdx];
    re.fill(0);
    im.fill(0);
    const limit = Math.min(FFT_SIZE, length - start);
    for (let i = 0; i < limit; i++) {
      re[i] = samples[start + i] * windowFn[i];
    }
    fftRadix2(re, im);
    for (let bin = 1; bin < halfBins; bin++) {
      avgMag[bin] += Math.hypot(re[bin], im[bin]);
    }
  }

  if (activeFrames === 0) activeFrames = 1;

  const hzPerBin = sampleRate / FFT_SIZE;
  const minBin = Math.max(1, Math.floor(20 / hzPerBin));
  const maxBin = Math.min(halfBins - 2, Math.ceil(16000 / hzPerBin));

  let peakBin = minBin;
  let peakVal = 0;
  let weightedSum = 0;
  let totalMag = 0;

  for (let bin = minBin; bin <= maxBin; bin++) {
    const mag = avgMag[bin] / activeFrames;
    avgMag[bin] = mag;
    const freq = bin * hzPerBin;
    weightedSum += freq * mag;
    totalMag += mag;
    if (mag > peakVal) {
      peakVal = mag;
      peakBin = bin;
    }
  }

  // Quadratic interpolation around peak bin for sub-bin accuracy
  const left = avgMag[Math.max(1, peakBin - 1)] || 0;
  const center = avgMag[peakBin] || 0;
  const right = avgMag[Math.min(halfBins - 1, peakBin + 1)] || 0;
  const denom = left - 2 * center + right;
  const binOffset = Math.abs(denom) > 1e-12 ? (0.5 * (left - right)) / denom : 0;
  const dominantHz = Math.max(15, (peakBin + Math.max(-0.5, Math.min(0.5, binOffset))) * hzPerBin);

  const centroidHz = totalMag > 0 ? weightedSum / totalMag : dominantHz;

  // Spectral band carrying at least 22% of peak spectral energy
  const bandThreshold = peakVal * 0.22;
  let lowBin = peakBin;
  let highBin = peakBin;
  for (let bin = minBin; bin <= maxBin; bin++) {
    if (avgMag[bin] >= bandThreshold) {
      lowBin = bin;
      break;
    }
  }
  for (let bin = maxBin; bin >= minBin; bin--) {
    if (avgMag[bin] >= bandThreshold) {
      highBin = bin;
      break;
    }
  }

  const minHz = Math.max(15, Math.round(lowBin * hzPerBin));
  const maxHz = Math.max(minHz + 10, Math.round(highBin * hzPerBin));
  const bandwidthHz = Math.max(0, maxHz - minHz);

  // Count distinct amplitude-envelope pulses per second
  let pulses = 0;
  const pulseHigh = maxRms * 0.35;
  let above = false;
  for (let i = 0; i < frameRms.length; i++) {
    if (!above && frameRms[i] >= pulseHigh) {
      pulses += 1;
      above = true;
    } else if (above && frameRms[i] < pulseHigh * 0.55) {
      above = false;
    }
  }
  const pulseRatePerSec = durationSec > 0 ? Number((pulses / durationSec).toFixed(2)) : 0;

  return {
    durationSec: Number(durationSec.toFixed(2)),
    dominantHz: Math.round(dominantHz),
    minHz,
    maxHz,
    bandwidthHz,
    centroidHz: Math.round(centroidHz),
    pulseRatePerSec,
    peakRms: Number(maxRms.toFixed(4)),
    label: formatFrequencyBand(minHz, maxHz)
  };
}

/**
 * Decode Blob/File or fetch audio URL in browser and run spectral analysis
 */
export async function analyzeAudioSource(sourceInput) {
  const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtxClass) {
    throw new Error('Web Audio decoding is unavailable in this browser.');
  }

  let arrayBuffer;
  if (sourceInput instanceof Blob) {
    arrayBuffer = await sourceInput.arrayBuffer();
  } else if (typeof sourceInput === 'string' && sourceInput.trim()) {
    const res = await fetch(sourceInput);
    if (!res.ok) throw new Error('Could not load audio stream for spectral analysis.');
    arrayBuffer = await res.arrayBuffer();
  } else {
    throw new Error('No audio clip provided for analysis.');
  }

  const ctx = new AudioCtxClass();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const numChannels = audioBuffer.numberOfChannels || 1;
    const length = audioBuffer.length;
    const mono = new Float32Array(length);
    for (let ch = 0; ch < numChannels; ch++) {
      const chData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        mono[i] += chData[i] / numChannels;
      }
    }
    return analyzePcmSignal(mono, audioBuffer.sampleRate);
  } finally {
    try { await ctx.close(); } catch {}
  }
}

/**
 * Parse species frequency strings such as "35 Hz - 350 Hz" or "1.4 kHz - 6.8 kHz"
 */
export function parseFrequencyRange(rangeText, fallbackF0 = 0) {
  const text = String(rangeText || '');
  const matches = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(khz|hz)?/gi)];
  const parsed = [];
  for (const m of matches) {
    let val = parseFloat(m[1]);
    if (!Number.isFinite(val)) continue;
    const unit = (m[2] || '').toLowerCase();
    if (unit === 'khz') val *= 1000;
    else if (!unit && val < 25 && /khz/i.test(text)) val *= 1000;
    parsed.push(val);
  }
  if (parsed.length >= 2) {
    const lo = Math.min(parsed[0], parsed[1]);
    const hi = Math.max(parsed[0], parsed[1]);
    return { minHz: lo, maxHz: hi, centerHz: Math.sqrt(Math.max(1, lo) * Math.max(1, hi)) };
  }
  if (parsed.length === 1) {
    const v = parsed[0];
    return { minHz: v * 0.75, maxHz: v * 1.35, centerHz: v };
  }
  if (fallbackF0 > 0) {
    return { minHz: fallbackF0 * 0.75, maxHz: fallbackF0 * 1.5, centerHz: fallbackF0 };
  }
  return null;
}

/**
 * Compare measured FFT signature against cataloged species with acoustic records
 */
export function rankSpeciesByAcousticMatch(features, catalog, limit = 5) {
  if (!features || !features.dominantHz || !Array.isArray(catalog)) return [];

  const qPeak = Math.max(15, features.dominantHz);
  const qMin = Math.max(15, features.minHz || qPeak * 0.78);
  const qMax = Math.max(qMin + 10, features.maxHz || qPeak * 1.25);
  const qLogPeak = Math.log2(qPeak);
  const qLogMin = Math.log2(qMin);
  const qLogMax = Math.log2(qMax);

  const scored = [];
  for (const sp of catalog) {
    const bio = sp?.bioacoustics;
    if (!bio || !bio.originalAudioUrl) continue;
    const band = parseFrequencyRange(bio.frequencyRangeHz, bio.fundamentalFrequencyHz || 0);
    if (!band) continue;

    const sMin = Math.max(15, band.minHz);
    const sMax = Math.max(sMin + 10, band.maxHz);
    const sLogMin = Math.log2(sMin);
    const sLogMax = Math.log2(sMax);
    const sLogCenter = Math.log2(Math.max(15, band.centerHz));
    const f0Log = bio.fundamentalFrequencyHz ? Math.log2(Math.max(15, bio.fundamentalFrequencyHz)) : sLogCenter;

    // 1. Sub-range inclusion + edge distance (0 when peak lies inside target vocal band)
    const inRange = qPeak >= sMin * 0.9 && qPeak <= sMax * 1.1;
    const edgeDist = qLogPeak < sLogMin ? (sLogMin - qLogPeak) : (qLogPeak > sLogMax ? (qLogPeak - sLogMax) : 0);
    const centerDist = Math.min(Math.abs(qLogPeak - sLogCenter), Math.abs(qLogPeak - f0Log));

    // 2. Log-frequency Jaccard IoU (penalizes multi-octave broad ranges from crowding out tight matches)
    const inter = Math.max(0, Math.min(qLogMax, sLogMax) - Math.max(qLogMin, sLogMin));
    const union = Math.max(0.35, Math.max(qLogMax, sLogMax) - Math.min(qLogMin, sLogMin));
    const iou = inter / union;

    const edgeFit = Math.max(0, 1 - edgeDist / 2.4);
    const peakProx = Math.max(0, 1 - centerDist / 2.8);

    const rawScore = 0.42 * edgeFit + 0.34 * iou + 0.24 * peakProx;
    const scorePercent = Math.max(5, Math.min(95, Math.round(rawScore * 95)));

    scored.push({
      species: sp,
      scorePercent,
      targetRange: bio.frequencyRangeHz || formatHz(bio.fundamentalFrequencyHz || band.centerHz),
      inRange
    });
  }

  scored.sort((a, b) => b.scorePercent - a.scorePercent);
  return scored.slice(0, limit);
}

export function isMicRecordingSupported() {
  return Boolean(
    typeof navigator !== 'undefined' &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

/**
 * Lightweight browser microphone capture returning a ready-to-save File clip
 */
export function createMicRecorder({ onTick, onLevel } = {}) {
  let stream = null;
  let recorder = null;
  let chunks = [];
  let timerId = null;
  let rafId = null;
  let audioCtx = null;
  let startTime = 0;

  const cleanupStreams = () => {
    if (timerId) { clearInterval(timerId); timerId = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (stream) {
      stream.getTracks().forEach((t) => {
        try { t.stop(); } catch {}
      });
      stream = null;
    }
    if (audioCtx) {
      try { audioCtx.close(); } catch {}
      audioCtx = null;
    }
  };

  return {
    async start() {
      if (!isMicRecordingSupported()) {
        throw new Error('Microphone recording is not supported in this browser.');
      }
      chunks = [];
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4'
      ];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      if (typeof onLevel === 'function') {
        const AudioCtxClass = window.AudioContext || window.webkitAudioContext;
        if (AudioCtxClass) {
          audioCtx = new AudioCtxClass();
          const src = audioCtx.createMediaStreamSource(stream);
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          const buf = new Uint8Array(analyser.frequencyBinCount);
          const pump = () => {
            if (!stream) return;
            analyser.getByteTimeDomainData(buf);
            let peak = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = Math.abs((buf[i] - 128) / 128);
              if (v > peak) peak = v;
            }
            onLevel(Math.min(1, peak * 1.8));
            rafId = requestAnimationFrame(pump);
          };
          rafId = requestAnimationFrame(pump);
        }
      }

      startTime = Date.now();
      if (typeof onTick === 'function') {
        onTick(0);
        timerId = setInterval(() => {
          onTick(Math.max(0, Math.floor((Date.now() - startTime) / 1000)));
        }, 250);
      }

      recorder.start();
    },

    stop() {
      return new Promise((resolve, reject) => {
        if (!recorder || recorder.state === 'inactive') {
          cleanupStreams();
          reject(new Error('No active recording.'));
          return;
        }
        recorder.onstop = () => {
          const mimeType = recorder.mimeType || 'audio/webm';
          const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
          const blob = new Blob(chunks, { type: mimeType });
          const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const file = new File([blob], `field-recording-${stamp}.${ext}`, { type: mimeType });
          cleanupStreams();
          resolve(file);
        };
        recorder.onerror = (e) => {
          cleanupStreams();
          reject(e?.error || new Error('Microphone recording failed.'));
        };
        try {
          recorder.stop();
        } catch (err) {
          cleanupStreams();
          reject(err);
        }
      });
    },

    cancel() {
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        try { recorder.stop(); } catch {}
      }
      cleanupStreams();
    }
  };
}
