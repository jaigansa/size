/**
 * SizeNotes - PDF & CSV Generator Module
 * Provides:
 * 1. Print page DOM generation for native high-res window.print() (Save as PDF)
 * 2. Standalone pure JS PDF 1.4 binary generator for direct .pdf file download & sharing
 * 3. Excel-compatible CSV export for cut lists and CAD/spreadsheet pipelines
 */

const PDFGenerator = {
  /**
   * Parse a single dimension string (integer, decimal, pure fraction, mixed fraction, CAD expression)
   */
  parseSingleDimension(valStr, defaultUnit = 'in') {
    if (!valStr) return NaN;
    valStr = String(valStr).replace(/^[LWHlwh]\s*:\s*/i, '').trim();

    if (typeof window !== 'undefined' && window.CADParser) {
      const num = window.CADParser.evaluateToNumber(valStr, defaultUnit);
      if (!isNaN(num)) return num;
    }

    // Mixed fraction, e.g. "40 1/2"
    if (valStr.includes(' ')) {
      const parts = valStr.split(/\s+/);
      const whole = parseFloat(parts[0]) || 0;
      if (parts[1] && parts[1].includes('/')) {
        const frac = parts[1].split('/');
        const num = parseFloat(frac[0]);
        const den = parseFloat(frac[1]);
        if (den !== 0) return whole + (num / den);
      }
      return whole;
    }

    // Pure fraction, e.g. "3/4"
    if (valStr.includes('/')) {
      const frac = valStr.split('/');
      const num = parseFloat(frac[0]);
      const den = parseFloat(frac[1]);
      if (den !== 0) return num / den;
    }

    return parseFloat(valStr);
  },

  /**
   * Computes Area (L × W) and Volume (L × W × H) for a measurement item
   */
  getItemGeometry(item) {
    if (!item) return { area: null, volume: null };

    let area = (typeof item.area === 'number' && !isNaN(item.area)) ? item.area : null;
    let volume = (typeof item.volume === 'number' && !isNaN(item.volume)) ? item.volume : null;

    if (area !== null && volume !== null) {
      return { area, volume };
    }

    const unit = (item && item.unit) ? item.unit : 'in';
    const val = String(item.value || '').trim();
    if (val.includes('×') || /(?:\d|['"])\s*[xX]\s*(?:\d|['"])/.test(val) || (val.search(/\s+[xX]\s+/) !== -1)) {
      const parts = val.split(/\s*[×xX]\s*/).map(s => s.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const d1 = this.parseSingleDimension(parts[0], unit);
        const d2 = this.parseSingleDimension(parts[1], unit);
        if (!isNaN(d1) && !isNaN(d2) && d1 > 0 && d2 > 0) {
          if (area === null) area = d1 * d2;
          if (parts.length >= 3) {
            const d3 = this.parseSingleDimension(parts[2], unit);
            if (!isNaN(d3) && d3 > 0) {
              if (volume === null) volume = d1 * d2 * d3;
            }
          }
        }
      }
    }

    return { area, volume };
  },

  formatNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '—';
    const rounded = Math.round(num * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
  },

  formatAreaNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '—';
    if (num > 0 && num < 0.01) {
      const rounded = Math.round(num * 10000) / 10000;
      return rounded.toLocaleString('en-US', { maximumFractionDigits: 4 });
    }
    const rounded = Math.round(num * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
  },

  // Linear unit factors relative to one meter (mirrors app.js so printed
  // conversions match what the on-screen unit switcher does).
  unitFactors: {
    mm: 0.001,
    cm: 0.01,
    m: 1,
    in: 0.0254,
    '"': 0.0254,
    ft: 0.3048,
    "'": 0.3048,
    yd: 0.9144
  },

  unitDecimals: { mm: 1, cm: 2, m: 4, in: 3, '"': 3, ft: 4, "'": 4, yd: 4 },

  convertLinear(value, fromUnit, toUnit) {
    if (!isFinite(value) || !fromUnit || !toUnit || fromUnit === toUnit) return value;
    const from = this.unitFactors[fromUnit];
    const to = this.unitFactors[toUnit];
    if (from === undefined || to === undefined) return value;
    return value * from / to;
  },

  formatLinear(value, unit) {
    if (!isFinite(value)) return '';
    const decimals = this.unitDecimals[unit];
    if (decimals === undefined) return this.formatNumber(value);
    const factor = Math.pow(10, decimals);
    return String(Math.round(value * factor) / factor);
  },

  // Parses a dimension without rounding it to the 3-decimal CAD "value" field,
  // so repeated unit conversions do not drift.
  parseDimensionPrecise(raw, unit) {
    let str = String(raw || '').trim();
    if (!str) return NaN;
    str = str.replace(/^[LWHlwh]\s*:\s*/i, '').trim();

    if (typeof window !== 'undefined' && window.CADParser && window.CADParser.parse) {
      const res = window.CADParser.parse(str, unit);
      if (res && isFinite(res.inches)) {
        const factor = window.CADParser.fromInches[unit];
        return res.inches * (factor === undefined ? 1 : factor);
      }
    }

    return this.parseSingleDimension(str, unit);
  },

  // Converts a single value string (plain, fraction, CAD expression or
  // composite "a × b") from one unit to another.
  convertValueString(raw, fromUnit, toUnit) {
    const str = String(raw || '').trim();
    if (!str || !fromUnit || !toUnit || fromUnit === toUnit) return str;

    if (str.includes('×') || /(?:\d|['"])\s*[xX]\s*(?:\d|['"])/.test(str) || str.search(/\s+[xX]\s+/) !== -1) {
      return str.split(/\s*[×xX]\s*/).map(part => {
        const m = part.trim().match(/^([LWHlwh]):\s*(.*)$/i);
        const prefix = m ? m[1].toUpperCase() + ': ' : '';
        const rawDim = m ? m[2] : part.trim();
        const num = this.parseDimensionPrecise(rawDim, fromUnit);
        if (isNaN(num)) return part.trim();
        return prefix + this.formatLinear(this.convertLinear(num, fromUnit, toUnit), toUnit);
      }).join(' × ');
    }

    const m = str.match(/^([LWHlwh]):\s*(.*)$/i);
    const prefix = m ? m[1].toUpperCase() + ': ' : '';
    const rawDim = m ? m[2] : str;
    const num = this.parseDimensionPrecise(rawDim, fromUnit);
    if (isNaN(num)) return str;
    return prefix + this.formatLinear(this.convertLinear(num, fromUnit, toUnit), toUnit);
  },

  cleanPartUnit(val, defaultUnit) {
    if (!val) return '';
    let str = String(val).trim();
    if (defaultUnit) {
      const u = String(defaultUnit).toLowerCase();
      const escU = u.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const uRegex = new RegExp(`\\s*${escU}$`, 'i');
      if (uRegex.test(str)) {
        str = str.replace(uRegex, '').trim();
      }
    }
    return str;
  },

  // Parses dimension values into labeled components: L:, W:, H:, etc.
  parsePrintDimensionParts(valStr, itemLabel, defaultUnit) {
    if (!valStr || String(valStr).trim() === '') return [];
    const str = String(valStr).trim();

    // 1. Detect explicit prefixes (L:..., W:..., H:...)
    if (/(^|\s)[LWHlwh]:/.test(str)) {
      const rawParts = str.split(/(?=\b[LWHlwh]:)/i).map(s => s.trim()).filter(Boolean);
      if (rawParts.length > 1 || /^[LWHlwh]:/i.test(rawParts[0])) {
        return rawParts.map(p => {
          const m = p.match(/^([LWHlwh]):\s*(.*)$/i);
          if (m) {
            const pfx = m[1].toUpperCase() + ':';
            let val = m[2].replace(/[×xX]\s*$/, '').trim();
            val = this.cleanPartUnit(val, defaultUnit);
            return { prefix: pfx, value: val };
          }
          let val = p.replace(/[×xX]\s*$/, '').trim();
          val = this.cleanPartUnit(val, defaultUnit);
          return { prefix: 'L:', value: val };
        });
      }
    }

    // 2. Composite split by multiplication separator
    const splitParts = str.split(/\s*[×xX]\s*/).map(s => s.trim()).filter(Boolean);
    if (splitParts.length === 0) return [];

    const defaultPrefixes = ['L:', 'W:', 'H:', 'D:'];
    if (splitParts.length === 2) {
      const lower = (itemLabel || '').toLowerCase();
      const isWidthHeight = lower.includes('door') || lower.includes('window') || lower.includes('opening') || lower.includes('elevation') || (lower.includes('height') && lower.includes('width'));
      if (isWidthHeight) {
        defaultPrefixes[0] = 'W:';
        defaultPrefixes[1] = 'H:';
      }
    }

    if (splitParts.length === 1) {
      const lower = (itemLabel || '').toLowerCase();
      let pfx = 'L:';
      if (lower.includes('height') || lower.includes('thick') || lower.includes('depth') || lower.includes('rise') || lower.includes('ceiling')) {
        pfx = 'H:';
      } else if (lower.includes('width') || lower.includes('span') || lower.includes('opening') || lower.includes('clearance')) {
        pfx = 'W:';
      }
      let pVal = splitParts[0].replace(/^[LWHlwh]\s*:\s*/i, '').trim();
      pVal = this.cleanPartUnit(pVal, defaultUnit);
      return [{ prefix: pfx, value: pVal }];
    }

    return splitParts.map((p, idx) => {
      let pfx = defaultPrefixes[idx] || `D${idx + 1}:`;
      const m = p.match(/^([LWHlwh]):\s*(.*)$/i);
      if (m) {
        pfx = m[1].toUpperCase() + ':';
        p = m[2].trim();
      }
      let pVal = p.trim();
      pVal = this.cleanPartUnit(pVal, defaultUnit);
      return { prefix: pfx, value: pVal };
    });
  },

  formatFractionHtml(valStr) {
    if (!valStr || typeof valStr !== 'string') return '';
    const str = valStr.trim();
    if (str === '--' || str === '—') return this.escapeHtml(str);
    const escaped = this.escapeHtml(str);
    const fracRegex = /(\d+[\/⁄]\d+|[¼½¾⅛⅜⅝⅞])/g;
    return escaped.replace(fracRegex, match => `<span class="dim-frac print-dim-frac">${match}</span>`);
  },

  // Returns formatted HTML with styled L: / W: / H: badges for the print page
  formatPrintValueHtml(valStr, itemLabel, defaultUnit) {
    const parts = this.parsePrintDimensionParts(valStr, itemLabel, defaultUnit);
    if (parts.length === 0) return this.formatFractionHtml(valStr || '—');
    return parts.map(p => `<span class="print-dim-pfx">${this.escapeHtml(p.prefix)}</span> ${this.formatFractionHtml(p.value)}`).join(' <span class="print-dim-sep">×</span> ');
  },

  // Returns plain text formatted string with L: / W: / H: prefixes
  formatPrintValueText(valStr, itemLabel, defaultUnit) {
    const parts = this.parsePrintDimensionParts(valStr, itemLabel, defaultUnit);
    if (parts.length === 0) return valStr || '—';
    return parts.map(p => `${p.prefix} ${p.value}`).join(' × ');
  },

  // Resolves an item for display in the requested common unit.
  // Linear, area (unit²), and volume (unit³) all scale together.
  getDisplayItem(item, commonUnit) {
    const geom = this.getItemGeometry(item);
    const fromUnit = item.unit || '';

    let displayValue = item.value;
    let displayUnit = fromUnit;
    let displayArea = geom.area;
    let displayVolume = geom.volume;
    let converted = false;

    if (commonUnit && fromUnit && commonUnit !== fromUnit) {
      const fromFactor = this.unitFactors[fromUnit];
      const toFactor = this.unitFactors[commonUnit];
      if (fromFactor !== undefined && toFactor !== undefined) {
        const ratio = fromFactor / toFactor;
        displayValue = this.convertValueString(item.value, fromUnit, commonUnit);
        displayUnit = commonUnit;
        if (geom.area !== null) displayArea = geom.area * ratio * ratio;
        if (geom.volume !== null) displayVolume = geom.volume * ratio * ratio * ratio;
        converted = true;
      }
    }

    const areaUnit = displayUnit ? `${displayUnit}²` : (fromUnit ? `${fromUnit}²` : '');

    return {
      value: displayValue,
      unit: displayUnit,
      area: displayArea,
      areaUnit,
      volume: displayVolume,
      volumeUnit: displayUnit,
      converted
    };
  },

  _imageCache: {},

  /**
   * Pre-converts a PNG/dataURL image to a white-backed JPEG byte array for sync PDF embedding
   */
  cacheImageForPdf(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || this._imageCache[dataUrl]) return;
    if (typeof Image === 'undefined' || typeof document === 'undefined') return;
    this._imageCache[dataUrl] = 'loading';
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 1200;
        let w = img.naturalWidth || img.width || 400;
        let h = img.naturalHeight || img.height || 300;
        if (w > maxDim || h > maxDim) {
          const scale = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.85);
        const b64 = jpegUrl.split(',')[1] || '';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          bytes[i] = bin.charCodeAt(i);
        }
        this._imageCache[dataUrl] = { bytes, width: w, height: h };
      } catch (e) {
        delete this._imageCache[dataUrl];
      }
    };
    img.onerror = () => {
      delete this._imageCache[dataUrl];
    };
    img.src = dataUrl;
  },

  /**
   * Builds the HTML DOM structure for the printable sheet (both preview & print)
   */
  renderPrintDOM(project, items, sketchDataUrl, options = {}) {
    if (sketchDataUrl) this.cacheImageForPdf(sketchDataUrl);
    if (options && options.companyLogo) this.cacheImageForPdf(options.companyLogo);
    const defaultOptions = {
      title: (project.title && project.title !== 'New Measurement Sheet') ? project.title.toUpperCase() : 'SIZE SHEET',
      date: project.updatedAt ? new Date(project.updatedAt).toLocaleDateString() : new Date().toLocaleDateString(),
      includeSketch: false,
      includeSignature: false,
      compact: true,
      includeArea: false,
      includeVolume: false,
      includeNotes: false,
      onlyVerified: false,
      companyName: '',
      companyContact: '',
      companyLogo: null
    };
    const opts = { ...defaultOptions, ...options };
    if (opts.includeAreaVolume !== undefined) {
      if (options.includeArea === undefined) opts.includeArea = !!opts.includeAreaVolume;
      if (options.includeVolume === undefined) opts.includeVolume = !!opts.includeAreaVolume;
    }

    const incArea = !!opts.includeArea;
    const incVolume = !!opts.includeVolume;
    const incNotes = (opts.includeNotes !== undefined) ? !!opts.includeNotes : false;
    const onlyVerified = !!opts.onlyVerified;

    if (onlyVerified) {
      items = items.filter(i => i.verified);
    }

    const commonUnit = opts.commonUnit || '';
    const displayItems = items.map(item => this.getDisplayItem(item, commonUnit));

    // Compute totals for area and volume by unit (in the display unit)
    const areaByUnit = {};
    const volByUnit = {};
    displayItems.forEach(display => {
      const vu = display.volumeUnit || display.unit || 'unit';
      const au = display.areaUnit || (display.unit ? `${display.unit}²` : 'unit²');
      if (display.area !== null) {
        areaByUnit[au] = (areaByUnit[au] || 0) + display.area;
      }
      if (display.volume !== null) {
        volByUnit[vu] = (volByUnit[vu] || 0) + display.volume;
      }
    });

    const areaTotalStrs = Object.entries(areaByUnit).map(
      ([u, val]) => `${this.formatAreaNumber(val)} ${u}`
    );
    const volTotalStrs = Object.entries(volByUnit).map(
      ([u, val]) => `${this.formatNumber(val)} ${u}³`
    );

    let rowsHtml = '';
    items.forEach((item, idx) => {
      const num = String(idx + 1).padStart(2, '0');
      const display = displayItems[idx];
      const unit = display.unit || '';

      const areaCell = incArea ? `
        <td class="print-val-cell print-area-cell">
          ${display.area !== null ? `${this.formatAreaNumber(display.area)} <span class="print-unit-mini">${this.escapeHtml(display.areaUnit || `${unit}²`)}</span>` : '<span class="print-na">—</span>'}
        </td>
      ` : '';

      const volCell = incVolume ? `
        <td class="print-val-cell print-vol-cell">
          ${display.volume !== null ? `${this.formatNumber(display.volume)} <span class="print-unit-mini">${this.escapeHtml(display.volumeUnit || unit)}³</span>` : '<span class="print-na">—</span>'}
        </td>
      ` : '';

      const notesCell = incNotes ? `
        <td style="color: #333333; font-size: 7pt;">${this.escapeHtml(item.notes || '—')}</td>
      ` : '';

      rowsHtml += `
        <tr>
          <td style="text-align: center; color: #333333; font-weight: 600;">${num}</td>
          <td colspan="2">
            <div class="print-item-val-row">
              <strong class="print-item-name">${this.escapeHtml(item.label)}</strong>
              <span class="print-dot-leader"></span>
              <span class="print-val-cell">${this.formatPrintValueHtml(display.value, item.label, unit)}${unit ? ` <span class="print-unit-mini">${this.escapeHtml(unit)}</span>` : ''}</span>
            </div>
          </td>
          ${areaCell}
          ${volCell}
          ${notesCell}
        </tr>
      `;
    });

    const totalCols = 3 + (incArea ? 1 : 0) + (incVolume ? 1 : 0) + (incNotes ? 1 : 0);
    if (items.length === 0) {
      rowsHtml = `<tr><td colspan="${totalCols}" style="text-align:center;padding:16px;color:#555555;">${onlyVerified ? 'No verified measurement records found to print' : 'No measurement records added yet'}</td></tr>`;
    }

    const sketchHtml = (opts.includeSketch && sketchDataUrl) ? `
      <div class="print-sketch-column">
        <div class="print-sketch-title">Diagram / Visual Note</div>
        <img class="print-sketch-img" src="${sketchDataUrl}" alt="Measurement Diagram" />
      </div>
    ` : '';

    const hasCompany = !!(opts.companyName || opts.companyLogo);
    const companyHeaderHtml = hasCompany ? `
      <div class="print-company-bar">
        ${opts.companyLogo ? `<img class="print-company-logo" src="${opts.companyLogo}" alt="Logo" />` : ''}
        <div class="print-company-text">
          ${opts.companyName ? `<div class="print-company-name">${this.escapeHtml(opts.companyName)}</div>` : ''}
          ${opts.companyContact ? `<div class="print-company-contact">${this.escapeHtml(opts.companyContact)}</div>` : ''}
        </div>
      </div>
    ` : '';

    let totalsExtraHtml = '';
    if ((incArea && areaTotalStrs.length > 0) || (incVolume && volTotalStrs.length > 0)) {
      totalsExtraHtml = `
        <div class="print-geom-totals" style="margin-top: 2px; font-weight: 700; display: flex; flex-wrap: wrap; gap: 8px;">
          ${incArea && areaTotalStrs.length > 0 ? `<span style="color: #000000;">Total Area: ${areaTotalStrs.join(', ')}</span>` : ''}
          ${incVolume && volTotalStrs.length > 0 ? `<span style="color: #000000;">Total Vol: ${volTotalStrs.join(', ')}</span>` : ''}
        </div>
      `;
    }

    const html = `
      <div class="print-sheet-frame ${opts.compact !== false ? 'is-compact' : ''}">
        ${companyHeaderHtml}

        <div class="print-page-header">
          <div class="print-header-main">
            <div class="print-main-title">${this.escapeHtml(opts.title)}</div>
          </div>
          <div class="print-header-meta">
            <div class="print-date-tag">Date: ${opts.date}</div>
          </div>
        </div>

        <div class="print-content-columns">
          <div class="print-table-column">
            <table class="print-table">
              <thead>
                <tr>
                  <th style="width: 26px; text-align: center;">#</th>
                  <th>Item / Dimension</th>
                  <th style="width: ${(incArea || incVolume) ? '135px' : '150px'}; text-align: right;">Value</th>
                  ${incArea ? `<th style="width: 68px; text-align: right;">Area</th>` : ''}
                  ${incVolume ? `<th style="width: 68px; text-align: right;">Volume</th>` : ''}
                  ${incNotes ? `<th>Notes / Specs</th>` : ''}
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
          </div>
          ${sketchHtml}
        </div>

        ${(totalsExtraHtml || opts.includeSignature) ? `
        <div class="print-summary-box">
          <div class="print-totals">
            ${totalsExtraHtml}
          </div>
          ${opts.includeSignature ? `
          <div class="print-signature-block">
            <div class="print-sign-line">Measured By / Date</div>
            <div class="print-sign-line">Approved / Customer</div>
          </div>` : ''}
        </div>` : ''}
      </div>
    `;

    return html;
  },

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  /**
   * Generates a valid pure-JavaScript PDF 1.4 binary file Blob
   */
  generatePDFBinary(project, items, options = {}) {
    // Basic PDF 1.4 A4 dimensions: 595.28 x 841.89 pt
    const width = 595.28;
    const height = 841.89;
    const margin = 36; // 0.5 inch margin

    const onlyVerified = !!options.onlyVerified;
    if (onlyVerified) {
      items = items.filter(i => i.verified);
    }

    const lines = [];
    const sanitize = (text) => {
      if (!text) return '';
      let str = String(text);

      // The built-in PDF fonts use a single-byte encoding, so non-ASCII
      // characters would corrupt both the visible text and the byte offsets
      // in the xref table. Normalize common measurement glyphs to ASCII first.
      const replacements = [
        [/[×✕✖]/g, 'x'],
        [/÷/g, '/'],
        [/¼/g, '1/4'],
        [/½/g, '1/2'],
        [/¾/g, '3/4'],
        [/⅛/g, '1/8'],
        [/⅜/g, '3/8'],
        [/⅝/g, '5/8'],
        [/⅞/g, '7/8'],
        [/[’‘]/g, "'"],
        [/[“”]/g, '"'],
        [/[–—]/g, '-'],
        [/…/g, '...'],
        [/²/g, '2'],
        [/³/g, '3'],
        [/°/g, ' deg'],
        [/•/g, '*'],
        [/✓/g, '[x]'],
        [/→/g, '->'],
        [/←/g, '<-'],
        [/≈/g, '~'],
        [/±/g, '+/-'],
        [/µ/g, 'u'],
        [/Ω/g, 'ohm']
      ];
      replacements.forEach(([pattern, value]) => {
        str = str.replace(pattern, value);
      });

      // Strip accents from letters (é -> e) and replace anything still
      // outside printable ASCII so the PDF byte layout stays valid.
      str = str.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      str = str.replace(/[^\x20-\x7E]/g, '?');

      return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    };

    lines.push('q');

    const isCompact = options.compact !== false;
    const estimateWidth = (str, fontSize, isBold) => {
      if (!str) return 0;
      let w = 0;
      const factor = isBold ? 1.04 : 1.0;
      for (let i = 0; i < str.length; i++) {
        const ch = str[i];
        if (ch === 'i' || ch === 'l' || ch === 'I' || ch === '.' || ch === ',' || ch === ':' || ch === ' ') w += 0.28;
        else if (ch === 'f' || ch === 't' || ch === 'r' || ch === 'j' || ch === '1' || ch === '/') w += 0.34;
        else if (ch === 'm' || ch === 'w' || ch === 'M' || ch === 'W' || ch === 'x') w += 0.72;
        else if (ch >= 'A' && ch <= 'Z') w += 0.64;
        else w += 0.52;
      }
      return w * fontSize * factor;
    };

    const drawRightText = (xRight, y, font, size, rawText, isBold = false) => {
      const safe = sanitize(rawText);
      const textW = estimateWidth(String(rawText || ''), size, isBold);
      const x = Math.max(margin, xRight - textW);
      lines.push(`BT ${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${safe}) Tj ET`);
    };

    // Prepare optional JPEG images (companyLogo & sketchData) from cache
    const xObjects = [];
    const logoImg = (options.companyLogo && this._imageCache[options.companyLogo] && typeof this._imageCache[options.companyLogo] === 'object')
      ? this._imageCache[options.companyLogo]
      : null;
    const sketchImg = (options.includeSketch && project.sketchData && this._imageCache[project.sketchData] && typeof this._imageCache[project.sketchData] === 'object')
      ? this._imageCache[project.sketchData]
      : null;

    let currentTop = height - (isCompact ? 34 : 38);

    // Optional Company Branding Bar (matches .print-company-bar)
    if (options.companyName || logoImg) {
      let textX = margin;
      if (logoImg) {
        const logoName = `Im${xObjects.length + 1}`;
        xObjects.push({ name: logoName, img: logoImg });
        const maxLogoH = 22;
        const logoScale = Math.min(maxLogoH / logoImg.height, 60 / logoImg.width);
        const lw = logoImg.width * logoScale;
        const lh = logoImg.height * logoScale;
        lines.push(`q ${lw.toFixed(2)} 0 0 ${lh.toFixed(2)} ${margin} ${(currentTop - lh + 8).toFixed(2)} cm /${logoName} Do Q`);
        textX = margin + lw + 8;
      }
      if (options.companyName) {
        lines.push(`0 0 0 rg`);
        lines.push(`BT /F2 10 Tf ${textX.toFixed(2)} ${currentTop} Td (${sanitize(options.companyName.toUpperCase())}) Tj ET`);
      }
      if (options.companyContact) {
        lines.push(`0.35 0.35 0.35 rg`);
        lines.push(`BT /F1 8 Tf ${textX.toFixed(2)} ${(currentTop - 10).toFixed(2)} Td (${sanitize(options.companyContact)}) Tj ET`);
      }
      const barBottom = currentTop - (options.companyContact ? 16 : 10);
      currentTop = barBottom - 16;
    }

    // Header: Title on left, Date on right + bottom divider (matches .print-page-header)
    const dateStr = options.date || new Date().toLocaleDateString();
    const titleSize = isCompact ? 13 : 15;
    const maxTitleLen = 46;
    const rawTitle = String(options.title || 'SIZE SHEET');
    const titleText = rawTitle.length > maxTitleLen ? rawTitle.substring(0, maxTitleLen - 2) + '..' : rawTitle;

    lines.push(`0 0 0 rg`);
    lines.push(`BT /F2 ${titleSize} Tf ${margin} ${currentTop} Td (${sanitize(titleText)}) Tj ET`);
    lines.push(`0.2 0.2 0.2 rg`);
    drawRightText(width - margin, currentTop + 1, '/F1', 8, `Date: ${dateStr}`, false);
    lines.push(`0.75 0.75 0.75 RG 0.6 w ${margin} ${currentTop - 9} m ${width - margin} ${currentTop - 9} l S`);
    lines.push(`0 0 0 rg`);

    const incArea = (options.includeArea !== undefined) ? !!options.includeArea : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incVol = (options.includeVolume !== undefined) ? !!options.includeVolume : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incNotes = (options.includeNotes !== undefined) ? !!options.includeNotes : false;
    const commonUnit = options.commonUnit || '';
    const displayItems = items.map(item => this.getDisplayItem(item, commonUnit));

    // Dynamic column layout matching renderPrintDOM()
    const totalTableWidth = width - margin * 2;
    const wNum = 24;
    const wVal = (incArea || incVol) ? 120 : 140;
    const wArea = incArea ? 62 : 0;
    const wVol = incVol ? 62 : 0;

    const fixedW = wNum + wVal + wArea + wVol;
    const remW = Math.max(80, totalTableWidth - fixedW);
    let wNotes = 0;
    let wLabel = remW;
    if (incNotes) {
      wNotes = Math.min(135, Math.max(70, Math.floor(remW * 0.36)));
      wLabel = remW - wNotes;
    }

    const colX = {
      numCenter: margin + wNum / 2,
      label: margin + wNum + 4,
      valRight: margin + wNum + wLabel + wVal - 4,
      areaRight: incArea ? (margin + wNum + wLabel + wVal + wArea - 4) : 0,
      volRight: incVol ? (margin + wNum + wLabel + wVal + wArea + wVol - 4) : 0,
      notes: incNotes ? (margin + wNum + wLabel + wVal + wArea + wVol + 6) : 0
    };

    // Table Header (matches .print-table th)
    const tableHeaderHeight = isCompact ? 16 : 18;
    let tableY = currentTop - (isCompact ? 18 : 22);
    lines.push(`0.6 0.6 0.6 RG 0.5 w ${margin} ${tableY - tableHeaderHeight} m ${width - margin} ${tableY - tableHeaderHeight} l S`);
    lines.push(`0 0 0 rg`);
    const thTextY = tableY - (isCompact ? 11 : 12.5);
    lines.push(`BT /F2 7.5 Tf ${margin + 8} ${thTextY} Td (#) Tj ET`);
    lines.push(`BT /F2 7.5 Tf ${colX.label} ${thTextY} Td (ITEM / DIMENSION) Tj ET`);
    drawRightText(colX.valRight, thTextY, '/F2', 7.5, 'VALUE', true);
    if (incArea) {
      drawRightText(colX.areaRight, thTextY, '/F2', 7.5, 'AREA', true);
    }
    if (incVol) {
      drawRightText(colX.volRight, thTextY, '/F2', 7.5, 'VOLUME', true);
    }
    if (incNotes) {
      lines.push(`BT /F2 7.5 Tf ${colX.notes} ${thTextY} Td (NOTES / SPECS) Tj ET`);
    }

    tableY -= tableHeaderHeight;
    const rowHeight = isCompact ? 15 : 19;

    const maxLabelLen = Math.max(16, Math.floor(wLabel / 5.2));
    const maxNotesLen = incNotes ? Math.max(12, Math.floor(wNotes / 4.8)) : 0;

    // Compute totals for area and volume by unit
    const areaByUnit = {};
    const volByUnit = {};

    const minTableBottom = sketchImg ? 230 : 95;
    if (items.length === 0) {
      lines.push(`0.35 0.35 0.35 rg`);
      const emptyMsg = onlyVerified ? 'No verified measurement records found to print' : 'No measurement records added yet';
      lines.push(`BT /F1 8.5 Tf ${(width / 2 - 90).toFixed(2)} ${tableY - 18} Td (${emptyMsg}) Tj ET`);
      tableY -= 26;
    }

    items.forEach((item, idx) => {
      const display = displayItems[idx];
      const vu = display.volumeUnit || display.unit || 'unit';
      const au = display.areaUnit || (display.unit ? `${display.unit}2` : 'unit2');
      if (display.area !== null) {
        areaByUnit[au] = (areaByUnit[au] || 0) + display.area;
      }
      if (display.volume !== null) {
        volByUnit[vu] = (volByUnit[vu] || 0) + display.volume;
      }

      if (tableY < minTableBottom) return; // Keep room for diagram / summary

      const textY = tableY - (isCompact ? 10.5 : 13);

      // # and Label
      lines.push(`0.2 0.2 0.2 rg`);
      const num = String(idx + 1).padStart(2, '0');
      lines.push(`BT /F1 7.5 Tf ${margin + 7} ${textY} Td (${num}) Tj ET`);

      lines.push(`0 0 0 rg`);
      const label = item.label.length > maxLabelLen ? item.label.substring(0, maxLabelLen - 2) + '..' : item.label;
      lines.push(`BT /F2 8.5 Tf ${colX.label} ${textY} Td (${sanitize(label)}) Tj ET`);

      // Value + unit (right-aligned, bold black) + dotted leader between item & value
      const printValText = this.formatPrintValueText(display.value, item.label, display.unit);
      const valWithUnit = display.unit ? `${printValText} ${display.unit}` : printValText;
      const labelEndX = colX.label + estimateWidth(label, 8.5, true) + 5;
      const valStartX = Math.max(margin, colX.valRight - estimateWidth(valWithUnit, 8.5, true)) - 5;
      if (valStartX - labelEndX > 6) {
        lines.push(`0.5 0.5 0.5 RG 1.4 w [1.4 3.0] 0 d ${labelEndX.toFixed(2)} ${(textY + 1.2).toFixed(2)} m ${valStartX.toFixed(2)} ${(textY + 1.2).toFixed(2)} l S [] 0 d`);
      }
      drawRightText(colX.valRight, textY, '/F2', 8.5, valWithUnit, true);

      if (incArea) {
        const aUnit = display.areaUnit || (display.unit ? `${display.unit}2` : '');
        const aStr = display.area !== null ? `${this.formatAreaNumber(display.area)} ${aUnit}` : '-';
        drawRightText(colX.areaRight, textY, '/F2', 7.5, aStr, true);
      }

      if (incVol) {
        const vStr = display.volume !== null ? `${this.formatNumber(display.volume)} ${display.volumeUnit || display.unit || ''}3` : '-';
        drawRightText(colX.volRight, textY, '/F2', 7.5, vStr, true);
      }

      if (incNotes) {
        lines.push(`0.2 0.2 0.2 rg`);
        const notes = (item.notes || '-').substring(0, maxNotesLen);
        lines.push(`BT /F1 7.5 Tf ${colX.notes} ${textY} Td (${sanitize(notes)}) Tj ET`);
      }

      tableY -= rowHeight;
    });

    const areaTotalStrs = Object.entries(areaByUnit).map(
      ([u, val]) => `${this.formatAreaNumber(val)} ${u}`
    );
    const volTotalStrs = Object.entries(volByUnit).map(
      ([u, val]) => `${this.formatNumber(val)} ${u}3`
    );

    const hasTotals = (incArea && areaTotalStrs.length > 0) || (incVol && volTotalStrs.length > 0);
    const incSign = !!options.includeSignature;
    const summaryReserve = (hasTotals || incSign) ? 72 : 36;

    // Optional Diagram / Visual Note (matches .print-sketch-column)
    if (sketchImg && tableY - summaryReserve > 70) {
      const sketchTop = tableY - 14;
      lines.push(`0.2 0.2 0.2 rg`);
      lines.push(`BT /F2 7.5 Tf ${margin} ${sketchTop} Td (DIAGRAM / VISUAL NOTE) Tj ET`);

      const availH = Math.max(40, sketchTop - summaryReserve - 10);
      const availW = totalTableWidth;
      const scale = Math.min(availW / sketchImg.width, availH / sketchImg.height);
      const sw = sketchImg.width * scale;
      const sh = sketchImg.height * scale;
      const sx = margin + (availW - sw) / 2;
      const sy = sketchTop - 8 - sh;

      const sketchName = `Im${xObjects.length + 1}`;
      xObjects.push({ name: sketchName, img: sketchImg });
      lines.push(`q ${sw.toFixed(2)} 0 0 ${sh.toFixed(2)} ${sx.toFixed(2)} ${sy.toFixed(2)} cm /${sketchName} Do Q`);
    }

    // Summary & Signature Block at bottom (matches .print-summary-box)
    if (hasTotals || incSign) {
      const bottomY = 34;
      lines.push(`0.83 0.83 0.83 RG 0.5 w ${margin} ${bottomY + 34} m ${width - margin} ${bottomY + 34} l S`);

      if (hasTotals) {
        lines.push(`0 0 0 rg`);
        let totParts = [];
        if (incArea && areaTotalStrs.length > 0) totParts.push(`Total Area: ${areaTotalStrs.join(', ')}`);
        if (incVol && volTotalStrs.length > 0) totParts.push(`Total Vol: ${volTotalStrs.join(', ')}`);
        lines.push(`BT /F2 8 Tf ${margin} ${bottomY + 18} Td (${sanitize(totParts.join('   |   '))}) Tj ET`);
      }

      if (incSign) {
        const sigW = 115;
        const sig2X = width - margin - sigW;
        const sig1X = sig2X - sigW - 18;
        lines.push(`0.4 0.4 0.4 RG 0.5 w`);
        lines.push(`${sig1X} ${bottomY + 14} m ${sig1X + sigW} ${bottomY + 14} l S`);
        lines.push(`${sig2X} ${bottomY + 14} m ${sig2X + sigW} ${bottomY + 14} l S`);

        lines.push(`0.25 0.25 0.25 rg`);
        lines.push(`BT /F1 7 Tf ${sig1X + 20} ${bottomY + 4} Td (Measured By / Date) Tj ET`);
        lines.push(`BT /F1 7 Tf ${sig2X + 18} ${bottomY + 4} Td (Approved / Customer) Tj ET`);
      }
    }

    lines.push('Q');

    const encoder = new TextEncoder();
    const streamContent = lines.join('\n');
    const streamBytes = encoder.encode(streamContent);

    // Build standard PDF 1.4 structure with binary-safe byte offsets
    const chunks = [];
    let byteLen = 0;
    const offsets = [];

    const pushBytes = (u8) => {
      chunks.push(u8);
      byteLen += u8.length;
    };
    const pushAscii = (str) => {
      pushBytes(encoder.encode(str));
    };

    pushAscii(`%PDF-1.4\n`);

    const appendObj = (objNumber, asciiHeader, binaryStream = null, asciiFooter = '') => {
      offsets[objNumber] = byteLen;
      pushAscii(`${objNumber} 0 obj\n${asciiHeader}`);
      if (binaryStream) {
        pushBytes(binaryStream);
        pushAscii(`${asciiFooter}\nendobj\n`);
      } else {
        pushAscii(`\nendobj\n`);
      }
    };

    const xObjRefs = xObjects.map((xo, idx) => `/${xo.name} ${7 + idx} 0 R`).join(' ');
    const resourcesDict = xObjRefs
      ? `<< /Font << /F1 4 0 R /F2 5 0 R >> /XObject << ${xObjRefs} >> >>`
      : `<< /Font << /F1 4 0 R /F2 5 0 R >> >>`;

    appendObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    appendObj(2, `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`);
    appendObj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources ${resourcesDict} /Contents 6 0 R >>`);
    appendObj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
    appendObj(5, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);
    appendObj(6, `<< /Length ${streamBytes.length} >>\nstream\n`, streamBytes, `\nendstream`);

    xObjects.forEach((xo, idx) => {
      const objNum = 7 + idx;
      const img = xo.img;
      appendObj(
        objNum,
        `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
        img.bytes,
        `\nendstream`
      );
    });

    const totalObjs = 7 + xObjects.length;
    const xrefOffset = byteLen;
    pushAscii(`xref\n0 ${totalObjs}\n0000000000 65535 f \n`);
    for (let i = 1; i < totalObjs; i++) {
      const offStr = String(offsets[i]).padStart(10, '0');
      pushAscii(`${offStr} 00000 n \n`);
    }
    pushAscii(`trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

    return new Blob(chunks, { type: 'application/pdf' });
  },

  generatePDFBlob(project, items, options = {}) {
    return this.generatePDFBinary(project, items, options);
  },

  downloadPDF(project, items, options = {}) {
    const blob = this.generatePDFBinary(project, items, options);
    const fileName = `${(project.title || 'measurements').toLowerCase().replace(/[^a-z0-9]/g, '-')}-notes.pdf`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  /**
   * Generates standard RFC 4180 CSV with UTF-8 BOM for Excel / Google Sheets
   */
  generateCSV(project, items, options = {}) {
    const onlyVerified = !!options.onlyVerified;
    if (onlyVerified) {
      items = items.filter(i => i.verified);
    }
    const incArea = (options.includeArea !== undefined) ? !!options.includeArea : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incVolume = (options.includeVolume !== undefined) ? !!options.includeVolume : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incNotes = (options.includeNotes !== undefined) ? !!options.includeNotes : false;

    const sanitizeCsv = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const header = ['#', 'Item / Dimension', 'Value', 'Unit'];
    if (incArea) header.push('Area');
    if (incVolume) header.push('Volume');
    header.push('Verified');
    if (incNotes) header.push('Notes');

    const metaRow = [
      `# PROJECT: ${project.title || 'Measurement Sheet'}`,
      `Date: ${new Date().toLocaleDateString()}`,
      `Filter: ${onlyVerified ? 'VERIFIED ONLY' : 'ALL ITEMS'}`,
      ...Array(Math.max(0, header.length - 3)).fill('')
    ];
    const lines = [
      metaRow.map(sanitizeCsv).join(','),
      header.map(sanitizeCsv).join(',')
    ];

    items.forEach((item, idx) => {
      const geom = this.getItemGeometry(item);
      const display = this.getDisplayItem(item, options.commonUnit || '');
      const row = [
        idx + 1,
        item.label || '',
        options.commonUnit ? display.value : (item.value || ''),
        options.commonUnit ? display.unit : (item.unit || '')
      ];
      if (incArea) {
        const aUnit = display.areaUnit || (display.unit ? `${display.unit}²` : (item.unit ? `${item.unit}²` : ''));
        row.push(display.area !== null ? `${Math.round(display.area * 100) / 100} ${aUnit}` : '');
      }
      if (incVolume) {
        const vUnit = display.volumeUnit || display.unit || item.unit || '';
        row.push(display.volume !== null ? `${Math.round(display.volume * 100) / 100} ${vUnit}³` : '');
      }
      row.push(item.verified ? 'Yes' : 'No');
      if (incNotes) {
        row.push(item.notes || '');
      }
      lines.push(row.map(sanitizeCsv).join(','));
    });

    const csvText = '\uFEFF' + lines.join('\r\n');
    return new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  },

  downloadCSV(project, items, options = {}) {
    const blob = this.generateCSV(project, items, options);
    const fileName = `${(project.title || 'measurements').toLowerCase().replace(/[^a-z0-9]/g, '-')}-data.csv`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  /**
   * Parses RFC 4180 compliant CSV text into structured measurement item objects.
   * Handles BOM, escaped quotes, embedded commas, multiline values, metadata comments,
   * header detection, and unit normalisation.
   */
  parseCSV(csvText) {
    if (!csvText || typeof csvText !== 'string') return [];

    // Strip UTF-8 BOM if present
    let text = csvText.replace(/^\uFEFF/, '').trim();
    if (!text) return [];

    // Detect delimiter: comma or semicolon (common in European Excel exports)
    let delimiter = ',';
    const firstLine = text.split(/\r?\n/).find(l => l.trim() && !l.trim().startsWith('#')) || '';
    let commaCount = 0;
    let semiCount = 0;
    let inQ = false;
    let fieldStart = true;
    for (let i = 0; i < firstLine.length; i++) {
      const c = firstLine[i];
      if (fieldStart && c === '"') {
        inQ = true;
        fieldStart = false;
      } else if (inQ && c === '"') {
        if (firstLine[i + 1] === '"') {
          i++;
        } else {
          inQ = false;
        }
      } else if (!inQ && (c === ',' || c === ';')) {
        if (c === ',') commaCount++;
        else semiCount++;
        fieldStart = true;
      } else if (fieldStart && c !== ' ' && c !== '\t') {
        fieldStart = false;
      }
    }
    if (semiCount > commaCount) {
      delimiter = ';';
    }

    const rows = [];
    let currentRow = [];
    let currentField = '';
    let insideQuotes = false;
    let fieldIsQuoted = false;

    for (let i = 0; i < text.length; i++) {
      const char = text[i];
      const nextChar = text[i + 1];

      if (char === '"') {
        if (!fieldIsQuoted) {
          const isLoneQuote = (currentField.trim() === '') &&
            (nextChar === delimiter || nextChar === '\r' || nextChar === '\n' || nextChar === undefined);
          if (currentField.trim() === '' && !isLoneQuote) {
            fieldIsQuoted = true;
            insideQuotes = true;
            currentField = '';
          } else {
            currentField += '"';
          }
        } else if (insideQuotes) {
          if (nextChar === '"') {
            currentField += '"';
            i++; // skip escaped quote
          } else {
            insideQuotes = false;
          }
        } else {
          currentField += '"';
        }
      } else if (char === delimiter && !insideQuotes) {
        currentRow.push(currentField.trim());
        currentField = '';
        fieldIsQuoted = false;
        insideQuotes = false;
      } else if ((char === '\r' || char === '\n') && !insideQuotes) {
        if (char === '\r' && nextChar === '\n') {
          i++; // skip \n in CRLF
        }
        currentRow.push(currentField.trim());
        if (currentRow.some(f => f.length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        fieldIsQuoted = false;
        insideQuotes = false;
      } else {
        currentField += char;
      }
    }

    if (currentField.length > 0 || currentRow.length > 0) {
      currentRow.push(currentField.trim());
      if (currentRow.some(f => f.length > 0)) {
        rows.push(currentRow);
      }
    }

    // Filter out comment / metadata rows starting with '# ' or '#PROJECT' (preserving header columns like '#')
    const validRows = rows.filter(r => {
      if (!r || r.length === 0 || !r[0]) return false;
      const first = r[0].trim();
      return !(first.startsWith('# ') || (first.startsWith('#') && first.includes(':')) || first.toLowerCase().startsWith('#project'));
    });
    if (validRows.length === 0) return [];

    // Identify header row
    let headerIndex = -1;
    const colIndices = {
      label: -1,
      value: -1,
      unit: -1,
      notes: -1,
      verified: -1
    };

    for (let r = 0; r < Math.min(validRows.length, 5); r++) {
      const rowLower = validRows[r].map(c => c.toLowerCase());
      const hasLabel = rowLower.some(c => c.includes('item') || c.includes('name') || c.includes('label') || c.includes('desc') || c === 'title');
      const hasVal = rowLower.some(c => c.includes('val') || c.includes('size') || c.includes('meas') || c.includes('len') || c.includes('dim'));

      if (hasLabel || hasVal) {
        headerIndex = r;
        rowLower.forEach((cell, idx) => {
          if (cell.includes('item') || cell.includes('name') || cell.includes('label') || cell.includes('desc') || cell === 'title') {
            if (colIndices.label === -1) colIndices.label = idx;
          } else if (cell.includes('val') || cell.includes('size') || cell.includes('meas') || cell.includes('len') || cell.includes('dim')) {
            if (colIndices.value === -1) colIndices.value = idx;
          } else if (cell.includes('unit') || cell === 'uom') {
            if (colIndices.unit === -1) colIndices.unit = idx;
          } else if (cell.includes('note') || cell.includes('comment') || cell.includes('remark')) {
            if (colIndices.notes === -1) colIndices.notes = idx;
          } else if (cell.includes('veri') || cell.includes('check') || cell.includes('status')) {
            if (colIndices.verified === -1) colIndices.verified = idx;
          }
        });
        break;
      }
    }

    const dataRows = (headerIndex >= 0) ? validRows.slice(headerIndex + 1) : validRows;
    const parsedItems = [];
    const normalizeUnit = (u) => {
      if (!u) return '';
      const lower = String(u).trim().toLowerCase();
      if (lower === 'in' || lower === 'inch' || lower === 'inches' || lower === '"' || lower === '”') return 'in';
      if (lower === 'ft' || lower === 'feet' || lower === 'foot' || lower === "'" || lower === '′') return 'ft';
      if (lower === 'mm' || lower === 'millimeter' || lower === 'millimeters') return 'mm';
      if (lower === 'cm' || lower === 'centimeter' || lower === 'centimeters') return 'cm';
      if (lower === 'm' || lower === 'meter' || lower === 'meters') return 'm';
      if (lower === 'yd' || lower === 'yard' || lower === 'yards') return 'yd';
      return '';
    };

    for (const row of dataRows) {
      if (!row || row.length === 0) continue;
      let label = '';
      let value = '';
      let unit = 'cm';
      let notes = '';
      let verified = false;

      if (headerIndex >= 0) {
        if (colIndices.label >= 0 && row[colIndices.label]) label = row[colIndices.label];
        if (colIndices.value >= 0 && row[colIndices.value]) value = row[colIndices.value];
        if (colIndices.unit >= 0 && row[colIndices.unit]) unit = row[colIndices.unit];
        if (colIndices.notes >= 0 && row[colIndices.notes]) notes = row[colIndices.notes];
        if (colIndices.verified >= 0 && row[colIndices.verified]) {
          const v = String(row[colIndices.verified]).trim().toLowerCase();
          verified = (v === 'yes' || v === 'true' || v === '1' || v === 'y' || v === 'verified' || v === '[x]');
        }
      } else {
        // Positional fallback:
        // Case A: [# or Index, Label, Value, Unit, ...]
        if (row.length >= 4 && !isNaN(Number(row[0])) && isNaN(Number(row[1]))) {
          label = row[1];
          value = row[2];
          unit = row[3] || 'cm';
          if (row[5]) notes = row[5];
        } else if (row.length >= 2) {
          // Case B: [Label, Value, Unit, Notes]
          label = row[0];
          value = row[1];
          if (row[2]) unit = row[2];
          if (row[3]) notes = row[3];
        }
      }

      label = String(label || '').trim();
      value = String(value || '').trim();
      unit = String(unit || 'cm').trim();
      notes = String(notes || '').trim();

      // Normalize unit or extract unit embedded in value (e.g. "180 x 90 cm", "36\"", or "120 mm")
      const valMatch = value.match(/^([\d\s.xX×\/\-+]+)\s*(mm|cm|m|in|inch|inches|ft|feet|foot|yd|yard|yards|"|'|”|′)$/i);
      if (valMatch) {
        const u = normalizeUnit(valMatch[2]);
        if (u) {
          value = valMatch[1].trim();
          unit = u;
        }
      }
      unit = normalizeUnit(unit) || 'cm';

      if (!label && value) {
        label = `Item ${parsedItems.length + 1}`;
      }

      if (label && value) {
        parsedItems.push({
          label,
          value,
          unit,
          notes,
          verified
        });
      }
    }

    return parsedItems;
  }
};

window.PDFGenerator = PDFGenerator;
