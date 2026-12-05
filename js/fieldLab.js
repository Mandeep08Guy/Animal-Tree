/**
 * TerraFauna // Interactive Field Lab & Comparison Engine
 * Provides Blind Acoustic Call ID Quiz, Live Mic/File Acoustic Matcher,
 * 3-Step Trait Identification Key, and Side-by-Side Species Comparison.
 */

import { bioacoustics } from './bioacoustics.js';
import { DECODED_BIOACOUSTIC_DICTIONARY, getUniversalDecodedBioacoustics } from './bioacousticDecoder.js';
import { escapeHtml, sanitizeImageSource, sanitizeAudioSource, resolvePlayableAudioSource } from './customSpeciesStore.js';
import { fieldStore } from './fieldStore.js';
import {
  analyzeAudioSource,
  rankSpeciesByAcousticMatch,
  isMicRecordingSupported,
  createMicRecorder,
  formatHz
} from './soundAnalyzer.js';

export function computeSharedTaxonSummary(spA, spB) {
  const ranks = ['kingdom', 'phylum', 'class', 'order', 'family', 'genus'];
  const taxA = spA?.taxonomy || {};
  const taxB = spB?.taxonomy || {};
  const shared = [];
  let divergedAt = 'Species';
  for (const r of ranks) {
    const a = String(taxA[r] || '').trim();
    const b = String(taxB[r] || '').trim();
    if (a && b && a.toLowerCase() === b.toLowerCase()) {
      shared.push(`${r[0].toUpperCase() + r.slice(1)}: ${a}`);
    } else {
      divergedAt = r[0].toUpperCase() + r.slice(1);
      break;
    }
  }
  return { shared, divergedAt };
}

export class FieldLabController {
  constructor({ getCatalog, onInspectSpecies, onPlaySpecies, onTransferAudioToCustom, onSetModalOpen }) {
    this.getCatalog = getCatalog;
    this.onInspectSpecies = onInspectSpecies;
    this.onPlaySpecies = onPlaySpecies;
    this.onTransferAudioToCustom = onTransferAudioToCustom;
    this.onSetModalOpen = onSetModalOpen;

    this.compareIds = [];
    this.quizQuestion = null;
    this.quizAnswered = false;
    this.quizBlobUrl = '';

    this.micRecorder = null;
    this.isRecordingMic = false;
    this.lastMatchedFile = null;
    this.lastMatchPreviewUrl = '';
    this.lastMatchFeatures = null;

    this.keyState = { covering: 'any', diet: 'any', niche: 'any' };
  }

  init() {
    this.setupSubNav();
    this.setupCompareTray();
    this.setupCallQuiz();
    this.setupSoundMatcher();
    this.setupTraitKey();
  }

  onLabTabActivated() {
    if (!this.quizQuestion) {
      this.nextQuizRound();
    } else {
      this.attachQuizCanvases();
    }
    this.renderTraitKeyResults();
  }

  onModalClosed(modalId) {
    if (modalId === 'compare-modal') {
      bioacoustics.stopAudio();
    }
  }

