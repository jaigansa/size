/**
 * SizeNotes - Touch & Mouse Sketch Pad Module
 * Optimized for mobile touch, dimension arrows, photo backdrop, text stamps,
 * draggable vector shapes, and fast architectural/tailoring doodle.
 */
class SketchPad {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext('2d');

    this.isDrawing = false;
    this.tool = 'pen'; // 'pen', 'line', 'arrow', 'rect', 'text', 'move', 'eraser'
    this.color = '#0284c7';
    this.lineWidth = 3;

    this.shapes = [];
    this.baseImage = null; // { img, x, y, w, h } for loaded photos or legacy flat data URLs
    this.history = [];

    this.startX = 0;
    this.startY = 0;
    this.currentShape = null;

    this.draggedShape = null;
    this.selectedShapeIndex = -1;
    this.dragLastX = 0;
    this.dragLastY = 0;
    this.hasMovedShape = false;

    this.initCanvasSize(true);
    this.bindEvents();

    // Re-adjust canvas seamlessly on tablet orientation change or window resize
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (this.canvas && this.canvas.offsetParent !== null) {
          this.initCanvasSize(false);
          this.render();
        }
      }, 100);
    });
  }

  getCssDimensions() {
    const dpr = window.devicePixelRatio || 1;
    return {
      dpr,
      cssWidth: this.canvas.width / dpr,
      cssHeight: this.canvas.height / dpr
    };
  }

  initCanvasSize(resetHistory = true) {
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : null;
    const dpr = window.devicePixelRatio || 1;
    const width = (rect && rect.width > 0) ? rect.width : (parent && parent.clientWidth > 0 ? parent.clientWidth : 320);

    let height = 240;
    if (window.innerWidth >= 1024) {
      height = window.innerHeight < 650 ? 260 : 400;
    } else if (window.innerWidth >= 768) {
      height = window.innerHeight < 650 ? 260 : 340;
    }

    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.canvas.style.width = '100%';
    this.canvas.style.height = height + 'px';

    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.scale(dpr, dpr);

    if (resetHistory) {
      this.shapes = [];
      this.baseImage = null;
      this.history = [];
      this.render(false);
      this.saveState();
    } else {
      this.render();
    }
  }

  clearBackground() {
    const { cssWidth, cssHeight } = this.getCssDimensions();

    this.ctx.save();
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(0, 0, cssWidth, cssHeight);
    this.drawGrid(cssWidth, cssHeight);
    this.ctx.restore();
  }

  drawGrid(cssWidth, cssHeight) {
    const spacing = 20;
    const width = cssWidth || this.getCssDimensions().cssWidth;
    const height = cssHeight || this.getCssDimensions().cssHeight;
    this.ctx.fillStyle = '#e2e8f0';
    for (let x = spacing; x < width; x += spacing) {
      for (let y = spacing; y < height; y += spacing) {
        this.ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
      }
    }
  }

  cloneShapes(shapes) {
    return shapes.map(s => (s.points ? { ...s, points: s.points.map(p => ({ ...p })) } : { ...s }));
  }

  saveState() {
    this.history.push({
      baseImage: this.baseImage ? { ...this.baseImage } : null,
      shapes: this.cloneShapes(this.shapes)
    });
    if (this.history.length > 30) {
      this.history.shift();
    }
  }

  undo() {
    if (this.history.length > 1) {
      this.history.pop();
      const prev = this.history[this.history.length - 1];
      this.baseImage = prev.baseImage ? { ...prev.baseImage } : null;
      this.shapes = this.cloneShapes(prev.shapes);
      this.selectedShapeIndex = -1;
      this.render();
    }
  }

  clear() {
    this.shapes = [];
    this.baseImage = null;
    this.selectedShapeIndex = -1;
    this.history = [];
    this.render(false);
    this.saveState();
  }

  getPointerPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    let clientX, clientY;
    if (e.touches && e.touches.length > 0) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }
    return {
      x: clientX - rect.left,
      y: clientY - rect.top
    };
  }

  distanceToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  getTextBounds(shape) {
    const { cssWidth, cssHeight } = this.getCssDimensions();
    this.ctx.save();
    this.ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const textWidth = this.ctx.measureText(shape.text).width;
    this.ctx.restore();
    const boxWidth = textWidth + 16;
    const boxHeight = 22;
    const startX = Math.max(4, Math.min(shape.x - boxWidth / 2, cssWidth - boxWidth - 4));
    const startY = Math.max(4, Math.min(shape.y - boxHeight / 2, cssHeight - boxHeight - 4));
    return { x: startX, y: startY, w: boxWidth, h: boxHeight };
  }

  hitTest(x, y) {
    const threshold = 12;
    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      if (s.type === 'eraser') continue;

      if (s.type === 'line' || s.type === 'arrow') {
        if (this.distanceToSegment(x, y, s.x1, s.y1, s.x2, s.y2) <= threshold) return i;
      } else if (s.type === 'rect') {
        const minX = Math.min(s.x1, s.x2);
        const maxX = Math.max(s.x1, s.x2);
        const minY = Math.min(s.y1, s.y2);
        const maxY = Math.max(s.y1, s.y2);
        const onLeft = this.distanceToSegment(x, y, minX, minY, minX, maxY) <= threshold;
        const onRight = this.distanceToSegment(x, y, maxX, minY, maxX, maxY) <= threshold;
        const onTop = this.distanceToSegment(x, y, minX, minY, maxX, minY) <= threshold;
        const onBottom = this.distanceToSegment(x, y, minX, maxY, maxX, maxY) <= threshold;
        const inside = x >= minX && x <= maxX && y >= minY && y <= maxY;
        if (onLeft || onRight || onTop || onBottom || inside) return i;
      } else if (s.type === 'text') {
        const b = this.getTextBounds(s);
        if (x >= b.x - 6 && x <= b.x + b.w + 6 && y >= b.y - 6 && y <= b.y + b.h + 6) return i;
      } else if (s.type === 'pen' && s.points && s.points.length > 0) {
        if (s.points.length === 1) {
          if (Math.hypot(x - s.points[0].x, y - s.points[0].y) <= threshold) return i;
        } else {
          for (let j = 1; j < s.points.length; j++) {
            if (this.distanceToSegment(x, y, s.points[j - 1].x, s.points[j - 1].y, s.points[j].x, s.points[j].y) <= threshold) {
              return i;
            }
          }
        }
      }
    }
    return -1;
  }

  translateShape(shape, dx, dy) {
    if (shape.type === 'line' || shape.type === 'arrow' || shape.type === 'rect') {
      shape.x1 += dx;
      shape.y1 += dy;
      shape.x2 += dx;
      shape.y2 += dy;
    } else if (shape.type === 'text') {
      shape.x += dx;
      shape.y += dy;
    } else if (shape.type === 'pen' && shape.points) {
      shape.points.forEach(p => {
        p.x += dx;
        p.y += dy;
      });
    }
  }

  drawShape(s) {
    this.ctx.save();
    this.ctx.strokeStyle = s.type === 'eraser' ? '#ffffff' : s.color;
    this.ctx.fillStyle = s.color;
    this.ctx.lineWidth = s.type === 'eraser' ? s.lineWidth * 4 : s.lineWidth;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';

    if (s.type === 'pen' || s.type === 'eraser') {
      if (s.points && s.points.length > 0) {
        this.ctx.beginPath();
        this.ctx.moveTo(s.points[0].x, s.points[0].y);
        for (let i = 1; i < s.points.length; i++) {
          this.ctx.lineTo(s.points[i].x, s.points[i].y);
        }
        if (s.points.length === 1) {
          this.ctx.lineTo(s.points[0].x + 0.01, s.points[0].y);
        }
        this.ctx.stroke();
      }
    } else if (s.type === 'line') {
      this.ctx.beginPath();
      this.ctx.moveTo(s.x1, s.y1);
      this.ctx.lineTo(s.x2, s.y2);
      this.ctx.stroke();
    } else if (s.type === 'arrow') {
      this.drawArrow(s.x1, s.y1, s.x2, s.y2);
    } else if (s.type === 'rect') {
      this.ctx.strokeRect(s.x1, s.y1, s.x2 - s.x1, s.y2 - s.y1);
    } else if (s.type === 'text') {
      this.drawTextBadge(s.text, s.x, s.y, s.color);
    }
    this.ctx.restore();
  }

  drawSelectionOutline(s) {
    let minX, minY, maxX, maxY;
    if (s.type === 'line' || s.type === 'arrow' || s.type === 'rect') {
      minX = Math.min(s.x1, s.x2);
      maxX = Math.max(s.x1, s.x2);
      minY = Math.min(s.y1, s.y2);
      maxY = Math.max(s.y1, s.y2);
    } else if (s.type === 'text') {
      const b = this.getTextBounds(s);
      minX = b.x;
      minY = b.y;
      maxX = b.x + b.w;
      maxY = b.y + b.h;
    } else if (s.type === 'pen' && s.points && s.points.length > 0) {
      minX = Math.min(...s.points.map(p => p.x));
      maxX = Math.max(...s.points.map(p => p.x));
      minY = Math.min(...s.points.map(p => p.y));
      maxY = Math.max(...s.points.map(p => p.y));
    } else {
      return;
    }

    const pad = 6;
    this.ctx.save();
    this.ctx.strokeStyle = '#0284c7';
    this.ctx.lineWidth = 1.5;
    this.ctx.setLineDash([4, 3]);
    this.ctx.strokeRect(minX - pad, minY - pad, (maxX - minX) + pad * 2, (maxY - minY) + pad * 2);
    this.ctx.restore();
  }

  render(showSelection = true) {
    this.clearBackground();
    if (this.baseImage && this.baseImage.img) {
      const bi = this.baseImage;
      this.ctx.drawImage(bi.img, 0, 0, bi.img.width, bi.img.height, bi.x, bi.y, bi.w, bi.h);
    }
    this.shapes.forEach(s => this.drawShape(s));
    if (this.currentShape) {
      this.drawShape(this.currentShape);
    }
    if (showSelection && this.selectedShapeIndex >= 0 && this.shapes[this.selectedShapeIndex]) {
      this.drawSelectionOutline(this.shapes[this.selectedShapeIndex]);
    }
  }

  bindEvents() {
    const start = (e) => {
      e.preventDefault();
      const pos = this.getPointerPos(e);

      if (this.tool === 'move') {
        const hitIdx = this.hitTest(pos.x, pos.y);
        if (hitIdx >= 0) {
          this.selectedShapeIndex = hitIdx;
          this.draggedShape = this.shapes[hitIdx];
          this.dragLastX = pos.x;
          this.dragLastY = pos.y;
          this.hasMovedShape = false;
          this.canvas.style.cursor = 'grabbing';
          this.render(true);
        } else {
          this.selectedShapeIndex = -1;
          this.draggedShape = null;
          this.render(false);
        }
        return;
      }

      if (this.tool === 'text') {
        const label = window.prompt('Enter measurement note or dimension label (e.g. "140 cm", "Clearance"):');
        if (label && label.trim()) {
          this.shapes.push({
            type: 'text',
            text: label.trim(),
            x: pos.x,
            y: pos.y,
            color: this.color
          });
          this.render(false);
          this.saveState();
        }
        return;
      }

      this.selectedShapeIndex = -1;
      this.isDrawing = true;
      this.startX = pos.x;
      this.startY = pos.y;

      if (this.tool === 'pen' || this.tool === 'eraser') {
        this.currentShape = {
          type: this.tool,
          points: [{ x: pos.x, y: pos.y }],
          color: this.color,
          lineWidth: this.lineWidth
        };
      } else {
        this.currentShape = {
          type: this.tool,
          x1: pos.x,
          y1: pos.y,
          x2: pos.x,
          y2: pos.y,
          color: this.color,
          lineWidth: this.lineWidth
        };
      }
      this.render(false);
    };

    const move = (e) => {
      if (this.tool === 'move') {
        if (!this.draggedShape) return;
        e.preventDefault();
        const pos = this.getPointerPos(e);
        const dx = pos.x - this.dragLastX;
        const dy = pos.y - this.dragLastY;
        if (dx !== 0 || dy !== 0) {
          this.translateShape(this.draggedShape, dx, dy);
          this.dragLastX = pos.x;
          this.dragLastY = pos.y;
          this.hasMovedShape = true;
          this.render(true);
        }
        return;
      }

      if (!this.isDrawing || !this.currentShape) return;
      e.preventDefault();
      const pos = this.getPointerPos(e);

      if (this.currentShape.type === 'pen' || this.currentShape.type === 'eraser') {
        this.currentShape.points.push({ x: pos.x, y: pos.y });
      } else {
        this.currentShape.x2 = pos.x;
        this.currentShape.y2 = pos.y;
      }
      this.render(false);
    };

    const end = (e) => {
      if (this.tool === 'move') {
        if (this.draggedShape) {
          e.preventDefault();
          if (this.hasMovedShape) {
            this.saveState();
          }
          this.draggedShape = null;
          this.selectedShapeIndex = -1;
          this.hasMovedShape = false;
          this.canvas.style.cursor = 'grab';
          this.render(false);
        }
        return;
      }

      if (!this.isDrawing) return;
      e.preventDefault();
      this.isDrawing = false;
      if (this.currentShape) {
        this.shapes.push(this.currentShape);
        this.currentShape = null;
      }
      this.render(false);
      this.saveState();
    };

    this.canvas.addEventListener('mousedown', start);
    this.canvas.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);

    this.canvas.addEventListener('touchstart', start, { passive: false });
    this.canvas.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end, { passive: false });
  }

  drawArrow(fromX, fromY, toX, toY) {
    const headlen = 10;
    const dx = toX - fromX;
    const dy = toY - fromY;
    const angle = Math.atan2(dy, dx);

    this.ctx.beginPath();
    this.ctx.moveTo(fromX, fromY);
    this.ctx.lineTo(toX, toY);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(toX, toY);
    this.ctx.lineTo(toX - headlen * Math.cos(angle - Math.PI / 6), toY - headlen * Math.sin(angle - Math.PI / 6));
    this.ctx.lineTo(toX - headlen * Math.cos(angle + Math.PI / 6), toY - headlen * Math.sin(angle + Math.PI / 6));
    this.ctx.closePath();
    this.ctx.fill();

    this.ctx.beginPath();
    this.ctx.moveTo(fromX, fromY);
    this.ctx.lineTo(fromX + headlen * Math.cos(angle - Math.PI / 6), fromY + headlen * Math.sin(angle - Math.PI / 6));
    this.ctx.lineTo(fromX + headlen * Math.cos(angle + Math.PI / 6), fromY + headlen * Math.sin(angle + Math.PI / 6));
    this.ctx.closePath();
    this.ctx.fill();
  }

  drawTextBadge(text, x, y, color = this.color) {
    const { cssWidth, cssHeight } = this.getCssDimensions();

    this.ctx.save();
    this.ctx.font = 'bold 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const metrics = this.ctx.measureText(text);
    const textWidth = metrics.width;
    const paddingX = 8;
    const boxWidth = textWidth + paddingX * 2;
    const boxHeight = 22;

    const startX = Math.max(4, Math.min(x - boxWidth / 2, cssWidth - boxWidth - 4));
    const startY = Math.max(4, Math.min(y - boxHeight / 2, cssHeight - boxHeight - 4));

    this.ctx.fillStyle = '#ffffff';
    this.ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    this.ctx.shadowBlur = 4;
    this.ctx.shadowOffsetY = 1;
    this.roundRect(startX, startY, boxWidth, boxHeight, 4, true, false);

    this.ctx.shadowColor = 'transparent';
    this.ctx.lineWidth = 1.5;
    this.ctx.strokeStyle = color;
    this.roundRect(startX, startY, boxWidth, boxHeight, 4, false, true);

    this.ctx.fillStyle = color;
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(text, startX + boxWidth / 2, startY + boxHeight / 2);
    this.ctx.restore();
  }

  roundRect(x, y, w, h, r, fill, stroke) {
    if (w < 2 * r) r = w / 2;
    if (h < 2 * r) r = h / 2;
    this.ctx.beginPath();
    this.ctx.moveTo(x + r, y);
    this.ctx.arcTo(x + w, y, x + w, y + h, r);
    this.ctx.arcTo(x + w, y + h, x, y + h, r);
    this.ctx.arcTo(x, y + h, x, y, r);
    this.ctx.arcTo(x, y, x + w, y, r);
    this.ctx.closePath();
    if (fill) this.ctx.fill();
    if (stroke) this.ctx.stroke();
  }

  loadPhoto(file, callback) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const { cssWidth, cssHeight } = this.getCssDimensions();

        const hRatio = cssWidth / img.width;
        const vRatio = cssHeight / img.height;
        const ratio = Math.min(hRatio, vRatio);
        const drawWidth = img.width * ratio;
        const drawHeight = img.height * ratio;
        const shiftX = (cssWidth - drawWidth) / 2;
        const shiftY = (cssHeight - drawHeight) / 2;

        this.baseImage = { img, x: shiftX, y: shiftY, w: drawWidth, h: drawHeight };
        this.render(false);
        this.saveState();
        if (callback) callback();
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  toDataURL() {
    this.render(false);
    return this.canvas.toDataURL('image/png');
  }

  loadFromDataURL(dataUrl, callback) {
    if (!dataUrl) {
      this.clear();
      if (callback) callback();
      return;
    }
    const img = new Image();
    img.onload = () => {
      const { cssWidth, cssHeight } = this.getCssDimensions();
      this.shapes = [];
      this.selectedShapeIndex = -1;
      this.baseImage = { img, x: 0, y: 0, w: cssWidth, h: cssHeight };
      this.history = [];
      this.render(false);
      this.saveState();
      if (callback) callback();
    };
    img.src = dataUrl;
  }
}

window.SketchPad = SketchPad;
