// scanner.js — Receipt OCR using Tesseract.js + heuristic parser

(function (global) {
  'use strict';

  // ── OCR ───────────────────────────────────────────────────────────────────
  async function recogniseImage(imageSource, onProgress) {
    const worker = await Tesseract.createWorker('eng', 1, {
      logger: m => {
        if (m.status === 'recognizing text' && onProgress) {
          onProgress(Math.round(m.progress * 100));
        }
      },
      // Use CDN for worker / lang data so SW can cache them
      workerPath:   'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js',
      langPath:     'https://tessdata.projectnaptha.com/4.0.0',
      corePath:     'https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd-lstm.wasm.js',
    });

    try {
      const { data: { text, confidence } } = await worker.recognize(imageSource);
      return { text, confidence };
    } finally {
      await worker.terminate();
    }
  }

  // ── Parser ────────────────────────────────────────────────────────────────
  function parseReceiptText(rawText) {
    const lines = rawText
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);

    const result = {
      amount:      null,
      merchant:    '',
      date:        todayISO(),
      description: '',
      category:    'Other',
      rawOcr:      rawText,
    };

    // ── 1. Merchant: first substantial non-numeric line ────────────────────
    for (const line of lines.slice(0, 5)) {
      if (/[a-zA-Z]{3,}/.test(line) && !/^\d/.test(line)) {
        result.merchant = line.replace(/[^a-zA-Z0-9\s&'.,\-]/g, '').trim();
        if (result.merchant.length >= 2) break;
      }
    }

    // ── 2. Amount: prefer lines with TOTAL / AMOUNT DUE / GRAND ──────────
    const AMOUNT_RE    = /[\$£€]?\s*(\d{1,6}[.,]\d{2})\b/;
    const TOTAL_KEYS   = /\b(grand\s*total|total\s*due|amount\s*due|balance\s*due|total|subtotal|net\s*amount)\b/i;
    let   allAmounts   = [];

    for (const line of lines) {
      const match = AMOUNT_RE.exec(line);
      if (match) {
        const val = parseFloat(match[1].replace(',', '.'));
        if (val > 0) {
          allAmounts.push(val);
          if (TOTAL_KEYS.test(line) && !result.amount) {
            result.amount = val;
          }
        }
      }
    }

    // Fallback: use the largest amount found
    if (!result.amount && allAmounts.length) {
      result.amount = Math.max(...allAmounts);
    }

    // ── 3. Date ────────────────────────────────────────────────────────────
    // Formats: MM/DD/YYYY, DD/MM/YYYY, YYYY-MM-DD, "Jan 12 2025", etc.
    const DATE_PATTERNS = [
      // ISO
      /\b(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})\b/,
      // MM/DD/YYYY or DD/MM/YYYY
      /\b(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})\b/,
      // "April 12, 2025" or "12 Apr 2025"
      /\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})\b/,
      /\b([A-Za-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/,
    ];

    const MONTHS = {
      jan:1,feb:2,mar:3,apr:4,may:5,jun:6,
      jul:7,aug:8,sep:9,oct:10,nov:11,dec:12,
    };

    outer:
    for (const line of lines) {
      for (const re of DATE_PATTERNS) {
        const m = re.exec(line);
        if (m) {
          try {
            let y, mo, d;
            if (/^\d{4}/.test(m[1])) {
              [, y, mo, d] = m;
            } else if (isNaN(Number(m[2]))) {
              // "DD Mon YYYY"
              [, d, mo, y] = m;
              mo = MONTHS[mo.slice(0,3).toLowerCase()];
            } else if (isNaN(Number(m[1]))) {
              // "Mon DD YYYY"
              [, mo, d, y] = m;
              mo = MONTHS[mo.slice(0,3).toLowerCase()];
            } else {
              [, mo, d, y] = m;
              if (Number(y) < 100) y = 2000 + Number(y);
            }
            const dt = new Date(Number(y), Number(mo) - 1, Number(d));
            if (!isNaN(dt.getTime()) && dt.getFullYear() >= 2000) {
              result.date = dt.toISOString().split('T')[0];
              break outer;
            }
          } catch (_) { /* bad parse, try next */ }
        }
      }
    }

    // ── 4. Category guess from merchant / keywords ─────────────────────────
    const text = rawText.toLowerCase();
    if (/\b(restaurant|cafe|coffee|pizza|burger|sushi|diner|grill|bar|pub|food|eat|deli|bakery|lunch|dinner|breakfast)\b/.test(text))
      result.category = 'Food & Drink';
    else if (/\b(uber|lyft|taxi|cab|bus|train|metro|airline|flight|parking|gas|petrol|fuel)\b/.test(text))
      result.category = 'Transport';
    else if (/\b(walmart|target|amazon|costco|mall|store|shop|market|grocery|supermarket|kroger|safeway)\b/.test(text))
      result.category = 'Shopping';
    else if (/\b(pharmacy|hospital|clinic|doctor|dental|medical|health|cvs|walgreens|rx)\b/.test(text))
      result.category = 'Health';
    else if (/\b(netflix|spotify|cinema|movie|theatre|game|steam|concert|ticket|entertainment)\b/.test(text))
      result.category = 'Entertainment';
    else if (/\b(rent|mortgage|lease|apartment|realty|housing)\b/.test(text))
      result.category = 'Housing';
    else if (/\b(electric|water|internet|phone|utility|bill|at&t|verizon|comcast)\b/.test(text))
      result.category = 'Utilities';

    // ── 5. Description: join first 2 non-empty non-merchant lines ──────────
    const descLines = lines
      .filter(l => l !== result.merchant && /[a-zA-Z]/.test(l) && l.length > 2)
      .slice(1, 3);
    result.description = descLines.join(' — ').slice(0, 120);

    return result;
  }

  // ── Camera helpers ────────────────────────────────────────────────────────
  async function startCamera(videoEl, { facingMode = 'environment' } = {}) {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    videoEl.srcObject = stream;
    return stream;
  }

  function stopCamera(stream) {
    if (stream) stream.getTracks().forEach(t => t.stop());
  }

  function captureFrame(videoEl) {
    const canvas = document.createElement('canvas');
    canvas.width  = videoEl.videoWidth  || 1280;
    canvas.height = videoEl.videoHeight || 720;
    canvas.getContext('2d').drawImage(videoEl, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.92);
  }

  // ── Utilities ─────────────────────────────────────────────────────────────
  function todayISO() {
    return new Date().toISOString().split('T')[0];
  }

  // ── Public API ────────────────────────────────────────────────────────────
  global.ReceiptScanner = { recogniseImage, parseReceiptText, startCamera, stopCamera, captureFrame };
})(window);