  /* -------------------------------------------------------------
     SUB-NAVIGATION INSIDE FIELD LAB
  ------------------------------------------------------------- */
  setupSubNav() {
    const btns = document.querySelectorAll('#field-lab-subnav .lab-sub-btn');
    const panes = document.querySelectorAll('.lab-subpane');
    btns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-lab-pane');
        btns.forEach((b) => b.classList.toggle('active', b === btn));
        panes.forEach((p) => p.classList.toggle('active', p.id === target));
        if (target === 'lab-pane-quiz') {
          requestAnimationFrame(() => this.attachQuizCanvases());
        } else {
          bioacoustics.stopVisualizerLoop();
        }
        if (target === 'lab-pane-key') {
          this.renderTraitKeyResults();
        }
      });
    });
  }

  /* -------------------------------------------------------------
     SIDE-BY-SIDE SPECIES COMPARISON
  ------------------------------------------------------------- */
  setupCompareTray() {
    const openBtn = document.getElementById('btn-open-compare-modal');
    const clearBtn = document.getElementById('btn-clear-compare-tray');
    const compareModal = document.getElementById('compare-modal');
    const closeCompareX = document.getElementById('compare-close-x');

    if (openBtn) {
      openBtn.addEventListener('click', () => this.openCompareModal());
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', () => this.clearCompare());
    }
    if (closeCompareX && compareModal) {
      closeCompareX.addEventListener('click', () => this.onSetModalOpen(compareModal, false));
      compareModal.addEventListener('click', (e) => {
        if (e.target === compareModal) this.onSetModalOpen(compareModal, false);
      });
    }
    this.syncCompareTrayUi();
  }

  isInCompare(speciesId) {
    return this.compareIds.includes(speciesId);
  }

  toggleCompare(speciesId) {
    if (!speciesId) return false;
    if (this.compareIds.includes(speciesId)) {
      this.compareIds = this.compareIds.filter((id) => id !== speciesId);
    } else {
      if (this.compareIds.length >= 2) {
        this.compareIds.shift();
      }
      this.compareIds.push(speciesId);
    }
    this.syncCompareTrayUi();
    return this.isInCompare(speciesId);
  }

  clearCompare() {
    this.compareIds = [];
    this.syncCompareTrayUi();
  }

  syncCompareTrayUi() {
    const tray = document.getElementById('compare-tray-bar');
    const summaryEl = document.getElementById('compare-tray-names');
    const openBtn = document.getElementById('btn-open-compare-modal');
    if (!tray || !summaryEl || !openBtn) return;

    if (this.compareIds.length === 0) {
      tray.style.display = 'none';
      document.body.classList.remove('has-compare-tray');
      return;
    }

    const catalog = this.getCatalog();
    const names = this.compareIds
      .map((id) => catalog.find((s) => (s.id === id || s.scientificName === id))?.commonName)
      .filter(Boolean);

    if (names.length === 0) {
      this.compareIds = [];
      tray.style.display = 'none';
      document.body.classList.remove('has-compare-tray');
      return;
    }

    tray.style.display = 'flex';
    document.body.classList.add('has-compare-tray');
    summaryEl.textContent = names.length === 2
      ? `${names[0]} vs ${names[1]}`
      : `${names[0]} · Pick 1 more to compare`;
    openBtn.disabled = names.length < 2;
    openBtn.textContent = names.length === 2 ? 'Compare Side by Side' : 'Need 2 Species';
  }

  openCompareModal() {
    if (this.compareIds.length < 2) return;
    const catalog = this.getCatalog();
    const spA = catalog.find((s) => s.id === this.compareIds[0] || s.scientificName === this.compareIds[0]);
    const spB = catalog.find((s) => s.id === this.compareIds[1] || s.scientificName === this.compareIds[1]);
    if (!spA || !spB) return;

    const modalEl = document.getElementById('compare-modal');
    const bodyEl = document.getElementById('compare-modal-body');
    if (!modalEl || !bodyEl) return;

    const { shared, divergedAt } = computeSharedTaxonSummary(spA, spB);
    const imgA = sanitizeImageSource(spA.wikipediaImage || '') || '';
    const imgB = sanitizeImageSource(spB.wikipediaImage || '') || '';
    const audioA = sanitizeAudioSource(spA.bioacoustics?.originalAudioUrl || '');
    const audioB = sanitizeAudioSource(spB.bioacoustics?.originalAudioUrl || '');

    const fmtArr = (arr, fallback = '—') => (Array.isArray(arr) && arr.length > 0 ? arr.join(', ') : fallback);
    const rows = [
      ['Taxonomy', `${spA.taxonomy?.class || '—'} · ${spA.taxonomy?.order || '—'}`, `${spB.taxonomy?.class || '—'} · ${spB.taxonomy?.order || '—'}`],
      ['Family', spA.taxonomy?.family || '—', spB.taxonomy?.family || '—'],
      ['IUCN Status', spA.iucnStatus || 'LC', spB.iucnStatus || 'LC'],
      ['Native Regions', fmtArr(spA.tropicalHabitat?.nativeRegions), fmtArr(spB.tropicalHabitat?.nativeRegions)],
      ['Biomes', fmtArr(spA.tropicalHabitat?.biomes), fmtArr(spB.tropicalHabitat?.biomes)],
      ['Climate', spA.tropicalHabitat?.temperatureRange || '—', spB.tropicalHabitat?.temperatureRange || '—'],
      ['Trophic Role', spA.dietAndTrophic?.trophicLevel || spA.dietAndTrophic?.dietCategory || '—', spB.dietAndTrophic?.trophicLevel || spB.dietAndTrophic?.dietCategory || '—'],
      ['Integument', spA.anatomyAndPhysiology?.integument || '—', spB.anatomyAndPhysiology?.integument || '—'],
      ['Thermoregulation', spA.anatomyAndPhysiology?.thermoregulation || '—', spB.anatomyAndPhysiology?.thermoregulation || '—'],
      ['Activity & Social', spA.ethologyAndSocial?.activityRhythm || spA.ethologyAndSocial?.socialStructure || '—', spB.ethologyAndSocial?.activityRhythm || spB.ethologyAndSocial?.socialStructure || '—'],
      ['Vocal Range', spA.bioacoustics?.frequencyRangeHz || '—', spB.bioacoustics?.frequencyRangeHz || '—']
    ];

    bodyEl.innerHTML = `
      <div class="compare-lineage-banner">
        <strong>Shared Lineage:</strong> ${escapeHtml(shared.length > 0 ? shared.join(' → ') : 'Animalia')} · <span>Diverges at ${escapeHtml(divergedAt)}</span>
      </div>

      <div class="compare-heads-grid">
        ${[
          { sp: spA, img: imgA, hasAudio: Boolean(audioA) },
          { sp: spB, img: imgB, hasAudio: Boolean(audioB) }
        ].map(({ sp, img, hasAudio }) => {
          const spKey = escapeHtml(sp.id || sp.scientificName);
          return `
            <div class="compare-species-head">
              ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(sp.commonName)}" class="compare-head-img" onerror="this.style.display='none'">` : ''}
              <div class="compare-head-meta">
                <h4>${escapeHtml(sp.commonName)}</h4>
                <p><em>${escapeHtml(sp.scientificName || '')}</em></p>
                <div class="compare-head-actions">
                  <button type="button" class="custom-mini-btn btn-compare-inspect" data-id="${spKey}">Inspect</button>
                  ${hasAudio ? `<button type="button" class="custom-mini-btn btn-compare-play" data-id="${spKey}">Play Call</button>` : ''}
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="compare-matrix">
        ${rows.map(([label, valA, valB]) => `
          <div class="compare-matrix-row">
            <div class="compare-matrix-label">${escapeHtml(label)}</div>
            <div class="compare-matrix-cell">${escapeHtml(valA)}</div>
            <div class="compare-matrix-cell">${escapeHtml(valB)}</div>
          </div>
        `).join('')}
      </div>
    `;

    bodyEl.querySelectorAll('.btn-compare-inspect').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        this.onSetModalOpen(modalEl, false);
        this.onInspectSpecies(id);
      });
    });

    bodyEl.querySelectorAll('.btn-compare-play').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onPlaySpecies(btn.getAttribute('data-id'));
      });
    });

    this.onSetModalOpen(modalEl, true);
  }

  /* -------------------------------------------------------------
     TOOL 1: BLIND WILDLIFE CALL ID QUIZ
  ------------------------------------------------------------- */
  setupCallQuiz() {
    const playBtn = document.getElementById('btn-quiz-play');
    const nextBtn = document.getElementById('btn-quiz-next');
    const resetStatsBtn = document.getElementById('btn-quiz-reset-stats');

    if (playBtn) {
      playBtn.addEventListener('click', () => this.playCurrentQuizCall());
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => this.nextQuizRound());
    }
    if (resetStatsBtn) {
      resetStatsBtn.addEventListener('click', () => {
        fieldStore.resetQuizStats();
        this.renderQuizStats();
      });
    }
    this.renderQuizStats();
  }

  getQuizPool() {
    return this.getCatalog().filter((sp) => {
      const url = sanitizeAudioSource(sp?.bioacoustics?.originalAudioUrl || '');
      return Boolean(url);
    });
  }

  attachQuizCanvases() {
    const osc = document.getElementById('quiz-canvas-oscilloscope');
    const spec = document.getElementById('quiz-canvas-spectrogram');
    if (osc && spec) {
      osc.dataset.speciesId = 'quiz-mystery';
      spec.dataset.speciesId = 'quiz-mystery';
      bioacoustics.attachCanvases(osc, spec);
    }
  }

  renderQuizStats() {
    const stats = fieldStore.loadQuizStats();
    const el = document.getElementById('quiz-stats-strip');
    if (!el) return;
    const acc = stats.played > 0 ? Math.round((stats.correct / stats.played) * 100) : 0;
    el.textContent = `Score: ${stats.correct}/${stats.played} (${acc}%) · Streak: ${stats.streak} · Best: ${stats.bestStreak}`;
  }

  nextQuizRound() {
    bioacoustics.stopAudio();
    if (this.quizBlobUrl) {
      try { URL.revokeObjectURL(this.quizBlobUrl); } catch {}
      this.quizBlobUrl = '';
    }

    const pool = this.getQuizPool();
    const optionsEl = document.getElementById('quiz-options-grid');
    const clueEl = document.getElementById('quiz-clues-bar');
    const feedbackEl = document.getElementById('quiz-feedback-box');

    if (pool.length < 4) {
      if (optionsEl) optionsEl.innerHTML = `<p class="custom-empty-state">Need at least 4 species with audio recordings.</p>`;
      return;
    }

    const prevId = this.quizQuestion?.answer?.id;
    let answer = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 4 && answer.id === prevId) {
      answer = pool[(pool.indexOf(answer) + 1) % pool.length];
    }

    // Prefer distractors across varied frequency or nearby taxa for fun challenge
    const others = pool.filter((s) => s.id !== answer.id);
    others.sort(() => Math.random() - 0.5);
    const choices = [answer, ...others.slice(0, 3)].sort(() => Math.random() - 0.5);

    this.quizQuestion = { answer, choices };
    this.quizAnswered = false;

    if (clueEl) {
      const freq = answer.bioacoustics?.frequencyRangeHz || `${answer.bioacoustics?.fundamentalFrequencyHz || 440} Hz`;
      const biome = answer.tropicalHabitat?.biomes?.[0] || answer.tropicalHabitat?.nativeRegions?.[0] || 'Wildlife Habitat';
      const cls = answer.taxonomy?.class || 'Animalia';
      clueEl.innerHTML = `
        <span class="lab-clue-pill">Spectrum: ${escapeHtml(freq)}</span>
        <span class="lab-clue-pill">Class: ${escapeHtml(cls)}</span>
        <span class="lab-clue-pill">Biome: ${escapeHtml(biome)}</span>
      `;
    }

    if (feedbackEl) {
      feedbackEl.style.display = 'none';
      feedbackEl.innerHTML = '';
    }

    if (optionsEl) {
      optionsEl.innerHTML = choices.map((sp) => `
        <button type="button" class="quiz-option-btn" data-choice-id="${escapeHtml(sp.id)}">
          <span class="quiz-option-name">${escapeHtml(sp.commonName)}</span>
          <span class="quiz-option-sci">${escapeHtml(sp.scientificName || sp.taxonomy?.class || '')}</span>
        </button>
      `).join('');

      optionsEl.querySelectorAll('.quiz-option-btn').forEach((btn) => {
        btn.addEventListener('click', () => this.handleQuizGuess(btn.getAttribute('data-choice-id')));
      });
    }

    this.attachQuizCanvases();
  }

  async playCurrentQuizCall() {
    if (!this.quizQuestion?.answer) return;
    const target = this.quizQuestion.answer;
    const rawUrl = sanitizeAudioSource(target.bioacoustics?.originalAudioUrl || '');
    if (!rawUrl) return;

    this.attachQuizCanvases();
    bioacoustics.initAudio();

    const resolved = await resolvePlayableAudioSource(rawUrl);
    if (!resolved.url) return;
    if (this.quizBlobUrl) {
      try { URL.revokeObjectURL(this.quizBlobUrl); } catch {}
      this.quizBlobUrl = '';
    }
    if (resolved.isBlob) this.quizBlobUrl = resolved.url;

    const statusEl = document.getElementById('quiz-audio-status');
    if (statusEl) statusEl.textContent = 'Playing sample...';

    // Important: keep commonName hidden as "Mystery Call" before guessing so audio bar doesn't spoil answer!
    const metaLabel = this.quizAnswered ? target.commonName : 'Mystery Call (Quiz)';
    bioacoustics.playAnimalAudio(
      resolved.url,
      { id: 'quiz-mystery', commonName: metaLabel },
      () => {
        if (statusEl) statusEl.textContent = 'Ready';
      },
      () => {
        if (statusEl) statusEl.textContent = 'Playback unavailable';
      }
    );
  }

  handleQuizGuess(chosenId) {
    if (this.quizAnswered || !this.quizQuestion) return;
    this.quizAnswered = true;
    const answer = this.quizQuestion.answer;
    const isCorrect = chosenId === answer.id;
    fieldStore.recordQuizResult(isCorrect);
    this.renderQuizStats();

    document.querySelectorAll('#quiz-options-grid .quiz-option-btn').forEach((btn) => {
      const cid = btn.getAttribute('data-choice-id');
      btn.disabled = true;
      if (cid === answer.id) btn.classList.add('is-correct');
      else if (cid === chosenId && !isCorrect) btn.classList.add('is-wrong');
    });

    const feedbackEl = document.getElementById('quiz-feedback-box');
    const dec = DECODED_BIOACOUSTIC_DICTIONARY[answer.id] || getUniversalDecodedBioacoustics(answer);
    const imgUrl = sanitizeImageSource(answer.wikipediaImage || '');
    if (feedbackEl) {
      feedbackEl.style.display = 'flex';
      feedbackEl.innerHTML = `
        ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(answer.commonName)}" class="quiz-reveal-img" onerror="this.style.display='none'">` : ''}
        <div class="quiz-reveal-body">
          <div class="quiz-reveal-badge ${isCorrect ? 'is-ok' : 'is-miss'}">
            ${isCorrect ? 'Correct Identification' : `It was ${escapeHtml(answer.commonName)}`}
          </div>
          <p class="quiz-reveal-note">${escapeHtml(answer.bioacoustics?.communicationType || '')} · ${escapeHtml(dec?.headlineTranslation || answer.bioacoustics?.acousticFunction || '')}</p>
          <div class="quiz-reveal-actions">
            <button type="button" class="custom-mini-btn" id="btn-quiz-inspect-answer">Inspect Dossier</button>
          </div>
        </div>
      `;
      document.getElementById('btn-quiz-inspect-answer')?.addEventListener('click', () => {
        this.onInspectSpecies(answer.id);
      });
    }
  }

  /* -------------------------------------------------------------
     TOOL 2: LIVE MIC & FILE ACOUSTIC FREQUENCY MATCHER
  ------------------------------------------------------------- */
  setupSoundMatcher() {
    const recBtn = document.getElementById('btn-matcher-record');
    const fileInput = document.getElementById('matcher-audio-file');
    const uploadBtn = document.getElementById('btn-matcher-upload');
    const statusEl = document.getElementById('matcher-status-text');

    if (recBtn) {
      if (!isMicRecordingSupported()) {
        recBtn.disabled = true;
        recBtn.title = 'Microphone recording unavailable in this browser';
      }
      recBtn.addEventListener('click', () => this.toggleMicRecording());
    }

    if (uploadBtn && fileInput) {
      uploadBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        await this.analyzeAndMatchFile(file);
      });
    }

    if (statusEl && !isMicRecordingSupported()) {
      statusEl.textContent = 'Upload an audio file (.ogg, .wav, .mp3, .webm) to analyze spectrum and rank matching calls.';
    }
  }

  async toggleMicRecording() {
    const recBtn = document.getElementById('btn-matcher-record');
    const timerEl = document.getElementById('matcher-rec-timer');
    const levelBar = document.getElementById('matcher-level-fill');
    const statusEl = document.getElementById('matcher-status-text');

    if (this.isRecordingMic && this.micRecorder) {
      try {
        if (recBtn) recBtn.disabled = true;
        const file = await this.micRecorder.stop();
        this.isRecordingMic = false;
        this.micRecorder = null;
        if (recBtn) {
          recBtn.disabled = false;
          recBtn.classList.remove('is-recording');
          recBtn.textContent = 'Record Mic';
        }
        if (timerEl) timerEl.textContent = '';
        if (levelBar) levelBar.style.width = '0%';
        await this.analyzeAndMatchFile(file);
      } catch (err) {
        this.isRecordingMic = false;
        this.micRecorder = null;
        if (recBtn) {
          recBtn.disabled = false;
          recBtn.classList.remove('is-recording');
          recBtn.textContent = 'Record Mic';
        }
        if (statusEl) statusEl.textContent = err?.message || 'Could not capture audio.';
      }
      return;
    }

    try {
      this.micRecorder = createMicRecorder({
        onTick: (sec) => {
          const m = Math.floor(sec / 60);
          const s = String(sec % 60).padStart(2, '0');
          if (timerEl) timerEl.textContent = `REC ${m}:${s}`;
        },
        onLevel: (lvl) => {
          if (levelBar) levelBar.style.width = `${Math.round(lvl * 100)}%`;
        }
      });
      await this.micRecorder.start();
      this.isRecordingMic = true;
      if (recBtn) {
        recBtn.classList.add('is-recording');
        recBtn.textContent = 'Stop Recording';
      }
      if (statusEl) statusEl.textContent = 'Listening via microphone... Tap Stop Recording when call finishes.';
    } catch (err) {
      this.isRecordingMic = false;
      this.micRecorder = null;
      if (statusEl) statusEl.textContent = err?.message || 'Microphone access was denied or unavailable.';
    }
  }

  async analyzeAndMatchFile(file) {
    const statusEl = document.getElementById('matcher-status-text');
    const metricsEl = document.getElementById('matcher-metrics-card');
    const resultsEl = document.getElementById('matcher-results-list');
    const audioEl = document.getElementById('matcher-preview-player');
    const useCustomBtn = document.getElementById('btn-matcher-send-custom');

    if (statusEl) statusEl.textContent = `Analyzing "${file.name}" spectrum...`;
    try {
      const features = await analyzeAudioSource(file);
      this.lastMatchedFile = file;
      this.lastMatchFeatures = features;
      if (this.lastMatchPreviewUrl) {
        try { URL.revokeObjectURL(this.lastMatchPreviewUrl); } catch {}
      }
      this.lastMatchPreviewUrl = URL.createObjectURL(file);
      if (audioEl) {
        audioEl.src = this.lastMatchPreviewUrl;
        audioEl.style.display = 'block';
      }

      if (metricsEl) {
        metricsEl.style.display = 'block';
        metricsEl.innerHTML = `
          <div class="matcher-metrics-grid">
            <div><span class="decoder-label">Peak Freq</span><strong>${escapeHtml(formatHz(features.dominantHz))}</strong></div>
            <div><span class="decoder-label">Active Band</span><strong>${escapeHtml(features.label)}</strong></div>
            <div><span class="decoder-label">Centroid</span><strong>${escapeHtml(formatHz(features.centroidHz))}</strong></div>
            <div><span class="decoder-label">Pulse Rate</span><strong>${features.pulseRatePerSec} /sec · ${features.durationSec}s</strong></div>
          </div>
        `;
      }

      if (useCustomBtn) {
        useCustomBtn.style.display = 'inline-flex';
        useCustomBtn.onclick = () => {
          this.onTransferAudioToCustom?.(this.lastMatchedFile, features.label);
        };
      }

      const matches = rankSpeciesByAcousticMatch(features, this.getCatalog(), 5);
      if (statusEl) {
        statusEl.textContent = features.dominantHz > 0
          ? `Spectral similarity ranking based on dominant ${formatHz(features.dominantHz)} (${features.label}):`
          : 'Recording had very low audio level; try recording closer or uploading a clearer clip.';
      }

      if (resultsEl) {
        if (matches.length === 0) {
          resultsEl.innerHTML = `<div class="custom-empty-state">No catalog matches found for silent clip.</div>`;
        } else {
          resultsEl.innerHTML = matches.map((m, idx) => {
            const spKey = escapeHtml(m.species.id);
            const imgUrl = sanitizeImageSource(m.species.wikipediaImage || '');
            return `
              <div class="matcher-result-row">
                <span class="matcher-rank">#${idx + 1}</span>
                ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(m.species.commonName)}" class="matcher-thumb" onerror="this.style.display='none'">` : ''}
                <div class="matcher-result-info">
                  <div class="matcher-result-name">${escapeHtml(m.species.commonName)}</div>
                  <div class="matcher-result-meta">${escapeHtml(m.targetRange)} · ${m.inRange ? 'Overlapping peak band' : 'Nearby harmonic range'}</div>
                </div>
                <span class="matcher-score-pill">${m.scorePercent}% match</span>
                <div class="matcher-result-actions">
                  <button type="button" class="custom-mini-btn btn-matcher-play" data-id="${spKey}">Play</button>
                  <button type="button" class="custom-mini-btn btn-matcher-inspect" data-id="${spKey}">Inspect</button>
                </div>
              </div>
            `;
          }).join('');

          resultsEl.querySelectorAll('.btn-matcher-play').forEach((btn) => {
            btn.addEventListener('click', () => this.onPlaySpecies(btn.getAttribute('data-id')));
          });
          resultsEl.querySelectorAll('.btn-matcher-inspect').forEach((btn) => {
            btn.addEventListener('click', () => this.onInspectSpecies(btn.getAttribute('data-id')));
          });
        }
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = err?.message || 'Could not decode or analyze audio file.';
    }
  }

  /* -------------------------------------------------------------
     TOOL 3: INTERACTIVE 3-STEP TRAIT IDENTIFICATION KEY
  ------------------------------------------------------------- */
  setupTraitKey() {
    document.querySelectorAll('#lab-pane-key .key-pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const group = btn.getAttribute('data-key-group');
        const val = btn.getAttribute('data-key-val');
        if (!group) return;
        this.keyState[group] = val || 'any';
        document.querySelectorAll(`#lab-pane-key .key-pill-btn[data-key-group="${group}"]`)
          .forEach((b) => b.classList.toggle('active', b === btn));
        this.renderTraitKeyResults();
      });
    });

    const resetBtn = document.getElementById('btn-key-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        this.keyState = { covering: 'any', diet: 'any', niche: 'any' };
        document.querySelectorAll('#lab-pane-key .key-pill-btn').forEach((b) => {
          b.classList.toggle('active', b.getAttribute('data-key-val') === 'any');
        });
        this.renderTraitKeyResults();
      });
    }
  }

  renderTraitKeyResults() {
    const listEl = document.getElementById('key-results-grid');
    const countEl = document.getElementById('key-results-count');
    if (!listEl) return;

    const { covering, diet, niche } = this.keyState;
    const matches = this.getCatalog().filter((sp) => {
      const cls = String(sp.taxonomy?.class || '').toLowerCase();
      const ord = String(sp.taxonomy?.order || '').toLowerCase();
      const integ = String(sp.anatomyAndPhysiology?.integument || '').toLowerCase();
      const biomes = (sp.tropicalHabitat?.biomes || []).join(' ').toLowerCase();
      const dietTxt = `${sp.dietAndTrophic?.trophicLevel || ''} ${sp.dietAndTrophic?.dietCategory || ''}`.toLowerCase();
      const rhythmTxt = `${sp.ethologyAndSocial?.activityRhythm || ''} ${sp.tropicalHabitat?.temperatureRange || ''}`.toLowerCase();

      if (covering !== 'any') {
        if (covering === 'fur' && !(cls.includes('mammalia') && !ord.includes('cetacea'))) return false;
        if (covering === 'feathers' && !cls.includes('aves')) return false;
        if (covering === 'scales' && !cls.includes('reptilia')) return false;
        if (covering === 'skin' && !cls.includes('amphibia')) return false;
        if (covering === 'chitin' && !cls.includes('insecta')) return false;
        if (covering === 'aquatic' && !(cls.includes('chondrichthyes') || cls.includes('actinopterygii') || cls.includes('cephalopoda') || ord.includes('cetacea') || integ.includes('blubber') || biomes.includes('marine') || biomes.includes('ocean'))) return false;
      }

      if (diet !== 'any') {
        if (diet === 'carnivore' && !/carnivor|predator|raptor/i.test(dietTxt)) return false;
        if (diet === 'herbivore' && !/herbivor|folivor|frugivor|browser|grazer|granivor/i.test(dietTxt)) return false;
        if (diet === 'insectivore' && !/insectivor|invertivor|myrmecophag/i.test(dietTxt)) return false;
        if (diet === 'omnivore' && !/omnivor|piscivor|filter/i.test(dietTxt)) return false;
      }

      if (niche !== 'any') {
        if (niche === 'diurnal' && !/diurnal/i.test(rhythmTxt)) return false;
        if (niche === 'nocturnal' && !/nocturnal|crepuscular/i.test(rhythmTxt)) return false;
        if (niche === 'tropical' && !/tropical|savanna|rainforest|arid|desert/i.test(biomes)) return false;
        if (niche === 'polar_montane' && !/polar|arctic|tundra|alpine|montane|mountain/i.test(biomes)) return false;
      }
      return true;
    });

    if (countEl) {
      countEl.textContent = `${matches.length} ${matches.length === 1 ? 'species' : 'species'} matched`;
    }

    if (matches.length === 0) {
      listEl.innerHTML = `<div class="custom-empty-state">No species combine those exact traits. Try relaxing one step.</div>`;
      return;
    }

    listEl.innerHTML = matches.slice(0, 24).map((sp) => {
      const spKey = escapeHtml(sp.id);
      const imgUrl = sanitizeImageSource(sp.wikipediaImage || '');
      const hint = sp.dietAndTrophic?.dietCategory || sp.tropicalHabitat?.biomes?.[0] || sp.taxonomy?.order || '';
      return `
        <div class="key-result-card">
          ${imgUrl ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(sp.commonName)}" class="key-result-img" loading="lazy" onerror="this.style.display='none'">` : ''}
          <div class="key-result-info">
            <div class="key-result-name">${escapeHtml(sp.commonName)}</div>
            <div class="key-result-sub">${escapeHtml(sp.taxonomy?.class || '')} · ${escapeHtml(hint)}</div>
          </div>
          <div class="key-result-actions">
            <button type="button" class="custom-mini-btn btn-key-inspect" data-id="${spKey}">Inspect</button>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('.btn-key-inspect').forEach((btn) => {
      btn.addEventListener('click', () => this.onInspectSpecies(btn.getAttribute('data-id')));
    });
  }
}
