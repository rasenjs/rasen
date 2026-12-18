/**
 * Shared runtime for the @rasenjs/gfx interactive tutorial.
 *
 * Everything here is dependency-free and runs from a single HTML file:
 *   - chapter registry
 *   - column-major mat4 math (same convention as @rasenjs/math)
 *   - WebGL2 demo helper (compile, resize, visibility-aware rAF loop)
 *   - Canvas2D diagram helper
 *   - UI controls, syntax-highlighted code blocks, color parsing
 */
(function () {
  'use strict';

  var T = (window.GfxTutorial = window.GfxTutorial || {});
  T.chapters = [];
  T.registerChapter = function (chapter) {
    T.chapters.push(chapter);
  };

  // ---------------------------------------------------------------------------
  // Demo lifecycle registry
  //
  // Every WebGL / Canvas2D demo registers itself here. The boot code activates
  // a chapter only when it is near the viewport and calls T._disposeWithin()
  // when it leaves, so the page never holds more than a handful of live WebGL
  // contexts (browsers cap them around 16 and silently lose the oldest).
  // ---------------------------------------------------------------------------

  T._demos = [];
  T._cleanups = new Map();

  T._registerDemo = function (demo) {
    T._demos.push(demo);
  };

  /** Register a cleanup callback for a chapter root (timers, rAF loops, ...). */
  T.onCleanup = function (root, fn) {
    if (!T._cleanups.has(root)) T._cleanups.set(root, []);
    T._cleanups.get(root).push(fn);
  };

  /** Dispose every demo and cleanup callback owned by `root`. */
  T._disposeWithin = function (root) {
    for (var i = T._demos.length - 1; i >= 0; i--) {
      var d = T._demos[i];
      if (d && d.canvas && root.contains(d.canvas)) {
        try { d.dispose(); } catch (err) { /* ignore */ }
        T._demos.splice(i, 1);
      }
    }
    var fns = T._cleanups.get(root);
    if (fns) {
      fns.forEach(function (fn) {
        try { fn(); } catch (err) { /* ignore */ }
      });
      T._cleanups.delete(root);
    }
  };

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------

  T.escapeHtml = function (value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  T.clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  T.lerp = function (a, b, t) { return a + (b - a) * t; };
  T.deg = function (d) { return (d * Math.PI) / 180; };
  T.rad = function (r) { return (r * 180) / Math.PI; };
  T.fmt = function (n, digits) {
    var d = digits === undefined ? 2 : digits;
    if (!isFinite(n)) return String(n);
    return Number(n).toFixed(d);
  };
  T.fmtVec = function (arr, digits) {
    return '[' + Array.prototype.map.call(arr, function (v) { return T.fmt(v, digits === undefined ? 2 : digits); }).join(', ') + ']';
  };

  // ---------------------------------------------------------------------------
  // Math — column-major 4x4 matrices, matching WebGL and @rasenjs/math
  // ---------------------------------------------------------------------------

  var M4 = {
    identity: function () {
      return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    },

    multiply: function (a, b) {
      var o = new Float32Array(16);
      for (var c = 0; c < 4; c++) {
        for (var r = 0; r < 4; r++) {
          o[c * 4 + r] =
            a[0 * 4 + r] * b[c * 4 + 0] +
            a[1 * 4 + r] * b[c * 4 + 1] +
            a[2 * 4 + r] * b[c * 4 + 2] +
            a[3 * 4 + r] * b[c * 4 + 3];
        }
      }
      return o;
    },

    translate: function (x, y, z) {
      return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z || 0, 1]);
    },

    scale: function (x, y, z) {
      return new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z === undefined ? 1 : z, 0, 0, 0, 0, 1]);
    },

    rotateZ: function (a) {
      var c = Math.cos(a), s = Math.sin(a);
      return new Float32Array([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    },

    rotateX: function (a) {
      var c = Math.cos(a), s = Math.sin(a);
      return new Float32Array([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]);
    },

    rotateY: function (a) {
      var c = Math.cos(a), s = Math.sin(a);
      return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]);
    },

    ortho: function (left, right, bottom, top, near, far) {
      return new Float32Array([
        2 / (right - left), 0, 0, 0,
        0, 2 / (top - bottom), 0, 0,
        0, 0, -2 / (far - near), 0,
        -(right + left) / (right - left), -(top + bottom) / (top - bottom), -(far + near) / (far - near), 1,
      ]);
    },

    perspective: function (fov, aspect, near, far) {
      var f = 1 / Math.tan(fov / 2);
      var nf = 1 / (near - far);
      return new Float32Array([
        f / aspect, 0, 0, 0,
        0, f, 0, 0,
        0, 0, (far + near) * nf, -1,
        0, 0, 2 * far * near * nf, 0,
      ]);
    },

    lookAt: function (eye, target, up) {
      var z = V3.normalize(V3.sub(eye, target));
      var x = V3.normalize(V3.cross(up, z));
      var y = V3.cross(z, x);
      return new Float32Array([
        x[0], y[0], z[0], 0,
        x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0,
        -V3.dot(x, eye), -V3.dot(y, eye), -V3.dot(z, eye), 1,
      ]);
    },

    transformPoint: function (m, x, y, z) {
      var zz = z || 0;
      return [
        m[0] * x + m[4] * y + m[8] * zz + m[12],
        m[1] * x + m[5] * y + m[9] * zz + m[13],
        m[2] * x + m[6] * y + m[10] * zz + m[14],
        m[3] * x + m[7] * y + m[11] * zz + m[15],
      ];
    },

    invert: function (a) {
      var a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
      var a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
      var a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
      var a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
      var b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10;
      var b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
      var b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
      var b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
      var b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31;
      var b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
      var det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!det) return null;
      det = 1.0 / det;
      var o = new Float32Array(16);
      o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
      o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
      o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
      o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
      o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
      o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
      o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
      o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
      o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
      o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
      o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
      o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
      o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
      o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
      o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
      o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
      return o;
    },

    /**
     * gfx 2D camera: (cx, cy) is the world point at the screen center,
     * zoom scales the visible world rect. Matches computeCameraMatrix().
     */
    camera2D: function (cx, cy, zoom, width, height) {
      var halfW = width / (2 * zoom);
      var halfH = height / (2 * zoom);
      return M4.ortho(cx - halfW, cx + halfW, cy - halfH, cy + halfH, -1000, 1000);
    },

    /** World point -> screen pixel (top-left origin, y down). */
    worldToScreen: function (m, x, y, width, height) {
      var p = M4.transformPoint(m, x, y, 0);
      var nx = p[0] / p[3];
      var ny = p[1] / p[3];
      return [(nx * 0.5 + 0.5) * width, (1 - (ny * 0.5 + 0.5)) * height];
    },

    /** Screen pixel (top-left origin) -> world point. */
    screenToWorld: function (m, sx, sy, width, height) {
      var inv = M4.invert(m);
      if (!inv) return [0, 0];
      var nx = (sx / width) * 2 - 1;
      var ny = 1 - (sy / height) * 2;
      var p = M4.transformPoint(inv, nx, ny, 0);
      return [p[0] / p[3], p[1] / p[3]];
    },

    /** Row-major 4x4 strings for display. */
    rows: function (m) {
      var rows = [];
      for (var r = 0; r < 4; r++) {
        rows.push([
          m[0 * 4 + r], m[1 * 4 + r], m[2 * 4 + r], m[3 * 4 + r],
        ]);
      }
      return rows;
    },
  };

  var V3 = {
    sub: function (a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; },
    add: function (a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; },
    scale: function (a, s) { return [a[0] * s, a[1] * s, a[2] * s]; },
    dot: function (a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; },
    cross: function (a, b) {
      return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ];
    },
    length: function (a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); },
    normalize: function (a) {
      var l = V3.length(a) || 1;
      return [a[0] / l, a[1] / l, a[2] / l];
    },
  };

  T.math = { M4: M4, V3: V3 };

  // ---------------------------------------------------------------------------
  // Color
  // ---------------------------------------------------------------------------

  T.color = {
    parse: function (str) {
      str = String(str).trim();
      if (str.charAt(0) === '#') {
        var hex = str.slice(1);
        if (hex.length === 3 || hex.length === 4) {
          hex = hex.split('').map(function (c) { return c + c; }).join('');
        }
        var r = parseInt(hex.slice(0, 2), 16) / 255;
        var g = parseInt(hex.slice(2, 4), 16) / 255;
        var b = parseInt(hex.slice(4, 6), 16) / 255;
        var a = hex.length >= 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
        return { r: r, g: g, b: b, a: a };
      }
      var m = str.match(/rgba?\(([^)]+)\)/);
      if (m) {
        var p = m[1].split(',').map(function (s) { return parseFloat(s); });
        return {
          r: (p[0] || 0) / 255,
          g: (p[1] || 0) / 255,
          b: (p[2] || 0) / 255,
          a: p[3] === undefined ? 1 : p[3],
        };
      }
      return { r: 1, g: 1, b: 1, a: 1 };
    },
    css: function (c, alpha) {
      var a = alpha === undefined ? c.a : alpha;
      return 'rgba(' + Math.round(c.r * 255) + ',' + Math.round(c.g * 255) + ',' + Math.round(c.b * 255) + ',' + a + ')';
    },
    toHex: function (c) {
      function h(v) { return ('0' + Math.round(T.clamp(v, 0, 1) * 255).toString(16)).slice(-2); }
      return '#' + h(c.r) + h(c.g) + h(c.b);
    },
  };

  // ---------------------------------------------------------------------------
  // Syntax-highlighted code block
  // ---------------------------------------------------------------------------

  var KEYWORDS = new Set([
    'attribute', 'uniform', 'varying', 'precision', 'mediump', 'highp', 'lowp',
    'void', 'float', 'int', 'bool', 'vec2', 'vec3', 'vec4', 'mat2', 'mat3', 'mat4',
    'sampler2D', 'in', 'out', 'inout', 'const', 'if', 'else', 'for', 'while',
    'return', 'discard', 'struct', 'layout', 'flat', 'import', 'export', 'from',
    'let', 'var', 'function', 'class', 'interface', 'type', 'new', 'true', 'false',
    'null', 'undefined', 'this', 'async', 'await', 'break', 'continue', 'switch',
    'case', 'default', 'extends', 'implements', 'public', 'private', 'readonly',
    'as', 'of', 'typeof', 'instanceof', 'delete', 'throw', 'try', 'catch', 'finally',
    'yield', 'static', 'get', 'set', 'enum', 'namespace', 'declare', 'abstract',
  ]);

  var TYPES = new Set([
    'Float32Array', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int32Array',
    'WebGLRenderingContext', 'WebGL2RenderingContext', 'WebGLProgram', 'WebGLBuffer',
    'WebGLTexture', 'WebGLFramebuffer', 'WebGLVertexArrayObject', 'Mat4x4f', 'Vec3f',
    'GfxNode', 'Renderer', 'WebGLRenderer', 'WebGPURenderer', 'TransformState',
    'BatchItem', 'Color', 'MaybeRef', 'Mountable', 'Component3D', 'Array', 'Object',
    'Map', 'Set', 'Promise', 'Math', 'Number', 'String', 'Boolean', 'Error', 'console',
    'window', 'document', 'gl', 'Float32Array', 'Uint8Array', 'Uint32Array',
  ]);

  function tokSpan(cls, text) {
    return '<span class="tok-' + cls + '">' + T.escapeHtml(text) + '</span>';
  }

  function highlight(source) {
    var src = String(source).replace(/\t/g, '  ');
    var out = '';
    var i = 0;
    var n = src.length;
    while (i < n) {
      var ch = src[i];
      if (ch === '/' && src[i + 1] === '/') {
        var j = src.indexOf('\n', i);
        if (j < 0) j = n;
        out += tokSpan('com', src.slice(i, j));
        i = j;
        continue;
      }
      if (ch === '/' && src[i + 1] === '*') {
        var k = src.indexOf('*/', i + 2);
        k = k < 0 ? n : k + 2;
        out += tokSpan('com', src.slice(i, k));
        i = k;
        continue;
      }
      if (ch === '#' && (i === 0 || src[i - 1] === '\n')) {
        var e = src.indexOf('\n', i);
        if (e < 0) e = n;
        out += tokSpan('pre', src.slice(i, e));
        i = e;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        var q = i + 1;
        while (q < n) {
          if (src[q] === '\\') { q += 2; continue; }
          if (src[q] === ch) { q++; break; }
          q++;
        }
        out += tokSpan('str', src.slice(i, q));
        i = q;
        continue;
      }
      if (/[0-9]/.test(ch) && !/[A-Za-z_$]/.test(src[i - 1] || '')) {
        var d = i + 1;
        while (d < n && /[0-9a-fA-FxX._eE+-]/.test(src[d])) {
          if ((src[d] === '+' || src[d] === '-') && !/[eE]/.test(src[d - 1])) break;
          d++;
        }
        out += tokSpan('num', src.slice(i, d));
        i = d;
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        var w = i + 1;
        while (w < n && /[A-Za-z0-9_$]/.test(src[w])) w++;
        var word = src.slice(i, w);
        if (KEYWORDS.has(word)) out += tokSpan('kw', word);
        else if (TYPES.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) out += tokSpan('type', word);
        else if (src[w] === '(') out += tokSpan('fn', word);
        else out += T.escapeHtml(word);
        i = w;
        continue;
      }
      out += T.escapeHtml(ch);
      i++;
    }
    return out;
  }

  /**
   * Render a syntax-highlighted code block.
   * opts: { file, lines, title }
   */
  T.code = function (source, opts) {
    opts = opts || {};
    var head = '';
    if (opts.file) head += '<span class="code-file">' + T.escapeHtml(opts.file) + '</span>';
    if (opts.lines) head += '<span class="code-lines">:' + T.escapeHtml(opts.lines) + '</span>';
    if (opts.title) head += '<span class="code-title">' + T.escapeHtml(opts.title) + '</span>';
    return (
      '<div class="code-block">' +
      (head ? '<div class="code-head">' + head + '</div>' : '') +
      '<div class="code-body"><pre><code>' + highlight(source) + '</code></pre></div>' +
      '</div>'
    );
  };

  /**
   * Render a three-backend shader comparison with tabs.
   *
   * opts: {
   *   webgpu, webgl2, webgl1: shader source strings (or null/undefined when
   *     the backend cannot express the feature),
   *   note: HTML string explaining fallback / limitations,
   *   title: optional heading,
   *   file: optional source file label shown in each code block,
   * }
   */
  T.shaderTabs = function (opts) {
    opts = opts || {};
    var langs = [
      { key: 'webgpu', label: 'WebGPU · WGSL', source: opts.webgpu },
      { key: 'webgl2', label: 'WebGL2 · GLSL ES 3.00', source: opts.webgl2 },
      { key: 'webgl1', label: 'WebGL1 · GLSL ES 1.00', source: opts.webgl1 },
    ];
    var tabs = langs.map(function (l, i) {
      return (
        '<button type="button" class="shader-tab' + (i === 0 ? ' active' : '') +
        '" data-lang="' + l.key + '">' + T.escapeHtml(l.label) + '</button>'
      );
    }).join('');
    var panes = langs.map(function (l, i) {
      var body = l.source
        ? T.code(l.source, { file: opts.file, title: l.label })
        : '<div class="shader-missing">此版本不适用或无法表达该特性，见下方说明。</div>';
      return (
        '<div class="shader-pane' + (i === 0 ? ' active' : '') + '" data-lang="' + l.key + '">' +
        body + '</div>'
      );
    }).join('');
    var note = opts.note ? '<div class="shader-note">' + opts.note + '</div>' : '';
    return (
      '<div class="shader-tabs">' +
      (opts.title ? '<div class="shader-tabs-title">' + T.escapeHtml(opts.title) + '</div>' : '') +
      '<div class="shader-tab-row">' + tabs + '</div>' +
      panes + note +
      '</div>'
    );
  };

  // ---------------------------------------------------------------------------
  // UI controls
  // ---------------------------------------------------------------------------

  /**
   * Build a set of controls inside `container`.
   * spec: { type: 'slider'|'toggle'|'select'|'button'|'color', name, label, ... }
   * Returns { values, set(name, value), el }.
   */
  T.controls = function (container, specs) {
    var values = {};
    var setters = {};
    container.innerHTML = '';

    specs.forEach(function (spec) {
      var row = document.createElement('div');
      row.className = 'ctl-row';

      if (spec.type === 'slider') {
        var top = document.createElement('div');
        top.className = 'ctl-top';
        var label = document.createElement('span');
        label.className = 'ctl-label';
        label.textContent = spec.label;
        var val = document.createElement('span');
        val.className = 'ctl-val';
        top.appendChild(label);
        top.appendChild(val);

        var input = document.createElement('input');
        input.type = 'range';
        input.min = spec.min;
        input.max = spec.max;
        input.step = spec.step === undefined ? 1 : spec.step;
        input.value = spec.value;
        var fmt = spec.format || function (v) { return String(v); };
        var update = function () {
          var v = parseFloat(input.value);
          val.textContent = fmt(v);
          values[spec.name] = v;
          if (spec.onInput) spec.onInput(v);
        };
        input.addEventListener('input', update);
        row.appendChild(top);
        row.appendChild(input);
        values[spec.name] = spec.value;
        val.textContent = fmt(spec.value);
        setters[spec.name] = function (v) { input.value = v; update(); };
      } else if (spec.type === 'toggle') {
        row.classList.add('ctl-toggle');
        var tlabel = document.createElement('span');
        tlabel.className = 'ctl-label';
        tlabel.textContent = spec.label;
        var sw = document.createElement('button');
        sw.type = 'button';
        sw.className = 'switch' + (spec.value ? ' on' : '');
        sw.setAttribute('aria-pressed', String(!!spec.value));
        var setToggle = function (v) {
          values[spec.name] = !!v;
          sw.classList.toggle('on', !!v);
          sw.setAttribute('aria-pressed', String(!!v));
          if (spec.onInput) spec.onInput(!!v);
        };
        sw.addEventListener('click', function () { setToggle(!values[spec.name]); });
        row.appendChild(tlabel);
        row.appendChild(sw);
        values[spec.name] = !!spec.value;
        setters[spec.name] = setToggle;
      } else if (spec.type === 'select') {
        var slabel = document.createElement('span');
        slabel.className = 'ctl-label';
        slabel.textContent = spec.label;
        var sel = document.createElement('select');
        (spec.options || []).forEach(function (o) {
          var opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          sel.appendChild(opt);
        });
        sel.value = spec.value;
        sel.addEventListener('change', function () {
          values[spec.name] = sel.value;
          if (spec.onInput) spec.onInput(sel.value);
        });
        row.appendChild(slabel);
        row.appendChild(sel);
        values[spec.name] = spec.value;
        setters[spec.name] = function (v) { sel.value = v; values[spec.name] = v; };
      } else if (spec.type === 'button') {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn' + (spec.active ? ' active' : '');
        btn.textContent = spec.label;
        btn.addEventListener('click', function () { if (spec.onClick) spec.onClick(); });
        row.appendChild(btn);
        setters[spec.name] = function (v) { btn.classList.toggle('active', !!v); };
      } else if (spec.type === 'color') {
        var clabel = document.createElement('span');
        clabel.className = 'ctl-label';
        clabel.textContent = spec.label;
        var cinput = document.createElement('input');
        cinput.type = 'color';
        cinput.value = spec.value;
        cinput.addEventListener('input', function () {
          values[spec.name] = cinput.value;
          if (spec.onInput) spec.onInput(cinput.value);
        });
        row.appendChild(clabel);
        row.appendChild(cinput);
        values[spec.name] = spec.value;
        setters[spec.name] = function (v) { cinput.value = v; values[spec.name] = v; };
      }

      container.appendChild(row);
    });

    return {
      values: values,
      set: function (name, v) { if (setters[name]) setters[name](v); },
      el: container,
    };
  };

  // ---------------------------------------------------------------------------
  // WebGL demo helper
  // ---------------------------------------------------------------------------

  function compileShader(gl, type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(shader) || 'unknown shader compile error';
      gl.deleteShader(shader);
      return { shader: null, error: log };
    }
    return { shader: shader, error: null };
  }

  function buildProgram(gl, vertexSource, fragmentSource) {
    var v = compileShader(gl, gl.VERTEX_SHADER, vertexSource);
    if (v.error) return { program: null, error: 'Vertex shader: ' + v.error };
    var f = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    if (f.error) {
      gl.deleteShader(v.shader);
      return { program: null, error: 'Fragment shader: ' + f.error };
    }
    var program = gl.createProgram();
    gl.attachShader(program, v.shader);
    gl.attachShader(program, f.shader);
    gl.linkProgram(program);
    gl.deleteShader(v.shader);
    gl.deleteShader(f.shader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      var log = gl.getProgramInfoLog(program) || 'unknown link error';
      gl.deleteProgram(program);
      return { program: null, error: 'Link: ' + log };
    }
    return { program: program, error: null };
  }

  T.gl = {
    compile: buildProgram,

    /**
     * Create a WebGL2 (fallback WebGL1) demo bound to a canvas.
     *
     * opts:
     *   vertex, fragment   shader sources
     *   onFrame(gl, demo, time, dt)
     *   onResize(gl, demo, cssWidth, cssHeight)
     *   onError(message | null)
     *   animate            default true; false = draw only when invalidated
     *   clear              [r,g,b,a] default [0.02,0.03,0.06,1]
     *   autoClear          default true
     *   depth              default false
     *   contextAttrs       extra WebGL context attributes
     */
    create: function (canvas, opts) {
      opts = opts || {};
      var attrs = Object.assign(
        { antialias: true, alpha: false, depth: true, stencil: false, premultipliedAlpha: false },
        opts.contextAttrs || {}
      );
      var gl = canvas.getContext('webgl2', attrs);
      var isWebGL2 = !!gl;
      if (!gl) gl = canvas.getContext('webgl', attrs);
      if (!gl) {
        if (opts.onError) opts.onError('WebGL is not available in this browser');
        return null;
      }

      var demo = {
        gl: gl,
        canvas: canvas,
        isWebGL2: isWebGL2,
        program: null,
        vertexSource: opts.vertex || '',
        fragmentSource: opts.fragment || '',
        uniforms: {},
        attribs: {},
        time: 0,
        frame: 0,
        width: 0,
        height: 0,
        dpr: 1,
        animate: opts.animate !== false,
        visible: true,
        disposed: false,
        clear: opts.clear || [0.02, 0.03, 0.06, 1],
        autoClear: opts.autoClear !== false,
        depth: !!opts.depth,
        onFrame: opts.onFrame || null,
        onResize: opts.onResize || null,
        onError: opts.onError || null,
      };

      var dirty = true;
      var raf = 0;
      var last = performance.now();

      demo.setProgram = function (vertexSource, fragmentSource) {
        var res = buildProgram(gl, vertexSource, fragmentSource);
        if (res.error) {
          if (demo.onError) demo.onError(res.error);
          return { ok: false, error: res.error };
        }
        if (demo.program) gl.deleteProgram(demo.program);
        demo.program = res.program;
        demo.vertexSource = vertexSource;
        demo.fragmentSource = fragmentSource;
        demo.uniforms = {};
        demo.attribs = {};
        gl.useProgram(demo.program);
        if (demo.onError) demo.onError(null);
        dirty = true;
        return { ok: true, error: null };
      };

      demo.use = function () {
        if (demo.program) gl.useProgram(demo.program);
      };

      demo.uniform = function (name, value) {
        if (!demo.program) return;
        var loc = demo.uniforms[name];
        if (loc === undefined) {
          loc = gl.getUniformLocation(demo.program, name);
          demo.uniforms[name] = loc;
        }
        if (loc === null || loc === undefined) return;
        if (typeof value === 'number') {
          gl.uniform1f(loc, value);
        } else if (typeof value === 'boolean') {
          gl.uniform1i(loc, value ? 1 : 0);
        } else if (value instanceof Float32Array) {
          if (value.length === 16) gl.uniformMatrix4fv(loc, false, value);
          else if (value.length === 9) gl.uniformMatrix3fv(loc, false, value);
          else if (value.length === 4) gl.uniform4fv(loc, value);
          else if (value.length === 3) gl.uniform3fv(loc, value);
          else if (value.length === 2) gl.uniform2fv(loc, value);
        } else if (Array.isArray(value)) {
          if (value.length === 16) gl.uniformMatrix4fv(loc, false, new Float32Array(value));
          else if (value.length === 9) gl.uniformMatrix3fv(loc, false, new Float32Array(value));
          else if (value.length === 4) gl.uniform4fv(loc, value);
          else if (value.length === 3) gl.uniform3fv(loc, value);
          else if (value.length === 2) gl.uniform2fv(loc, value);
        }
      };

      demo.attrib = function (name) {
        if (!demo.program) return -1;
        if (demo.attribs[name] === undefined) {
          demo.attribs[name] = gl.getAttribLocation(demo.program, name);
        }
        return demo.attribs[name];
      };

      demo.setClear = function (r, g, b, a) {
        demo.clear = [r, g, b, a === undefined ? 1 : a];
        dirty = true;
      };

      demo.invalidate = function () { dirty = true; };
      demo.requestDraw = function () { dirty = true; };

      function resize() {
        var rect = canvas.getBoundingClientRect();
        var dpr = Math.min(window.devicePixelRatio || 1, 2);
        var w = Math.max(1, Math.round(rect.width * dpr));
        var h = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        demo.width = rect.width;
        demo.height = rect.height;
        demo.dpr = dpr;
        gl.viewport(0, 0, canvas.width, canvas.height);
        if (demo.onResize) demo.onResize(gl, demo, rect.width, rect.height);
        dirty = true;
      }

      function frame(now) {
        if (demo.disposed) return;
        raf = requestAnimationFrame(frame);
        if (!demo.visible) return;
        var dt = Math.max(0, Math.min(0.05, (now - last) / 1000 || 0.016));
        last = now;
        if (!demo.animate && !dirty) return;
        dirty = false;
        demo.time += dt;
        demo.frame++;
        if (demo.autoClear) {
          gl.clearColor(demo.clear[0], demo.clear[1], demo.clear[2], demo.clear[3]);
          if (demo.depth) {
            gl.enable(gl.DEPTH_TEST);
            gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          } else {
            gl.disable(gl.DEPTH_TEST);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
        }
        if (demo.onFrame) demo.onFrame(gl, demo, demo.time, dt);
      }

      if (opts.vertex && opts.fragment) {
        var res = demo.setProgram(opts.vertex, opts.fragment);
        if (!res.ok && opts.onError) opts.onError(res.error);
      }

      var ro = new ResizeObserver(resize);
      ro.observe(canvas);
      var io = new IntersectionObserver(function (entries) {
        // Use the latest entry: the observer can batch a stale false followed
        // by a fresh true for the same canvas.
        demo.visible = entries[entries.length - 1].isIntersecting;
      }, { threshold: 0.01 });
      io.observe(canvas);

      resize();
      raf = requestAnimationFrame(frame);

      demo.dispose = function () {
        if (demo.disposed) return;
        demo.disposed = true;
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        if (demo.program) {
          try { gl.deleteProgram(demo.program); } catch (err) { /* ignore */ }
          demo.program = null;
        }
        // Release the GPU context immediately. The chapter is re-rendered from
        // scratch when it scrolls back, so no stale GL objects survive.
        var lose = gl.getExtension('WEBGL_lose_context');
        if (lose) {
          try { lose.loseContext(); } catch (err) { /* ignore */ }
        }
      };

      T._registerDemo(demo);
      return demo;
    },
  };

  // ---------------------------------------------------------------------------
  // Canvas2D helper (diagrams and visualizations)
  // ---------------------------------------------------------------------------

  /**
   * Bind a 2D canvas with DPR scaling and a visibility-aware loop.
   * draw(ctx, width, height, time, dt) is called in CSS pixels.
   * opts: { animate: false }
   */
  T.canvas2d = function (canvas, draw, opts) {
    opts = opts || {};
    var ctx = canvas.getContext('2d');
    var w = 0, h = 0, dpr = 1;
    var raf = 0, visible = true, disposed = false, dirty = true;
    var last = performance.now();
    var t0 = last;

    function resize() {
      var rect = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, rect.width);
      h = Math.max(1, rect.height);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      dirty = true;
    }

    function frame(now) {
      if (disposed || !visible) { raf = 0; return; }
      raf = requestAnimationFrame(frame);
      if (!opts.animate && !dirty) return;
      dirty = false;
      var dt = Math.max(0, Math.min(0.05, (now - last) / 1000 || 0.016));
      last = now;
      draw(ctx, w, h, Math.max(0, (now - t0) / 1000), dt);
    }

    var ro = new ResizeObserver(resize);
    ro.observe(canvas);
    var io = new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) {
        if (!raf) raf = requestAnimationFrame(frame);
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    }, { threshold: 0.01 });
    io.observe(canvas);

    resize();
    raf = requestAnimationFrame(frame);

    var handle = {
      canvas: canvas,
      ctx: ctx,
      redraw: function () { dirty = true; },
      get width() { return w; },
      get height() { return h; },
      dispose: function () {
        if (disposed) return;
        disposed = true;
        cancelAnimationFrame(raf);
        raf = 0;
        ro.disconnect();
        io.disconnect();
      },
    };
    T._registerDemo(handle);
    return handle;
  };

  // ---------------------------------------------------------------------------
  // Misc helpers used by chapters
  // ---------------------------------------------------------------------------

  /** Create a WebGL buffer and upload data. */
  T.glBuffer = function (gl, data, target, usage) {
    var buf = gl.createBuffer();
    var t = target || gl.ARRAY_BUFFER;
    gl.bindBuffer(t, buf);
    gl.bufferData(t, data, usage || gl.STATIC_DRAW);
    return buf;
  };

  /** Draw a rounded rectangle path on a 2D context. */
  T.roundRect = function (ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  };

  /** Draw an arrow on a 2D context. */
  T.arrow = function (ctx, x1, y1, x2, y2, color, width) {
    var dx = x2 - x1, dy = y2 - y1;
    var len = Math.hypot(dx, dy) || 1;
    var ux = dx / len, uy = dy / len;
    var head = 8;
    ctx.save();
    ctx.strokeStyle = color || '#4cc9f0';
    ctx.fillStyle = color || '#4cc9f0';
    ctx.lineWidth = width || 1.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2 - ux * head * 0.6, y2 - uy * head * 0.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x2, y2);
    ctx.lineTo(x2 - ux * head - uy * head * 0.5, y2 - uy * head + ux * head * 0.5);
    ctx.lineTo(x2 - ux * head + uy * head * 0.5, y2 - uy * head - ux * head * 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  /** Format a 4x4 matrix as an HTML grid (row-major display). */
  T.matrixHtml = function (m, hotIndices) {
    var rows = M4.rows(m);
    var hot = new Set(hotIndices || []);
    var html = '<div class="matrix">';
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) {
        var idx = c * 4 + r;
        html += '<span' + (hot.has(idx) ? ' class="hot"' : '') + '>' + T.fmt(rows[r][c], 2) + '</span>';
      }
    }
    html += '</div>';
    return html;
  };
})();
