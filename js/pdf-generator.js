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
      const decimals = num < 0.0001 ? 6 : 4;
      const factor = Math.pow(10, decimals);
      const rounded = Math.round(num * factor) / factor;
      return rounded.toLocaleString('en-US', { maximumFractionDigits: decimals });
    }
    const rounded = Math.round(num * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
  },

  formatVolumeNumber(num) {
    if (num === null || num === undefined || isNaN(num)) return '—';
    if (num > 0 && num < 0.01) {
      const decimals = num < 0.0001 ? 6 : 4;
      const factor = Math.pow(10, decimals);
      const rounded = Math.round(num * factor) / factor;
      return rounded.toLocaleString('en-US', { maximumFractionDigits: decimals });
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

  // Area unit factors relative to one square meter.
  areaFactors: {
    'mm²': 0.000001,
    'cm²': 0.0001,
    'm²': 1,
    'sq in': 0.0254 * 0.0254,
    'in²': 0.0254 * 0.0254,
    'sq ft': 0.3048 * 0.3048,
    'ft²': 0.3048 * 0.3048,
    'sq yd': 0.9144 * 0.9144,
    'yd²': 0.9144 * 0.9144
  },

  // Volume unit factors relative to one cubic meter.
  volumeFactors: {
    'mm³': 0.000000001,
    'cm³': 0.000001,
    'm³': 1,
    L: 0.001,
    'cu in': Math.pow(0.0254, 3),
    'in³': Math.pow(0.0254, 3),
    'cu ft': Math.pow(0.3048, 3),
    'ft³': Math.pow(0.3048, 3),
    'cu yd': Math.pow(0.9144, 3),
    'yd³': Math.pow(0.9144, 3)
  },

  convertArea(area, fromLinearUnit, targetAreaUnit) {
    if (area === null || area === undefined || !isFinite(area)) return null;
    if (!targetAreaUnit || !this.areaFactors[targetAreaUnit]) return area;
    const fromLin = this.unitFactors[fromLinearUnit];
    if (fromLin === undefined) return area;
    const sqMeters = area * fromLin * fromLin;
    return sqMeters / this.areaFactors[targetAreaUnit];
  },

  convertVolume(volume, fromLinearUnit, targetVolumeUnit) {
    if (volume === null || volume === undefined || !isFinite(volume)) return null;
    if (!targetVolumeUnit || !this.volumeFactors[targetVolumeUnit]) return volume;
    const fromLin = this.unitFactors[fromLinearUnit];
    if (fromLin === undefined) return volume;
    const cuMeters = volume * fromLin * fromLin * fromLin;
    return cuMeters / this.volumeFactors[targetVolumeUnit];
  },

  formatPdfSafeUnit(unitStr) {
    return String(unitStr || '').replace(/²/g, '2').replace(/³/g, '3');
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

  // Resolves an item for display in the requested common linear unit and
  // optional separate areaUnitFormat / volumeUnitFormat.
  getDisplayItem(item, commonUnit, areaUnitFormat = '', volumeUnitFormat = '') {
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

    const baseLinearUnit = fromUnit || displayUnit;
    let areaUnit = displayUnit ? `${displayUnit}²` : (fromUnit ? `${fromUnit}²` : '');
    if (areaUnitFormat && this.areaFactors[areaUnitFormat]) {
      if (geom.area !== null && this.unitFactors[baseLinearUnit] !== undefined) {
        displayArea = this.convertArea(geom.area, baseLinearUnit, areaUnitFormat);
        converted = true;
      }
      areaUnit = areaUnitFormat;
    }

    let volumeUnit = displayUnit ? `${displayUnit}³` : (fromUnit ? `${fromUnit}³` : '');
    if (volumeUnitFormat && this.volumeFactors[volumeUnitFormat]) {
      if (geom.volume !== null && this.unitFactors[baseLinearUnit] !== undefined) {
        displayVolume = this.convertVolume(geom.volume, baseLinearUnit, volumeUnitFormat);
        converted = true;
      }
      volumeUnit = volumeUnitFormat;
    }

    return {
      value: displayValue,
      unit: displayUnit,
      area: displayArea,
      areaUnit,
      volume: displayVolume,
      volumeUnit,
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
   * Builds metadata summary parts shared between HTML print sheet and PDF export
   */
  _buildDocMetaParts(filteredItems, opts) {
    const parts = [`${filteredItems.length} item${filteredItems.length === 1 ? '' : 's'}`];
    if (opts.onlyVerified) parts.push('Verified Only');
    if (opts.commonUnit) parts.push(`Units: ${opts.commonUnit}`);
    if (opts.includeArea && opts.areaUnit) parts.push(`Area: ${opts.areaUnit}`);
    if (opts.includeVolume && opts.volumeUnit) parts.push(`Vol: ${opts.volumeUnit}`);
    return parts;
  },

  /**
   * Resolves normalized PDF / print typography scale key and point metrics
   */
  _resolveTextSize(options = {}) {
    if (options.textSize === 'compact' || options.textSize === 'normal' || options.textSize === 'large') {
      return options.textSize;
    }
    return 'normal';
  },

  _estimatePdfTextWidth(str, fontSize, isBold) {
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
  },

  _getPdfTypography(textSize) {
    const scales = {
      compact: {
        title: 14, contTitle: 11, meta: 8, company: 10.5, contact: 8.5,
        th: 8, num: 8.5, label: 9.5, val: 9.5, metric: 8.5, notes: 8.2,
        sketchTitle: 8, totals: 9, sign: 8, footer: 7.5,
        rowHeight: 18, noteLineHeight: 10, subLineHeight: 11, sigW: 118, totalLineHeight: 11.5,
        summaryReserve: 78, headerGap: 25, thHeight: 17, contHeaderGap: 18, minRowY: 58
      },
      normal: {
        title: 17, contTitle: 12.5, meta: 9.5, company: 12, contact: 9.5,
        th: 9, num: 9.5, label: 11, val: 11, metric: 10, notes: 9.2,
        sketchTitle: 8.8, totals: 10.5, sign: 9, footer: 8.5,
        rowHeight: 22.5, noteLineHeight: 11.5, subLineHeight: 13, sigW: 132, totalLineHeight: 13.5,
        summaryReserve: 88, headerGap: 30, thHeight: 20, contHeaderGap: 20, minRowY: 62
      },
      large: {
        title: 20, contTitle: 14, meta: 10.5, company: 13.5, contact: 10.5,
        th: 10, num: 10.5, label: 12.5, val: 12.5, metric: 11.2, notes: 10.2,
        sketchTitle: 9.5, totals: 11.5, sign: 10, footer: 9,
        rowHeight: 26, noteLineHeight: 13, subLineHeight: 14.5, sigW: 142, totalLineHeight: 15,
        summaryReserve: 96, headerGap: 34, thHeight: 23, contHeaderGap: 22, minRowY: 66
      }
    };
    return scales[textSize] || scales.normal;
  },

  /**
   * Computes dynamic non-overlapping column positions shared between page estimator & PDF builder
   */
  _computePdfColumnLayout(items, displayItems, ty, opts) {
    const clamp = (val, min, max) => Math.max(min, Math.min(max, val));
    const totalTableWidth = 595.28 - 72;
    const margin = 36;
    const wNum = opts.textSize === 'large' ? 28 : 26;
    let maxValW = opts.textSize === 'large' ? 112 : 98;
    let maxAreaW = 52;
    let maxVolW = 54;

    items.forEach((item, idx) => {
      const display = displayItems[idx];
      const printValText = this.formatPrintValueText(display.value, item.label, display.unit);
      const valWithUnit = display.unit ? `${printValText} ${display.unit}` : printValText;
      maxValW = Math.max(maxValW, this._estimatePdfTextWidth(valWithUnit, ty.val, true) + 12);
      if (opts.incArea && display.area !== null) {
        const au = this.formatPdfSafeUnit(display.areaUnit || (display.unit ? `${display.unit}2` : 'unit2'));
        maxAreaW = Math.max(maxAreaW, this._estimatePdfTextWidth(`${this.formatAreaNumber(display.area)} ${au}`, ty.metric, true) + 14);
      }
      if (opts.incVol && display.volume !== null) {
        const vu = this.formatPdfSafeUnit(display.volumeUnit || (display.unit ? `${display.unit}3` : 'unit3'));
        maxVolW = Math.max(maxVolW, this._estimatePdfTextWidth(`${this.formatVolumeNumber(display.volume)} ${vu}`, ty.metric, true) + 14);
      }
    });

    const wArea = opts.incArea ? clamp(maxAreaW, 60, 102) : 0;
    const wVol = opts.incVol ? clamp(maxVolW, 62, 108) : 0;
    let wVal = clamp(maxValW, (opts.incArea || opts.incVol) ? 118 : 138, 224);
    const minLabelAndNotes = opts.incNotes ? 186 : 120;
    if (wNum + wVal + wArea + wVol > totalTableWidth - minLabelAndNotes) {
      wVal = Math.max(108, totalTableWidth - wNum - wArea - wVol - minLabelAndNotes);
    }

    const remW = Math.max(92, totalTableWidth - wNum - wVal - wArea - wVol);
    let wNotes = 0;
    let wLabel = remW;
    if (opts.incNotes) {
      wNotes = clamp(Math.floor(remW * 0.39), 74, 142);
      wLabel = remW - wNotes;
    }

    return {
      totalTableWidth,
      wNum,
      wLabel,
      wVal,
      wArea,
      wVol,
      wNotes,
      colX: {
        label: margin + wNum + 4,
        valRight: margin + wNum + wLabel + wVal - 4,
        areaRight: opts.incArea ? (margin + wNum + wLabel + wVal + wArea - 4) : 0,
        volRight: opts.incVol ? (margin + wNum + wLabel + wVal + wArea + wVol - 4) : 0,
        notes: opts.incNotes ? (margin + wNum + wLabel + wVal + wArea + wVol + 6) : 0
      }
    };
  },

  /**
   * Estimates page count using matching geometry/budget as generatePDFBinary
   */
  estimatePdfPageCount(project, items = [], options = {}) {
    const textSize = this._resolveTextSize(options);
    const ty = this._getPdfTypography(textSize);
    const onlyVerified = !!options.onlyVerified;
    const filtered = onlyVerified ? items.filter(i => i.verified) : items;
    const incSketch = !!(options.includeSketch && project && project.sketchData);
    const incArea = (options.includeArea !== undefined) ? !!options.includeArea : !!options.includeAreaVolume;
    const incVol = (options.includeVolume !== undefined) ? !!options.includeVolume : !!options.includeAreaVolume;
    const incNotes = !!options.includeNotes;
    const incSign = !!options.includeSignature;

    const displayItems = filtered.map(item => this.getDisplayItem(item, options.commonUnit || '', options.areaUnit || '', options.volumeUnit || ''));
    const layout = this._computePdfColumnLayout(filtered, displayItems, ty, { textSize, incArea, incVol, incNotes });

    const height = 841.89;
    const firstPageHasBranding = !!(options.companyName || options.companyLogo);
    let currentTop = height - 36 - (firstPageHasBranding ? (options.companyContact ? 34 : 26) : 0);
    let tableY = currentTop - ty.headerGap - ty.thHeight;
    let pages = 1;

    if (filtered.length === 0) {
      tableY -= 30;
    } else {
      filtered.forEach((item, idx) => {
        const display = displayItems[idx];
        const printValText = this.formatPrintValueText(display.value, item.label, display.unit);
        const valWithUnit = display.unit ? `${printValText} ${display.unit}` : printValText;
        const valW = this._estimatePdfTextWidth(valWithUnit, ty.val, true);
        const labelW = this._estimatePdfTextWidth(item.label, ty.label, true);
        const availInlineW = (layout.colX.valRight - layout.colX.label) - valW - 10;
        const needsWrapLabel = labelW > availInlineW;
        const extraNoteLines = (incNotes && item.notes && item.notes.length > 22) ? 1 : 0;
        const extraH = Math.max(needsWrapLabel ? ty.subLineHeight : 0, extraNoteLines * ty.noteLineHeight);
        const rh = ty.rowHeight + extraH;
        if (tableY - rh < ty.minRowY) {
          pages += 1;
          currentTop = height - 36;
          tableY = currentTop - ty.contHeaderGap - ty.thHeight;
        }
        tableY -= rh;
      });
    }

    const summaryReserve = (incArea || incVol || incSign) ? ty.summaryReserve : 36;
    if (incSketch) {
      if (tableY - summaryReserve - 16 < 115) {
        pages += 1;
        tableY = height - 62;
      }
      tableY = Math.max(summaryReserve + 12, tableY - 140);
    }
    if ((incArea || incVol || incSign) && tableY < summaryReserve + 12) {
      pages += 1;
    }
    return pages;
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
      compact: false,
      textSize: 'normal',
      includeArea: false,
      includeVolume: false,
      includeNotes: false,
      onlyVerified: false,
      areaUnit: '',
      volumeUnit: '',
      companyName: '',
      companyContact: '',
      companyLogo: null
    };
    const opts = { ...defaultOptions, ...options };
    opts.textSize = this._resolveTextSize(opts);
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
    const areaUnitFormat = opts.areaUnit || '';
    const volumeUnitFormat = opts.volumeUnit || '';
    const displayItems = items.map(item => this.getDisplayItem(item, commonUnit, areaUnitFormat, volumeUnitFormat));
    const metaParts = this._buildDocMetaParts(items, opts);

    // Compute totals for area and volume by unit (in the display unit)
    const areaByUnit = {};
    const volByUnit = {};
    displayItems.forEach(display => {
      const vu = display.volumeUnit || (display.unit ? `${display.unit}³` : 'unit³');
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
      ([u, val]) => `${this.formatVolumeNumber(val)} ${u}`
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
          ${display.volume !== null ? `${this.formatVolumeNumber(display.volume)} <span class="print-unit-mini">${this.escapeHtml(display.volumeUnit || `${unit}³`)}</span>` : '<span class="print-na">—</span>'}
        </td>
      ` : '';

      const notesCell = incNotes ? `
        <td class="print-notes-cell">${this.escapeHtml(item.notes || '—')}</td>
      ` : '';

      rowsHtml += `
        <tr>
          <td style="text-align: center; color: #475569; font-weight: 600;">${num}</td>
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
      rowsHtml = `<tr><td colspan="${totalCols}" style="text-align:center;padding:18px;color:#64748b;">${onlyVerified ? 'No verified measurement records found to print' : 'No measurement records added yet'}</td></tr>`;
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
        <div class="print-geom-totals" style="margin-top: 2px; font-weight: 700; display: flex; flex-direction: column; gap: 3px;">
          ${incArea && areaTotalStrs.length > 0 ? `<span style="color: #0f172a;">Total Area: ${areaTotalStrs.join(', ')}</span>` : ''}
          ${incVolume && volTotalStrs.length > 0 ? `<span style="color: #0f172a;">Total Vol: ${volTotalStrs.join(', ')}</span>` : ''}
        </div>
      `;
    }

    const html = `
      <div class="print-sheet-frame is-size-${opts.textSize}${opts.textSize === 'compact' ? ' is-compact' : ''}">
        ${companyHeaderHtml}

        <div class="print-page-header">
          <div class="print-header-main">
            <div class="print-main-title">${this.escapeHtml(opts.title)}</div>
            <div class="print-sub-title">${this.escapeHtml(metaParts.join(' · '))}</div>
          </div>
          <div class="print-header-meta">
            <div class="print-date-tag">Date: ${this.escapeHtml(opts.date)}</div>
          </div>
        </div>

        <div class="print-content-columns">
          <div class="print-table-column">
            <table class="print-table">
              <thead>
                <tr>
                  <th style="width: 28px; text-align: center;">#</th>
                  <th colspan="2"><div class="print-th-split"><span>Item / Dimension</span><span>Size</span></div></th>
                  ${incArea ? `<th style="text-align: right;">Area</th>` : ''}
                  ${incVolume ? `<th style="text-align: right;">Volume</th>` : ''}
                  ${incNotes ? `<th style="text-align: left;">Notes / Specs</th>` : ''}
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
   * Generates a valid multi-page pure-JavaScript PDF 1.4 binary file Blob
   */
  generatePDFBinary(project, items, options = {}) {
    // Basic PDF 1.4 A4 dimensions: 595.28 x 841.89 pt
    const width = 595.28;
    const height = 841.89;
    const margin = 36; // 0.5 inch margin
    const clamp = (val, min, max) => Math.max(min, Math.min(max, val));

    const onlyVerified = !!options.onlyVerified;
    if (onlyVerified) {
      items = items.filter(i => i.verified);
    }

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

    const estimateWidth = (str, fontSize, isBold) => this._estimatePdfTextWidth(str, fontSize, isBold);

    const truncateToWidth = (str, maxW, fontSize, isBold) => {
      const s = String(str || '');
      if (estimateWidth(s, fontSize, isBold) <= maxW) return s;
      let cut = s.length;
      while (cut > 1 && estimateWidth(s.substring(0, cut) + '..', fontSize, isBold) > maxW) {
        cut--;
      }
      return s.substring(0, Math.max(1, cut)) + '..';
    };

    const wrapToLines = (str, maxW, fontSize, isBold, maxLines = 2) => {
      const raw = String(str || '').trim();
      if (!raw) return ['-'];
      const words = raw.split(/\s+/);
      const out = [];
      let current = '';
      words.forEach((word) => {
        const candidate = current ? `${current} ${word}` : word;
        if (estimateWidth(candidate, fontSize, isBold) <= maxW) {
          current = candidate;
        } else {
          if (current) {
            out.push(current);
            current = word;
          } else {
            out.push(truncateToWidth(word, maxW, fontSize, isBold));
            current = '';
          }
        }
      });
      if (current) out.push(current);
      if (out.length <= maxLines) return out;
      const trimmed = out.slice(0, maxLines);
      trimmed[maxLines - 1] = truncateToWidth(out.slice(maxLines - 1).join(' '), maxW, fontSize, isBold);
      return trimmed;
    };

    const textSize = this._resolveTextSize(options);
    const ty = this._getPdfTypography(textSize);
    const incArea = (options.includeArea !== undefined) ? !!options.includeArea : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incVol = (options.includeVolume !== undefined) ? !!options.includeVolume : (options.includeAreaVolume !== undefined ? !!options.includeAreaVolume : false);
    const incNotes = (options.includeNotes !== undefined) ? !!options.includeNotes : false;
    const incSign = !!options.includeSignature;
    const commonUnit = options.commonUnit || '';
    const areaUnitFormat = options.areaUnit || '';
    const volumeUnitFormat = options.volumeUnit || '';
    const displayItems = items.map(item => this.getDisplayItem(item, commonUnit, areaUnitFormat, volumeUnitFormat));
    const dateStr = options.date || new Date().toLocaleDateString();
    const rawTitle = String(options.title || 'SIZE SHEET');
    const maxTitleChars = textSize === 'large' ? 36 : 44;
    const titleText = rawTitle.length > maxTitleChars ? rawTitle.substring(0, maxTitleChars - 2) + '..' : rawTitle;
    const metaSubText = this._buildDocMetaParts(items, {
      onlyVerified,
      commonUnit,
      includeArea: incArea,
      areaUnit: areaUnitFormat,
      includeVolume: incVol,
      volumeUnit: volumeUnitFormat
    }).join('  |  ');

    // Prepare optional JPEG images (companyLogo & sketchData) from cache
    const xObjects = [];
    const logoImg = (options.companyLogo && this._imageCache[options.companyLogo] && typeof this._imageCache[options.companyLogo] === 'object')
      ? this._imageCache[options.companyLogo]
      : null;
    const sketchImg = (options.includeSketch && project.sketchData && this._imageCache[project.sketchData] && typeof this._imageCache[project.sketchData] === 'object')
      ? this._imageCache[project.sketchData]
      : null;

    let logoName = null;
    if (logoImg) {
      logoName = `Im${xObjects.length + 1}`;
      xObjects.push({ name: logoName, img: logoImg });
    }

    // Dynamic collision-free column widths computed via shared helper
    const colLayout = this._computePdfColumnLayout(items, displayItems, ty, { textSize, incArea, incVol, incNotes });
    const { totalTableWidth, wNotes, colX } = colLayout;

    const pages = [];
    let lines = [];
    let tableY = 0;

    const drawRightText = (xRight, y, font, size, rawText, isBold = false) => {
      const safe = sanitize(rawText);
      const textW = estimateWidth(String(rawText || ''), size, isBold);
      const x = Math.max(margin, xRight - textW);
      lines.push(`BT ${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${safe}) Tj ET`);
    };

    const drawTableHeader = (yTop) => {
      const tableHeaderHeight = ty.thHeight;
      lines.push(`0.78 0.80 0.84 RG 0.7 w ${margin} ${(yTop - tableHeaderHeight).toFixed(2)} m ${(width - margin).toFixed(2)} ${(yTop - tableHeaderHeight).toFixed(2)} l S`);
      lines.push(`0.20 0.25 0.33 rg`);
      const thTextY = yTop - Math.round((tableHeaderHeight + ty.th * 0.65) * 0.52);
      lines.push(`BT /F2 ${ty.th} Tf ${margin + 6} ${thTextY.toFixed(2)} Td (#) Tj ET`);
      lines.push(`BT /F2 ${ty.th} Tf ${colX.label.toFixed(2)} ${thTextY.toFixed(2)} Td (ITEM / DIMENSION) Tj ET`);
      drawRightText(colX.valRight, thTextY, '/F2', ty.th, 'SIZE', true);
      if (incArea) drawRightText(colX.areaRight, thTextY, '/F2', ty.th, 'AREA', true);
      if (incVol) drawRightText(colX.volRight, thTextY, '/F2', ty.th, 'VOLUME', true);
      if (incNotes) lines.push(`BT /F2 ${ty.th} Tf ${colX.notes.toFixed(2)} ${thTextY.toFixed(2)} Td (NOTES / SPECS) Tj ET`);
      lines.push(`0 0 0 rg`);
      return yTop - tableHeaderHeight;
    };

    const startPage = (isFirstPage) => {
      if (lines.length > 0) {
        pages.push(lines);
      }
      lines = ['q'];
      let currentTop = height - 36;

      if (isFirstPage) {
        // Optional Company Branding Bar (matches .print-company-bar)
        if (options.companyName || logoImg) {
          let textX = margin;
          if (logoImg && logoName) {
            const maxLogoH = 24;
            const logoScale = Math.min(maxLogoH / logoImg.height, 64 / logoImg.width);
            const lw = logoImg.width * logoScale;
            const lh = logoImg.height * logoScale;
            lines.push(`q ${lw.toFixed(2)} 0 0 ${lh.toFixed(2)} ${margin} ${(currentTop - lh + 8).toFixed(2)} cm /${logoName} Do Q`);
            textX = margin + lw + 8;
          }
          if (options.companyName) {
            lines.push(`0.06 0.09 0.16 rg`);
            lines.push(`BT /F2 ${ty.company} Tf ${textX.toFixed(2)} ${currentTop.toFixed(2)} Td (${sanitize(options.companyName.toUpperCase())}) Tj ET`);
          }
          if (options.companyContact) {
            lines.push(`0.38 0.43 0.50 rg`);
            lines.push(`BT /F1 ${ty.contact} Tf ${textX.toFixed(2)} ${(currentTop - 11.5).toFixed(2)} Td (${sanitize(options.companyContact)}) Tj ET`);
          }
          const barBottom = currentTop - (options.companyContact ? 17 : 11);
          lines.push(`0.82 0.85 0.90 RG 0.5 w ${margin} ${(barBottom - 4).toFixed(2)} m ${(width - margin).toFixed(2)} ${(barBottom - 4).toFixed(2)} l S`);
          currentTop = barBottom - 19;
        }

        // Main Header + Meta Sub-line + Date
        lines.push(`0.06 0.09 0.16 rg`);
        lines.push(`BT /F2 ${ty.title} Tf ${margin} ${currentTop.toFixed(2)} Td (${sanitize(titleText)}) Tj ET`);
        lines.push(`0.28 0.33 0.41 rg`);
        drawRightText(width - margin, currentTop + 1, '/F1', ty.meta, `Date: ${dateStr}`, false);
        const metaOffsetY = Math.round(ty.title * 0.72) + 2;
        lines.push(`0.39 0.45 0.55 rg`);
        lines.push(`BT /F1 ${ty.meta} Tf ${margin} ${(currentTop - metaOffsetY).toFixed(2)} Td (${sanitize(metaSubText)}) Tj ET`);
        const divY = currentTop - metaOffsetY - 7;
        lines.push(`0.78 0.80 0.84 RG 0.75 w ${margin} ${divY.toFixed(2)} m ${(width - margin).toFixed(2)} ${divY.toFixed(2)} l S`);
        lines.push(`0 0 0 rg`);
        tableY = drawTableHeader(currentTop - ty.headerGap);
      } else {
        // Continuation Page Header
        lines.push(`0.06 0.09 0.16 rg`);
        lines.push(`BT /F2 ${ty.contTitle} Tf ${margin} ${currentTop.toFixed(2)} Td (${sanitize(titleText)} (Continued)) Tj ET`);
        lines.push(`0.28 0.33 0.41 rg`);
        drawRightText(width - margin, currentTop, '/F1', ty.meta, `Date: ${dateStr}`, false);
        lines.push(`0.78 0.80 0.84 RG 0.6 w ${margin} ${(currentTop - 9).toFixed(2)} m ${(width - margin).toFixed(2)} ${(currentTop - 9).toFixed(2)} l S`);
        lines.push(`0 0 0 rg`);
        tableY = drawTableHeader(currentTop - ty.contHeaderGap);
      }
    };

    startPage(true);

    const areaByUnit = {};
    const volByUnit = {};

    if (items.length === 0) {
      lines.push(`0.38 0.43 0.50 rg`);
      const emptyMsg = onlyVerified ? 'No verified measurement records found to print' : 'No measurement records added yet';
      lines.push(`BT /F1 ${ty.label} Tf ${(width / 2 - 110).toFixed(2)} ${(tableY - 22).toFixed(2)} Td (${emptyMsg}) Tj ET`);
      tableY -= 30;
    }

    items.forEach((item, idx) => {
      const display = displayItems[idx];
      const vu = this.formatPdfSafeUnit(display.volumeUnit || (display.unit ? `${display.unit}3` : 'unit3'));
      const au = this.formatPdfSafeUnit(display.areaUnit || (display.unit ? `${display.unit}2` : 'unit2'));
      if (display.area !== null) areaByUnit[au] = (areaByUnit[au] || 0) + display.area;
      if (display.volume !== null) volByUnit[vu] = (volByUnit[vu] || 0) + display.volume;

      const printValText = this.formatPrintValueText(display.value, item.label, display.unit);
      const valWithUnit = display.unit ? `${printValText} ${display.unit}` : printValText;
      const valActualW = estimateWidth(valWithUnit, ty.val, true);
      const availInlineLabelW = (colX.valRight - colX.label) - valActualW - 10;
      const fullItemSpanW = Math.max(80, colX.valRight - colX.label);
      const needsWrapLabel = estimateWidth(item.label, ty.label, true) > availInlineLabelW;

      const notesLines = incNotes ? wrapToLines(item.notes || '-', Math.max(44, wNotes - 6), ty.notes, false, 2) : [];
      const extraH = Math.max(needsWrapLabel ? ty.subLineHeight : 0, notesLines.length > 1 ? ty.noteLineHeight : 0);
      const rowHeight = ty.rowHeight + extraH;

      if (tableY - rowHeight < ty.minRowY) {
        startPage(false);
      }

      const textY = extraH > 0
        ? (tableY - Math.round(ty.label + 4))
        : (tableY - Math.round((ty.rowHeight + ty.label * 0.65) * 0.52));

      // Subtle row bottom divider
      lines.push(`0.93 0.95 0.97 RG 0.35 w ${margin} ${(tableY - rowHeight).toFixed(2)} m ${(width - margin).toFixed(2)} ${(tableY - rowHeight).toFixed(2)} l S`);

      // # and Label
      lines.push(`0.28 0.33 0.41 rg`);
      const num = String(idx + 1).padStart(2, '0');
      lines.push(`BT /F1 ${ty.num} Tf ${margin + 6} ${textY.toFixed(2)} Td (${num}) Tj ET`);

      lines.push(`0.06 0.09 0.16 rg`);
      if (needsWrapLabel) {
        const labelLine = truncateToWidth(item.label, fullItemSpanW, ty.label, true);
        const valY = textY - ty.subLineHeight;
        lines.push(`BT /F2 ${ty.label} Tf ${colX.label.toFixed(2)} ${textY.toFixed(2)} Td (${sanitize(labelLine)}) Tj ET`);
        drawRightText(colX.valRight, valY, '/F2', ty.val, valWithUnit, true);
      } else {
        const label = truncateToWidth(item.label, Math.max(36, availInlineLabelW), ty.label, true);
        lines.push(`BT /F2 ${ty.label} Tf ${colX.label.toFixed(2)} ${textY.toFixed(2)} Td (${sanitize(label)}) Tj ET`);

        // Dotted leader between item & value
        const labelEndX = colX.label + estimateWidth(label, ty.label, true) + 5;
        const valStartX = Math.max(margin, colX.valRight - valActualW) - 5;
        if (valStartX - labelEndX > 6) {
          lines.push(`0.55 0.60 0.68 RG 1.2 w [1.2 3.0] 0 d ${labelEndX.toFixed(2)} ${(textY + 1.5).toFixed(2)} m ${valStartX.toFixed(2)} ${(textY + 1.5).toFixed(2)} l S [] 0 d`);
        }
        drawRightText(colX.valRight, textY, '/F2', ty.val, valWithUnit, true);
      }

      if (incArea) {
        const aStr = display.area !== null ? `${this.formatAreaNumber(display.area)} ${au}` : '-';
        drawRightText(colX.areaRight, textY, '/F2', ty.metric, aStr, true);
      }

      if (incVol) {
        const vStr = display.volume !== null ? `${this.formatVolumeNumber(display.volume)} ${vu}` : '-';
        drawRightText(colX.volRight, textY, '/F2', ty.metric, vStr, true);
      }

      if (incNotes) {
        lines.push(`0.28 0.33 0.41 rg`);
        notesLines.forEach((nLine, lIdx) => {
          lines.push(`BT /F1 ${ty.notes} Tf ${colX.notes.toFixed(2)} ${(textY - lIdx * ty.noteLineHeight).toFixed(2)} Td (${sanitize(nLine)}) Tj ET`);
        });
      }

      tableY -= rowHeight;
    });

    const areaTotalStrs = Object.entries(areaByUnit).map(([u, val]) => `${this.formatAreaNumber(val)} ${u}`);
    const volTotalStrs = Object.entries(volByUnit).map(([u, val]) => `${this.formatVolumeNumber(val)} ${u}`);
    const hasTotals = (incArea && areaTotalStrs.length > 0) || (incVol && volTotalStrs.length > 0);
    const summaryReserve = (hasTotals || incSign) ? ty.summaryReserve : 36;

    // Optional Diagram / Visual Note cleanly framed
    if (sketchImg) {
      if (tableY - summaryReserve - 16 < 115) {
        startPage(false);
        tableY = height - 62;
      }
      const boxTop = tableY - 12;
      const maxSketchH = clamp(boxTop - summaryReserve - 24, 90, 220);
      const innerW = totalTableWidth - 20;
      const scale = Math.min(innerW / sketchImg.width, maxSketchH / sketchImg.height);
      const sw = sketchImg.width * scale;
      const sh = sketchImg.height * scale;
      const boxH = sh + 30;
      const boxBottom = boxTop - boxH;

      // Subtle bordered card around diagram
      lines.push(`0.97 0.98 0.99 rg ${margin} ${boxBottom.toFixed(2)} ${totalTableWidth.toFixed(2)} ${boxH.toFixed(2)} re f`);
      lines.push(`0.88 0.90 0.94 RG 0.6 w ${margin} ${boxBottom.toFixed(2)} ${totalTableWidth.toFixed(2)} ${boxH.toFixed(2)} re S`);
      lines.push(`0.28 0.33 0.41 rg`);
      lines.push(`BT /F2 ${ty.sketchTitle} Tf ${margin + 10} ${(boxTop - 13).toFixed(2)} Td (DIAGRAM / VISUAL NOTE) Tj ET`);

      const sx = margin + (totalTableWidth - sw) / 2;
      const sy = boxBottom + 8;
      const sketchName = `Im${xObjects.length + 1}`;
      xObjects.push({ name: sketchName, img: sketchImg });
      lines.push(`q ${sw.toFixed(2)} 0 0 ${sh.toFixed(2)} ${sx.toFixed(2)} ${sy.toFixed(2)} cm /${sketchName} Do Q`);
      tableY = boxBottom - 12;
    }

    // Summary & Signature Block at bottom of final page
    if (hasTotals || incSign) {
      if (tableY < ty.summaryReserve + 12) {
        startPage(false);
      }
      const bottomY = 34;
      const sigW = ty.sigW;
      const sig2X = width - margin - sigW;
      const sig1X = sig2X - sigW - 18;
      const totalsMaxW = incSign ? Math.max(120, sig1X - margin - 14) : totalTableWidth;

      const wrappedTotalLines = [];
      if (hasTotals) {
        if (incArea && areaTotalStrs.length > 0) {
          wrapToLines(`Total Area: ${areaTotalStrs.join(', ')}`, totalsMaxW, ty.totals, true, 2).forEach(l => wrappedTotalLines.push(l));
        }
        if (incVol && volTotalStrs.length > 0) {
          wrapToLines(`Total Vol: ${volTotalStrs.join(', ')}`, totalsMaxW, ty.totals, true, 2).forEach(l => wrappedTotalLines.push(l));
        }
      }

      const dividerY = Math.max(bottomY + 42, bottomY + 18 + wrappedTotalLines.length * ty.totalLineHeight);
      lines.push(`0.82 0.85 0.90 RG 0.6 w ${margin} ${dividerY.toFixed(2)} m ${(width - margin).toFixed(2)} ${dividerY.toFixed(2)} l S`);

      if (wrappedTotalLines.length > 0) {
        lines.push(`0.06 0.09 0.16 rg`);
        let tyPos = dividerY - 14;
        wrappedTotalLines.forEach((tLine) => {
          lines.push(`BT /F2 ${ty.totals} Tf ${margin} ${tyPos.toFixed(2)} Td (${sanitize(tLine)}) Tj ET`);
          tyPos -= ty.totalLineHeight;
        });
      }

      if (incSign) {
        lines.push(`0.48 0.54 0.62 RG 0.5 w`);
        lines.push(`${sig1X.toFixed(2)} ${bottomY + 16} m ${(sig1X + sigW).toFixed(2)} ${bottomY + 16} l S`);
        lines.push(`${sig2X.toFixed(2)} ${bottomY + 16} m ${(sig2X + sigW).toFixed(2)} ${bottomY + 16} l S`);

        const sig1Label = 'Measured By / Date';
        const sig2Label = 'Approved / Customer';
        const sig1LabelX = sig1X + Math.max(0, (sigW - estimateWidth(sig1Label, ty.sign, false)) / 2);
        const sig2LabelX = sig2X + Math.max(0, (sigW - estimateWidth(sig2Label, ty.sign, false)) / 2);
        lines.push(`0.35 0.40 0.48 rg`);
        lines.push(`BT /F1 ${ty.sign} Tf ${sig1LabelX.toFixed(2)} ${bottomY + 4} Td (${sig1Label}) Tj ET`);
        lines.push(`BT /F1 ${ty.sign} Tf ${sig2LabelX.toFixed(2)} ${bottomY + 4} Td (${sig2Label}) Tj ET`);
      }
    }

    pages.push(lines);

    // Stamp subtle footer with Page X of Y on every page
    const totalPages = pages.length;
    const finalizedStreams = pages.map((pageLines, pIdx) => {
      const pageNumText = `Page ${pIdx + 1} of ${totalPages}`;
      const numW = estimateWidth(pageNumText, ty.footer, false);
      pageLines.push(`0.48 0.54 0.62 rg`);
      pageLines.push(`BT /F1 ${ty.footer} Tf ${margin} 16 Td (SizeNotes Measurement Sheet) Tj ET`);
      pageLines.push(`BT /F1 ${ty.footer} Tf ${(width - margin - numW).toFixed(2)} 16 Td (${sanitize(pageNumText)}) Tj ET`);
      pageLines.push('Q');
      return pageLines.join('\n');
    });

    const encoder = new TextEncoder();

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

    const firstImgObjNum = 5;
    const xObjRefs = xObjects.map((xo, idx) => `/${xo.name} ${firstImgObjNum + idx} 0 R`).join(' ');
    const resourcesDict = xObjRefs
      ? `<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${xObjRefs} >> >>`
      : `<< /Font << /F1 3 0 R /F2 4 0 R >> >>`;

    const firstPageObjNum = firstImgObjNum + xObjects.length;
    const pageObjIds = finalizedStreams.map((_, idx) => firstPageObjNum + idx * 2);
    const kidsRef = pageObjIds.map(id => `${id} 0 R`).join(' ');

    appendObj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    appendObj(2, `<< /Type /Pages /Kids [${kidsRef}] /Count ${finalizedStreams.length} >>`);
    appendObj(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`);
    appendObj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>`);

    xObjects.forEach((xo, idx) => {
      const objNum = firstImgObjNum + idx;
      const img = xo.img;
      appendObj(
        objNum,
        `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`,
        img.bytes,
        `\nendstream`
      );
    });

    finalizedStreams.forEach((streamStr, idx) => {
      const pageObjId = firstPageObjNum + idx * 2;
      const contentObjId = pageObjId + 1;
      const streamBytes = encoder.encode(streamStr);
      appendObj(pageObjId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources ${resourcesDict} /Contents ${contentObjId} 0 R >>`);
      appendObj(contentObjId, `<< /Length ${streamBytes.length} >>\nstream\n`, streamBytes, `\nendstream`);
    });

    const totalObjs = firstPageObjNum + finalizedStreams.length * 2;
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
    const fileName = `${(project.title || 'measurements').toLowerCase().replace(/[^a-z0-9]/g, '-')}-size.pdf`;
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
      const display = this.getDisplayItem(item, options.commonUnit || '', options.areaUnit || '', options.volumeUnit || '');
      const row = [
        idx + 1,
        item.label || '',
        options.commonUnit ? display.value : (item.value || ''),
        options.commonUnit ? display.unit : (item.unit || '')
      ];
      if (incArea) {
        const aUnit = display.areaUnit || (display.unit ? `${display.unit}²` : (item.unit ? `${item.unit}²` : ''));
        row.push(display.area !== null ? `${this.formatAreaNumber(display.area).replace(/,/g, '')} ${aUnit}` : '');
      }
      if (incVolume) {
        const vUnit = display.volumeUnit || (display.unit ? `${display.unit}³` : (item.unit ? `${item.unit}³` : ''));
        row.push(display.volume !== null ? `${this.formatVolumeNumber(display.volume).replace(/,/g, '')} ${vUnit}` : '');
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
