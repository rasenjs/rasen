/**
 * Chapter 20 — Saltline world building: Gerstner sea, wet asphalt, planar
 * reflection, backdrop, procedural props and the level builder.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;
  var M4 = T.math.M4;
  var V3 = T.math.V3;

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------
  function svgBox(x, y, w, h, fill, stroke, rx) {
    return '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (rx === undefined ? 8 : rx) + '" fill="' + fill + '" stroke="' + stroke + '"/>';
  }
  function svgText(x, y, text, fill, size, anchor, weight) {
    return '<text x="' + x + '" y="' + y + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') +
      ' fill="' + (fill || '#e8eefb') + '"' +
      (size ? ' font-size="' + size + '"' : '') +
      (weight ? ' font-weight="' + weight + '"' : '') +
      '>' + text + '</text>';
  }
  function svgArrow(x1, y1, x2, y2, color, marker) {
    return '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + color + '" stroke-width="1.6" marker-end="url(#' + marker + ')"/>';
  }
  function svgMarker(id, color) {
    return '<marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="' + color + '"/></marker>';
  }

  // ---------------------------------------------------------------------------
  // Diagram 1 — Gerstner wave: rest grid, circular orbits, displaced surface
  // ---------------------------------------------------------------------------
  function gerstnerSvg() {
    var baseY = 178, x0 = 48, x1 = 712;
    var A = 26, L = 230, Q = 0.6;
    var k = (2 * Math.PI) / L;
    var pts = [];
    for (var i = 0; i <= 140; i++) {
      var xr = (i / 140) * (x1 - x0);
      var ph = k * xr;
      var dx = Q * A * Math.cos(ph);
      var dy = A * Math.sin(ph);
      pts.push([x0 + xr + dx, baseY - dy]);
    }
    var path = 'M' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' L');
    var out = [];
    out.push('<svg viewBox="0 0 760 280" width="760" height="280" role="img" aria-label="Gerstner 波位移与轨道">');
    out.push('<defs>' + svgMarker('ch20-g-arrow', '#4cc9f0') + svgMarker('ch20-g-arrow2', '#ffb703') + '</defs>');
    out.push('<g font-family="ui-monospace, Menlo, monospace">');
    out.push(svgText(20, 22, 'Gerstner 波：每个顶点沿椭圆轨道运动（Q=1 时为圆），水平位移让波峰变尖、波谷变宽', '#93a4c3', 11));
    // rest water line
    out.push('<line x1="30" y1="' + baseY + '" x2="730" y2="' + baseY + '" stroke="#4cc9f0" stroke-opacity="0.35" stroke-dasharray="5 4"/>');
    out.push(svgText(730, baseY + 16, '静止水面 y = 0', '#5c6f91', 10, 'end'));
    // orbit ellipses (horizontal semi-axis Q*A, vertical semi-axis A)
    for (var c = 0; c < 6; c++) {
      var cx = x0 + 60 + c * 112;
      out.push('<ellipse cx="' + cx + '" cy="' + baseY + '" rx="' + (Q * A).toFixed(1) + '" ry="' + A + '" fill="none" stroke="#7c5cff" stroke-opacity="0.35" stroke-dasharray="3 3"/>');
      out.push('<circle cx="' + cx + '" cy="' + baseY + '" r="2.5" fill="#7c5cff"/>');
    }
    out.push(svgText(x0 + 60, baseY + A + 16, '轨道椭圆（Q·A × A）', '#9d8cff', 10, 'middle'));
    // displaced surface
    out.push('<path d="' + path + '" fill="none" stroke="#4cc9f0" stroke-width="2.2"/>');
    // displacement arrows at a few rest points
    for (var a = 0; a < 5; a++) {
      var xr2 = 40 + a * 140;
      var ph2 = k * xr2;
      var px = x0 + xr2 + Q * A * Math.cos(ph2);
      var py = baseY - A * Math.sin(ph2);
      out.push(svgArrow(x0 + xr2, baseY, px, py, '#ffb703', 'ch20-g-arrow2'));
    }
    // normal at phase = pi/4
    var xrN = L / 8;
    var phN = k * xrN;
    var nx0 = x0 + xrN + Q * A * Math.cos(phN);
    var ny0 = baseY - A * Math.sin(phN);
    var slope = (k * A * Math.cos(phN)) / (1 - Q * k * A * Math.sin(phN));
    var nl = Math.sqrt(slope * slope + 1);
    var nvx = -slope / nl, nvy = -1 / nl;
    out.push(svgArrow(nx0, ny0, nx0 + nvx * 54, ny0 + nvy * 54, '#3ddc97', 'ch20-g-arrow'));
    out.push(svgText(nx0 + nvx * 54 + 8, ny0 + nvy * 54 - 4, 'N = normalize(−∂h/∂x, 1)', '#3ddc97', 10));
    // labels
    out.push(svgText(x0 + L * 0.25, baseY - A - 14, '波峰', '#e8eefb', 11, 'middle'));
    out.push(svgText(x0 + L * 0.75, baseY + A + 16, '波谷', '#e8eefb', 11, 'middle'));
    out.push(svgText(20, 252, 'θ = k·x − ωt    x′ = x + Q·A·cos θ    y′ = A·sin θ    k = 2π/L    ω = √(g·k)', '#93a4c3', 11));
    out.push(svgText(20, 270, '单波斜率 ∂h/∂x = k·A·cos θ / (1 − Q·k·A·sin θ)  →  法线 N = normalize(−∂h/∂x, 1, −∂h/∂z)', '#93a4c3', 11));
    out.push('</g></svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------------------
  // Diagram 2 — Planar reflection: mirror camera, clip plane, render target
  // ---------------------------------------------------------------------------
  var MIRROR_SVG =
    '<svg viewBox="0 0 760 320" width="760" height="320" role="img" aria-label="平面反射：镜像相机、裁剪平面与渲染目标">' +
    '<defs>' +
    svgMarker('ch20-m-arrow', '#4cc9f0') +
    svgMarker('ch20-m-arrow2', '#7c5cff') +
    svgMarker('ch20-m-arrow3', '#ffb703') +
    '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgText(20, 22, '平面反射：把相机沿 y = 0 镜像，渲染到离屏纹理，再用投影矩阵采样', '#93a4c3', 11) +
    // mirror plane
    '<line x1="30" y1="190" x2="730" y2="190" stroke="#4cc9f0" stroke-width="2"/>' +
    svgText(730, 182, '镜面 y = 0', '#4cc9f0', 11, 'end') +
    // clip plane
    '<line x1="30" y1="198" x2="730" y2="198" stroke="#ffb703" stroke-opacity="0.7" stroke-dasharray="6 4"/>' +
    svgText(730, 214, '斜裁剪近平面 y = −0.01（Lengyel）', '#ffb703', 10, 'end') +
    // real camera
    '<circle cx="140" cy="86" r="9" fill="rgba(76,201,240,0.25)" stroke="#4cc9f0" stroke-width="1.6"/>' +
    svgText(140, 68, '真实相机 C', '#4cc9f0', 11, 'middle') +
    // mirrored camera
    '<circle cx="140" cy="294" r="9" fill="rgba(124,92,255,0.25)" stroke="#7c5cff" stroke-width="1.6"/>' +
    svgText(140, 314, '镜像相机 C′ = (x, −y, z)', '#9d8cff', 11, 'middle') +
    // object (crane)
    '<rect x="560" y="70" width="70" height="120" rx="4" fill="rgba(61,220,151,0.12)" stroke="#3ddc97" stroke-opacity="0.7"/>' +
    '<line x1="595" y1="70" x2="595" y2="40" stroke="#3ddc97" stroke-width="2"/>' +
    '<line x1="560" y1="40" x2="650" y2="40" stroke="#3ddc97" stroke-width="2"/>' +
    svgText(595, 62, '物体', '#3ddc97', 11, 'middle') +
    // mirror point P: intersection of the mirrored camera -> object line with y = 190
    '<circle cx="377.4" cy="190" r="4" fill="#ffb703"/>' +
    svgText(377, 180, 'P', '#ffb703', 11, 'middle') +
    // real ray: camera -> P -> object
    '<polyline points="140,86 377.4,190 560,110" fill="none" stroke="#4cc9f0" stroke-width="1.6" marker-end="url(#ch20-m-arrow)"/>' +
    // mirrored ray: mirrored camera -> P -> object (straight)
    '<line x1="140" y1="294" x2="560" y2="110" stroke="#7c5cff" stroke-width="1.4" stroke-dasharray="5 4"/>' +
    // mirrored object
    '<rect x="560" y="190" width="70" height="120" rx="4" fill="none" stroke="#7c5cff" stroke-opacity="0.45" stroke-dasharray="4 4"/>' +
    // render target
    '<rect x="270" y="24" width="150" height="86" rx="8" fill="rgba(255,183,3,0.08)" stroke="#ffb703" stroke-opacity="0.6"/>' +
    svgText(345, 46, '反射目标 FBO', '#ffb703', 11, 'middle') +
    svgText(345, 64, 'rgba16f · linear', '#93a4c3', 10, 'middle') +
    svgText(345, 80, 'mipmaps 开启', '#93a4c3', 10, 'middle') +
    svgText(345, 98, '每两帧更新一次', '#93a4c3', 10, 'middle') +
    svgArrow(160, 294, 266, 110, '#ffb703', 'ch20-m-arrow3') +
    // formulas (below the mirror plane, left of the mirrored object)
    svgText(330, 232, 'V′ = lookAt(C′, T′, up′)', '#93a4c3', 9.5) +
    svgText(330, 246, 'C′ = (Cx, −Cy, Cz)', '#93a4c3', 9.5) +
    svgText(330, 260, 'R = Bias · P · V′', '#93a4c3', 9.5) +
    svgText(330, 274, 'Bias 把 NDC [−1,1] 映射到 [0,1]', '#93a4c3', 9.5) +
    svgText(330, 288, 'uv = (R·p).xy / (R·p).w', '#93a4c3', 9.5) +
    svgText(330, 302, 'p = 镜面上的世界点 (x, 0, z)', '#93a4c3', 9.5) +
    '</g></svg>';

  // ---------------------------------------------------------------------------
  // Diagram 3 — Backdrop pipeline
  // ---------------------------------------------------------------------------
  var BACKDROP_SVG =
    '<svg viewBox="0 0 760 240" width="760" height="240" role="img" aria-label="Backdrop 构建管线">' +
    '<defs>' + svgMarker('ch20-b-arrow', '#4cc9f0') + '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">' +
    svgText(20, 22, 'Backdrop：程序化图元 → 按材质分桶 → 合并 → 一次绘制', '#93a4c3', 11, 'start') +
    svgBox(10, 40, 150, 62, 'rgba(76,201,240,0.10)', 'rgba(76,201,240,0.55)') +
    svgText(85, 62, '程序化图元', '#e8eefb', 12) +
    svgText(85, 80, 'boxGeo · cylGeo', '#93a4c3', 10) +
    svgText(85, 94, 'beamGeo · strutGeo', '#93a4c3', 10) +
    svgBox(190, 40, 150, 62, 'rgba(124,92,255,0.12)', 'rgba(124,92,255,0.6)') +
    svgText(265, 62, 'Batch.add()', '#e8eefb', 12) +
    svgText(265, 80, 'Map&lt;material, Geo[]&gt;', '#93a4c3', 10) +
    svgText(265, 94, '顶点色 tintedNoise() · remap', '#93a4c3', 10) +
    svgBox(370, 40, 150, 62, 'rgba(255,183,3,0.10)', 'rgba(255,183,3,0.55)') +
    svgText(445, 62, 'mergeGeoList', '#e8eefb', 12) +
    svgText(445, 80, '+ triangulateGeo', '#93a4c3', 10) +
    svgText(445, 94, '每个材质 1 个网格', '#93a4c3', 10) +
    svgBox(550, 40, 190, 62, 'rgba(61,220,151,0.10)', 'rgba(61,220,151,0.55)') +
    svgText(645, 62, 'BuiltBatch[] → &lt;Surface&gt;', '#e8eefb', 12) +
    svgText(645, 80, 'cast / recv 阴影标记', '#93a4c3', 10) +
    svgText(645, 94, 'draw call 数 = 材质数', '#93a4c3', 10) +
    // second row: lamps
    svgBox(10, 130, 220, 62, 'rgba(255,183,3,0.08)', 'rgba(255,183,3,0.5)') +
    svgText(120, 152, 'LampBatch.add(geo, color,', '#e8eefb', 11) +
    svgText(120, 168, 'period, phase, duty)', '#e8eefb', 11) +
    svgText(120, 184, '闪烁参数打包进 a_normal', '#93a4c3', 10) +
    svgBox(270, 130, 220, 62, 'rgba(124,92,255,0.10)', 'rgba(124,92,255,0.55)') +
    svgText(380, 152, 'LampMaterial 顶点着色器', '#e8eefb', 11) +
    svgText(380, 168, 'bph = fract(t / period + phase)', '#93a4c3', 10) +
    svgText(380, 184, 'smoothstep 脉冲 → vBlink', '#93a4c3', 10) +
    svgBox(530, 130, 210, 62, 'rgba(61,220,151,0.08)', 'rgba(61,220,151,0.5)') +
    svgText(635, 152, 'buildCrane({ into, zOffset, mat })', '#e8eefb', 11) +
    svgText(635, 168, 'remap + minSize 过滤', '#93a4c3', 10) +
    svgText(635, 184, '把远景吊机并入 skyline', '#93a4c3', 10) +
    // arrows
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch20-b-arrow)">' +
    '<line x1="162" y1="71" x2="186" y2="71"/>' +
    '<line x1="342" y1="71" x2="366" y2="71"/>' +
    '<line x1="522" y1="71" x2="546" y2="71"/>' +
    '</g>' +
    svgText(20, 224, '静态批次用 &lt;Surface&gt; 画；动态部件（吊具、雷达、船体、海鸥、灯）由响应式 ref 驱动 group 变换或自定义材质。', '#93a4c3', 10, 'start') +
    '</g></svg>';

  // ---------------------------------------------------------------------------
  // Diagram 4 — Prop builder pipeline
  // ---------------------------------------------------------------------------
  var PROP_SVG =
    '<svg viewBox="0 0 760 240" width="760" height="240" role="img" aria-label="程序化道具构建管线">' +
    '<defs>' + svgMarker('ch20-p-arrow', '#4cc9f0') + '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">' +
    svgText(20, 22, '程序化道具：builder 用 BasicBuilder 累加图元 → 按材质合并 → PropResult', '#93a4c3', 11, 'start') +
    svgBox(10, 40, 140, 62, 'rgba(76,201,240,0.10)', 'rgba(76,201,240,0.55)') +
    svgText(80, 62, 'buildProp(name)', '#e8eefb', 12) +
    svgText(80, 80, 'PROP_BUILDERS[name]', '#93a4c3', 10) +
    svgText(80, 94, '未知名字 → 回退盒子', '#93a4c3', 10) +
    svgBox(180, 40, 150, 62, 'rgba(124,92,255,0.12)', 'rgba(124,92,255,0.6)') +
    svgText(255, 62, 'builder(ctx, opts)', '#e8eefb', 12) +
    svgText(255, 80, 'BasicBuilder.box / cyl / beam', '#93a4c3', 10) +
    svgText(255, 94, 'push/pop 矩阵栈', '#93a4c3', 10) +
    svgBox(360, 40, 150, 62, 'rgba(255,183,3,0.10)', 'rgba(255,183,3,0.55)') +
    svgText(435, 62, 'buckets', '#e8eefb', 12) +
    svgText(435, 80, 'Map&lt;material, geo[]&gt;', '#93a4c3', 10) +
    svgText(435, 94, 'defaultColors · decals', '#93a4c3', 10) +
    svgBox(540, 40, 200, 62, 'rgba(61,220,151,0.10)', 'rgba(61,220,151,0.55)') +
    svgText(640, 62, 'mergeGeometryParts', '#e8eefb', 12) +
    svgText(640, 80, '→ toMeshGeometry', '#93a4c3', 10) +
    svgText(640, 94, 'PropResult { parts, colliders }', '#93a4c3', 10) +
    // second row: placement
    svgBox(10, 130, 220, 62, 'rgba(76,201,240,0.08)', 'rgba(76,201,240,0.5)') +
    svgText(120, 152, 'LevelBuilder.place(name, x, z, yaw)', '#e8eefb', 11) +
    svgText(120, 168, 'parts → placeGeometry → 材质桶', '#93a4c3', 10) +
    svgText(120, 184, 'decals → placePropDecal', '#93a4c3', 10) +
    svgBox(270, 130, 220, 62, 'rgba(255,183,3,0.08)', 'rgba(255,183,3,0.5)') +
    svgText(380, 152, 'addPropColliders', '#e8eefb', 11) +
    svgText(380, 168, '旋转 AABB 切成小块', '#93a4c3', 10) +
    svgText(380, 184, '再取世界空间包围盒', '#93a4c3', 10) +
    svgBox(530, 130, 210, 62, 'rgba(61,220,151,0.08)', 'rgba(61,220,151,0.5)') +
    svgText(635, 152, 'port/physics.ts', '#e8eefb', 11) +
    svgText(635, 168, 'AABB · capsule · raycast', '#93a4c3', 10) +
    svgText(635, 184, '0.5 m 导航网格 + A*', '#93a4c3', 10) +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch20-p-arrow)">' +
    '<line x1="152" y1="71" x2="176" y2="71"/>' +
    '<line x1="332" y1="71" x2="356" y2="71"/>' +
    '<line x1="512" y1="71" x2="536" y2="71"/>' +
    '</g>' +
    svgText(20, 224, '每个 PropPart 是一个材质 + 一个合并网格；碰撞盒和贴花是纯数据，和渲染几何分开传递。', '#93a4c3', 10, 'start') +
    '</g></svg>';

  // ---------------------------------------------------------------------------
  // Diagram 5 — Level pipeline
  // ---------------------------------------------------------------------------
  var LEVEL_SVG =
    '<svg viewBox="0 0 760 230" width="760" height="230" role="img" aria-label="关卡构建管线">' +
    '<defs>' + svgMarker('ch20-l-arrow', '#4cc9f0') + '</defs>' +
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">' +
    svgText(20, 22, '关卡：布局函数 → LevelBuilder 累加 → 按材质合并 + 碰撞数据', '#93a4c3', 11, 'start') +
    svgBox(10, 40, 170, 62, 'rgba(76,201,240,0.10)', 'rgba(76,201,240,0.55)') +
    svgText(95, 62, '布局函数', '#e8eefb', 12) +
    svgText(95, 80, 'placeYard · placeGate', '#93a4c3', 10) +
    svgText(95, 94, 'buildShed · placeQuay', '#93a4c3', 10) +
    svgBox(210, 40, 180, 62, 'rgba(124,92,255,0.12)', 'rgba(124,92,255,0.6)') +
    svgText(300, 62, 'LevelBuilder', '#e8eefb', 12) +
    svgText(300, 80, 'box · slab · cyl · tube', '#93a4c3', 10) +
    svgText(300, 94, 'rod · ibeam · quad · place', '#93a4c3', 10) +
    svgBox(420, 40, 150, 62, 'rgba(255,183,3,0.10)', 'rgba(255,183,3,0.55)') +
    svgText(495, 62, 'buckets', '#e8eefb', 12) +
    svgText(495, 80, 'Map&lt;material, geo[]&gt;', '#93a4c3', 10) +
    svgText(495, 94, 'collisionBoxes · decals', '#93a4c3', 10) +
    svgBox(600, 40, 150, 62, 'rgba(61,220,151,0.10)', 'rgba(61,220,151,0.55)') +
    svgText(675, 62, 'parts()', '#e8eefb', 12) +
    svgText(675, 80, 'mergeSurfaceGeometries', '#93a4c3', 10) +
    svgText(675, 94, '→ LevelPart[] → &lt;Surface&gt;', '#93a4c3', 10) +
    svgBox(210, 130, 360, 62, 'rgba(255,183,3,0.08)', 'rgba(255,183,3,0.5)') +
    svgText(390, 152, 'collisionBoxes → port/physics.ts', '#e8eefb', 11) +
    svgText(390, 168, 'AABB 列表 · capsule mover（3 次墙解析 + 子步进）', '#93a4c3', 10) +
    svgText(390, 184, 'slab raycast · 0.5 m 导航网格 · A* + 拉直', '#93a4c3', 10) +
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch20-l-arrow)">' +
    '<line x1="182" y1="71" x2="206" y2="71"/>' +
    '<line x1="392" y1="71" x2="416" y2="71"/>' +
    '<line x1="572" y1="71" x2="596" y2="71"/>' +
    '</g>' +
    svgText(20, 216, '渲染几何和碰撞数据来自同一份布局代码，但走两条独立通道：几何合并给 GPU，AABB 给物理与导航。', '#93a4c3', 10, 'start') +
    '</g></svg>';

  // ---------------------------------------------------------------------------
  // Shader references for T.shaderTabs
  // ---------------------------------------------------------------------------

  var SEA_GLSL300 = `// examples/saltline/src/port/sea.ts:128-145 (SEA_VERTEX, complete)
#version 300 es
precision highp float;
in vec3 a_position;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
out vec3 vGWorld;
out float vSAmp;
void main() {
  vec3 swp = (u_model * vec4(a_position, 1.0)).xyz;
  vSAmp = 1.0 - smoothstep(50.0, 220.0, distance(swp.xz, vec2(30.0, 0.0)));
  vec3 sdisp = vec3(0.0);
\${SEA_DISPLACE_GLSL}   // 4 个 Gerstner 波：y += A*sin(ph); xz += D*(0.6*A*cos(ph))
  vec3 transformed = a_position + sdisp * vSAmp;
  vGWorld = swp;
  gl_Position = u_viewProj * u_model * vec4(transformed, 1.0);
}

// examples/saltline/src/port/sea.ts:276-317 (SEA_FRAGMENT excerpt)
  vec2 sxz = vGWorld.xz;
  float sd = length(u_cameraPos - vGWorld); gSDist = sd;
  vec2 slopeA = vec2(0.0), slopeB = vec2(0.0);
\${SEA_SLOPE_A_GLSL}   // slopeA += D * (A*k*cos(ph))
\${SEA_SLOPE_B_GLSL}   // 近处细节波 slopeB
  float nearB = 1.0 - smoothstep(25.0, 110.0, sd);
  vec2 t1 = texture(uDetailN, sxz * 0.113 + uTime * vec2(-0.021, 0.009)).ba - 0.5;
  vec2 t2 = texture(uDetailN, sxz * 0.031 + uTime * vec2(-0.007, -0.004)).ba - 0.5;
  vec2 t3 = texture(uDetailN, sxz.yx * 0.39 + uTime * vec2(0.031, -0.027)).ba - 0.5;
  gNxz = slopeA * vSAmp + slopeB * nearB + t1 * 0.2 + t2 * 0.24 + t3 * 0.1 * nearB;
  // foam / scum along the quay wall (x = 30) and around the moored hull x[33,49] z[-60,-9]
  float dq = sxz.x - 30.0;
  vec2 hq = abs(sxz - vec2(41.0, -34.5)) - vec2(4.0, 21.5);
  float dh = length(max(hq, 0.0)) + min(max(hq.x, hq.y), 0.0) - 4.0;
  float de = min(dq, dh);
  vec4 fn = texture(uDetail, sxz * 0.41 + uTime * vec2(-0.012, 0.007));
  vec4 fn2 = texture(uDetail, sxz * 0.093 + uTime * vec2(0.004, 0.003));
  float band = 1.0 - smoothstep(0.0, 0.2 + fn2.g * fn2.g * 2.2, de);
  float foam = clamp(band * smoothstep(0.5, 0.68, fn.a * 0.55 + fn.r * 0.25 + fn2.g * 0.3 + band * 0.2), 0.0, 1.0) * step(-0.3, de);
  float scum = (1.0 - smoothstep(0.0, 5.0, de)) * smoothstep(0.4, 0.7, fn2.g);
  vec3 alb = vec3(0.0045, 0.013, 0.017);
  alb = mix(alb, vec3(0.03, 0.04, 0.034), scum * 0.6);
  alb = mix(alb, vec3(0.3, 0.32, 0.3), foam * 0.7);
  // wind structure: broad cat's-paw patches (ruffled, darker, duller) between calmer slicks, plus long swell shading
  vec4 fn3 = texture(uDetail, sxz * 0.0123 + uTime * vec2(0.0016, 0.0011));
  float gust = smoothstep(0.38, 0.62, fn2.g * 0.45 + fn3.g * 0.75 - 0.1);
  float swell = sin(dot(sxz, vec2(-0.118, 0.05)) - uTime * 0.55 + fn3.a * 5.0) * 0.5 + 0.5;
  gNxz = gNxz * mix(0.4, 1.35, gust) + vec2(-0.92, 0.39) * (swell - 0.5) * 0.07;
  gSpark = mix(0.55, 1.0, swell) * mix(1.0, 0.6, gust);
  alb *= mix(1.0, 0.6, gust);
  gRough = mix(mix(0.1, 0.32, smoothstep(12.0, 380.0, sd)) * mix(0.62, 1.5, gust), 0.65, max(foam, scum * 0.3));
  gNxz *= 1.0 - foam * 0.6;
  gOcc = mix(0.3, 1.0, smoothstep(0.0, 8.0, de)) * mix(0.8, 1.05, swell);

  vec3 N = normalize(vec3(-gNxz.x, 1.0, -gNxz.y));
  float shadow = sceneShadowN(vGWorld, N);
  vec3 V = normalize(u_cameraPos - vGWorld);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);`;

  var SEA_WGSL = `// WebGPU / WGSL equivalent of the Gerstner sea (vertex + fragment)
struct Uniforms {
  viewProj: mat4x4<f32>,
  model: mat4x4<f32>,
  time: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};
@group(0) @binding(0) var<uniform> u: Uniforms;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) slope: vec2<f32>,
  @location(2) foam: f32,
};

const PI: f32 = 3.14159265;
const G: f32 = 9.81;

struct WaveOut {
  disp: vec3<f32>,
  slope: vec2<f32>,
  steep: f32,
};

fn wave(p: vec2<f32>, d: vec2<f32>, len: f32, amp: f32, q: f32, t: f32) -> WaveOut {
  let k = 2.0 * PI / len;
  let w = sqrt(G * k);
  let ph = k * dot(d, p) - w * t;
  let c = cos(ph);
  let s = sin(ph);
  var o: WaveOut;
  o.disp = vec3<f32>(d.x * q * amp * c, amp * s, d.y * q * amp * c);
  o.slope = d * (k * amp * c);
  o.steep = q * k * amp * s;
  return o;
}

@vertex
fn vs(@location(0) aPos: vec3<f32>) -> VSOut {
  let p = aPos.xz * 12.0;
  let w0 = wave(p, normalize(vec2<f32>(1.0, 0.35)), 5.0, 0.22, 0.6, u.time);
  let w1 = wave(p, normalize(vec2<f32>(0.6, -0.8)), 3.1, 0.121, 0.6, u.time);
  let w2 = wave(p, normalize(vec2<f32>(-0.4, 0.9)), 1.85, 0.066, 0.6, u.time);
  let w3 = wave(p, normalize(vec2<f32>(0.9, 0.5)), 1.15, 0.035, 0.6, u.time);
  let disp = w0.disp + w1.disp + w2.disp + w3.disp;
  let world = vec3<f32>(p.x, 0.0, p.y) + disp;
  var out: VSOut;
  out.world = world;
  out.slope = w0.slope + w1.slope + w2.slope + w3.slope;
  out.foam = w0.steep + w1.steep + w2.steep + w3.steep;
  out.pos = u.viewProj * u.model * vec4<f32>(world, 1.0);
  return out;
}

@fragment
fn fs(v: VSOut) -> @location(0) vec4<f32> {
  let N = normalize(vec3<f32>(-v.slope.x, 1.0, -v.slope.y));
  let L = normalize(vec3<f32>(0.5, 0.8, 0.3));
  let V = normalize(vec3<f32>(0.0, 6.5, 13.0) - v.world);
  let H = normalize(L + V);
  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.0);
  let ndh = max(dot(N, H), 0.0);
  let fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  let spec = pow(ndh, 180.0) * 2.5;
  let deep = vec3<f32>(0.015, 0.06, 0.09);
  let sky = vec3<f32>(0.35, 0.5, 0.68);
  var col = mix(deep, sky, fres) + vec3<f32>(1.0, 0.85, 0.65) * spec * ndl;
  let foam = smoothstep(0.55, 0.95, v.foam) * 0.8;
  col = mix(col, vec3<f32>(0.85, 0.9, 0.92), foam);
  return vec4<f32>(col, 1.0);
}`;

  var SEA_GLSL100 = `// WebGL1 / GLSL ES 1.00 fallback: same 4-wave Gerstner sum, no textureLod
// (the sea shader only needs texture2D, so it ports cleanly to WebGL1)
attribute vec3 a_position;
uniform mat4 u_viewProj;
uniform float uTime;
varying vec3 vWorld;
varying vec2 vSlope;
varying float vFoam;

const float PI = 3.14159265;
const float G = 9.81;

void addWave(vec2 p, vec2 d, float len, float amp, float q, float t,
             inout vec3 disp, inout vec2 slope, inout float steep) {
  float k = 2.0 * PI / len;
  float w = sqrt(G * k);
  float ph = k * dot(d, p) - w * t;
  float c = cos(ph);
  float s = sin(ph);
  disp.y += amp * s;
  disp.x += d.x * (q * amp * c);
  disp.z += d.y * (q * amp * c);
  slope += d * (k * amp * c);
  steep += q * k * amp * s;
}

void main() {
  vec2 p = a_position.xz * 12.0;
  vec3 disp = vec3(0.0);
  vec2 slope = vec2(0.0);
  float steep = 0.0;
  addWave(p, normalize(vec2(1.0, 0.35)), 5.0, 0.22, 0.6, uTime, disp, slope, steep);
  addWave(p, normalize(vec2(0.6, -0.8)), 3.1, 0.121, 0.6, uTime, disp, slope, steep);
  addWave(p, normalize(vec2(-0.4, 0.9)), 1.85, 0.066, 0.6, uTime, disp, slope, steep);
  addWave(p, normalize(vec2(0.9, 0.5)), 1.15, 0.035, 0.6, uTime, disp, slope, steep);
  vec3 world = vec3(p.x, 0.0, p.y) + disp;
  vWorld = world;
  vSlope = slope;
  vFoam = steep;
  gl_Position = u_viewProj * vec4(world, 1.0);
}

// --- fragment (GLSL ES 1.00) ---
precision mediump float;
varying vec3 vWorld;
varying vec2 vSlope;
varying float vFoam;
uniform vec3 u_camPos;
uniform vec3 u_sunDir;
void main() {
  vec3 N = normalize(vec3(-vSlope.x, 1.0, -vSlope.y));
  vec3 L = normalize(u_sunDir);
  vec3 V = normalize(u_camPos - vWorld);
  vec3 H = normalize(L + V);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 0.0);
  float ndh = max(dot(N, H), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  float spec = pow(ndh, 180.0) * 2.5;
  vec3 col = mix(vec3(0.015, 0.06, 0.09), vec3(0.35, 0.5, 0.68), fres)
           + vec3(1.0, 0.85, 0.65) * spec * ndl;
  float foam = smoothstep(0.55, 0.95, vFoam) * 0.8;
  col = mix(col, vec3(0.85, 0.9, 0.92), foam);
  gl_FragColor = vec4(col, 1.0);
}`;

  var ASPHALT_GLSL300 = `// examples/saltline/src/port/apron.ts:281-379 (APRON_FRAGMENT excerpt)
  float depth = 0.5 - mk.r + (sn - 0.5) * 0.11 + (d1.g - 0.5) * 0.03 + (grain - 0.5) * 0.012 + groove * 0.04 + crack * 0.02 - paint * 0.01;
  float puddle = smoothstep(0.0, 0.035, depth) * uWetG;                 // mirror weight (~5 cm ramp)
  float deep = smoothstep(0.0, 0.22, depth);                           // 0 at the rim (bed shows) .. 1 a hand deep
  float bandW = 0.05 + 0.15 * sn1 * sn1 + 0.05 * d1.g;                  // soaked band, roughly 10-30 cm, varies along the shore
  float soak = smoothstep(-bandW, 0.0, depth) * uWetG;
  float fringe = smoothstep(-0.65, -0.02, depth);                      // damp halo, about a metre
  float dryP = 1.0 - smoothstep(0.2, 0.42, mk.g + fringe * 0.55 + (d1.g - 0.5) * 0.25 + (sn - 0.5) * 0.12);
  float damp = (1.0 - dryP) * uWetG;
  float wet = clamp(damp * 0.7 + soak * 0.3, 0.0, 1.0);
  float film = clamp(soak * (1.0 - smoothstep(0.35, 0.95, grain + (1.0 - soak) * 0.6)) + groove * 0.5, 0.0, 1.0) * (1.0 - paint * 0.4);
  alb *= mix(0.95, mix(0.7, 0.54, 1.0 - paint), damp);
  alb *= mix(1.0, 0.5, soak);
  // standing water: shallow rim shows the wet bed, deeper water goes murky and dark (never a black cut-out)
  alb = mix(alb, alb * mix(0.85, 0.4, deep) + vec3(0.004, 0.006, 0.0065) * deep, puddle);
  // ---- roughness: dry ~0.72 -> damp 0.36..0.56 -> soaked 0.1..0.2 -> water 0.055, all smooth ramps ----
  float rough = mix(0.74, 0.42, damp) + (grain - 0.5) * 0.24 + (d1.g - 0.5) * 0.16 + conc * 0.03 - paint * 0.05;
  rough -= polish * 0.07 + mk.b * 0.16 + max(tar, seal) * 0.1;
  rough = mix(rough, 0.2 + (grain - 0.5) * 0.14, soak * 0.9);
  rough = mix(rough, 0.13, film * 0.8);
  rough += smoothstep(10.0, 80.0, gDist) * 0.04;
  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);
  // ---- normal (world xz slope): aggregate grain + lumps break up the mirror outside puddles ----
  vec2 nxz = (n1.rg - 0.5) * mix(2.1, 0.7, max(film, soak * 0.6)) + (n0.ba - 0.5) * 0.3;
  nxz *= 1.0 - puddle;
  float wsum = puddle + film * 0.2;
  vec2 wv = texture(uDetailN, gxz * 0.13 + uTime * vec2(0.031, 0.017)).ba - 0.5;
  vec2 wv2 = texture(uDetailN, gxz.yx * 0.31 - uTime * vec2(0.043, 0.027)).ba - 0.5;
  if (wsum > 0.004) {
    float rf = 1.0 - smoothstep(10.0, 34.0, gDist);
    vec2 rip = vec2(0.0);
    if (rf > 0.0) {
      vec2 gp2 = vec2(0.8 * gxz.x - 0.6 * gxz.y, 0.6 * gxz.x + 0.8 * gxz.y);
      vec2 r2 = gRipple(gp2, uTime * 0.87, 1.31, 2.0);
      rip = gRipple(gxz, uTime, 0.83, 1.0) + vec2(0.8 * r2.x + 0.6 * r2.y, -0.6 * r2.x + 0.8 * r2.y) * 0.9 + gRipple(gxz.yx, uTime * 1.13, 0.57, 3.0).yx * 0.6;
      rip *= rf * (0.3 + 0.7 * uRain) * 0.3 * smoothstep(0.0, 0.08, depth);
    }
    nxz += (rip + (wv * 0.03 + wv2 * 0.018) * (0.4 + 0.6 * deep)) * wsum;
    rough += (1.0 - rf) * 0.03 * puddle * uRain;
  }
  gSoak = soak;
  gRough = rough; gNxz = nxz; gPuddle = puddle; gWet = wet; gFilm = film;

  // ---- PBR lighting (matches the surface shader's sun + analytic sky) ----
  vec3 N = normalize(vec3(-gNxz.x, 1.0, -gNxz.y));
  float shadow = sceneShadowN(vGWorld, N);
  vec3 V = normalize(u_cameraPos - vGWorld);
  vec3 L = normalize(u_lightDir);
  float ndl = max(dot(N, L), 0.0);
  float ndv = max(dot(N, V), 1e-4);
  vec3 H = normalize(L + V);
  float ndh = max(dot(N, H), 0.0);

  vec3 F0 = mix(vec3(0.04), vec3(0.075), max(gPuddle, gSoak * 0.5));
  vec3 F = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  float D = ggxD(ndh, gRough * gRough);
  float Vis = visGGX(ndl, ndv, gRough);
  vec3 spec = D * Vis * F;
  vec3 kD = (1.0 - F);
  vec3 directDiff = kD * alb / PI * uSunColor * uSunIntensity * ndl * shadow;
  vec3 directSpec = min(spec * uSunColor * uSunIntensity * ndl, vec3(40.0)) * shadow;

  vec3 irr = mix(uEnvGround, uEnvSky, N.y * 0.5 + 0.5);
  vec3 envDiffuse = alb * irr * uEnvIntensity;

  // The original perturbs the planar reflection UV by a small clamped tilt
  // (dk scales the surface slope down with distance), not by the full normal.
  vec3 gV = normalize(u_cameraPos - vGWorld);
  vec4 rc = uReflMatrix * vec4(vGWorld.x, 0.0, vGWorld.z, 1.0);
  vec2 ruv = rc.xy / max(rc.w, 1e-4);
  vec2 gf = normalize(-gV.xz + vec2(1e-5));
  vec2 gs = vec2(-gf.y, gf.x);
  float sinE = clamp(gV.y, 0.03, 1.0);
  float dk = (gPuddle + gFilm * 0.15 + 0.03) / (1.0 + length(u_cameraPos - vGWorld) * 0.07);
  vec2 tilt = vec2(dot(gNxz, gs) * sinE, dot(gNxz, gf)) * dk;
  tilt = clamp(tilt, vec2(-0.12), vec2(0.12));
  ruv += tilt * uReflScale;
  float r = gRough;
  // puddles: sharp mirror. Damp asphalt: only a heavily blurred, vertically
  // stretched reflection that tightens a little at grazing angles.
  float graz = pow(1.0 - clamp(gV.y, 0.0, 1.0), 5.0);
  float lodP = clamp(r * 9.5 - 0.45, 0.0, 6.5) + 0.9;
  float lodD = clamp(3.0 + r * 6.5 - 3.4 * graz, 2.0, 7.5);
  float lod = mix(mix(lodD, min(lodD, 2.6 + r * 5.0), gSoak), lodP, gPuddle) + uReflLod;
  vec2 st = vec2(0.0, r * 0.11 + (1.0 - gPuddle) * 0.05);
  vec2 lo = vec2(0.002), hi = vec2(0.998);
  vec3 pr = textureLod(uRefl, clamp(ruv, lo, hi), lod).rgb * 0.5
          + textureLod(uRefl, clamp(ruv + st, lo, hi), lod + 0.6).rgb * 0.25
          + textureLod(uRefl, clamp(ruv - st * 0.6, lo, hi), lod + 0.6).rgb * 0.25;
  pr = min(pr, vec3(48.0));
  float pw = mix(1.0 - smoothstep(0.55, 0.9, r), 1.0, max(gPuddle, gSoak)) * uReflOn;

  vec2 fab = DFGApprox(N, V, gRough);
  vec3 FssEss = F0 * fab.x + fab.y;
  // The original mixes the PMREM environment (scaled by envMapIntensity) with
  // the planar reflection (unscaled) by pw, then multiplies by the split-sum
  // BRDF. The analytic sky stands in for the PMREM radiance.
  vec3 envRad = skyRefl(reflect(-V, N), gRough, shadow) * uEnvIntensity;
  vec3 radiance = mix(envRad, pr, pw);
  vec3 envSpec = radiance * FssEss;`;

  var ASPHALT_WGSL = `// WebGPU / WGSL equivalent of the wet-asphalt puddle + planar reflection
struct ApronUniforms {
  reflMatrix: mat4x4<f32>,
  reflScale: vec2<f32>,
  wet: f32,
  reflOn: f32,
  reflLod: f32,
  time: f32,
  rain: f32,
  _pad: f32,
};
@group(0) @binding(0) var<uniform> u: ApronUniforms;
@group(0) @binding(1) var reflTex: texture_2d<f32>;
@group(0) @binding(2) var reflSamp: sampler;

struct FSIn {
  @location(0) world: vec3<f32>,
  @location(1) mask: vec4<f32>,   // r: puddle height, g: dampness, b: oil, a: wear
  @location(2) detail: vec4<f32>,
  @location(3) normal: vec4<f32>,
};

@fragment
fn fs(v: FSIn) -> @location(0) vec4<f32> {
  let gxz = v.world.xz;
  let depth = 0.5 - v.mask.r + (v.detail.g - 0.5) * 0.03;
  let puddle = smoothstep(0.0, 0.035, depth) * u.wet;
  let deep = smoothstep(0.0, 0.22, depth);
  let bandW = 0.05 + 0.15 * v.detail.g;
  let soak = smoothstep(-bandW, 0.0, depth) * u.wet;
  let damp = (1.0 - smoothstep(0.2, 0.42, v.mask.g)) * u.wet;

  var rough = mix(0.74, 0.42, damp) + (v.detail.r - 0.5) * 0.24;
  rough = mix(rough, 0.2, soak * 0.9);
  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);

  var nxz = (v.normal.rg - 0.5) * mix(2.1, 0.7, soak * 0.6);
  nxz *= 1.0 - puddle;
  let N = normalize(vec3<f32>(-nxz.x, 1.0, -nxz.y));
  let V = normalize(vec3<f32>(0.0, 1.6, 0.0) - v.world);
  let ndv = max(dot(N, V), 1e-4);
  let F0 = mix(vec3<f32>(0.04), vec3<f32>(0.075), max(puddle, soak * 0.5));
  let F = F0 + (vec3<f32>(1.0) - F0) * pow(1.0 - ndv, 5.0);

  let rc = u.reflMatrix * vec4<f32>(v.world.x, 0.0, v.world.z, 1.0);
  var ruv = rc.xy / max(rc.w, 1e-4);
  let dk = (puddle + 0.03) / (1.0 + length(vec3<f32>(0.0, 1.6, 0.0) - v.world) * 0.07);
  ruv += clamp(nxz * dk, vec2<f32>(-0.12), vec2<f32>(0.12)) * u.reflScale;

  let lodP = clamp(rough * 9.5 - 0.45, 0.0, 6.5) + 0.9;
  let lodD = clamp(3.0 + rough * 6.5, 2.0, 7.5);
  let lod = mix(lodD, lodP, puddle) + u.reflLod;
  let st = vec2<f32>(0.0, rough * 0.11 + (1.0 - puddle) * 0.05);
  let lo = vec2<f32>(0.002);
  let hi = vec2<f32>(0.998);
  var pr = textureSampleLevel(reflTex, reflSamp, clamp(ruv, lo, hi), lod).rgb * 0.5;
  pr += textureSampleLevel(reflTex, reflSamp, clamp(ruv + st, lo, hi), lod + 0.6).rgb * 0.25;
  pr += textureSampleLevel(reflTex, reflSamp, clamp(ruv - st * 0.6, lo, hi), lod + 0.6).rgb * 0.25;
  let pw = mix(1.0 - smoothstep(0.55, 0.9, rough), 1.0, max(puddle, soak)) * u.reflOn;

  let sky = mix(vec3<f32>(0.08, 0.12, 0.18), vec3<f32>(0.35, 0.5, 0.68), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let radiance = mix(sky, pr, pw);
  return vec4<f32>(radiance * F, 1.0);
}`;

  var ASPHALT_GLSL100 = `// WebGL1 / GLSL ES 1.00 fallback: puddle mask + reflection without textureLod
// Core WebGL1 has no textureLod() in fragment shaders (EXT_shader_texture_lod
// adds it) and no fwidth() (OES_standard_derivatives adds it). This fallback
// samples the base mip with texture2D and fakes roughness blur with a 3-tap
// vertical stretch; a real WebGL1 port would pre-blur the reflection target.
precision mediump float;
varying vec3 vWorld;
uniform sampler2D uMask;
uniform sampler2D uRefl;
uniform mat4 uReflMatrix;
uniform vec2 uReflScale;
uniform float uWetG;
uniform float uReflOn;
uniform float uTime;

void main() {
  vec2 gxz = vWorld.xz;
  vec4 mk = texture2D(uMask, gxz * 0.0125 + 0.5);
  float depth = 0.5 - mk.r;
  float puddle = smoothstep(0.0, 0.035, depth) * uWetG;
  float soak = smoothstep(-0.12, 0.0, depth) * uWetG;
  float damp = (1.0 - smoothstep(0.2, 0.42, mk.g)) * uWetG;
  float rough = mix(0.74, 0.42, damp);
  rough = mix(rough, 0.2, soak * 0.9);
  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);

  vec4 rc = uReflMatrix * vec4(gxz.x, 0.0, gxz.y, 1.0);
  vec2 ruv = rc.xy / max(rc.w, 1e-4);
  vec2 st = vec2(0.0, rough * 0.11 + (1.0 - puddle) * 0.05);
  vec3 pr = texture2D(uRefl, clamp(ruv, 0.002, 0.998)).rgb * 0.5
          + texture2D(uRefl, clamp(ruv + st, 0.002, 0.998)).rgb * 0.25
          + texture2D(uRefl, clamp(ruv - st * 0.6, 0.002, 0.998)).rgb * 0.25;
  float pw = mix(1.0 - smoothstep(0.55, 0.9, rough), 1.0, max(puddle, soak)) * uReflOn;
  vec3 sky = mix(vec3(0.08, 0.12, 0.18), vec3(0.35, 0.5, 0.68), 0.5);
  vec3 radiance = mix(sky, pr, pw);
  vec3 F0 = mix(vec3(0.04), vec3(0.075), max(puddle, soak * 0.5));
  gl_FragColor = vec4(radiance * F0, 1.0);
}`;

  var RAIN_GLSL300 = `// examples/saltline/src/port/sea.ts:484-519 (RAIN_VERTEX, complete)
#version 300 es
precision highp float;
in vec3 a_position;
in vec4 a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime, uRain, uPix;
uniform vec3 uVel, uBox, uSunDir, uSunCol, uAmb;
uniform vec3 u_cameraPos;
out vec3 vCol;
out float vA;
out vec2 vUv;
float wPhase(float c){ float g = 0.72; return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
void main() {
  vUv = a_position.xy;
  float sp = 0.82 + 0.36 * a_color.w;
  vec3 vel = uVel * sp;
  vec3 p = a_color.xyz * uBox + vel * uTime;
  p = mod(p - u_cameraPos + 0.5 * uBox, uBox) - 0.5 * uBox + u_cameraPos;
  float len = 0.03 * length(vel);
  float kill = 0.0;
  if (fract(a_color.w * 7.13 + a_color.x) > uRain) kill = 1.0;
  if (p.y < (p.x > 30.0 ? -1.6 : 0.0)) kill = 1.0;
  vec3 dir = normalize(vel);
  vec3 toP = p - u_cameraPos; float dist = length(toP);
  vec3 side = normalize(cross(dir, toP));
  float w0 = 0.005 + 0.004 * fract(a_color.w * 3.7);
  float w = max(w0, dist * uPix * 0.75);
  vec3 wp = p + dir * (len * (a_position.y - 0.5)) + side * (w * a_position.x);
  float a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / uBox.x));
  float c = dot(toP / max(dist, 1e-3), uSunDir);
  vCol = uAmb + uSunCol * wPhase(c);
  vA = a * (0.55 + 0.45 * fract(a_color.w * 13.3));
  gl_Position = kill > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : u_viewProj * u_model * vec4(wp, 1.0);
}

// examples/saltline/src/port/sea.ts:594-637 (SPLASH_VERTEX excerpt)
// Splash uses the same camera-wrapped trick, but snaps to a 4 m grid and
// reads the puddle mask with textureLod(uMask, muv, 0.0) to decide whether a
// splash is allowed (puddles) or rare (dry asphalt).`;

  var RAIN_WGSL = `// WebGPU / WGSL equivalent of the camera-wrapped rain streaks
struct RainUniforms {
  viewProj: mat4x4<f32>,
  model: mat4x4<f32>,
  time: f32,
  rain: f32,
  pix: f32,
  _pad: f32,
  vel: vec4<f32>,
  box: vec4<f32>,
  sunDir: vec4<f32>,
  sunCol: vec4<f32>,
  amb: vec4<f32>,
  camPos: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: RainUniforms;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) col: vec3<f32>,
  @location(1) alpha: f32,
  @location(2) uv: vec2<f32>,
};

fn wPhase(c: f32) -> f32 {
  let g = 0.72;
  return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}

@vertex
fn vs(@location(0) aPos: vec3<f32>, @location(1) aColor: vec4<f32>) -> VSOut {
  var out: VSOut;
  out.uv = aPos.xy;
  let sp = 0.82 + 0.36 * aColor.w;
  let vel = u.vel.xyz * sp;
  var p = aColor.xyz * u.box.xyz + vel * u.time;
  // WGSL % is truncating remainder, not GLSL mod(); use floor() for wrap.
  let rel = p - u.camPos.xyz + 0.5 * u.box.xyz;
  p = rel - u.box.xyz * floor(rel / u.box.xyz) - 0.5 * u.box.xyz + u.camPos.xyz;
  let len = 0.03 * length(vel);
  var kill = 0.0;
  if (fract(aColor.w * 7.13 + aColor.x) > u.rain) { kill = 1.0; }
  if (p.y < select(0.0, -1.6, p.x > 30.0)) { kill = 1.0; }
  let dir = normalize(vel);
  let toP = p - u.camPos.xyz;
  let dist = length(toP);
  let side = normalize(cross(dir, toP));
  let w0 = 0.005 + 0.004 * fract(aColor.w * 3.7);
  let w = max(w0, dist * u.pix * 0.75);
  let wp = p + dir * (len * (aPos.y - 0.5)) + side * (w * aPos.x);
  let a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / u.box.x));
  let c = dot(toP / max(dist, 1e-3), u.sunDir.xyz);
  out.col = u.amb.xyz + u.sunCol.xyz * wPhase(c);
  out.alpha = a * (0.55 + 0.45 * fract(aColor.w * 13.3));
  let clip = u.viewProj * u.model * vec4<f32>(wp, 1.0);
  out.pos = select(clip, vec4<f32>(2.0, 2.0, 2.0, 1.0), kill > 0.5);
  return out;
}

@fragment
fn fs(v: VSOut) -> @location(0) vec4<f32> {
  let x = 1.0 - abs(v.uv.x) * 2.0;
  // WGSL smoothstep requires low < high; flip the second edge explicitly.
  let e = smoothstep(0.0, 0.12, v.uv.y) * (1.0 - smoothstep(0.55, 1.0, v.uv.y));
  return vec4<f32>(v.col, v.alpha * x * e);
}`;

  var RAIN_GLSL100 = `// WebGL1 / GLSL ES 1.00 fallback: attribute/varying + texture2D
attribute vec3 a_position;
attribute vec4 a_color;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime, uRain, uPix;
uniform vec3 uVel, uBox, uSunDir, uSunCol, uAmb;
uniform vec3 u_cameraPos;
varying vec3 vCol;
varying float vA;
varying vec2 vUv;

float wPhase(float c) {
  float g = 0.72;
  return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}

void main() {
  vUv = a_position.xy;
  float sp = 0.82 + 0.36 * a_color.w;
  vec3 vel = uVel * sp;
  vec3 p = a_color.xyz * uBox + vel * uTime;
  p = mod(p - u_cameraPos + 0.5 * uBox, uBox) - 0.5 * uBox + u_cameraPos;
  float len = 0.03 * length(vel);
  float kill = 0.0;
  if (fract(a_color.w * 7.13 + a_color.x) > uRain) kill = 1.0;
  if (p.y < (p.x > 30.0 ? -1.6 : 0.0)) kill = 1.0;
  vec3 dir = normalize(vel);
  vec3 toP = p - u_cameraPos;
  float dist = length(toP);
  vec3 side = normalize(cross(dir, toP));
  float w0 = 0.005 + 0.004 * fract(a_color.w * 3.7);
  float w = max(w0, dist * uPix * 0.75);
  vec3 wp = p + dir * (len * (a_position.y - 0.5)) + side * (w * a_position.x);
  float a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / uBox.x));
  float c = dot(toP / max(dist, 1e-3), uSunDir);
  vCol = uAmb + uSunCol * wPhase(c);
  vA = a * (0.55 + 0.45 * fract(a_color.w * 13.3));
  gl_Position = kill > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : u_viewProj * u_model * vec4(wp, 1.0);
}

// --- fragment (GLSL ES 1.00) ---
precision mediump float;
varying vec3 vCol;
varying float vA;
varying vec2 vUv;
void main() {
  float x = 1.0 - abs(vUv.x) * 2.0;
  float e = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  gl_FragColor = vec4(vCol, vA * x * e);
}`;

  var LAMP_GLSL300 = `// examples/saltline/src/port/lamps.tsx:14-39 (LAMP_VERTEX + LAMP_FRAGMENT)
#version 300 es
in vec3 a_position;
in vec3 a_color;
in vec3 a_normal;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
out vec3 vColor;
out float vBlink;
void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  gl_Position = u_viewProj * world;
  float bph = fract(uTime / max(a_normal.x, 0.001) + a_normal.y);
  vBlink = a_normal.x <= 0.0 ? 1.0 : mix(0.02, 1.0, smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(a_normal.z, a_normal.z + 0.12, bph)));
  vColor = a_color;
}

// fragment
precision highp float;
in vec3 vColor;
in float vBlink;
out vec4 fragColor;
void main() {
  // Linear HDR: the post chain owns exposure, tone mapping and the sRGB transfer.
  fragColor = vec4(vColor * vBlink, 1.0);
}`;

  var LAMP_WGSL = `// WebGPU / WGSL equivalent of the blinking beacon material
struct LampUniforms {
  viewProj: mat4x4<f32>,
  model: mat4x4<f32>,
  time: f32,
  _pad0: f32,
  _pad1: f32,
  _pad2: f32,
};
@group(0) @binding(0) var<uniform> u: LampUniforms;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) color: vec3<f32>,
  @location(1) blink: f32,
};

@vertex
fn vs(@location(0) aPos: vec3<f32>, @location(1) aColor: vec3<f32>, @location(2) aNormal: vec3<f32>) -> VSOut {
  var out: VSOut;
  let world = u.model * vec4<f32>(aPos, 1.0);
  out.pos = u.viewProj * world;
  let bph = fract(u.time / max(aNormal.x, 0.001) + aNormal.y);
  let pulse = smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(aNormal.z, aNormal.z + 0.12, bph));
  out.blink = select(1.0, mix(0.02, 1.0, pulse), aNormal.x > 0.0);
  out.color = aColor;
  return out;
}

@fragment
fn fs(v: VSOut) -> @location(0) vec4<f32> {
  return vec4<f32>(v.color * v.blink, 1.0);
}`;

  var LAMP_GLSL100 = `// WebGL1 / GLSL ES 1.00 fallback: attribute/varying + gl_FragColor
attribute vec3 a_position;
attribute vec3 a_color;
attribute vec3 a_normal;
uniform mat4 u_viewProj;
uniform mat4 u_model;
uniform float uTime;
varying vec3 vColor;
varying float vBlink;

void main() {
  vec4 world = u_model * vec4(a_position, 1.0);
  gl_Position = u_viewProj * world;
  float bph = fract(uTime / max(a_normal.x, 0.001) + a_normal.y);
  vBlink = a_normal.x <= 0.0 ? 1.0 : mix(0.02, 1.0, smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(a_normal.z, a_normal.z + 0.12, bph)));
  vColor = a_color;
}

// --- fragment (GLSL ES 1.00) ---
precision mediump float;
varying vec3 vColor;
varying float vBlink;
void main() {
  gl_FragColor = vec4(vColor * vBlink, 1.0);
}`;

  // ---------------------------------------------------------------------------
  // Demo A shaders — Gerstner wave surface (GLSL ES 1.00, WebGL1/WebGL2)
  // ---------------------------------------------------------------------------
  var WAVE_VS = [
    'attribute vec3 a_position;',
    'uniform mat4 u_viewProj;',
    'uniform float u_time;',
    'uniform float u_amp;',
    'uniform float u_waveLen;',
    'uniform float u_chop;',
    'varying vec3 vWorld;',
    'varying vec2 vSlope;',
    'varying float vSteep;',
    'const float PI = 3.14159265;',
    'const float G = 9.81;',
    'void addWave(vec2 p, vec2 d, float len, float amp, float q, float t, inout vec3 disp, inout vec2 slope, inout float steep) {',
    '  float k = 2.0 * PI / len;',
    '  float w = sqrt(G * k);',
    '  float ph = k * dot(d, p) - w * t;',
    '  float c = cos(ph);',
    '  float s = sin(ph);',
    '  disp.y += amp * s;',
    '  disp.x += d.x * (q * amp * c);',
    '  disp.z += d.y * (q * amp * c);',
    '  slope += d * (k * amp * c);',
    '  steep += q * k * amp * s;',
    '}',
    'void main() {',
    '  vec2 p = a_position.xz * 12.0;',
    '  vec3 disp = vec3(0.0);',
    '  vec2 slope = vec2(0.0);',
    '  float steep = 0.0;',
    '  addWave(p, normalize(vec2(1.0, 0.35)), u_waveLen, u_amp, u_chop, u_time, disp, slope, steep);',
    '  addWave(p, normalize(vec2(0.6, -0.8)), u_waveLen * 0.62, u_amp * 0.55, u_chop, u_time, disp, slope, steep);',
    '  addWave(p, normalize(vec2(-0.4, 0.9)), u_waveLen * 0.37, u_amp * 0.30, u_chop, u_time, disp, slope, steep);',
    '  addWave(p, normalize(vec2(0.9, 0.5)), u_waveLen * 0.23, u_amp * 0.16, u_chop, u_time, disp, slope, steep);',
    '  vec3 world = vec3(p.x, 0.0, p.y) + disp;',
    '  vWorld = world;',
    '  vSlope = slope;',
    '  vSteep = steep;',
    '  gl_Position = u_viewProj * vec4(world, 1.0);',
    '}',
  ].join('\n');

  var WAVE_FS = [
    'precision mediump float;',
    'varying vec3 vWorld;',
    'varying vec2 vSlope;',
    'varying float vSteep;',
    'uniform vec3 u_camPos;',
    'uniform vec3 u_sunDir;',
    'uniform float u_grid;',
    'void main() {',
    '  vec3 N = normalize(vec3(-vSlope.x, 1.0, -vSlope.y));',
    '  vec3 L = normalize(u_sunDir);',
    '  vec3 V = normalize(u_camPos - vWorld);',
    '  vec3 H = normalize(L + V);',
    '  float ndl = max(dot(N, L), 0.0);',
    '  float ndv = max(dot(N, V), 0.0);',
    '  float ndh = max(dot(N, H), 0.0);',
    '  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);',
    '  float spec = pow(ndh, 180.0) * 2.5;',
    '  vec3 deep = vec3(0.015, 0.06, 0.09);',
    '  vec3 sky = vec3(0.35, 0.5, 0.68);',
    '  vec3 col = mix(deep, sky, fres) + vec3(1.0, 0.85, 0.65) * spec * ndl;',
    '  float foam = smoothstep(0.55, 0.95, vSteep) * 0.8;',
    '  col = mix(col, vec3(0.85, 0.9, 0.92), foam);',
    '  vec2 g = abs(fract(vWorld.xz * 0.25) - 0.5);',
    '  float line = 1.0 - smoothstep(0.0, 0.03, min(g.x, g.y));',
    '  col = mix(col, vec3(0.3, 0.55, 0.7), line * 0.25 * u_grid);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  T.registerChapter({
    id: 'saltline-world',
    num: '20',
    group: 'Saltline 实战',
    title: '世界构建：海面、湿沥青、倒影与程序化道具',
    subtitle: 'Saltline 的港口世界由四层拼出来：地面（Gerstner 海面 + 湿沥青 + 平面反射）、远景（天际线、船、吊机、灯）、程序化道具、关卡与碰撞。先讲通用做法和数学，再看 Saltline 的实现选择。',
    render: function () {
      return (
        '<style>' +
        '#ch-saltline-world .diagram svg { width: 100%; height: auto; }' +
        '#ch-saltline-world .formula { overflow-x: auto; }' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-world .formula { font-size: 11.5px; }' +
        '  #ch-saltline-world .demo-body { grid-template-columns: 1fr; }' +
        '}' +
        '</style>' +

        '<div class="prose">' +
        '<p>Saltline 是一个用 Rasen（<code>@rasenjs/gfx</code> + <code>@rasenjs/reactive-signals</code> + <code>@rasenjs/dom</code>）写的程序化港口 FPS。它没有外部模型和贴图：海面、湿沥青、天际线、船、吊机、集装箱、叉车、关卡，全部由代码在启动时生成。</p>' +
        '<p>这一章按<strong>行业标准 → Saltline 实现</strong>的顺序拆解世界构建。每一节先讲通用概念和数学（Gerstner 波、法线求导、PBR 粗糙度、平面反射矩阵、程序化几何合并、实例化/放置），再看 Saltline 在 <code>examples/saltline/src/port/</code> 里做了什么选择。Saltline 只是这些标准的一种实现，不是规则本身。</p>' +
        '</div>' +

        '<div class="callout tip"><div class="callout-title">术语解释：先认识几个词（后面遇到看不懂的名词可以回来查）</div>' +
        '<p><strong>Gerstner 波</strong>：让水面顶点沿椭圆轨道（Q=1 时为圆）转动的波，波峰尖、波谷宽，比单纯上下起伏的正弦波更像海浪。<strong>法线</strong>：表面朝外的方向，决定光往哪反射。<strong>粗糙度</strong>（roughness）：表面有多“毛”，0 像镜子，1 像粉笔。<strong>菲涅尔</strong>（Fresnel）：视线越贴着水面看，反射越强——斜看湖面反光更明显就是这个效应。<strong>平面反射</strong>（planar reflection）：把场景从“镜子里的相机”再画一遍，贴到地面上。<strong>FBO</strong>（Framebuffer Object，帧缓冲对象）：显卡里的一块离屏画布，可以先画到它上面，再当纹理采样。<strong>AABB</strong>（Axis-Aligned Bounding Box，轴对齐包围盒）：边和坐标轴平行的长方体，碰撞检测最快。<strong>程序化几何</strong>：不用建模软件，直接用代码拼盒子、圆柱等图元。<strong>合并</strong>（merge）：把很多小网格烘成一个大网格，减少 draw call（绘制调用）；<strong>实例化</strong>（instancing）：同一份网格画很多次，每次换一个变换矩阵。</p></div>' +

        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">port/</div><h4>地面：海面 + 湿沥青</h4><p>Gerstner 波位移与解析法线、码头墙泡沫、相机包裹的雨丝与溅水；湿沥青用高度场水洼、粗糙度渐变和平面反射。</p><div class="src-ref">src/port/sea.ts · apron.ts · reflection.ts · ground-geometry.ts · Ground.tsx</div></div>' +
        '<div class="card"><div class="card-tag">port/</div><h4>远景：天际线、船、吊机、灯</h4><p>程序化图元按材质合并成批次；船体用参数曲面放样；吊机可 remap 后并入远景；灯和鸥用顶点着色器做闪烁/振翅。</p><div class="src-ref">src/port/backdrop-geometry.ts · backdrop.ts · ships.ts · cranes.ts · skyline.ts · lamps.tsx · Backdrop.tsx</div></div>' +
        '<div class="card"><div class="card-tag">port/</div><h4>程序化道具</h4><p>本地几何内核（BufferGeometry 子集）+ builder 累加器 <code>BasicBuilder</code> + 注册表；每个道具输出按材质合并的 <code>PropPart[]</code>、碰撞盒和贴花。</p><div class="src-ref">src/port/props/geometry.ts · props-geometry.ts · detail-geometry.ts · registry.ts · context.ts · props.ts</div></div>' +
        '<div class="card"><div class="card-tag">port/</div><h4>关卡构建</h4><p><code>LevelBuilder</code> 把布局函数里的盒子、圆柱、梁、管、道具累加到材质桶，最后合并成 <code>LevelPart[]</code>，同时收集碰撞盒、贴花和可行走金属区域。</p><div class="src-ref">src/port/builder.ts · placement.ts · buildings.ts · level.ts</div></div>' +
        '<div class="card"><div class="card-tag">physics.ts</div><h4>碰撞与导航</h4><p>AABB 列表、胶囊体移动（3 次墙解析 + 子步进）、slab raycast、0.5 m 导航网格 + A* 与拉直。渲染几何和碰撞数据来自同一份布局代码，但走两条独立通道。</p><div class="src-ref">src/port/physics.ts</div></div>' +
        '<div class="card"><div class="card-tag">标准 vs 实现</div><h4>读源码的心态</h4><p>Gerstner 波、GGX、Schlick 菲涅尔、平面反射矩阵、mipmap LOD、AABB 都是通用技术；Saltline 的具体参数、命名（如把波数叫 <code>frequency</code>）和取舍只是它的实现。</p><div class="src-ref">examples/saltline/src/port/</div></div>' +
        '</div>' +

        // =====================================================================
        // Section 1 — Sea
        // =====================================================================
        '<div class="prose">' +
        '<h3>海面：Gerstner 波、泡沫、雨与溅水</h3>' +
        '<p><strong>通用做法：</strong>海面通常用<strong>Gerstner 波</strong>（也叫 trochoidal wave，摆线波）叠加。和简单的正弦高度场不同，Gerstner 波让每个水面顶点沿一个椭圆轨道运动（Q = 1 时是圆）：既有竖直位移，也有水平位移。水平位移在波峰处把顶点挤在一起、在波谷处拉开，于是波峰变尖、波谷变宽，更接近真实海浪。多个不同方向、不同波长的波叠加后，再叠加高频法线贴图或噪声来补充细节。</p>' +
        '<p>深水波的色散关系是 <strong>ω = √(g k)</strong>（g ≈ 9.81 m/s²，k = 2π/L 是<strong>波数</strong>，可以理解为“每米有多少弧度”）。它决定波的传播速度：长波跑得快，短波跑得慢。法线不需要有限差分，可以直接对位移求导得到解析斜率；泡沫通常来自波峰陡度（Jacobian 接近 0 的地方会折叠）、障碍物距离或深度。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div>第 i 个波：&nbsp; θ<sub>i</sub> = k<sub>i</sub> (D<sub>i</sub> &middot; (x, z)) &minus; ω<sub>i</sub> t，&nbsp; k<sub>i</sub> = 2π / L<sub>i</sub>，&nbsp; ω<sub>i</sub> = &radic;(g k<sub>i</sub>)</div>' +
        '<div>位移：&nbsp; P(x, z, t) = ( x + Σ Q<sub>i</sub> A<sub>i</sub> D<sub>i,x</sub> cos θ<sub>i</sub>, &nbsp; Σ A<sub>i</sub> sin θ<sub>i</sub>, &nbsp; z + Σ Q<sub>i</sub> A<sub>i</sub> D<sub>i,z</sub> cos θ<sub>i</sub> )</div>' +
        '<div>斜率（近似，Saltline 着色器采用）：&nbsp; ∂h/∂x = Σ k<sub>i</sub> A<sub>i</sub> D<sub>i,x</sub> cos θ<sub>i</sub>，&nbsp; ∂h/∂z = Σ k<sub>i</sub> A<sub>i</sub> D<sub>i,z</sub> cos θ<sub>i</sub></div>' +
        '<div>单波精确斜率：&nbsp; ∂h/∂x = k A D<sub>x</sub> cos θ / J，&nbsp; J = 1 &minus; Q k A sin θ（多波时各波斜率分别除以自己的 J<sub>i</sub>）</div>' +
        '<div>法线：&nbsp; <span class="hl">N = normalize( &minus;∂h/∂x, &nbsp; 1, &nbsp; &minus;∂h/∂z )</span></div>' +
        '<div>折叠判据：&nbsp; J &rarr; 0 时斜率发散，J &le; 0 时波峰自交；单波 Q k A &rarr; 1 时波峰最尖</div>' +
        '</div>' +

        '<div class="diagram">' + gerstnerSvg() +
        '<div class="diagram-caption">Gerstner 波：顶点沿椭圆轨道运动（水平半轴 Q·A，竖直半轴 A；Q=1 时为圆）；水平位移 Q·A·cos θ 让波峰变尖；法线由解析斜率（含 J 分母）得到</div></div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>sea.ts</code> 用 <code>makeWaves()</code> 把「方向 x/z、周期、振幅」转成 <code>{ dirX, dirZ, amplitude, frequency, angularFrequency }</code>。注意这里的 <code>frequency</code> 实际是波数 k = 2π/period，<code>angularFrequency = √(9.81 · frequency)</code> 就是深水色散关系。它定义了两组波：<code>SWELL_WAVES</code> 是 4 个主波（周期 9.5 s 到 2 s，振幅 0.06 到 0.016 m），<code>DETAIL_WAVES</code> 是 7 个近处细节波（周期 1.31 s 到 0.21 s）。</p>' +
        '<p>顶点着色器里，<code>SEA_DISPLACE_GLSL</code> 由 <code>SWELL_WAVES</code> 在构建时生成：每个波做一次 <code>sin</code> 竖直位移和 <code>cos</code> 水平位移，水平系数固定为 <code>amplitude * 0.6</code>（相当于 Q = 0.6）。片元着色器里，<code>SEA_SLOPE_A_GLSL</code> 和 <code>SEA_SLOPE_B_GLSL</code> 用同样的相位算解析斜率，再叠加三张滚动法线贴图的细节，最后 <code>N = normalize(vec3(-gNxz.x, 1.0, -gNxz.y))</code>。这里的斜率省略了上面公式里的 <code>/ J</code>——这是实时着色器常用的近似（省一次除法，也避免 J→0 时法线爆炸）；本章的侧视演示则保留 <code>/ J</code> 来展示波峰挤压。</p>' +
        '<p>海面网格不是均匀的：<code>createSeaGeometry()</code> 用 <code>growPositions(start, end, step, growth, maxStep)</code> 生成<strong>变密度网格</strong>——靠近码头（x = 27.5）步长 0.75 m，向外按 1.075 倍增长，最远到 880 m，最大步长 120 m。远处顶点稀疏，省顶点也省片元；近处足够密，能表现短波。位移幅度还用 <code>vSAmp = 1 - smoothstep(50, 220, distance(swp.xz, vec2(30, 0)))</code> 在远处衰减到 0，避免远海网格太稀时出现锯齿。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是 4 个波的「方向 (x, z)、周期、振幅」；<code>makeWaves</code> 先把方向归一化，再用 <code>k = 2π/period</code> 和 <code>ω = √(9.81·k)</code> 算出波数和角频率，输出 <code>Wave[]</code>。下面第二段代码只是把同一组数字拼成 GLSL 字符串，让 GPU 在顶点着色器里做同样的 <code>sin/cos</code> 计算——CPU 和 GPU 用的是同一份参数，所以海面高度和玩法判定不会对不上。</p>' +
        '</div>' +

        T.code(
          'function makeWaves(\n' +
          '  defs: ReadonlyArray<readonly [number, number, number, number]>\n' +
          '): Wave[] {\n' +
          '  return defs.map(([x, z, period, amplitude]) => {\n' +
          '    const length = Math.hypot(x, z)\n' +
          '    const dirX = x / length\n' +
          '    const dirZ = z / length\n' +
          '    const frequency = (2 * Math.PI) / period\n' +
          '    const angularFrequency = Math.sqrt(9.81 * frequency)\n' +
          '    return { dirX, dirZ, amplitude, frequency, angularFrequency }\n' +
          '  })\n' +
          '}\n\n' +
          'const SWELL_WAVES = makeWaves([\n' +
          '  [-0.92, 0.39, 9.5, 0.06],\n' +
          '  [-0.75, -0.66, 5.7, 0.04],\n' +
          '  [-0.99, 0.12, 3.3, 0.026],\n' +
          '  [-0.5, 0.87, 2, 0.016],\n' +
          '])\n\n' +
          'const DETAIL_WAVES = makeWaves([\n' +
          '  [-0.8, 0.6, 1.31, 0.02],\n' +
          '  [-0.95, -0.31, 0.83, 0.014],\n' +
          '  [-0.35, -0.94, 0.57, 0.01],\n' +
          '  [-0.6, 0.8, 0.39, 0.007],\n' +
          '  [-1, 0.05, 0.27, 0.005],\n' +
          '  [0.3, 0.95, 0.47, 0.006],\n' +
          '  [-0.86, -0.51, 0.21, 0.0035],\n' +
          '])',
          { file: 'examples/saltline/src/port/sea.ts', lines: '43-73', title: 'makeWaves / SWELL_WAVES / DETAIL_WAVES' }
        ) +

        T.code(
          'const SEA_DISPLACE_GLSL = SWELL_WAVES.map(\n' +
          '  (wave) =>\n' +
          '    `  { float ph = ${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), swp.xz) - ${formatFloat(wave.angularFrequency)} * uTime; sdisp.y += ${formatFloat(wave.amplitude)} * sin(ph); sdisp.xz += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * 0.6)} * cos(ph)); }`\n' +
          ').join(\'\\n\')\n\n' +
          'const SEA_SLOPE_A_GLSL = SWELL_WAVES.map(\n' +
          '  (wave) =>\n' +
          '    `  slopeA += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * uTime));`\n' +
          ').join(\'\\n\')\n\n' +
          'const SEA_SLOPE_B_GLSL = DETAIL_WAVES.map(\n' +
          '  (wave) =>\n' +
          '    `  slopeB += vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}) * (${formatFloat(wave.amplitude * wave.frequency)} * cos(${formatFloat(wave.frequency)} * dot(vec2(${formatFloat(wave.dirX)}, ${formatFloat(wave.dirZ)}), sxz) - ${formatFloat(wave.angularFrequency)} * uTime));`\n' +
          ').join(\'\\n\')',
          { file: 'examples/saltline/src/port/sea.ts', lines: '82-95', title: '构建期生成 GLSL' }
        ) +

        '<div class="prose">' +
        '<p>CPU 侧也有同一套波：<code>seaHeight(x, z, time)</code> 只累加 <code>SWELL_WAVES</code> 的竖直位移，并用同样的 <code>smoothstep(50, 220, ...)</code> 衰减。它给玩法逻辑（比如船体起伏、落水判定）提供海面高度，和 GPU 顶点着色器保持一致。</p>' +
        '</div>' +

        T.code(
          'export function seaHeight(x: number, z: number, time: number): number {\n' +
          '  const waveEnvelope = 1 - smoothstep(50, 220, Math.hypot(x - 30, z))\n' +
          '  let height = 0\n' +
          '  for (const wave of SWELL_WAVES) {\n' +
          '    height +=\n' +
          '      wave.amplitude *\n' +
          '      Math.sin(\n' +
          '        wave.frequency * (wave.dirX * x + wave.dirZ * z) - wave.angularFrequency * time\n' +
          '      )\n' +
          '  }\n' +
          '  return WORLD_BOUNDS.seaY + height * waveEnvelope\n' +
          '}',
          { file: 'examples/saltline/src/port/sea.ts', lines: '113-125', title: 'seaHeight' }
        ) +

        '<div class="prose">' +
        '<p><strong>泡沫：</strong>工业做法常用 Jacobian 或波峰陡度生成泡沫。Saltline 的泡沫主要来自<strong>障碍物距离场</strong>：码头墙在 x = 30，停泊的船体是一个圆角矩形（中心 (41, −34.5)，半尺寸 (4, 21.5)，圆角 4 m）。片元着色器算 <code>de = min(dq, dh)</code>，在 <code>de</code> 接近 0 的窄带里用噪声纹理决定泡沫强度，再叠加 <code>scum</code>（浮沫）和风斑 <code>gust</code>。泡沫处粗糙度被拉到 0.65，法线扰动减弱，颜色变亮。</p>' +
        '</div>' +

        T.code(
          '  // foam / scum along the quay wall (x = 30) and around the moored hull x[33,49] z[-60,-9]\n' +
          '  float dq = sxz.x - 30.0;\n' +
          '  vec2 hq = abs(sxz - vec2(41.0, -34.5)) - vec2(4.0, 21.5);\n' +
          '  float dh = length(max(hq, 0.0)) + min(max(hq.x, hq.y), 0.0) - 4.0;\n' +
          '  float de = min(dq, dh);\n' +
          '  vec4 fn = texture(uDetail, sxz * 0.41 + uTime * vec2(-0.012, 0.007));\n' +
          '  vec4 fn2 = texture(uDetail, sxz * 0.093 + uTime * vec2(0.004, 0.003));\n' +
          '  float band = 1.0 - smoothstep(0.0, 0.2 + fn2.g * fn2.g * 2.2, de);\n' +
          '  float foam = clamp(band * smoothstep(0.5, 0.68, fn.a * 0.55 + fn.r * 0.25 + fn2.g * 0.3 + band * 0.2), 0.0, 1.0) * step(-0.3, de);\n' +
          '  float scum = (1.0 - smoothstep(0.0, 5.0, de)) * smoothstep(0.4, 0.7, fn2.g);',
          { file: 'examples/saltline/src/port/sea.ts', lines: '286-295', title: '泡沫与浮沫' }
        ) +

        '<div class="prose">' +
        '<p><strong>雨与溅水：</strong>雨丝不是 CPU 粒子，而是一张静态四边形列表（<code>createRainGeometry(Math.round(9000 * rainScale), rng.fork())</code>，<code>rainScale</code> 来自质量预设的 <code>rain</code> 且下限 0.15），每个顶点带一个随机种子 <code>a_color</code>。顶点着色器把种子映射到 26×15×26 m 的盒子里的初始位置，加上速度乘时间，再用 <code>mod</code> 把位置<strong>包裹到相机周围</strong>：</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div>p = mod( p<sub>0</sub> + v t &minus; C + &frac12;B, &nbsp; B ) &minus; &frac12;B + C</div>' +
        '<div>其中 C 是相机位置，B 是包围盒尺寸；结果始终落在以相机为中心的盒子内，不需要回收粒子</div>' +
        '</div>' +

        T.code(
          '  float sp = 0.82 + 0.36 * a_color.w;\n' +
          '  vec3 vel = uVel * sp;\n' +
          '  vec3 p = a_color.xyz * uBox + vel * uTime;\n' +
          '  p = mod(p - u_cameraPos + 0.5 * uBox, uBox) - 0.5 * uBox + u_cameraPos;\n' +
          '  float len = 0.03 * length(vel);\n' +
          '  float kill = 0.0;\n' +
          '  if (fract(a_color.w * 7.13 + a_color.x) > uRain) kill = 1.0;\n' +
          '  if (p.y < (p.x > 30.0 ? -1.6 : 0.0)) kill = 1.0;',
          { file: 'examples/saltline/src/port/sea.ts', lines: '499-506', title: 'RAIN_VERTEX 相机包裹' }
        ) +

        '<div class="prose">' +
        '<p>雨丝在顶点着色器里被拉成面向相机的细长四边形：<code>side = normalize(cross(dir, toP))</code>，宽度取 <code>max(w0, dist * uPix * 0.75)</code>，保证远处至少有一个像素宽；透明度按距离淡出。溅水（<code>SPLASH_VERTEX</code>）用同样的思路，但位置吸附到 4 m 网格，用哈希决定每个周期的落点和生命周期，并采样水洼遮罩 <code>uMask</code>：水洼里溅水更常见、更大，干沥青上只有 30% 概率出现。雨和溅水都用 <code>blend="additive"</code>、<code>depthWrite={false}</code>、<code>cull="none"</code> 绘制。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>Gerstner 波：位移、斜率与泡沫</h3><span class="demo-hint">WebGL · 4 波叠加</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-wave-canvas"></canvas>' +
        '<div class="stage-caption"><span>顶点着色器按 4 个 Gerstner 波叠加位移</span><span id="ch20-wave-status">初始化中…</span></div></div>' +
        '<div class="controls" id="ch20-wave-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-wave-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>拖动振幅、波长、速度和陡度（choppiness Q），观察波峰如何变尖、法线如何倾斜、泡沫如何出现在陡峭处。读数是按当前参数算的：波数 k、角频率 ω、相速度 c = ω/k、最大陡度 Q·k·A。把 Q 拉到 1 以上，波峰会开始自交——这就是真实 Gerstner 波需要限制 Q·k·A &lt; 1 的原因。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>Gerstner 波剖面：轨道、斜率与法线</h3><span class="demo-hint">Canvas2D 侧视动画</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-slope-canvas"></canvas>' +
        '<div class="stage-caption"><span>顶点沿椭圆轨道运动；绿色箭头是法线，黄色箭头是斜率</span><span>拖动滑块观察</span></div></div>' +
        '<div class="controls" id="ch20-slope-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-slope-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个侧视动画把单个 Gerstner 波拆开看：每个水面顶点本来在虚线（静止水面）上，实际位置是沿椭圆轨道转出来的（水平半轴 <code>Q·A</code>，竖直半轴 <code>A</code>；Q=1 时是圆）——竖直位移 <code>A·sin θ</code>，水平位移 <code>Q·A·cos θ</code>。黄色箭头是表面斜率，绿色箭头是法线（和斜率垂直）。注意水平位移会把波峰处的顶点挤在一起：分母 <code>J = 1 − Q·k·A·sin θ</code> 就是“挤压程度”，J 越接近 0 斜率越大；J ≤ 0 时波峰自交，动画里会标红。泡沫出现在 J 较小的陡峭波峰附近。</p>' +
        '</div>' +

        T.shaderTabs({
          title: '海面着色器：Gerstner 位移 + 解析法线 + 泡沫',
          file: 'examples/saltline/src/port/sea.ts',
          webgpu: SEA_WGSL,
          webgl2: SEA_GLSL300,
          webgl1: SEA_GLSL100,
          note: '<strong>WebGL2 标签：</strong>是 <code>port/sea.ts</code> 的真实节选（<code>SEA_VERTEX</code> 完整，<code>SEA_FRAGMENT</code> 节选斜率/泡沫/法线部分）。Saltline 的着色器是 GLSL ES 3.00，海面片元使用 <code>texture()</code>；溅水顶点着色器还用了 <code>textureLod()</code>（湿沥青片元则使用 <code>fwidth()</code>），这些都需要 WebGL2 特性。<br>' +
            '<strong>WebGL1 回退：</strong>海面本身只用 <code>texture2D</code> 和解析斜率，可以完整移植到 GLSL ES 1.00（见 WebGL1 标签）；但 Saltline 的溅水着色器在顶点着色器里用了 <code>textureLod(uMask, muv, 0.0)</code>，WebGL1 顶点着色器没有 <code>textureLod</code>，需要改用 <code>texture2DLod</code>（GLSL ES 1.00 顶点着色器内置）或 <code>texture2D</code>。<br>' +
            '<strong>WebGPU 差异：</strong>WGSL 用 <code>@location</code> 代替 <code>in/out</code>，uniform 必须放进 16 字节对齐的结构体 + bind group；<code>textureSampleLevel</code> 对应 <code>textureLod</code>；WGSL 的 <code>smoothstep</code> 要求 low &lt; high，Saltline 里 <code>smoothstep(1.0, 0.55, y)</code> 这种反向写法要改写成 <code>1.0 - smoothstep(0.55, 1.0, y)</code>；WGSL 的 <code>%</code> 是截断余数，不是 GLSL 的 <code>mod</code>，包裹要用 <code>floor</code>。',
        }) +

        T.shaderTabs({
          title: '雨丝着色器：相机包裹 + 屏幕空间宽度',
          file: 'examples/saltline/src/port/sea.ts',
          webgpu: RAIN_WGSL,
          webgl2: RAIN_GLSL300,
          webgl1: RAIN_GLSL100,
          note: '<strong>WebGL2 标签：</strong>是 <code>port/sea.ts</code> 的 <code>RAIN_VERTEX</code> 真实节选（完整顶点着色器 + 溅水说明；完整 GLSL 还包含带 ACES/sRGB 输出的片元着色器）。<br>' +
            '<strong>WebGL1 回退：</strong>雨丝只用 <code>attribute/varying</code> 和 <code>mod</code>，GLSL ES 1.00 可直接运行（见 WebGL1 标签）；溅水需要把 <code>textureLod(uMask, muv, 0.0)</code> 换成 <code>texture2D(uMask, muv)</code>。<br>' +
            '<strong>WebGPU 差异：</strong>WGSL 没有 <code>mod</code>，用 <code>rel - box * floor(rel / box)</code> 实现 GLSL 的 <code>mod</code>；<code>select(f, t, cond)</code> 对应三元运算符；<code>smoothstep</code> 同样要求 low &lt; high；顶点属性用 <code>@location</code> 声明，uniform 用结构体 + bind group。',
        }) +

        // =====================================================================
        // Section 2 — Wet asphalt
        // =====================================================================
        '<div class="prose">' +
        '<h3>湿沥青：水洼、粗糙度与反射</h3>' +
        '<p><strong>通用做法：</strong>湿地面在 PBR（Physically Based Rendering，基于物理的渲染：用粗糙度、金属度等物理参数描述材质）里不是换一张贴图，而是改<strong>粗糙度</strong>（roughness，表面有多“毛”）和<strong>法线</strong>。干燥沥青粗糙度约 0.7–0.9，漫反射为主；被水浸湿后，水填平微表面，粗糙度降到 0.1–0.2，颜色变深（水膜让光进入更多微孔）；积水处粗糙度接近 0.05，变成镜面，反射天空和周围物体。反射强度由<strong>菲涅尔</strong>（Fresnel，视线越贴着表面看反射越强）决定：视线越接近掠射角（越平），反射越强。</p>' +
        '<p>水洼（puddle，积水的小坑）通常用一张<strong>高度场遮罩</strong>描述：遮罩值高于水位的地方是水，低于水位的地方是湿沥青或干地。遮罩可以是手绘的，也可以像 Saltline 这样程序化生成（若干椭圆水洼 + fbm 噪声）。反射有两种常见做法：<strong>解析天空反射</strong>（在反射方向采样天空函数，便宜但没有建筑/船）和<strong>平面反射</strong>（把场景镜像渲染到离屏纹理，真实但多一个 Pass）。粗糙表面的反射会模糊，通常用 mipmap LOD（把纹理预先缩小成多级，按粗糙度选模糊的那一级）或预滤波环境贴图来近似。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div>菲涅尔（Schlick）：&nbsp; F = F<sub>0</sub> + (1 &minus; F<sub>0</sub>)(1 &minus; cos θ)<sup>5</sup>，&nbsp; F<sub>0</sub> ≈ 0.04（水/沥青），水洼处 Saltline 用 0.075</div>' +
        '<div>GGX 法线分布：&nbsp; D(θ<sub>h</sub>) = α<sup>2</sup> / ( π [ (n&middot;h)<sup>2</sup>(α<sup>2</sup> &minus; 1) + 1 ]<sup>2</sup> )，&nbsp; α = roughness<sup>2</sup></div>' +
        '<div>水洼高度：&nbsp; depth = 0.5 &minus; mask.r + (noise &minus; 0.5) &middot; 0.11 + ...；&nbsp; puddle = smoothstep(0, 0.035, depth) &middot; wetness</div>' +
        '<div>粗糙度渐变：&nbsp; dry 0.74 &rarr; damp 0.42 &rarr; soak 0.2 &rarr; puddle 0.055</div>' +
        '<div>反射 LOD：&nbsp; lod<sub>puddle</sub> = clamp(9.5 r &minus; 0.45, 0, 6.5) + 0.9；&nbsp; lod<sub>damp</sub> = clamp(3 + 6.5 r &minus; 3.4 (1 &minus; cos θ)<sup>5</sup>, 2, 7.5)</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>apron.ts</code> 的 <code>APRON_FRAGMENT</code> 把整个湿沥青表面写成一个自包含的 GLSL ES 3.00 片元着色器。它采样六张纹理：</p>' +
        '<ul>' +
        '<li><strong>唯一遮罩 <code>uMask</code></strong>（80×80 m，<code>MASK_RECT</code>）：R 通道是水洼高度，G 是湿度/干燥度，B 是油污，A 是磨损。CPU 侧 <code>generateMask()</code> 用 26 个椭圆水洼 <code>PUDDLE_SPOTS</code>、fbm、排水槽与码头边缘干堤生成。</li>' +
        '<li><strong>平铺细节 <code>uDetail</code> / <code>uDetailN</code></strong>：颗粒、裂缝、法线扰动。</li>' +
        '<li><strong>标线画布 <code>uMarks</code></strong>：黄色/白色停车线、斑马线，带磨损和剥落。</li>' +
        '<li><strong>噪声纹理 <code>uNoise</code></strong>：用于程序化噪声采样。</li>' +
        '<li><strong>反射纹理 <code>uRefl</code></strong>：平面反射预通道的输出（见下一节）。</li>' +
        '</ul>' +
        '<p>水洼不是二值开关，而是一条连续渐变：<code>depth</code> 从负到正依次经过 damp（潮湿）→ soak（浸透）→ puddle（积水）。<code>puddle</code> 是镜面权重，<code>deep</code> 控制水底颜色变暗，<code>soak</code> 把粗糙度压到 0.2，<code>film</code> 是薄水膜。法线扰动在积水处被 <code>1 - puddle</code> 压掉，所以水洼表面几乎平整；雨滴涟漪 <code>gRipple()</code> 只在近处、有水的地方叠加。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是遮罩 <code>mk</code>、噪声 <code>sn/d1/grain</code> 和湿度 <code>uWetG</code>；先算 <code>depth</code>（水位高出地面多少），再用 <code>smoothstep</code> 把它切成 puddle / soak / damp 三个权重；最后用这些权重依次改反照率 <code>alb</code> 和粗糙度 <code>rough</code>，输出“这个像素有多湿、多像镜子”。</p>' +
        '</div>' +

        T.code(
          '  float depth = 0.5 - mk.r + (sn - 0.5) * 0.11 + (d1.g - 0.5) * 0.03 + (grain - 0.5) * 0.012 + groove * 0.04 + crack * 0.02 - paint * 0.01;\n' +
          '  float puddle = smoothstep(0.0, 0.035, depth) * uWetG;                 // mirror weight (~5 cm ramp)\n' +
          '  float deep = smoothstep(0.0, 0.22, depth);                           // 0 at the rim (bed shows) .. 1 a hand deep\n' +
          '  float bandW = 0.05 + 0.15 * sn1 * sn1 + 0.05 * d1.g;                  // soaked band, roughly 10-30 cm, varies along the shore\n' +
          '  float soak = smoothstep(-bandW, 0.0, depth) * uWetG;\n' +
          '  float fringe = smoothstep(-0.65, -0.02, depth);                      // damp halo, about a metre\n' +
          '  float dryP = 1.0 - smoothstep(0.2, 0.42, mk.g + fringe * 0.55 + (d1.g - 0.5) * 0.25 + (sn - 0.5) * 0.12);\n' +
          '  float damp = (1.0 - dryP) * uWetG;\n' +
          '  float wet = clamp(damp * 0.7 + soak * 0.3, 0.0, 1.0);\n' +
          '  float film = clamp(soak * (1.0 - smoothstep(0.35, 0.95, grain + (1.0 - soak) * 0.6)) + groove * 0.5, 0.0, 1.0) * (1.0 - paint * 0.4);\n' +
          '  alb *= mix(0.95, mix(0.7, 0.54, 1.0 - paint), damp);\n' +
          '  alb *= mix(1.0, 0.5, soak);\n' +
          '  // standing water: shallow rim shows the wet bed, deeper water goes murky and dark (never a black cut-out)\n' +
          '  alb = mix(alb, alb * mix(0.85, 0.4, deep) + vec3(0.004, 0.006, 0.0065) * deep, puddle);\n' +
          '  // ---- roughness: dry ~0.72 -> damp 0.36..0.56 -> soaked 0.1..0.2 -> water 0.055, all smooth ramps ----\n' +
          '  float rough = mix(0.74, 0.42, damp) + (grain - 0.5) * 0.24 + (d1.g - 0.5) * 0.16 + conc * 0.03 - paint * 0.05;\n' +
          '  rough -= polish * 0.07 + mk.b * 0.16 + max(tar, seal) * 0.1;\n' +
          '  rough = mix(rough, 0.2 + (grain - 0.5) * 0.14, soak * 0.9);\n' +
          '  rough = mix(rough, 0.13, film * 0.8);\n' +
          '  rough += smoothstep(10.0, 80.0, gDist) * 0.04;\n' +
          '  rough = mix(clamp(rough, 0.1, 1.0), 0.055, puddle);',
          { file: 'examples/saltline/src/port/apron.ts', lines: '281-301', title: '水洼与粗糙度渐变' }
        ) +

        '<div class="prose">' +
        '<p>反射部分：<code>uReflMatrix</code> 把镜面上的世界点 <code>(x, 0, z)</code> 投影到反射纹理的 UV；<code>tilt</code> 用表面斜率做一点偏移（被 clamp 到 ±0.12），让水洼边缘的反射轻微扭曲；<code>lod</code> 由粗糙度决定——水洼用 <code>lodP</code>（接近 0，清晰），潮湿沥青用 <code>lodD</code>（2–7.5，模糊），并沿竖直方向做 3 次采样拉伸，模拟粗糙表面的拉长反射。最后用 <code>DFGApprox</code>（split-sum 环境 BRDF 的近似）把反射辐射度乘上 <code>F0 * fab.x + fab.y</code>。</p>' +
        '<p>注意 <code>apron.ts</code> 文件头注释说「用解析天空反射替代渲染目标反射」，但 <code>reflection.ts</code> 现在通过 <code>renderer.setPrePass()</code> 安装了平面反射预通道；着色器里 <code>pw = mix(..., 1.0, max(gPuddle, gSoak)) * uReflOn</code> 在解析天空 <code>skyRefl()</code> 和平面反射 <code>pr</code> 之间混合。当 <code>uReflOn = 0</code>（<code>groundReflection.active</code> 为 false、<code>state.reflections</code> 关闭、质量档位 <code>planar</code> 为 0 或预通道未激活）时，回退到解析天空。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是镜面世界点 <code>vGWorld</code>、相机位置和粗糙度；先用 <code>uReflMatrix</code> 把镜面点投影成反射纹理坐标 <code>ruv</code>，再按表面斜率加一点 <code>tilt</code> 扭曲；然后根据粗糙度算 mipmap 级别 <code>lod</code>，沿竖直方向采样 3 次取平均（模拟粗糙表面的拉长模糊）；最后用 <code>DFGApprox</code> 算菲涅尔权重，把反射辐射度 <code>pr</code> 和解析天空 <code>envRad</code> 按 <code>pw</code> 混合。</p>' +
        '</div>' +

        T.code(
          '  vec3 gV = normalize(u_cameraPos - vGWorld);\n' +
          '  vec4 rc = uReflMatrix * vec4(vGWorld.x, 0.0, vGWorld.z, 1.0);\n' +
          '  vec2 ruv = rc.xy / max(rc.w, 1e-4);\n' +
          '  vec2 gf = normalize(-gV.xz + vec2(1e-5));\n' +
          '  vec2 gs = vec2(-gf.y, gf.x);\n' +
          '  float sinE = clamp(gV.y, 0.03, 1.0);\n' +
          '  float dk = (gPuddle + gFilm * 0.15 + 0.03) / (1.0 + length(u_cameraPos - vGWorld) * 0.07);\n' +
          '  vec2 tilt = vec2(dot(gNxz, gs) * sinE, dot(gNxz, gf)) * dk;\n' +
          '  tilt = clamp(tilt, vec2(-0.12), vec2(0.12));\n' +
          '  ruv += tilt * uReflScale;\n' +
          '  float r = gRough;\n' +
          '  float graz = pow(1.0 - clamp(gV.y, 0.0, 1.0), 5.0);\n' +
          '  float lodP = clamp(r * 9.5 - 0.45, 0.0, 6.5) + 0.9;\n' +
          '  float lodD = clamp(3.0 + r * 6.5 - 3.4 * graz, 2.0, 7.5);\n' +
          '  float lod = mix(mix(lodD, min(lodD, 2.6 + r * 5.0), gSoak), lodP, gPuddle) + uReflLod;\n' +
          '  vec2 st = vec2(0.0, r * 0.11 + (1.0 - gPuddle) * 0.05);\n' +
          '  vec2 lo = vec2(0.002), hi = vec2(0.998);\n' +
          '  vec3 pr = textureLod(uRefl, clamp(ruv, lo, hi), lod).rgb * 0.5\n' +
          '          + textureLod(uRefl, clamp(ruv + st, lo, hi), lod + 0.6).rgb * 0.25\n' +
          '          + textureLod(uRefl, clamp(ruv - st * 0.6, lo, hi), lod + 0.6).rgb * 0.25;\n' +
          '  pr = min(pr, vec3(48.0));\n' +
          '  float pw = mix(1.0 - smoothstep(0.55, 0.9, r), 1.0, max(gPuddle, gSoak)) * uReflOn;\n' +
          '  vec2 fab = DFGApprox(N, V, gRough);\n' +
          '  vec3 FssEss = F0 * fab.x + fab.y;\n' +
          '  vec3 envRad = skyRefl(reflect(-V, N), gRough, shadow) * uEnvIntensity;\n' +
          '  vec3 radiance = mix(envRad, pr, pw);\n' +
          '  vec3 envSpec = radiance * FssEss;',
          { file: 'examples/saltline/src/port/apron.ts', lines: '347-379', title: '平面反射采样与 LOD' }
        ) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>湿沥青：水洼、粗糙度与反射</h3><span class="demo-hint">Canvas2D 逐像素示意</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-asphalt-canvas"></canvas>' +
        '<div class="stage-caption"><span>水洼高度场 → 粗糙度 → 菲涅尔反射</span><span>拖动滑块观察</span></div></div>' +
        '<div class="controls" id="ch20-asphalt-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-asphalt-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个 Canvas2D 演示逐像素模拟了同一套逻辑：用 fbm 噪声生成水洼高度场，按 <code>depth</code> 分出 damp / soak / puddle，粗糙度决定反射模糊程度，菲涅尔决定反射强度。打开「平面反射」时反射里能看到天际线剪影；关闭后只剩解析天空渐变。拖动「湿度」和「水洼偏置」看水洼如何扩张和收缩，拖动「粗糙度倍率」看反射如何从镜面变成模糊的湿沥青。</p>' +
        '</div>' +

        T.shaderTabs({
          title: '湿沥青着色器：水洼遮罩 + 粗糙度 LOD 反射',
          file: 'examples/saltline/src/port/apron.ts',
          webgpu: ASPHALT_WGSL,
          webgl2: ASPHALT_GLSL300,
          webgl1: ASPHALT_GLSL100,
          note: '<strong>WebGL2 标签：</strong>是 <code>APRON_FRAGMENT</code> 的真实节选（水洼/粗糙度/法线/反射采样）。完整着色器还包含标线、裂缝、油污、雨滴涟漪和 PBR 直接光。<br>' +
            '<strong>WebGL1 回退：</strong>核心 WebGL1 片元着色器没有 <code>textureLod()</code>（需要 <code>EXT_shader_texture_lod</code>）和 <code>fwidth()</code>（需要 <code>OES_standard_derivatives</code>），也没有浮点渲染目标（<code>RGBA16F</code> 需要扩展）。WebGL1 标签给出一个可运行的降级版：用 <code>texture2D</code> 采样基础 mip，用 3 次竖直偏移模拟粗糙度模糊；真实项目通常预先把反射目标模糊成几级 mip 再采样。<br>' +
            '<strong>WebGPU 差异：</strong>WGSL 用 <code>textureSampleLevel(tex, samp, uv, lod)</code> 显式指定 LOD（对应 <code>textureLod</code>）；纹理和采样器分开绑定；uniform 结构体按 16 字节对齐；<code>textureSampleLevel</code> 不要求统一控制流，适合在分支里采样。',
        }) +

        // =====================================================================
        // Section 3 — Planar reflection
        // =====================================================================
        '<div class="prose">' +
        '<h3>平面反射：镜像相机、裁剪平面与渲染目标</h3>' +
        '<p><strong>通用做法：</strong>平面反射（planar reflection）把场景从<strong>镜像相机</strong>（mirror camera，把真实相机沿镜面对称过去的虚拟相机）再渲染一遍到离屏纹理，然后主 Pass 在镜面像素处采样这张纹理。步骤是：</p>' +
        '<ol>' +
        '<li>把相机位置、观察目标、上方向都沿镜面（这里是 y = 0）镜像：<code>C′ = (Cx, −Cy, Cz)</code>，<code>T′ = (Tx, −Ty, Tz)</code>，<code>up′ = (Ux, −Uy, Uz)</code>。</li>' +
        '<li>用镜像相机渲染场景到 FBO（Framebuffer Object，帧缓冲对象，也就是离屏渲染目标：颜色纹理 + 深度缓冲）。</li>' +
        '<li>构造反射矩阵 <code>R = Bias · P · V′</code>，把镜面上的世界点投影到纹理坐标；<code>Bias</code> 把 NDC（标准化设备坐标，范围 [−1, 1]）映射到纹理的 [0, 1]。</li>' +
        '<li>用<strong>斜裁剪近平面</strong>（oblique near-plane clipping，Lengyel 方法：把镜像相机的近裁剪面斜着贴到镜面本身）避免镜面以下的几何被渲染进反射纹理。</li>' +
        '<li>主 Pass 采样反射纹理；粗糙表面用 mipmap LOD 或多次采样模糊。</li>' +
        '</ol>' +
        '<p>平面反射只对<strong>一个平面</strong>成立（这里是 y = 0 的地面），所以不能用于任意曲面；它比屏幕空间反射（SSR，直接用屏幕上已有的像素猜反射）贵，但结果稳定、没有屏幕外信息缺失。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div>镜像相机：&nbsp; C′ = (C<sub>x</sub>, &minus;C<sub>y</sub>, C<sub>z</sub>)，&nbsp; T′ = (T<sub>x</sub>, &minus;T<sub>y</sub>, T<sub>z</sub>)，&nbsp; up′ = (U<sub>x</sub>, &minus;U<sub>y</sub>, U<sub>z</sub>)</div>' +
        '<div>反射矩阵：&nbsp; <span class="hl">R = Bias &middot; P &middot; V′</span>，&nbsp; Bias = 把 NDC (x, y, z) 映射到 (0.5x + 0.5, 0.5y + 0.5, 0.5z + 0.5)</div>' +
        '<div>纹理坐标：&nbsp; uv = (R &middot; p)<sub>xy</sub> / (R &middot; p)<sub>w</sub>，&nbsp; p = (x, 0, z, 1) 是镜面上的世界点</div>' +
        '<div>斜裁剪：&nbsp; 把近平面替换为平面 n&middot;x + d = 0；Lengyel 做法是修改投影矩阵第三行，使裁剪空间满足 n&middot;x + d &ge; 0</div>' +
        '</div>' +

        '<div class="diagram">' + MIRROR_SVG +
        '<div class="diagram-caption">平面反射：真实相机 C 的光线经镜面点 P 反射到物体，等价于镜像相机 C′ 沿直线看到物体；反射纹理用 R = Bias·P·V′ 投影采样</div></div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>reflection.ts</code> 的 <code>installGroundReflection(renderer)</code> 通过 <code>renderer.setPrePass(prePass)</code> 安装一个预通道。预通道在世界 Pass 之后、主材质 Pass 之前运行，这样湿沥青着色器拿到的 <code>uRefl</code> 和 <code>uReflMatrix</code> 是当前帧的新值。</p>' +
        '<ul>' +
        '<li><strong>镜像相机：</strong>从 <code>view</code> 矩阵反推出相机位置 <code>(camX, camY, camZ)</code> 和前向/上方向，然后用 <code>lookAtInto(mirrorView, camX, -camY, camZ, camX + fwdX, -camY - fwdY, camZ + fwdZ, upX, -upY, upZ)</code> 构造镜像视图矩阵。</li>' +
        '<li><strong>反射矩阵：</strong><code>BIAS</code> 是 4×4 矩阵，对角线 0.5、平移 (0.5, 0.5, 0.5)；<code>reflMatrix = BIAS · mirrorProj · mirrorView</code>。注意它在斜裁剪<strong>之前</strong>计算，和原版一致。</li>' +
        '<li><strong>斜裁剪：</strong>在镜像视图空间里取平面 y = −0.01 上一点和法线，算出平面方程，再用 Lengyel 公式修改 <code>mirrorProj</code> 的第三列（<code>projectionSource[2], [6], [10], [14]</code>）。</li>' +
        '<li><strong>渲染目标：</strong><code>renderer.createPostTarget({ width, height, format: \'rgba16f\', filter: \'linear\', mipmaps: true })</code> 创建带 mipmap 的 HDR 目标（颜色/深度附件由 gfx 渲染器管理）；用 <code>renderer.renderMaterialDrawsTo(filteredDraws, mirrorView, mirrorProj, target, width, height)</code> 渲染，再调用 <code>renderer.generateMipmap(target)</code> 生成模糊层级。渲染期间临时把 <code>surfaceEnv.tonemap</code> 设为 0，结束后恢复。</li>' +
        '<li><strong>性能：</strong>每两帧更新一次（<code>(frame++ &amp; 1) === 1</code> 时跳过），跳过的帧复用上一帧的纹理和矩阵，代价是水洼反射有一帧延迟；分辨率按质量档位 <code>planar</code>（来自 <code>getGroundAssets().quality</code>）缩放并对齐到 16/8 的倍数。若 <code>groundReflection.enabled</code> 关闭、没有任何 <code>reflectionSource</code> 绘制、<code>planar &lt;= 0</code> 或相机太低（<code>camY &lt; 0.03</code>），预通道会直接跳过并置 <code>active = false</code>。</li>' +
        '<li><strong>过滤与状态：</strong>带 <code>reflectionHidden</code> 的绘制（地面、雨、溅水）不进入反射 Pass，避免地面反射自己；带 <code>reflectionSource</code> 的绘制用来判断场景里是否有可反射的东西。结果写进单例 <code>groundReflection</code>（<code>texture</code>、<code>matrix</code>、<code>scale</code>、<code>lod = log2(height / 270)</code>、<code>active</code>），湿沥青 uniform 从它读取，并在 <code>active &amp;&amp; state.reflections &amp;&amp; planar &gt; 0</code> 时才把 <code>uReflOn</code> 设为 1。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是当前帧的 <code>view</code> / <code>projection</code> 矩阵；代码先从 <code>view</code> 矩阵反推出相机位置 <code>camX/camY/camZ</code>，再把 <code>view</code> 求逆得到相机世界朝向，把前向/上的 y 分量取反后 <code>lookAtInto</code> 得到镜像视图矩阵 <code>mirrorView</code>；第二步 <code>BIAS · mirrorProj · mirrorView</code> 得到反射矩阵 <code>reflMatrix</code>；第三步用 Lengyel 公式改写 <code>mirrorProj</code> 的第三列，把近裁剪面斜着贴到 y = −0.01 的镜面上。输出是镜像视图矩阵、反射矩阵和改过的投影矩阵。</p>' +
        '</div>' +

        T.code(
          '    // Mirror the camera across the y = 0 plane (the original\'s `zb`).\n' +
          '    invertInto(world, view)\n' +
          '    const worldSource = world.source\n' +
          '    const fwdX = -worldSource[8]\n' +
          '    const fwdY = -worldSource[9]\n' +
          '    const fwdZ = -worldSource[10]\n' +
          '    const upX = worldSource[4]\n' +
          '    const upY = worldSource[5]\n' +
          '    const upZ = worldSource[6]\n' +
          '    lookAtInto(\n' +
          '      mirrorView,\n' +
          '      camX, -camY, camZ,\n' +
          '      camX + fwdX, -camY - fwdY, camZ + fwdZ,\n' +
          '      upX, -upY, upZ\n' +
          '    )\n' +
          '    mirrorProj.source.set(projection.source)\n\n' +
          '    // Reflection matrix uses the unmodified projection.\n' +
          '    multiplyInto(biasProj, BIAS, mirrorProj)\n' +
          '    multiplyInto(reflMatrix, biasProj, mirrorView)\n\n' +
          '    // Oblique near-plane clip at y = -0.01 (Lengyel).\n' +
          '    const projectionSource = mirrorProj.source\n' +
          '    const mirrorViewSource = mirrorView.source\n' +
          '    const planePointX = mirrorViewSource[4] * -0.01 + mirrorViewSource[12]\n' +
          '    const planePointY = mirrorViewSource[5] * -0.01 + mirrorViewSource[13]\n' +
          '    const planePointZ = mirrorViewSource[6] * -0.01 + mirrorViewSource[14]\n' +
          '    // ... normalize plane normal (mirrorViewSource[4..6]) -> planeNx, planeNy, planeNz\n' +
          '    const planeConstant = -(planePointX * planeNx + planePointY * planeNy + planePointZ * planeNz)\n' +
          '    const clipU0 = planeNx, clipU1 = planeNy, clipU2 = planeNz, clipU3 = planeConstant\n' +
          '    const clipH0 = (Math.sign(clipU0) + projectionSource[8]) / projectionSource[0]\n' +
          '    const clipH1 = (Math.sign(clipU1) + projectionSource[9]) / projectionSource[5]\n' +
          '    const clipH2 = -1\n' +
          '    const clipH3 = (1 + projectionSource[10]) / projectionSource[14]\n' +
          '    const clipDot = clipU0 * clipH0 + clipU1 * clipH1 + clipU2 * clipH2 + clipU3 * clipH3\n' +
          '    const clipScale = 2 / clipDot\n' +
          '    projectionSource[2] = clipU0 * clipScale\n' +
          '    projectionSource[6] = clipU1 * clipScale\n' +
          '    projectionSource[10] = clipU2 * clipScale + 1\n' +
          '    projectionSource[14] = clipU3 * clipScale',
          { file: 'examples/saltline/src/port/reflection.ts', lines: '226-276', title: '镜像相机与斜裁剪（节选）' }
        ) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是渲染目标尺寸和镜像相机矩阵；先用 <code>renderer.createPostTarget()</code> 创建一张 <code>rgba16f</code>、线性过滤、开启 mipmap 的离屏目标（尺寸变化时 <code>resize</code>），过滤掉带 <code>reflectionHidden</code> 的绘制后调用 <code>renderer.renderMaterialDrawsTo()</code> 从镜像相机画进目标，再用 <code>renderer.generateMipmap()</code> 生成模糊层级，最后把纹理、矩阵、缩放系数和 LOD 偏置写进 <code>groundReflection</code>。目标生命周期由 <code>installGroundReflection()</code> 返回的 disposer 释放。</p>' +
        '</div>' +

        T.code(
          '    const [resW, resH] = renderer.getDrawingBufferSize()\n' +
          '    const width = Math.max(64, Math.round((resW * planar) / 16) * 16)\n' +
          '    const height = Math.max(32, Math.round((resH * planar) / 8) * 8)\n' +
          '    if (!target) {\n' +
          '      target = renderer.createPostTarget({ width, height, format: \'rgba16f\', filter: \'linear\', mipmaps: true })\n' +
          '    } else if (target.width !== width || target.height !== height) {\n' +
          '      target.resize(width, height)\n' +
          '    }\n\n' +
          '    filteredDraws.length = 0\n' +
          '    for (let i = 0; i < draws.length; i++) {\n' +
          '      const draw = draws[i]\n' +
          '      // Skip geometry the reflection pass should not see (e.g. the apron itself).\n' +
          '      if (!draw.reflectionHidden) filteredDraws.push(draw)\n' +
          '    }\n' +
          '    const prevTonemap = surfaceEnv.tonemap\n' +
          '    surfaceEnv.tonemap = 0\n' +
          '    try {\n' +
          '      renderer.renderMaterialDrawsTo(filteredDraws, mirrorView, mirrorProj, target, width, height)\n' +
          '    } finally {\n' +
          '      surfaceEnv.tonemap = prevTonemap\n' +
          '    }\n' +
          '    renderer.generateMipmap(target)\n\n' +
          '    groundReflection.texture = target.texture\n' +
          '    groundReflection.matrix.source.set(reflMatrix.source)\n' +
          '    groundReflection.scale[0] = projection.source[0] * 0.5\n' +
          '    groundReflection.scale[1] = projection.source[5] * 0.5\n' +
          '    groundReflection.lod = Math.log2(Math.max(height, 1) / 270)\n' +
          '    groundReflection.active = true',
          { file: 'examples/saltline/src/port/reflection.ts', lines: '278-315', title: '反射目标创建与镜像渲染（节选）' }
        ) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>平面反射：镜像相机与投影矩阵</h3><span class="demo-hint">Canvas2D 侧视图</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-mirror-canvas"></canvas>' +
        '<div class="stage-caption"><span>拖动相机高度/距离，观察镜像相机与反射 UV</span><span>R = Bias · P · V′</span></div></div>' +
        '<div class="controls" id="ch20-mirror-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-mirror-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>演示用侧视图画出真实相机 C、镜像相机 C′、镜面点 P 和物体。虚线是镜像相机到物体的直线，它和真实相机经 P 反射的折线等价。读数里的 <code>uv</code> 是用 <code>R = Bias · P · V′</code> 把物体上的点投影到反射纹理得到的坐标；<code>clip</code> 是斜裁剪平面到镜面的偏移。拖动相机高度，观察镜像相机如何对称下沉、UV 如何变化。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">分步动画</span><h3>平面反射五步走：镜像相机 → FBO → 反射矩阵 → 斜裁剪 → 采样</h3><span class="demo-hint">Canvas2D 分步演示</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-refl-steps-canvas"></canvas>' +
        '<div class="stage-caption"><span>自动播放或拖动步骤；右上角是反射 FBO 里看到的内容</span><span>每两帧更新一次</span></div></div>' +
        '<div class="controls" id="ch20-refl-steps-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-refl-steps-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个演示把平面反射拆成 5 步自动播放：① 把相机沿镜面对称得到镜像相机 C′；② 用 C′ 把场景画进离屏 FBO（右上角小窗就是 FBO 里的画面，上下颠倒）；③ 用 <code>R = Bias · P · V′</code> 把镜面点投影成纹理坐标 uv；④ 用斜裁剪近平面把镜面以下的几何裁掉；⑤ 主 Pass 在地面像素处用 uv 采样 FBO，得到倒影。拖动「步骤」可以停在任意一步，打开「自动播放」让它循环。</p>' +
        '</div>' +

        // =====================================================================
        // Section 4 — Backdrop
        // =====================================================================
        '<div class="prose">' +
        '<h3>远景：天际线、船、吊机与灯</h3>' +
        '<p><strong>通用做法：</strong>远景（backdrop，游戏里不可交互、只用来建立尺度和氛围的背景）通常不是 gameplay 的一部分。工业引擎里常见两种做法：<strong>实例化</strong>（instancing，同一网格画很多次，每实例一个变换）和<strong>合并</strong>（merge，把很多小图元按材质合并成一个网格，一次 draw call 画完）。静态远景适合合并：顶点数不多、材质种类有限、不需要逐物体剔除。动态部件（吊具、雷达、船体、灯、海鸥）则单独保留，用变换或顶点着色器驱动。</p>' +
        '<p>程序化远景的常见套路是：用盒子、圆柱、梁、管这些基础图元拼出结构；用<strong>顶点色</strong>（vertex color，直接存在每个顶点上的颜色，用来做锈迹、污渍和明暗变化）省掉贴图；用<strong>顶点属性打包动画参数</strong>（把周期、相位、占空比塞进顶点数据，让一个材质驱动所有闪烁的灯）；用<strong>公告板</strong>（billboard，永远面向相机的平面）画文字。</p>' +
        '</div>' +

        '<div class="diagram">' + BACKDROP_SVG +
        '<div class="diagram-caption">Backdrop：图元 → Batch 按材质分桶 → mergeGeoList + triangulateGeo → BuiltBatch；灯走 LampBatch + 顶点着色器</div></div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>port/backdrop-geometry.ts</code> 是一个小型程序化几何库：</p>' +
        '<ul>' +
        '<li><code>beveledBoxGeometry()</code>：3×3×3 分段的倒角盒子，边缘法线朝外，避免硬边；<code>cylinderGeometry()</code>：带世界空间 UV 的圆柱；<code>boxGeo()</code>、<code>cylGeo()</code>、<code>strutGeo()</code>、<code>beamGeo()</code> 是常用封装。</li>' +
        '<li><code>beamGeo(a, b, width, depth, bevel)</code>：在两点之间放一根矩形梁。它先算方向 <code>dir</code>，用 <code>cross(dir, up)</code> 得到 x 轴，再 <code>cross(xAxis, dir)</code> 得到 z 轴，组成基矩阵，把盒子变换过去。</li>' +
        '<li><code>catenary(a, b, sag, n)</code>：悬链线近似，<code>p.y -= sag * 4 * t * (1 - t)</code>，用来做缆绳；<code>railing()</code> 沿折线生成栏杆立柱和横杆。</li>' +
        '<li><code>Batch</code>：<code>Map&lt;materialKey, { mat, geos }&gt;</code> 按材质分桶；<code>add()</code> 支持 <code>remap</code>（把材质映射到另一个材质并缩放 tint）、<code>minSize</code>（过滤太小的图元）、<code>zOffset</code>（配合 remap 整体平移）；如果材质需要顶点色而几何没有，就用 <code>tintedNoise()</code> 按位置生成锈迹/污渍色。最后 <code>build()</code> 对每个桶做 <code>triangulateGeo(mergeGeoList(geos))</code>，输出 <code>BuiltBatch[]</code>。</li>' +
        '<li><code>LampBatch</code>：把每个灯的 <code>(period, phase, duty)</code> 打包进 <code>a_normal</code>，颜色放进 <code>a_color</code>，合并成一个 <code>LampGeometry</code>。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是「材质 + 几何 + 可选 tint」；<code>add()</code> 先做 remap（把材质映射成远景材质并缩放颜色）、<code>minSize</code> 过滤和 <code>zOffset</code> 平移，再按材质 key 把几何塞进 <code>entries</code> 桶里；如果材质需要顶点色而几何没有，就用 <code>tintedNoise(x, y, z, tint)</code> 按位置生成锈迹色。输出在 <code>build()</code>：每个桶调用 <code>mergeGeoList</code> 合并、<code>triangulateGeo</code> 三角化，得到 <code>BuiltBatch[]</code>——一个材质一个网格、一次 draw call。</p>' +
        '</div>' +

        T.code(
          'export class Batch {\n' +
          '  private entries = new Map<string, { mat: MatRef; geos: Geo[] }>()\n' +
          '  tris = 0\n' +
          '  remap: ((mat: MatRef, tint?: RGB) => [MatRef, RGB?] | null) | null = null\n' +
          '  zOffset = 0\n' +
          '  minSize = 0\n\n' +
          '  add(material: MatRef | null | undefined, geo: Geo | Geo[] | null | undefined, tint?: RGB): void {\n' +
          '    if (!material || !geo) return\n' +
          '    if (Array.isArray(geo)) { for (const g of geo) this.add(material, g, tint); return }\n' +
          '    let m = material\n' +
          '    let t = tint\n' +
          '    if (this.remap) {\n' +
          '      const mapped = this.remap(m, t)\n' +
          '      if (!mapped) return\n' +
          '      // ... minSize filter using boundingBox(geo)\n' +
          '      m = mapped[0]\n' +
          '      t = mapped[1]\n' +
          '      if (this.zOffset) translateGeo(geo, 0, 0, this.zOffset)\n' +
          '    }\n' +
          '    if (m.vertexColors && !geo.vertexColors) {\n' +
          '      // ... fill per-vertex colors with tintedNoise(x, y, z, tint)\n' +
          '    }\n' +
          '    let entry = this.entries.get(m.key)\n' +
          '    if (!entry) { entry = { mat: m, geos: [] }; this.entries.set(m.key, entry) }\n' +
          '    entry.geos.push(geo)\n' +
          '    this.tris += (geo.indices ? geo.indices.length : geo.vertices.length / 3) / 3\n' +
          '  }\n\n' +
          '  build(opts: { cast?: boolean; recv?: boolean } = {}): BuiltBatch[] {\n' +
          '    const out: BuiltBatch[] = []\n' +
          '    for (const entry of this.entries.values()) {\n' +
          '      const merged = triangulateGeo(mergeGeoList(entry.geos))\n' +
          '      out.push({ mat: entry.mat, geometry: merged, cast: opts.cast ?? true, recv: opts.recv ?? true })\n' +
          '    }\n' +
          '    this.entries.clear()\n' +
          '    return out\n' +
          '  }\n' +
          '}',
          { file: 'examples/saltline/src/port/backdrop-geometry.ts', lines: '1377-1450', title: 'Batch（节选）' }
        ) +

        '<div class="prose">' +
        '<p><strong>船体放样：</strong><code>ships.ts</code> 的 <code>buildShip()</code> 不是用盒子拼船，而是用<strong>参数曲面放样</strong>（lofting：用一个函数把「沿船体长度、高度、左右侧」映射成三维表面点）。函数 <code>hullPoint(length, y, side)</code> 把沿船体长度 <code>length</code>、高度 <code>y</code>、左右侧 <code>side = ±1</code> 映射到船体表面点：<code>HULL_CENTER_X/HALF_BEAM/HULL_START_Z</code> 等常量定基准，<code>HULL_TOP_START_Y</code> 与 <code>WATERLINE_Y/DECK_Y</code> 决定干舷与高度比例，<code>sectionLength = 17 − 8.5·heightFraction<sup>1.3</sup></code> 和 <code>beamScale = sin(alongSection·π/2)<sup>0.72</sup></code> 控制横截面从龙骨到甲板的圆弧过渡，<code>bowTaper</code> 再把船首收窄。法线 <code>hullNormal(length, y, side)</code> 用相邻 ±0.05 m 采样点的差分叉积得到，再按 <code>normal.x * side + normal.z * 0.25 &lt; 0</code> 翻转。最后把纵向切片和横向分段组成四边形网格，写入 <code>Batch</code>；<code>buildBoat()</code> 负责小型工作艇。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是 <code>(length, y, side)</code>；<code>hullPoint</code> 先算船体宽度随高度收窄的比例 <code>beamScale</code>，再返回表面点 <code>(HULL_CENTER_X + side·halfBeam, y, z)</code>；<code>hullNormal</code> 沿长度和高度各取 ±0.05 m 差分做叉积得到法线，并用 <code>normal.x * side + normal.z * 0.25 &lt; 0</code> 保证法线朝船外。输出是船体表面点和法线，供网格生成使用。</p>' +
        '</div>' +

        T.code(
          'function hullPoint(length: number, y: number, side: number): Vec3 {\n' +
          '  const zTaper = (HULL_TOP_START_Y - y) * 0.22\n' +
          '  const sternTaper = Math.max(0, 1 - length / 22)\n' +
          '  const z = HULL_START_Z - length - zTaper * sternTaper\n' +
          '  const heightFraction = Math.min(1, Math.max(0, (y - WATERLINE_Y) / (DECK_Y - WATERLINE_Y)))\n' +
          '  const sectionLength = 17 - 8.5 * Math.pow(heightFraction, 1.3)\n' +
          '  const alongSection = length / sectionLength\n' +
          '  const beamScale = alongSection >= 1 ? 1 : Math.pow(Math.sin((alongSection * Math.PI) / 2), 0.72)\n' +
          '  let halfBeam = 0.2 + (HALF_BEAM - 0.2) * beamScale\n' +
          '  const bowTaper = (length - (HULL_LENGTH - 10)) / 10\n' +
          '  if (bowTaper > 0) halfBeam *= 1 - 0.24 * bowTaper * bowTaper * (1 - 0.6 * heightFraction)\n' +
          '  return new Vec3(HULL_CENTER_X + side * halfBeam, y, z)\n' +
          '}\n\n' +
          'function hullNormal(length: number, y: number, side: number): Vec3 {\n' +
          '  const dLength = hullPoint(length + 0.05, y, side).sub(hullPoint(Math.max(0, length - 0.05), y, side))\n' +
          '  const dHeight = hullPoint(length, y + 0.05, side).sub(hullPoint(length, y - 0.05, side))\n' +
          '  const normal = dLength.cross(dHeight).normalize()\n' +
          '  if (normal.x * side + normal.z * 0.25 < 0) normal.negate()\n' +
          '  return normal\n' +
          '}',
          { file: 'examples/saltline/src/port/ships.ts', lines: '90-124', title: '船体参数曲面与法线' }
        ) +

        '<div class="prose">' +
        '<p><strong>吊机复用：</strong><code>cranes.ts</code> 的 <code>buildCrane(lamps, opts)</code> 既能建前景的「SALTLINE 04」岸桥，也能在 <code>opts.into</code> 传入目标 <code>Batch</code> 时把一份简化副本合并进远景天际线（<code>skyline.ts</code> 里传 <code>{ into, mat, zOffset: 66 }</code>）。做法是给 <code>Batch</code> 设置 <code>remap</code>（材质重映射：把原来的材质换成统一的远景材质 <code>opts.mat</code>，tint 乘上预设的远景颜色）；<code>minSize = 2.6</code> 过滤掉太小的零件；<code>zOffset</code> 把整台吊机平移到远处。这样同一份建模代码复用了两次，远景只多一个材质桶；<code>buildDistantCrane()</code> 则构造更远的剪影吊机。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是吊机原本的材质 key 和远景材质 <code>opts.mat</code>；<code>remapTable</code> 把每种材质映射成一个远景颜色，<code>batch.remap</code> 返回「统一材质 + 缩放后的颜色」，返回 <code>null</code> 的零件直接丢弃；<code>batch.zOffset</code> 和 <code>batch.minSize</code> 分别负责平移和过滤。输出是设置好 remap 的 <code>Batch</code>，之后照常 <code>add()</code> 和 <code>build()</code>。</p>' +
        '</div>' +

        T.code(
          '  if (isMergedCopy) {\n' +
          '    const remapTable = new Map<string, RGB>([\n' +
          '      [paintGrey.key, [0.2, 0.25, 0.31]],\n' +
          '      [paintYellow.key, [0.72, 0.52, 0.12]],\n' +
          '      [paintWhite.key, [0.78, 0.78, 0.76]],\n' +
          '      [paintRed.key, [0.5, 0.14, 0.1]],\n' +
          '      [steelGalv.key, [0.5, 0.52, 0.54]],\n' +
          '      [steelDark.key, [0.1, 0.1, 0.11]],\n' +
          '      [hazardStripes.key, [0.7, 0.5, 0.1]],\n' +
          '    ])\n' +
          '    const targetTint = opts.mat!\n' +
          '    batch.remap = (remapKey, remapAlpha) => {\n' +
          '      const remappedTint = remapTable.get(remapKey.key)\n' +
          '      return remappedTint ? [targetTint, remapAlpha ? [remappedTint[0] * remapAlpha[0], remappedTint[1] * remapAlpha[1], remappedTint[2] * remapAlpha[2]] : remappedTint] : null\n' +
          '    }\n' +
          '    batch.zOffset = zOffset\n' +
          '    batch.minSize = 2.6\n' +
          '  }',
          { file: 'examples/saltline/src/port/cranes.ts', lines: '113-130', title: '远景吊机 remap' }
        ) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>远景装配：吊机 / 船体从图元拼起来</h3><span class="demo-hint">Canvas2D 等距投影</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-assembly-canvas"></canvas>' +
        '<div class="stage-caption"><span>零件按顺序落位；左上角色块是材质桶</span><span>观察合并前后的 draw call</span></div></div>' +
        '<div class="controls" id="ch20-assembly-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-assembly-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个动画把「程序化远景」拆开看：吊机和船体都不是模型文件，而是一串盒子/圆柱图元按顺序拼出来的。每个零件带一个材质名（钢架、黄色涂装、混凝土、玻璃……），<code>Batch.add()</code> 把它们按材质分桶；打开「按材质合并」后，同材质的零件合成一个网格，draw call 从「零件数」降到「材质数」。拖动「装配进度」可以停在任意一步，看零件是怎么一层层搭上去的。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>灯与海鸥：</strong><code>port/lamps.tsx</code> 的 <code>LampMaterial</code> 用 <code>a_normal</code> 的三个分量存 <code>(period, phase, duty)</code>。顶点着色器算 <code>bph = fract(uTime / max(period, 0.001) + phase)</code>，用 <code>smoothstep(0, 0.06, bph) * (1 - smoothstep(duty, duty + 0.12, bph))</code> 做一个短脉冲，<code>period &lt;= 0</code> 的灯常亮。片元着色器只输出 <code>vColor * vBlink</code>，曝光和色调映射交给后处理链。海鸥 <code>GullMaterial</code> 用同一套思路：把轨道半径、角速度、相位、振翅参数打包进 <code>a_normal</code>、<code>a_uv</code>、<code>a_color</code>，顶点着色器里算圆周飞行和翅膀拍动。</p>' +
        '<p><code>port/Backdrop.tsx</code> 把静态批次交给 <code>&lt;Surface&gt;</code>（<code>BatchList</code>），动态部件用响应式 ref 驱动：<code>spreaderX/Z</code> 控制吊具摆动，<code>radarY</code> 控制雷达旋转，<code>boatY/HullX/HullZ</code> 控制船体起伏。这些 ref 在 <code>backdrop.ts</code> 的 <code>update(dt)</code> 里更新，渲染层只读 <code>.value</code>。</p>' +
        '</div>' +

        T.code(
          'const LAMP_VERTEX = `#version 300 es\n' +
          'in vec3 a_position;\n' +
          'in vec3 a_color;\n' +
          'in vec3 a_normal;\n' +
          'uniform mat4 u_viewProj;\n' +
          'uniform mat4 u_model;\n' +
          'uniform float uTime;\n' +
          'out vec3 vColor;\n' +
          'out float vBlink;\n' +
          'void main() {\n' +
          '  vec4 world = u_model * vec4(a_position, 1.0);\n' +
          '  gl_Position = u_viewProj * world;\n' +
          '  float bph = fract(uTime / max(a_normal.x, 0.001) + a_normal.y);\n' +
          '  vBlink = a_normal.x <= 0.0 ? 1.0 : mix(0.02, 1.0, smoothstep(0.0, 0.06, bph) * (1.0 - smoothstep(a_normal.z, a_normal.z + 0.12, bph)));\n' +
          '  vColor = a_color;\n' +
          '}`',
          { file: 'examples/saltline/src/port/lamps.tsx', lines: '14-29', title: 'LAMP_VERTEX' }
        ) +

        T.shaderTabs({
          title: '航标灯着色器：顶点属性打包闪烁参数',
          file: 'examples/saltline/src/port/lamps.tsx',
          webgpu: LAMP_WGSL,
          webgl2: LAMP_GLSL300,
          webgl1: LAMP_GLSL100,
          note: '<strong>WebGL2 标签：</strong>是 <code>lamps.tsx</code> 的真实节选（<code>LAMP_VERTEX</code> 行 14-29 + <code>LAMP_FRAGMENT</code> 行 31-39）。<br>' +
            '<strong>WebGL1 回退：</strong>只用到 <code>attribute/varying</code>、<code>fract</code>、<code>smoothstep</code> 和 <code>gl_FragColor</code>，GLSL ES 1.00 可直接运行（见 WebGL1 标签）。<br>' +
            '<strong>WebGPU 差异：</strong>WGSL 用 <code>@location</code> 声明顶点输入/输出，<code>select(f, t, cond)</code> 对应三元运算符；uniform 放进 16 字节对齐的结构体 + bind group；片元输出用 <code>@location(0)</code> 返回 <code>vec4&lt;f32&gt;</code>。',
        }) +

        // =====================================================================
        // Section 5 — Props
        // =====================================================================
        '<div class="prose">' +
        '<h3>程序化道具：几何内核、builder、注册表与放置</h3>' +
        '<p><strong>通用做法：</strong>程序化道具系统通常分四层：</p>' +
        '<ol>' +
        '<li><strong>几何内核</strong>：一组纯数据的几何类型（顶点、法线、UV、索引、顶点色）和基础图元生成器（盒子、圆柱、球、管、车削体）。</li>' +
        '<li><strong>Builder</strong>：每个道具一个函数，用内核图元拼出形状，把几何按材质累加到桶里；支持局部变换栈（push/pop）和默认顶点色。</li>' +
        '<li><strong>注册表</strong>：名字 → builder 的映射，外加尺寸/默认材质表；未知名字回退到占位盒子。</li>' +
        '<li><strong>放置</strong>：把道具的局部几何变换到世界空间，合并进关卡材质桶；同时把局部碰撞盒和贴花变换到世界空间。</li>' +
        '</ol>' +
        '<p>合并（merging）和实例化（instancing）是两种不同的优化：合并把很多小网格烘成一个，适合静态、材质种类少的场景；实例化保留一份网格、每实例传变换，适合大量重复且需要单独移动的物体。Saltline 的道具和关卡都走合并路线。</p>' +
        '</div>' +

        '<div class="diagram">' + PROP_SVG +
        '<div class="diagram-caption">程序化道具：builder 用 BasicBuilder 累加图元 → 按材质合并 → PropResult；LevelBuilder.place 再变换到世界并生成碰撞盒/贴花</div></div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>port/props/geometry.ts</code> 是一个本地<strong>几何内核</strong>（一组纯数据的几何类型 + 基础图元生成器），重新实现了 three.js 的一个子集（<code>BufferAttribute</code>、<code>BufferGeometry</code>、<code>Vector3</code>、<code>Matrix4</code>、<code>Quaternion</code>、<code>BoxGeometry</code>、<code>CylinderGeometry</code>、<code>SphereGeometry</code>、<code>LatheGeometry</code>、<code>TorusGeometry</code>、<code>TubeGeometry</code> 等），这样从原版移植的 builder 可以保留原来的顶点布局和 UV 约定，而不依赖 three.js。</p>' +
        '<ul>' +
        '<li><code>p3(width, height, depth, bevel, anchor)</code>：24 顶点的<strong>倒角盒子</strong>（bevel，把尖锐的棱切掉一小条，让边缘反光更自然），每个角有 3 个面法线，索引按面朝向自动修正绕序；<code>anchor = \'bottom\'</code> 时把盒子从中心移到地面。</li>' +
        '<li><code>boxGeometry()</code> / <code>cylinderGeometry()</code>：在标准图元上重写 UV，让纹理按世界尺寸平铺（盒子按面投影，圆柱按周长/高度）。</li>' +
        '<li><code>mergeGeometries(geos, useGroups)</code>：把多个 <code>BufferGeometry</code> 的 position/normal/uv/color 拼成一个大数组，索引加上顶点偏移；<code>mergeGeometryParts()</code> 先补齐缺失的 uv/normal/color，再统一索引/非索引状态。</li>' +
        '<li><code>toMeshGeometry()</code>：把内核几何转成渲染器要的扁平 <code>MeshGeometry</code>（<code>vertices</code>、<code>normals</code>、<code>uv</code>、<code>vertexColors</code>、<code>indices</code>）。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是宽、高、深、倒角大小和锚点；<code>p3</code> 对 8 个角各生成 3 个顶点（分别属于 x/y/z 三个面），每个顶点沿对应轴缩进 <code>bevel</code>，所以棱角被切掉一小条；法线直接取 ±x/±y/±z，UV 按面投影。输出是一个 24 顶点、带法线和 UV 的 <code>BufferGeometry</code>，后面会被 <code>mergeGeometryParts</code> 合并进道具网格。</p>' +
        '</div>' +

        T.code(
          '/** The original\'s `p3`: a 24-vertex chamfered box with corner normals. */\n' +
          'export function p3(\n' +
          '  width: number, height: number, depth: number,\n' +
          '  bevel = 0.01, anchor: \'center\' | \'bottom\' = \'center\'\n' +
          '): BufferGeometry {\n' +
          '  bevel = Math.max(5e-4, Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4))\n' +
          '  const hw = width / 2, hh = height / 2, hd = depth / 2\n' +
          '  const positions = new Float32Array(72)\n' +
          '  const normals = new Float32Array(72)\n' +
          '  const uvs = new Float32Array(48)\n' +
          '  const indexOf = (x: number, y: number, z: number, face: number): number =>\n' +
          '    ((x > 0 ? 1 : 0) + (y > 0 ? 2 : 0) + (z > 0 ? 4 : 0)) * 3 + face\n' +
          '  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {\n' +
          '    const corners = [\n' +
          '      [x * hw, y * (hh - bevel), z * (hd - bevel)],\n' +
          '      [x * (hw - bevel), y * hh, z * (hd - bevel)],\n' +
          '      [x * (hw - bevel), y * (hh - bevel), z * hd],\n' +
          '    ]\n' +
          '    const axes = [[x, 0, 0], [0, y, 0], [0, 0, z]]\n' +
          '    for (let face = 0; face < 3; face++) {\n' +
          '      const base = indexOf(x, y, z, face)\n' +
          '      positions.set(corners[face], base * 3)\n' +
          '      normals.set(axes[face], base * 3)\n' +
          '      // ... project UVs from the two non-normal axes\n' +
          '    }\n' +
          '  }\n' +
          '  // ... build indices with winding fixed per face, apply anchor\n' +
          '  return geo\n' +
          '}',
          { file: 'examples/saltline/src/port/props/geometry.ts', lines: '1722-1819', title: 'p3 倒角盒子（节选）' }
        ) +

        '<div class="prose">' +
        '<p><strong>Builder 累加器 <code>BasicBuilder</code>：</strong><code>props-geometry.ts</code> 的 <code>BasicBuilder</code>（原版 <code>jn</code>）是每个基础 builder 新建的工具对象。它维护 <code>buckets: Map&lt;material, { mat, geos, cast }&gt;</code>、一个矩阵栈 <code>stack</code> 和当前矩阵 <code>matrix</code>、默认颜色表 <code>defaultColors</code>、贴花（decal，贴在表面的小图案/标签）列表 <code>decals</code>。方法有 <code>material</code>、<code>box</code>、<code>cyl</code>、<code>tube</code>、<code>bar</code>、<code>beam</code>、<code>push/pop</code>、<code>decal</code>、<code>recordDecal</code> 等；<code>add()</code> 会先应用当前矩阵，再按材质分桶，最后 <code>parts()</code>（或记录贴花的 <code>group()</code>）对每个桶调用 <code>mergeGeometryParts()</code> 并转成 <code>PropPart[]</code>。</p>' +
        '<p><code>detail-geometry.ts</code> 的 <code>DetailBuilder</code>（原版 <code>Kn</code>）是更复杂的 builder 基类（带种子随机数、push/pop、贴花），供 detailed/cargo/character builders 使用；它用 <code>finish()</code> 合并桶、施加污渍着色并接受 <code>size</code>/<code>colliders</code>。所有 builder 通过 <code>register.ts</code> 注册到 <code>PROP_BUILDERS</code>，注册顺序就是覆盖顺序：先注册基础道具，再注册 detailed、character、cargo，后面的同名 builder 会覆盖前面的。</p>' +
        '<p><code>context.ts</code> 的 <code>propContext</code> 提供 <code>mats.get(name, opts)</code>（带颜色/双面覆盖的材质缓存）、<code>mats.emissive(color, intensity)</code>、<code>mats.decal(name)</code> 和 <code>mats.label(text, opts)</code>（画布贴花/标签缓存）。<code>props.ts</code> 的 <code>buildProp(name, opts)</code> 查注册表；找不到或 builder 抛错时，用 <code>PROP_SIZES[name]</code> 生成一个占位盒子，保证关卡不会因为一个道具失败而崩掉。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是材质、几何和可选颜色；<code>BasicBuilder</code> 维护一个矩阵栈 <code>stack</code> 和当前矩阵 <code>matrix</code>，<code>push/pop</code> 用来做局部变换（比如把轮子放到车身旁边再放回原点）。<code>add()</code> 先 <code>applyMatrix4</code> 把几何变换到当前坐标系，再按材质 key 放进 <code>buckets</code> 桶；<code>parts()</code>/<code>group()</code> 对每个桶调用 <code>mergeGeometryParts()</code>，输出 <code>PropPart[]</code>（一个材质一个合并网格）。</p>' +
        '</div>' +

        T.code(
          'export class BasicBuilder {\n' +
          '  context: { mats: MatsContext }\n' +
          '  buckets = new Map<unknown, MaterialBucket>()\n' +
          '  stack: Matrix4[] = []\n' +
          '  matrix: Matrix4 | null = null\n' +
          '  defaultColors = new Map<unknown, unknown>()\n' +
          '  decals: PropDecal[] = []\n\n' +
          '  constructor(context: { mats: MatsContext }) { this.context = context }\n' +
          '  material(name: string, opts?: MaterialOverride): PropMaterial { return this.context.mats.get(name, opts) }\n\n' +
          '  push(matrix: Matrix4): this {\n' +
          '    this.stack.push(this.matrix as Matrix4)\n' +
          '    this.matrix = this.matrix ? this.matrix.clone().multiply(matrix) : matrix.clone()\n' +
          '    return this\n' +
          '  }\n' +
          '  pop(): this { this.matrix = this.stack.pop() as Matrix4; return this }\n\n' +
          '  add(material: PropMaterial, geo: BufferGeometry, col?: number[] | ((x: number, y: number, z: number) => number[]) | null, noCast = false): BufferGeometry {\n' +
          '    if (this.matrix) geo.applyMatrix4(this.matrix)\n' +
          '    const key: unknown = typeof material === \'string\' ? material : material\n' +
          '    if (key === \'__decal__\') return geo\n' +
          '    const color = col || this.defaultColors.get(material)\n' +
          '    if (color) colorGeometry(geo, color)\n' +
          '    let bucket = this.buckets.get(key)\n' +
          '    if (!bucket) { bucket = { mat: material, geos: [], cast: !noCast }; this.buckets.set(key, bucket) }\n' +
          '    bucket.geos.push(geo)\n' +
          '    return geo\n' +
          '  }\n' +
          '  // ... parts()/group(): mergeGeometryParts() per bucket -> PropPart[]\n' +
          '}',
          { file: 'examples/saltline/src/port/props/props-geometry.ts', lines: '424-476, 625-633', title: 'BasicBuilder 累加器（节选）' }
        ) +

        T.code(
          '/** Prop footprints: [width, height, depth, default material, surface type]. */\n' +
          'export const PROP_SIZES: Record<string, [number, number, number, string, string]> = {\n' +
          '  container20: [6.06, 2.59, 2.44, \'paint_red\', \'metal\'],\n' +
          '  container40: [12.19, 2.59, 2.44, \'paint_blue\', \'metal\'],\n' +
          '  container40hc: [12.19, 2.9, 2.44, \'paint_green\', \'metal\'],\n' +
          '  jersey_barrier: [3, 0.81, 0.6, \'concrete\', \'concrete\'],\n' +
          '  light_mast: [0.5, 14, 0.5, \'steel_galv\', \'metal\'],\n' +
          '  // ... 36 entries\n' +
          '}\n\n' +
          'export const PROP_BUILDERS: Record<string, PropBuilderFn> = {}\n\n' +
          'export function registerProp(name: string, builder: PropBuilderFn): void {\n' +
          '  PROP_BUILDERS[name] = builder\n' +
          '}',
          { file: 'examples/saltline/src/port/props/registry.ts', lines: '15-60', title: 'PROP_SIZES / registerProp' }
        ) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong><code>PROP_SIZES</code> 是「道具名 → 宽高深 + 默认材质 + 表面类型」的尺寸表，<code>registerProp</code> 把 builder 注册进 <code>PROP_BUILDERS</code>。下面 <code>buildProp</code> 的输入是道具名 <code>name</code> 和选项 <code>opts</code>：先在 <code>PROP_BUILDERS</code> 里查 builder，找到就调用它并返回 <code>PropResult</code>（parts + decals + colliders）；找不到或抛错时，用 <code>PROP_SIZES</code> 里的尺寸生成一个普通盒子作为回退，并给出同样的 <code>parts</code> 和 <code>colliders</code> 结构。输出永远是一个可用的 <code>PropResult</code>，关卡构建不会中断。</p>' +
        '</div>' +

        T.code(
          'export function buildProp(name: string, opts: PropOptions = {}): PropResult {\n' +
          '  const builder = PROP_BUILDERS[name]\n' +
          '  if (builder) {\n' +
          '    try {\n' +
          '      const result = builder(opts)\n' +
          '      if (result) return result\n' +
          '    } catch (err) {\n' +
          '      console.error(`[props] builder "${name}" threw`, err)\n' +
          '    }\n' +
          '  }\n' +
          '  const size = PROP_SIZES[name] || [1, 1, 1, \'concrete\', \'concrete\']\n' +
          '  if (!PROP_SIZES[name]) console.warn(`[props] unknown prop "${name}"`)\n' +
          '  const geo = boxGeometry(size[0], size[1], size[2], \'bottom\')\n' +
          '  return {\n' +
          '    parts: [{ material: size[3], geometry: toMeshGeometry(geo) as SurfaceGeometry }],\n' +
          '    decals: [],\n' +
          '    size: [size[0], size[1], size[2]],\n' +
          '    colliders: [\n' +
          '      {\n' +
          '        min: [-size[0] / 2, 0, -size[2] / 2],\n' +
          '        max: [size[0] / 2, size[1], size[2] / 2],\n' +
          '        surface: size[4],\n' +
          '      },\n' +
          '    ],\n' +
          '  }\n' +
          '}',
          { file: 'examples/saltline/src/port/props/props.ts', lines: '24-49', title: 'buildProp 回退' }
        ) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>程序化道具：图元 → 按材质合并</h3><span class="demo-hint">Canvas2D 等距投影</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-prop-canvas"></canvas>' +
        '<div class="stage-caption"><span>切换道具、种子、磨损和倒角</span><span>观察图元数与 draw call</span></div></div>' +
        '<div class="controls" id="ch20-prop-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-prop-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>演示用简化版的 builder 生成集装箱、水泥护栏、灯杆、系缆柱和叉车：每个道具由若干盒子/圆柱图元组成，按材质分桶。关闭「合并为单网格」时，每个图元单独一次 draw call；打开后，同材质的图元合并成一个网格，draw call 数降到材质数。拖动种子改变集装箱加强筋数量和磨损分布，拖动倒角改变盒子边缘的倒角大小。</p>' +
        '</div>' +

        // =====================================================================
        // Section 6 — Level & physics
        // =====================================================================
        '<div class="prose">' +
        '<h3>关卡构建与物理</h3>' +
        '<p><strong>通用做法：</strong>关卡构建通常把「布局」和「渲染」分开：布局代码描述哪里放什么（容器、建筑、围栏、道具），构建器负责把几何变换到世界空间并按材质合并；同时收集碰撞体（AABB、凸包或网格）、导航数据、出生点、目标点等玩法数据。静态几何合并成少量大网格，碰撞体保持简单形状（AABB 最快），导航用网格或导航网格（navmesh，把可行走区域切成格子或三角形，寻路时在上面走）。</p>' +
        '<p>旋转的物体如果只用 AABB，包围盒会变大、留下看不见的碰撞。常见折中是：把旋转后的 AABB 切成若干小块，或者用 OBB（Oriented Bounding Box，有朝向的包围盒）/凸包（convex hull，包住物体的最小凸多面体）。Saltline 选择把旋转的 AABB 沿长轴切成最多 10 块，再取每块的世界空间 AABB，并整体收缩 7%。</p>' +
        '</div>' +

        '<div class="diagram">' + LEVEL_SVG +
        '<div class="diagram-caption">关卡：布局函数 → LevelBuilder 累加 → parts() 合并给渲染；collisionBoxes 给物理与导航</div></div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>port/builder.ts</code> 的 <code>LevelBuilder</code> 是关卡构建的核心：</p>' +
        '<ul>' +
        '<li><strong>几何累加：</strong><code>add(geo, material, { p, r })</code> 用 <code>placeGeometry()</code> 做 XYZ 欧拉旋转 + 平移，再按材质名分桶；<code>box</code>、<code>slab</code>、<code>cyl</code>、<code>tube</code>、<code>rod</code>、<code>ibeam</code>、<code>quad</code> 是常用封装。</li>' +
        '<li><strong>贴花与标签：</strong><code>decal()</code> / <code>label()</code> 记录世界空间四边形（位置 + 朝向 + 尺寸），不进入几何桶，最后交给 <code>&lt;Decal&gt;</code> 渲染。</li>' +
        '<li><strong>碰撞：</strong><code>col(x0, y0, z0, x1, y1, z1, surface, opts)</code> 直接加 AABB；<code>place()</code> 放置道具时调用 <code>addPropColliders()</code>，把道具局部碰撞盒变换到世界空间。</li>' +
        '<li><strong>道具放置：</strong><code>place(name, x, z, yaw, opts, y, extra)</code> 调 <code>buildProp()</code>，把每个 <code>PropPart</code> 的几何变换到世界并推入材质桶；贴花用 <code>placePropDecal()</code> 变换；碰撞盒用 <code>addPropColliders()</code>；最后记录到 <code>placed</code> 列表。</li>' +
        '<li><strong>堆叠：</strong><code>stack(x, z, items, yaw, jitter)</code> 逐层放置集装箱，每层加一点随机偏移和偏航抖动，并记录 <code>metalRects</code>（可行走金属区域）。</li>' +
        '<li><strong>合并：</strong><code>parts()</code> 对每个材质桶调用 <code>mergeSurfaceGeometries()</code>，输出 <code>LevelPart[]</code>。</li>' +
        '</ul>' +
        '<p><code>port/placement.ts</code> 的 <code>placeYard</code>、<code>placeGate</code>、<code>placeQuay</code> 负责具体布局；<code>Group</code> 类提供局部坐标系（<code>box</code>/<code>cyl</code>/<code>add</code> 先做局部变换，再做组变换）；<code>rotatedCol()</code> 用旋转后的宽深投影估算 AABB（<code>|sin(2·yaw)| &gt; 0.2</code> 时再乘 0.9）。<code>port/buildings.ts</code> 的 <code>buildShed()</code> 用 <code>SHED</code> 常量（X0/X1/Z0/Z1/EAVE/RIDGE/ZR/FLOOR）和 <code>roofY(z)</code> 生成仓库的墙、屋顶、天窗、卷帘门和夹层。</p>' +
        '<p><code>port/level.ts</code> 的 <code>createLevel(seed)</code> 依次调用 <code>placeYard</code>、<code>placeGate</code>、<code>buildShed</code>、<code>placeQuay</code>，再放三个 relay 节点、电缆和基座，最后返回 <code>LevelData</code>：合并后的 <code>parts</code>、<code>decals</code>、<code>fan</code>、<code>collisionBoxes</code>、<code>playerStart</code>、<code>objectives</code>、<code>extraction</code>、<code>enemySpawns</code>、<code>zones</code>、<code>coverPoints</code>、<code>cinematicPath</code>、统计信息等。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是道具名、世界坐标 <code>(x, z)</code>、偏航角 <code>yaw</code> 和选项；<code>place()</code> 先 <code>buildProp()</code> 拿到局部几何，再用 <code>placeGeometry()</code> 旋转平移到世界并推入材质桶；贴花用 <code>placePropDecal()</code> 变换；碰撞盒用 <code>addPropColliders()</code> 变换；最后把放置记录推入 <code>placed</code> 并返回。输出是一个 <code>PlacedProp</code>，同时几何、贴花、碰撞三份数据都进了 <code>LevelBuilder</code>。</p>' +
        '</div>' +

        T.code(
          '  /** Place a prop by name (the original\'s `place`). */\n' +
          '  place(\n' +
          '    name: string,\n' +
          '    x: number,\n' +
          '    z: number,\n' +
          '    yaw = 0,\n' +
          '    opts: PropOptions = {},\n' +
          '    y = 0,\n' +
          '    extra: PlaceExtra = {}\n' +
          '  ): PlacedProp {\n' +
          '    const prop = buildProp(name, opts)\n' +
          '    for (const part of prop.parts) {\n' +
          '      let geo = part.geometry\n' +
          '      if (extra.scale) geo = scaleGeometry(geo, extra.scale[0], extra.scale[1], extra.scale[2])\n' +
          '      this.push(part.material, placeGeometry(geo, [x, y, z], [0, yaw, 0]))\n' +
          '    }\n' +
          '    for (const decal of prop.decals ?? []) {\n' +
          '      this.placePropDecal(decal, x, y, z, yaw, extra.scale)\n' +
          '    }\n' +
          '    if (!extra.noCol && !NO_COLLIDER_PROPS.has(name)) {\n' +
          '      this.addPropColliders(prop.colliders, x, y, z, yaw)\n' +
          '    }\n' +
          '    const placed: PlacedProp = { name, x, y, z, yaw }\n' +
          '    this.placed.push(placed)\n' +
          '    return placed\n' +
          '  }',
          { file: 'examples/saltline/src/port/builder.ts', lines: '553-576', title: 'LevelBuilder.place' }
        ) +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是道具的局部碰撞盒列表、放置位置 <code>(x, y, z)</code> 和偏航角 <code>yaw</code>；如果旋转角明显（<code>|sin(2·yaw)| &gt; 0.2</code>），先沿长轴把盒子切成最多 10 块，减少旋转后 AABB 多出来的空白；然后对每块的 8 个角做旋转 + 平移，取世界空间的最小/最大 xyz 得到新 AABB；旋转过的盒子再整体收缩 7%，避免贴墙时卡住。输出是推入 <code>collisionBoxes</code> 的世界空间 AABB 列表。</p>' +
        '</div>' +

        T.code(
          '  private addPropColliders(colliders, x, y, z, yaw): void {\n' +
          '    const rotated = Math.abs(Math.sin(2 * yaw)) > 0.2\n' +
          '    const cos = Math.cos(yaw)\n' +
          '    const sin = Math.sin(yaw)\n' +
          '    for (const c of colliders) {\n' +
          '      let pieces = [c]\n' +
          '      if (rotated) {\n' +
          '        const dx = c.max[0] - c.min[0]\n' +
          '        const dz = c.max[2] - c.min[2]\n' +
          '        const axis = dx >= dz ? 0 : 2\n' +
          '        const long = Math.max(dx, dz)\n' +
          '        const short = Math.max(0.25, Math.min(dx, dz))\n' +
          '        const count = Math.min(10, Math.max(1, Math.round(long / short)))\n' +
          '        // ... split c into `count` pieces along `axis`\n' +
          '      }\n' +
          '      for (const p of pieces) {\n' +
          '        // ... transform the 8 corners by (x, y, z) + yaw, take min/max\n' +
          '        if (maxY - minY < 0.2 && maxY < 0.3) continue\n' +
          '        if (rotated) {\n' +
          '          const sx = (maxX - minX) * 0.07\n' +
          '          const sz = (maxZ - minZ) * 0.07\n' +
          '          minX += sx; maxX -= sx; minZ += sz; maxZ -= sz\n' +
          '        }\n' +
          '        this.collisionBoxes.push({\n' +
          '          min: [minX, minY, minZ],\n' +
          '          max: [maxX, maxY, maxZ],\n' +
          '          surface: p.surface || \'metal\',\n' +
          '        })\n' +
          '      }\n' +
          '    }\n' +
          '  }',
          { file: 'examples/saltline/src/port/builder.ts', lines: '443-513', title: '旋转 AABB 切块（节选）' }
        ) +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>旋转碰撞盒：单 AABB vs 切块 AABB</h3><span class="demo-hint">Canvas2D 俯视图</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch20-collision-canvas"></canvas>' +
        '<div class="stage-caption"><span>蓝色是真实旋转轮廓，红色是单 AABB，绿色是切块后的 AABB</span><span>拖动偏航角观察空白区域</span></div></div>' +
        '<div class="controls" id="ch20-collision-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch20-collision-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>这个俯视图演示了「旋转 AABB 切块」为什么有用：蓝色矩形是道具真实的旋转轮廓；如果只取一个世界空间 AABB（红色虚线），斜着放时四个角会多出大片空白，玩家会被看不见的墙挡住；沿长轴切成最多 10 块后（绿色），每块各取一个 AABB，空白明显变小。打开「自动旋转」看偏航角变化时空白面积怎么涨落；打开「导航网格」看 0.5 m 格子被哪些盒子挡住。</p>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>看懂这段代码：</strong>输入是随机种子 <code>seed</code>；<code>createLevel</code> 先建一个 <code>LevelBuilder</code>，依次调用四个布局函数（堆场、大门、仓库、码头）把几何、贴花、碰撞盒都累加进去；再放三个 relay 节点、电缆和基座；最后 <code>b.parts()</code> 把材质桶合并成 <code>LevelPart[]</code>，连同碰撞盒、出生点、目标等一起返回 <code>LevelData</code>。输出是一份完整的关卡数据，渲染和物理各取所需。</p>' +
        '</div>' +

        T.code(
          '/** Build the whole level. */\n' +
          'export function createLevel(seed = 4207): LevelData {\n' +
          '  const b = new LevelBuilder(seed)\n' +
          '  placeYard(b)\n' +
          '  placeGate(b)\n' +
          '  const shed = buildShed(b)\n' +
          '  const quay = placeQuay(b)\n\n' +
          '  const relayA = b.place(\'relay_node\', 1.5, 7.5, 0.35, { seed: 1 }, 0)\n' +
          '  const relayB = b.place(\'relay_node\', shed.relayPos.x, shed.relayPos.z, HALF_PI * 0.9, { seed: 2 }, SHED.FLOOR)\n' +
          '  const relayC = b.place(\'relay_node\', quay.relayPos.x, quay.relayPos.z, -0.2, { seed: 3 }, 0)\n\n' +
          '  // ... cableRun() along the shed floor and quay, relayPedestal()\n' +
          '  const parts = b.parts()\n' +
          '  const fanParts = buildFan()\n' +
          '  const fanAngle = ref(0)\n' +
          '  // ... return { parts, decals, fan, collisionBoxes, playerStart, objectives, ... }\n' +
          '}',
          { file: 'examples/saltline/src/port/level.ts', lines: '212-318', title: 'createLevel（节选）' }
        ) +

        '<div class="prose">' +
        '<p><strong>物理与导航：</strong><code>port/physics.ts</code> 的 <code>createPhysics()</code> 维护一个 <code>PhysicsBox[]</code>（AABB + surface + tag + noNav/bulletOnly/playerOnly 标记）。它提供：</p>' +
        '<ul>' +
        '<li><code>raycast(origin, dir, maxDist)</code>：<strong>射线检测</strong>（raycast，从一点沿方向发射一条线，看先撞到什么）。用 <strong>slab 法</strong>（slab method，用三对平行平面夹出射线与盒子的交点区间）求射线与所有 AABB 的最近交点，同时处理地面（y = groundY）和海面（y = seaY）两个平面；返回距离、交点、法线、表面类型和命中的盒子。</li>' +
        '<li><code>moveCapsule(pos, vel, dt, radius, height, stepUp)</code>：<strong>胶囊体</strong>（capsule，两端半球中间圆柱，用来近似人形碰撞体）移动。先按水平位移长度除以 <code>radius * 0.6</code> 做<strong>子步进</strong>（sub-stepping，把一帧的大位移拆成几小步，防止高速穿墙）；每个子步最多 3 次迭代，把胶囊体从 AABB 的最近点推开并消去朝向墙的速度分量；竖直方向处理天花板、地面和 <code>STEP_HEIGHT = 0.42</code> 的台阶。</li>' +
        '<li><code>nav</code>：0.5 m 网格（<code>NAV_CELL = 0.5</code>，范围 x ∈ [−40, 31]、z ∈ [−32, 30]），跳过可跨过的矮盒（<code>max.y &lt; STEP_HEIGHT + 0.05</code>）和头顶以上的盒子（<code>min.y &gt; 1.5</code>），其余按 <code>NAV_PAD = 0.5</code> 膨胀后标记为阻挡；<code>findPath()</code> 用八方向 <strong>A*</strong>（A-star，带“离终点还有多远”估计的寻路算法；用二叉堆加速，用代际标记避免每帧清空数组），再用 <code>clearCells()</code> 做<strong>视线拉直</strong>（string-pull，如果两个格子之间能直走，就删掉中间的拐点）。</li>' +
        '</ul>' +
        '<p><strong>看懂这段代码：</strong>输入是当前位置 <code>pos</code>、速度 <code>vel</code>、时间步 <code>dt</code> 和胶囊体尺寸；先把水平位移按 <code>radius * 0.6</code> 拆成 <code>steps</code> 个子步，每个子步先移动，再最多迭代 3 次：对每个 AABB 找离胶囊中心最近的点，如果距离小于半径就沿法线推开，并把速度里“撞向墙”的分量减掉。输出是更新后的 <code>pos</code> / <code>vel</code> 和 <code>MoveResult</code>（是否落地、撞墙、撞天花板、脚下表面类型）。</p>' +
        '</div>' +

        T.code(
          '/** Step height the capsule mover climbs without being blocked. */\n' +
          'const STEP_HEIGHT = 0.42\n' +
          'const NAV_CELL = 0.5\n' +
          'const NAV_MIN_X = -40\n' +
          'const NAV_MAX_X = 31\n' +
          'const NAV_MIN_Z = -32\n' +
          'const NAV_MAX_Z = 30\n' +
          'const NAV_W = Math.round((NAV_MAX_X - NAV_MIN_X) / NAV_CELL)\n' +
          'const NAV_H = Math.round((NAV_MAX_Z - NAV_MIN_Z) / NAV_CELL)\n' +
          '/** Clearance kept around a box when it marks the nav grid blocked. */\n' +
          'const NAV_PAD = 0.5',
          { file: 'examples/saltline/src/port/physics.ts', lines: '82-91', title: '物理常量' }
        ) +

        T.code(
          '  function moveCapsule(pos: Vec3, vel: Vec3, dt: number, radius = 0.32, height = 1.8, stepUp = true): MoveResult {\n' +
          '    const result: MoveResult = { onGround: false, hitWall: false, hitCeil: false, surface: \'concrete\' }\n' +
          '    const step = stepUp ? STEP_HEIGHT : 0.08\n' +
          '    const moveX = vel.x * dt\n' +
          '    const moveZ = vel.z * dt\n' +
          '    const steps = Math.max(1, Math.ceil(Math.hypot(moveX, moveZ) / (radius * 0.6)))\n\n' +
          '    for (let s = 0; s < steps; s++) {\n' +
          '      pos.x += moveX / steps\n' +
          '      pos.z += moveZ / steps\n' +
          '      for (let iter = 0; iter < 3; iter++) {\n' +
          '        let hit = false\n' +
          '        for (let i = 0; i < boxes.length; i++) {\n' +
          '          const box = boxes[i]\n' +
          '          if (box.bulletOnly) continue\n' +
          '          if (box.max.y <= pos.y + step) continue\n' +
          '          if (box.min.y >= pos.y + height) continue\n' +
          '          const nearX = Math.max(box.min.x, Math.min(box.max.x, pos.x))\n' +
          '          const nearZ = Math.max(box.min.z, Math.min(box.max.z, pos.z))\n' +
          '          let ox = pos.x - nearX, oz = pos.z - nearZ\n' +
          '          const d2 = ox * ox + oz * oz\n' +
          '          if (d2 >= radius * radius) continue\n' +
          '          if (d2 > 1e-10) {\n' +
          '            const d = Math.sqrt(d2)\n' +
          '            const push = radius - d\n' +
          '            ox /= d; oz /= d\n' +
          '            pos.x += ox * push; pos.z += oz * push\n' +
          '            const into = vel.x * ox + vel.z * oz\n' +
          '            if (into < 0) { vel.x -= ox * into; vel.z -= oz * into }\n' +
          '          } // ... else: center inside box, push out nearest face\n' +
          '          hit = true\n' +
          '          result.hitWall = true\n' +
          '        }\n' +
          '        if (!hit) break\n' +
          '      }\n' +
          '    }\n' +
          '    // ... vertical sweep: ceiling, ground, step-up, onGround/surface\n' +
          '    return result\n' +
          '  }',
          { file: 'examples/saltline/src/port/physics.ts', lines: '283-351', title: 'moveCapsule 子步进与墙解析（节选）' }
        ) +

        '<div class="callout tip"><div class="callout-title">读 Saltline 世界的顺序</div>' +
        '<p>建议按数据流读：<code>port/sea.ts</code>（海面 + 雨 + 溅水）→ <code>port/apron.ts</code> + <code>port/reflection.ts</code> + <code>port/ground-geometry.ts</code>/<code>ground-assets.ts</code>（湿沥青 + 平面反射 + 地面纹理）→ <code>port/backdrop-geometry.ts</code>（Batch / LampBatch）→ <code>port/backdrop.ts</code> / <code>ships.ts</code> / <code>cranes.ts</code> / <code>skyline.ts</code> / <code>lamps.tsx</code>（具体远景）→ <code>port/props/geometry.ts</code> + <code>props-geometry.ts</code> + <code>detail-geometry.ts</code>（道具内核与 builder）→ <code>port/builder.ts</code> + <code>placement.ts</code> + <code>buildings.ts</code> + <code>level.ts</code>（关卡）→ <code>port/physics.ts</code>（碰撞与导航）。先看数据结构和合并方式，再看具体参数，不容易迷路。</p></div>' +

        '<div class="prose"><h3>术语表（看不懂名词时回来查）</h3></div>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">海面</div><h4>Gerstner 波 / 波数 / 色散</h4><p>Gerstner 波让顶点沿椭圆轨道转（Q=1 时为圆）：竖直 <code>A·sin θ</code> + 水平 <code>Q·A·cos θ</code>，波峰被挤尖。波数 <code>k = 2π/L</code> 是“每米多少弧度”；色散 <code>ω = √(g·k)</code> 决定波跑多快。分母 <code>J = 1 − Q·k·A·sin θ</code> 是挤压程度，J→0 时波峰自交。</p></div>' +
        '<div class="card"><div class="card-tag">光照</div><h4>法线 / 粗糙度 / 菲涅尔 / GGX</h4><p>法线是表面朝外的方向；粗糙度描述表面多“毛”（0 镜面，1 粉笔）；菲涅尔说视线越贴着表面反射越强；GGX 是一种微表面分布公式，用来算高光有多大、多宽。</p></div>' +
        '<div class="card"><div class="card-tag">湿地面</div><h4>水洼 / 高度场 / 粗糙度 LOD</h4><p>水洼（puddle）是积水的小坑；高度场遮罩用一张灰度图记录每个位置的水位，高于地面就是水。粗糙表面反射会模糊，用 mipmap LOD（预先缩小的纹理层级）选模糊级别来近似。</p></div>' +
        '<div class="card"><div class="card-tag">反射</div><h4>平面反射 / 镜像相机 / 斜裁剪</h4><p>平面反射把场景从镜面对称的“镜像相机”再画一遍到 FBO，主 Pass 用 <code>R = Bias·P·V′</code> 投影采样。斜裁剪近平面（Lengyel）把近裁剪面贴到镜面上，避免镜面以下的几何漏进反射。</p></div>' +
        '<div class="card"><div class="card-tag">渲染目标</div><h4>FBO / RGBA16F / mipmap</h4><p>FBO（Framebuffer Object，帧缓冲对象）是显卡里的离屏画布，可以挂颜色纹理和深度缓冲。RGBA16F 是每通道 16 位半浮点，能存 HDR 亮度；mipmap 是同一张纹理预先缩小的一串层级。</p></div>' +
        '<div class="card"><div class="card-tag">几何</div><h4>程序化几何 / 图元 / 倒角</h4><p>程序化几何是不用建模软件、直接用代码拼盒子/圆柱等图元。倒角（bevel）是把尖锐棱边切掉一小条，让边缘反光更自然；<code>p3</code> 就是 24 顶点的倒角盒子。</p></div>' +
        '<div class="card"><div class="card-tag">优化</div><h4>合并 vs 实例化 / draw call</h4><p>draw call 是 CPU 让 GPU 画一次的命令。合并（merge）把很多小网格烘成一个大网格，适合静态场景；实例化（instancing）保留一份网格、每实例传变换，适合大量重复且会动的物体。</p></div>' +
        '<div class="card"><div class="card-tag">顶点数据</div><h4>顶点色 / 属性打包 / remap</h4><p>顶点色是直接存在每个顶点上的颜色，用来做锈迹和明暗；属性打包是把周期、相位、占空比塞进顶点属性，让一个材质驱动所有闪烁的灯；remap 是把一种材质映射成另一种（比如把前景吊机统一成远景材质）。</p></div>' +
        '<div class="card"><div class="card-tag">碰撞</div><h4>AABB / OBB / 胶囊体</h4><p>AABB（Axis-Aligned Bounding Box）是边和坐标轴平行的盒子，检测最快但旋转后会变大；OBB 是有朝向的盒子；胶囊体是两端半球中间圆柱，用来近似人形碰撞体。</p></div>' +
        '<div class="card"><div class="card-tag">物理</div><h4>射线检测 / slab 法 / 子步进</h4><p>射线检测（raycast）从一点沿方向发一条线看先撞到什么；slab 法用三对平行平面夹出射线与盒子的交点区间；子步进把一帧的大位移拆成几小步，防止高速穿墙。</p></div>' +
        '<div class="card"><div class="card-tag">导航</div><h4>导航网格 / A* / string-pull</h4><p>导航网格（navmesh）把可行走区域切成格子或三角形；A* 是带“离终点还有多远”估计的寻路算法；string-pull（视线拉直）把能直走的中间拐点删掉，让路径更自然。</p></div>' +
        '<div class="card"><div class="card-tag">数据</div><h4>贴花 / 回退盒子 / 参数曲面放样</h4><p>贴花（decal）是贴在表面的小图案或标签；回退盒子是 builder 失败时用尺寸表生成的占位盒子，保证关卡不崩；参数曲面放样（lofting）是用函数把二维参数映射成三维表面，船体就是这样生成的。</p></div>' +
        '</div>' +

        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>Gerstner 波 = 竖直 sin 位移 + 水平 cos 位移；法线由解析斜率 <code>N = normalize(−∂h/∂x, 1, −∂h/∂z)</code> 得到；深水色散 ω = √(g k)；Q·k·A → 1 时波峰自交。</li>' +
        '<li>Saltline 海面：4 个主波 + 7 个近处细节波，变密度网格，远处位移衰减；泡沫来自码头墙/船体的 SDF 距离 + 噪声；雨和溅水是静态四边形 + 顶点着色器相机包裹。</li>' +
        '<li>湿沥青：水洼高度场 → damp/soak/puddle 连续渐变 → 粗糙度 0.74 → 0.055；菲涅尔 + GGX + split-sum 环境 BRDF；反射用平面反射纹理 + 粗糙度驱动的 mipmap LOD，关闭时回退解析天空。</li>' +
        '<li>平面反射：镜像相机 C′ = (Cx, −Cy, Cz)，反射矩阵 R = Bias·P·V′，斜裁剪近平面避免镜面以下几何；Saltline 用 <code>renderer.createPostTarget({ format: &quot;rgba16f&quot;, mipmaps: true })</code> 每两帧更新一次并生成 mipmap。</li>' +
        '<li>Backdrop：程序化图元 → Batch 按材质分桶 → mergeGeoList + triangulateGeo；LampBatch 把闪烁参数打包进顶点属性；吊机用 remap + minSize 复用到远景。</li>' +
        '<li>程序化道具：本地几何内核（p3/box/cyl/tube/merge）+ builder 累加器 BasicBuilder（DetailBuilder 负责细节道具）+ 注册表 + 回退盒子；每个道具输出按材质合并的 PropPart[]、碰撞盒和贴花。</li>' +
        '<li>关卡与物理：LevelBuilder 累加几何/碰撞/贴花，parts() 合并给渲染；旋转 AABB 切块近似；port/physics.ts 用 AABB + 胶囊体子步进 + slab raycast + 0.5 m 导航网格 A*。</li>' +
        '</ul></div>'
      );
    },
    init: function (root) {
      // ---------------------------------------------------------------------
      // Demo A — Gerstner wave (WebGL)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-wave-canvas');
        var controlsEl = root.querySelector('#ch20-wave-controls');
        var readoutEl = root.querySelector('#ch20-wave-readout');
        var statusEl = root.querySelector('#ch20-wave-status');
        if (!canvas || !controlsEl) return;

        var state = { amp: 0.22, waveLen: 5.0, speed: 1.0, chop: 0.6, grid: true };

        function setStatus(text, isError) {
          if (!statusEl) return;
          statusEl.textContent = text;
          statusEl.style.color = isError ? '#ff6b6b' : '';
        }

        function updateReadout() {
          if (!readoutEl) return;
          var k = (2 * Math.PI) / state.waveLen;
          var omega = Math.sqrt(9.81 * k);
          var c = omega / k;
          var steep = state.chop * k * state.amp;
          var maxH = state.amp * (1 + 0.55 + 0.30 + 0.16);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">波数 k</span><span class="v">' + T.fmt(k, 3) + ' rad/m</span></span>' +
            '<span class="kv"><span class="k">角频率 ω</span><span class="v">' + T.fmt(omega, 3) + ' rad/s</span></span>' +
            '<span class="kv"><span class="k">相速度 c = ω/k</span><span class="v">' + T.fmt(c, 2) + ' m/s</span></span>' +
            '<span class="kv"><span class="k">最大陡度 Q·k·A</span><span class="v ' + (steep > 1 ? 'bad' : steep > 0.7 ? 'warn' : 'good') + '">' + T.fmt(steep, 3) + '</span></span>' +
            '<span class="kv"><span class="k">最大波高</span><span class="v">' + T.fmt(maxH, 3) + ' m</span></span>' +
            '<span class="kv"><span class="k">波数</span><span class="v">4</span></span>';
        }

        var N = 72;
        var verts = new Float32Array((N + 1) * (N + 1) * 3);
        var idx = new Uint16Array(N * N * 6);
        var vi = 0, ii = 0;
        for (var z = 0; z <= N; z++) {
          for (var x = 0; x <= N; x++) {
            verts[vi++] = (x / N) * 2 - 1;
            verts[vi++] = 0;
            verts[vi++] = (z / N) * 2 - 1;
          }
        }
        for (var z2 = 0; z2 < N; z2++) {
          for (var x2 = 0; x2 < N; x2++) {
            var a = z2 * (N + 1) + x2;
            var b = a + 1;
            var c = a + (N + 1);
            var d = c + 1;
            idx[ii++] = a; idx[ii++] = c; idx[ii++] = b;
            idx[ii++] = b; idx[ii++] = c; idx[ii++] = d;
          }
        }

        var vbo = null, ibo = null;
        var demo = T.gl.create(canvas, {
          vertex: WAVE_VS,
          fragment: WAVE_FS,
          depth: true,
          clear: [0.02, 0.035, 0.06, 1],
          onError: function (msg) {
            if (msg) setStatus('着色器错误：' + msg, true);
            else setStatus('运行中 · 4 波叠加', false);
          },
          onFrame: function (gl, d, time) {
            if (!vbo) {
              vbo = T.glBuffer(gl, verts, gl.ARRAY_BUFFER, gl.STATIC_DRAW);
              ibo = T.glBuffer(gl, idx, gl.ELEMENT_ARRAY_BUFFER, gl.STATIC_DRAW);
            }
            var aspect = (d.width || 1) / Math.max(1, d.height || 1);
            var proj = M4.perspective(T.deg(42), aspect, 0.1, 100);
            var eye = [0, 6.5, 13];
            var view = M4.lookAt(eye, [0, 0.2, 0], [0, 1, 0]);
            var vp = M4.multiply(proj, view);
            d.use();
            d.uniform('u_viewProj', vp);
            d.uniform('u_time', time * state.speed);
            d.uniform('u_amp', state.amp);
            d.uniform('u_waveLen', state.waveLen);
            d.uniform('u_chop', state.chop);
            d.uniform('u_camPos', eye);
            d.uniform('u_sunDir', V3.normalize([0.5, 0.8, 0.3]));
            d.uniform('u_grid', state.grid ? 1 : 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
            var loc = d.attrib('a_position');
            if (loc >= 0) {
              gl.enableVertexAttribArray(loc);
              gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 12, 0);
            }
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
            gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
          },
        });
        if (!demo) {
          setStatus('WebGL 不可用', true);
          return;
        }

        T.controls(controlsEl, [
          {
            type: 'slider', name: 'amp', label: '振幅 A', min: 0.05, max: 0.6, step: 0.01, value: state.amp,
            format: function (v) { return T.fmt(v, 2) + ' m'; },
            onInput: function (v) { state.amp = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'waveLen', label: '波长 L', min: 2, max: 10, step: 0.1, value: state.waveLen,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.waveLen = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'speed', label: '时间倍率', min: 0, max: 2, step: 0.05, value: state.speed,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { state.speed = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'chop', label: '陡度 Q', min: 0, max: 1.2, step: 0.02, value: state.chop,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.chop = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'grid', label: '显示网格线', value: state.grid,
            onInput: function (v) { state.grid = v; },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo B — Wet asphalt (Canvas2D per-pixel)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-asphalt-canvas');
        var controlsEl = root.querySelector('#ch20-asphalt-controls');
        var readoutEl = root.querySelector('#ch20-asphalt-readout');
        if (!canvas || !controlsEl) return;

        var state = { wetness: 0.8, puddleBias: 0.5, roughness: 1.0, rain: 0.6, planar: true };
        var W = 180, H = 106;
        var off = document.createElement('canvas');
        off.width = W;
        off.height = H;
        var offCtx = off.getContext('2d');
        var img = offCtx.createImageData(W, H);
        var data = img.data;
        var horizon = Math.floor(H * 0.42);
        var lastDraw = -1;
        var frameCount = 0;
        var stats = { puddle: 0, rough: 0, fres: 0 };

        function hash2(x, y) {
          var n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
          return n - Math.floor(n);
        }
        function vnoise(x, y) {
          var ix = Math.floor(x), iy = Math.floor(y);
          var fx = x - ix, fy = y - iy;
          var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
          var a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
          return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
        }
        function fbm(x, y) {
          return vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 3.1, y * 2.1 + 7.7) * 0.3 + vnoise(x * 4.3 + 1.7, y * 4.3 + 5.3) * 0.15;
        }
        function smoothstep(e0, e1, x) {
          var t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
          return t * t * (3 - 2 * t);
        }
        function mix(a, b, t) { return a + (b - a) * t; }

        function skyColor(az, el, planar) {
          var h = Math.max(0, Math.min(1, el));
          var r = mix(0.72, 0.085, Math.pow(h, 0.55));
          var g = mix(0.50, 0.145, Math.pow(h, 0.55));
          var b = mix(0.34, 0.24, Math.pow(h, 0.55));
          var daz = az - 0.35, del = el - 0.16;
          var d2 = daz * daz + del * del;
          var glow = Math.exp(-d2 * 16) * 0.9 + Math.exp(-d2 * 90) * 2.2;
          r += glow * 1.0; g += glow * 0.72; b += glow * 0.42;
          if (planar) {
            var cell = Math.floor(az * 9.0);
            var hgt = 0.05 + 0.17 * hash2(cell, 3.7) + 0.06 * hash2(cell, 9.1);
            if (el < hgt) {
              var shade = 0.025 + 0.03 * hash2(cell, 1.3);
              var win = hash2(Math.floor(az * 70), Math.floor(el * 90)) > 0.84 ? 0.35 : 0;
              r = shade + win * 0.9; g = shade + win * 0.62; b = shade + win * 0.28;
            }
          }
          return [r, g, b];
        }

        function draw(ctx, w, h, time) {
          if (time - lastDraw < 0.04) return;
          lastDraw = time;
          var t = time;
          var wet = state.wetness;
          var bias = state.puddleBias;
          var rscale = state.roughness;
          var rain = state.rain;
          var planar = state.planar;
          var pCount = 0, rSum = 0, fSum = 0, gCount = 0;

          for (var y = 0; y < H; y++) {
            for (var x = 0; x < W; x++) {
              var idx = (y * W + x) * 4;
              var nx = (x / W) * 2 - 1;
              if (y < horizon) {
                var sc = skyColor(nx * 0.9, ((horizon - y) / horizon) * 0.55, planar);
                data[idx] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, sc[0]), 1 / 2.2) * 255)));
                data[idx + 1] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, sc[1]), 1 / 2.2) * 255)));
                data[idx + 2] = Math.max(0, Math.min(255, Math.round(Math.pow(Math.max(0, sc[2]), 1 / 2.2) * 255)));
                data[idx + 3] = 255;
                continue;
              }
              var ny = (y - horizon) / (H - horizon);
              if (ny < 0.004) ny = 0.004;
              var dist = 1.6 / ny;
              var wx = nx * dist;
              var wz = dist;
              var mask = 0.5 + (fbm(wx * 0.32 + 11.3, wz * 0.32 + 5.1) - 0.5) * 0.62 + (bias - 0.5) * 0.55;
              var depth = 0.5 - mask + (fbm(wx * 2.3 + 3.7, wz * 2.3 + 9.2) - 0.5) * 0.12;
              var puddle = smoothstep(0.0, 0.035, depth) * wet;
              var deep = smoothstep(0.0, 0.22, depth);
              var bandW = 0.05 + 0.15 * fbm(wx * 0.7 + 1.1, wz * 0.7 + 2.2);
              var soak = smoothstep(-bandW, 0.0, depth) * wet;
              var damp = (1 - smoothstep(0.2, 0.42, mask + 0.1)) * wet;
              var rough = mix(0.74, 0.42, damp) + (fbm(wx * 3.1, wz * 3.1) - 0.5) * 0.24;
              rough = mix(rough, 0.2, soak * 0.9);
              rough = mix(Math.max(0.1, Math.min(1, rough)), 0.055, puddle);
              rough = Math.max(0.03, Math.min(1, rough * rscale));

              var alb = 0.12 * (0.8 + 0.4 * fbm(wx * 1.7 + 4.4, wz * 1.7 + 8.8));
              alb *= mix(1, 0.5, soak);
              alb *= mix(1, 0.7, damp);
              alb = mix(alb, alb * mix(0.85, 0.4, deep), puddle);

              var az = nx * 0.9;
              var el = ny;
              var spread = rough * 0.16;
              var rr = 0, rg = 0, rb = 0;
              var taps = 3;
              for (var k = 0; k < taps; k++) {
                var offs = (k - 1);
                var e2 = Math.max(0.01, el + offs * spread);
                var a2 = az + offs * spread * 0.35;
                if (puddle > 0.01 && rain > 0.01) {
                  var rip = Math.sin(Math.sqrt(wx * wx + wz * wz) * 5.0 - t * 5.5 + offs * 1.7);
                  e2 += rip * 0.018 * puddle * rain;
                  a2 += rip * 0.012 * puddle * rain;
                }
                var c = skyColor(a2, e2, planar);
                rr += c[0]; rg += c[1]; rb += c[2];
              }
              rr /= taps; rg /= taps; rb /= taps;

              var F0 = mix(0.04, 0.075, Math.max(puddle, soak * 0.5));
              var fres = F0 + (1 - F0) * Math.pow(1 - Math.min(1, ny), 5);
              var reflW = mix(1 - smoothstep(0.55, 0.9, rough), 1, Math.max(puddle, soak));
              var spec = Math.pow(Math.max(0, 1 - Math.abs(az - 0.35) * 2.2), 8) * Math.pow(ny, 5) * puddle * (1 - rough * 0.6) * 2.2;
              var amb = 0.35 + 0.65 * ny;
              var cr = alb * amb * 0.9 + rr * fres * reflW + spec * 1.0;
              var cg = alb * amb * 0.95 + rg * fres * reflW + spec * 0.78;
              var cb = alb * amb * 1.0 + rb * fres * reflW + spec * 0.45;
              cr = Math.pow(Math.max(0, Math.min(1, cr / (1 + cr * 0.35))), 1 / 2.2);
              cg = Math.pow(Math.max(0, Math.min(1, cg / (1 + cg * 0.35))), 1 / 2.2);
              cb = Math.pow(Math.max(0, Math.min(1, cb / (1 + cb * 0.35))), 1 / 2.2);
              data[idx] = Math.round(cr * 255);
              data[idx + 1] = Math.round(cg * 255);
              data[idx + 2] = Math.round(cb * 255);
              data[idx + 3] = 255;

              gCount++;
              if (puddle > 0.5) pCount++;
              rSum += rough;
              fSum += fres;
            }
          }
          offCtx.putImageData(img, 0, 0);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(off, 0, 0, w, h);
          stats.puddle = gCount ? pCount / gCount : 0;
          stats.rough = gCount ? rSum / gCount : 0;
          stats.fres = gCount ? fSum / gCount : 0;
          frameCount++;
          updateReadout();
        }

        function updateReadout() {
          if (!readoutEl) return;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">水洼覆盖率</span><span class="v">' + T.fmt(stats.puddle * 100, 1) + '%</span></span>' +
            '<span class="kv"><span class="k">平均粗糙度</span><span class="v">' + T.fmt(stats.rough, 3) + '</span></span>' +
            '<span class="kv"><span class="k">平均菲涅尔</span><span class="v">' + T.fmt(stats.fres, 3) + '</span></span>' +
            '<span class="kv"><span class="k">反射来源</span><span class="v ' + (state.planar ? 'good' : 'warn') + '">' + (state.planar ? '平面反射（含天际线）' : '解析天空') + '</span></span>' +
            '<span class="kv"><span class="k">湿度</span><span class="v">' + T.fmt(state.wetness, 2) + '</span></span>' +
            '<span class="kv"><span class="k">粗糙度倍率</span><span class="v">' + T.fmt(state.roughness, 2) + '×</span></span>';
        }

        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          {
            type: 'slider', name: 'wetness', label: '湿度 wetness', min: 0, max: 1, step: 0.02, value: state.wetness,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.wetness = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'puddleBias', label: '水洼偏置', min: 0, max: 1, step: 0.02, value: state.puddleBias,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.puddleBias = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'roughness', label: '粗糙度倍率', min: 0.5, max: 1.6, step: 0.02, value: state.roughness,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { state.roughness = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'rain', label: '雨滴涟漪', min: 0, max: 1, step: 0.02, value: state.rain,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.rain = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'planar', label: '平面反射（含天际线）', value: state.planar,
            onInput: function (v) { state.planar = v; updateReadout(); },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo C — Planar reflection mirror camera (Canvas2D)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-mirror-canvas');
        var controlsEl = root.querySelector('#ch20-mirror-controls');
        var readoutEl = root.querySelector('#ch20-mirror-readout');
        if (!canvas || !controlsEl) return;

        var state = { camH: 1.6, camDist: 6.0, objH: 3.0, showClip: true };
        var BIAS = new Float32Array([
          0.5, 0, 0, 0,
          0, 0.5, 0, 0,
          0, 0, 0.5, 0,
          0.5, 0.5, 0.5, 1,
        ]);

        function compute() {
          var eye = [state.camDist, state.camH, 0];
          var target = [0, 1.2, 0];
          var view = M4.lookAt(eye, target, [0, 1, 0]);
          var mirrorEye = [state.camDist, -state.camH, 0];
          var mirrorTarget = [0, -1.2, 0];
          var mirrorView = M4.lookAt(mirrorEye, mirrorTarget, [0, -1, 0]);
          var proj = M4.perspective(T.deg(50), 16 / 9, 0.1, 100);
          var refl = M4.multiply(M4.multiply(BIAS, proj), mirrorView);
          var obj = [0, state.objH, 0];
          var p = M4.transformPoint(refl, obj[0], obj[1], obj[2]);
          var uv = [p[0] / p[3], p[1] / p[3]];
          return { eye: eye, mirrorEye: mirrorEye, view: view, mirrorView: mirrorView, proj: proj, refl: refl, uv: uv, obj: obj };
        }

        function draw(ctx, w, h) {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.9)';
          ctx.fillRect(0, 0, w, h);
          var planeY = h * 0.62;
          var scale = Math.min((w - 120) / 14, (h * 0.33) / 6);
          var originX = 70;
          function sx(wx) { return originX + wx * scale; }
          function sy(wy) { return planeY - wy * scale; }

          ctx.strokeStyle = 'rgba(147,164,195,0.12)';
          ctx.lineWidth = 1;
          for (var gx = -2; gx <= 14; gx += 2) {
            ctx.beginPath(); ctx.moveTo(sx(gx), 10); ctx.lineTo(sx(gx), h - 10); ctx.stroke();
          }
          for (var gy = -6; gy <= 6; gy += 2) {
            ctx.beginPath(); ctx.moveTo(10, sy(gy)); ctx.lineTo(w - 10, sy(gy)); ctx.stroke();
          }

          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(10, planeY); ctx.lineTo(w - 10, planeY); ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.font = '11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.fillText('镜面 y = 0', w - 14, planeY - 6);

          if (state.showClip) {
            ctx.strokeStyle = 'rgba(255,183,3,0.8)';
            ctx.setLineDash([6, 4]);
            ctx.beginPath(); ctx.moveTo(10, sy(-0.01)); ctx.lineTo(w - 10, sy(-0.01)); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#ffb703';
            ctx.fillText('斜裁剪近平面 y = -0.01', w - 14, sy(-0.01) + 14);
          }

          var objX = sx(0), objY = sy(state.objH), objGroundY = sy(0);
          ctx.fillStyle = 'rgba(61,220,151,0.18)';
          ctx.strokeStyle = '#3ddc97';
          ctx.lineWidth = 1.5;
          ctx.fillRect(objX - 18, objY, 36, objGroundY - objY);
          ctx.strokeRect(objX - 18, objY, 36, objGroundY - objY);
          ctx.fillStyle = '#3ddc97';
          ctx.textAlign = 'center';
          ctx.fillText('物体', objX, objY - 8);

          ctx.strokeStyle = 'rgba(124,92,255,0.5)';
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(objX - 18, objGroundY, 36, sy(-state.objH) - objGroundY);
          ctx.setLineDash([]);

          var camX = sx(state.camDist), camY = sy(state.camH);
          ctx.fillStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeStyle = '#4cc9f0';
          ctx.beginPath(); ctx.arc(camX, camY, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('真实相机 C', camX, camY - 16);

          var mcamX = sx(state.camDist), mcamY = sy(-state.camH);
          ctx.fillStyle = 'rgba(124,92,255,0.25)';
          ctx.strokeStyle = '#7c5cff';
          ctx.beginPath(); ctx.arc(mcamX, mcamY, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#9d8cff';
          ctx.fillText('镜像相机 C′', mcamX, mcamY + 16);

          var t = state.camH / (state.camH + state.objH);
          var px = state.camDist + t * (0 - state.camDist);
          var pX = sx(px), pY = sy(0);
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(camX, camY); ctx.lineTo(pX, pY); ctx.lineTo(objX, objY); ctx.stroke();
          ctx.strokeStyle = 'rgba(124,92,255,0.8)';
          ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(mcamX, mcamY); ctx.lineTo(objX, objY); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#ffb703';
          ctx.beginPath(); ctx.arc(pX, pY, 4, 0, Math.PI * 2); ctx.fill();
          ctx.fillText('P', pX, pY - 8);

          var rx = w - 150, ry = 14;
          ctx.fillStyle = 'rgba(255,183,3,0.08)';
          ctx.strokeStyle = 'rgba(255,183,3,0.6)';
          ctx.fillRect(rx, ry, 136, 62);
          ctx.strokeRect(rx, ry, 136, 62);
          ctx.fillStyle = '#ffb703';
          ctx.textAlign = 'left';
          ctx.fillText('反射目标 FBO', rx + 10, ry + 20);
          ctx.fillStyle = '#93a4c3';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillText('RGBA16F / RGBA8', rx + 10, ry + 36);
          ctx.fillText('mipmap + depth24', rx + 10, ry + 50);
          T.arrow(ctx, mcamX + 10, mcamY - 6, rx - 6, ry + 40, 'rgba(255,183,3,0.7)', 1.2);
        }

        function updateReadout() {
          if (!readoutEl) return;
          var c = compute();
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">镜像相机 C′</span><span class="v">(' + T.fmt(c.mirrorEye[0], 2) + ', ' + T.fmt(c.mirrorEye[1], 2) + ', ' + T.fmt(c.mirrorEye[2], 2) + ')</span></span>' +
            '<span class="kv"><span class="k">R[0] / R[5]</span><span class="v">' + T.fmt(c.refl[0], 3) + ' / ' + T.fmt(c.refl[5], 3) + '</span></span>' +
            '<span class="kv"><span class="k">R[12] / R[13]</span><span class="v">' + T.fmt(c.refl[12], 3) + ' / ' + T.fmt(c.refl[13], 3) + '</span></span>' +
            '<span class="kv"><span class="k">物体投影 uv</span><span class="v">(' + T.fmt(c.uv[0], 3) + ', ' + T.fmt(c.uv[1], 3) + ')</span></span>' +
            '<span class="kv"><span class="k">裁剪平面</span><span class="v">y = -0.01</span></span>';
        }

        var view = T.canvas2d(canvas, draw, { animate: false });
        T.controls(controlsEl, [
          {
            type: 'slider', name: 'camH', label: '相机高度', min: 0.5, max: 5, step: 0.1, value: state.camH,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.camH = v; view.redraw(); updateReadout(); },
          },
          {
            type: 'slider', name: 'camDist', label: '相机距离', min: 2, max: 12, step: 0.2, value: state.camDist,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.camDist = v; view.redraw(); updateReadout(); },
          },
          {
            type: 'slider', name: 'objH', label: '物体高度', min: 0.5, max: 5, step: 0.1, value: state.objH,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.objH = v; view.redraw(); updateReadout(); },
          },
          {
            type: 'toggle', name: 'showClip', label: '显示裁剪平面', value: state.showClip,
            onInput: function (v) { state.showClip = v; view.redraw(); },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo D — Procedural prop builder (Canvas2D isometric)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-prop-canvas');
        var controlsEl = root.querySelector('#ch20-prop-controls');
        var readoutEl = root.querySelector('#ch20-prop-readout');
        if (!canvas || !controlsEl) return;

        var state = { prop: 'container20', seed: 42, wear: 0.35, bevel: 0.02, merged: true };
        var stats = { prims: 0, verts: 0, tris: 0, mats: 0, draws: 0 };
        var frameCount = 0;

        function mulberry32(a) {
          return function () {
            a |= 0;
            a = (a + 0x6D2B79F5) | 0;
            var t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
          };
        }

        function buildPrimitives(name, seed, wear) {
          var rnd = mulberry32(seed);
          var out = [];
          function box(mat, color, cx, cy, cz, w, h, d, rotY) {
            out.push({ kind: 'box', mat: mat, color: color, c: [cx, cy, cz], s: [w, h, d], rotY: rotY || 0 });
          }
          function cyl(mat, color, cx, cy, cz, r, h, axis) {
            out.push({ kind: 'cyl', mat: mat, color: color, c: [cx, cy, cz], r: r, h: h, axis: axis || 'y' });
          }
          var red = [0.62, 0.16, 0.12], yellow = [0.78, 0.6, 0.16], steel = [0.42, 0.45, 0.48];
          var dark = [0.12, 0.13, 0.15], concrete = [0.5, 0.5, 0.48], rubber = [0.08, 0.08, 0.09];
          if (name === 'container20') {
            box('paint_red', red, 0, 1.295, 0, 6.06, 2.59, 2.44);
            var ribs = 12 + Math.floor(rnd() * 8);
            for (var i = 0; i < ribs; i++) {
              var x = -2.9 + (i + 0.5) * (5.8 / ribs);
              box('paint_red', red, x, 1.295, 1.23, 0.08, 2.3, 0.04);
              box('paint_red', red, x, 1.295, -1.23, 0.08, 2.3, 0.04);
            }
            for (var sx = -1; sx <= 1; sx += 2) {
              for (var sz = -1; sz <= 1; sz += 2) {
                box('steel_dark', dark, sx * 2.95, 1.295, sz * 1.14, 0.16, 2.59, 0.16);
              }
            }
            box('steel_galv', steel, 0, 2.6, 0, 6.06, 0.06, 2.44);
            for (var b = 0; b < 4; b++) {
              box('steel_dark', dark, 3.04, 1.295, -0.9 + b * 0.6, 0.05, 2.2, 0.06);
            }
          } else if (name === 'jersey_barrier') {
            box('concrete', concrete, 0, 0.125, 0, 3, 0.25, 0.6);
            box('concrete', concrete, 0, 0.42, 0, 3, 0.35, 0.42);
            box('concrete', concrete, 0, 0.7, 0, 3, 0.21, 0.24);
            box('steel_dark', dark, -1.5, 0.4, 0, 0.06, 0.8, 0.6);
            box('steel_dark', dark, 1.5, 0.4, 0, 0.06, 0.8, 0.6);
          } else if (name === 'light_mast') {
            box('concrete', concrete, 0, 0.15, 0, 0.5, 0.3, 0.5);
            cyl('steel_galv', steel, 0, 6.65, 0, 0.09, 13, 'y');
            box('steel_galv', steel, 0, 13.1, 0, 1.6, 0.12, 0.12);
            box('paint_yellow', yellow, -0.6, 12.95, 0, 0.35, 0.18, 0.25);
            box('paint_yellow', yellow, 0.6, 12.95, 0, 0.35, 0.18, 0.25);
          } else if (name === 'bollard_post') {
            cyl('steel_dark', dark, 0, 0.06, 0, 0.14, 0.12, 'y');
            cyl('paint_yellow', yellow, 0, 0.5, 0, 0.085, 0.85, 'y');
            cyl('steel_dark', dark, 0, 0.96, 0, 0.11, 0.08, 'y');
          } else if (name === 'forklift') {
            box('paint_yellow', yellow, -0.1, 0.75, 0, 2.2, 0.9, 1.1);
            box('steel_dark', dark, -1.15, 0.7, 0, 0.7, 0.8, 1.1);
            box('steel_dark', dark, 1.0, 1.5, 0.35, 0.12, 2.2, 0.12);
            box('steel_dark', dark, 1.0, 1.5, -0.35, 0.12, 2.2, 0.12);
            box('steel_galv', steel, 1.6, 0.25, 0.3, 1.1, 0.08, 0.12);
            box('steel_galv', steel, 1.6, 0.25, -0.3, 1.1, 0.08, 0.12);
            cyl('rubber', rubber, -0.75, 0.32, 0.55, 0.32, 0.22, 'z');
            cyl('rubber', rubber, -0.75, 0.32, -0.55, 0.32, 0.22, 'z');
            cyl('rubber', rubber, 0.75, 0.32, 0.55, 0.32, 0.22, 'z');
            cyl('rubber', rubber, 0.75, 0.32, -0.55, 0.32, 0.22, 'z');
          }
          for (var k = 0; k < out.length; k++) {
            var c = out[k].color;
            var f = 1 - wear * 0.35 * (0.6 + 0.4 * rnd());
            out[k].color = [c[0] * f, c[1] * f, c[2] * f];
          }
          return out;
        }

        function rotY(p, ang) {
          var c = Math.cos(ang), s = Math.sin(ang);
          return [p[0] * c + p[2] * s, p[1], -p[0] * s + p[2] * c];
        }

        function addBoxFaces(faces, prim, bevel) {
          var c = prim.c, s = prim.s;
          var h = [s[0] / 2, s[1] / 2, s[2] / 2];
          var b = Math.max(0, Math.min(bevel, h[0] * 0.45, h[1] * 0.45, h[2] * 0.45));
          function pt(v) {
            var p = prim.rotY ? rotY(v, prim.rotY) : v;
            return [c[0] + p[0], c[1] + p[1], c[2] + p[2]];
          }
          function nrm(n) {
            var q = prim.rotY ? rotY(n, prim.rotY) : n;
            var l = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2]) || 1;
            return [q[0] / l, q[1] / l, q[2] / l];
          }
          for (var axis = 0; axis < 3; axis++) {
            for (var sign = -1; sign <= 1; sign += 2) {
              var a1 = (axis + 1) % 3, a2 = (axis + 2) % 3;
              var e1 = h[a1] - b, e2 = h[a2] - b;
              var corners = [[-e1, -e2], [e1, -e2], [e1, e2], [-e1, e2]];
              var pts = [];
              for (var k = 0; k < 4; k++) {
                var v = [0, 0, 0];
                v[axis] = sign * h[axis];
                v[a1] = corners[k][0];
                v[a2] = corners[k][1];
                pts.push(pt(v));
              }
              var n = [0, 0, 0];
              n[axis] = sign;
              faces.push({ pts: pts, n: nrm(n), color: prim.color, mat: prim.mat });
            }
          }
          if (b < 1e-4) return;
          for (var ea = 0; ea < 3; ea++) {
            for (var eb = ea + 1; eb < 3; eb++) {
              var ec = 3 - ea - eb;
              for (var sa = -1; sa <= 1; sa += 2) {
                for (var sb = -1; sb <= 1; sb += 2) {
                  var ecHalf = h[ec] - b;
                  var p0 = [0, 0, 0], p1 = [0, 0, 0], p2 = [0, 0, 0], p3 = [0, 0, 0];
                  p0[ea] = sa * h[ea]; p0[eb] = sb * (h[eb] - b); p0[ec] = -ecHalf;
                  p1[ea] = sa * h[ea]; p1[eb] = sb * (h[eb] - b); p1[ec] = ecHalf;
                  p2[ea] = sa * (h[ea] - b); p2[eb] = sb * h[eb]; p2[ec] = ecHalf;
                  p3[ea] = sa * (h[ea] - b); p3[eb] = sb * h[eb]; p3[ec] = -ecHalf;
                  var nn = [0, 0, 0];
                  nn[ea] = sa;
                  nn[eb] = sb;
                  faces.push({ pts: [pt(p0), pt(p1), pt(p2), pt(p3)], n: nrm(nn), color: prim.color, mat: prim.mat });
                }
              }
            }
          }
          for (var sx = -1; sx <= 1; sx += 2) {
            for (var sy = -1; sy <= 1; sy += 2) {
              for (var sz = -1; sz <= 1; sz += 2) {
                var vx = [sx * h[0], sy * (h[1] - b), sz * (h[2] - b)];
                var vy = [sx * (h[0] - b), sy * h[1], sz * (h[2] - b)];
                var vz = [sx * (h[0] - b), sy * (h[1] - b), sz * h[2]];
                faces.push({ pts: [pt(vx), pt(vy), pt(vz)], n: nrm([sx, sy, sz]), color: prim.color, mat: prim.mat });
              }
            }
          }
        }

        function addCylFaces(faces, prim, seg) {
          var c = prim.c, r = prim.r, h = prim.h;
          var n = seg || 8;
          var axis = prim.axis || 'y';
          function toWorld(lx, ly, lz) {
            var p;
            if (axis === 'x') p = [ly, lx, lz];
            else if (axis === 'z') p = [lx, lz, ly];
            else p = [lx, ly, lz];
            return [c[0] + p[0], c[1] + p[1], c[2] + p[2]];
          }
          function toNormal(nx, ny, nz) {
            if (axis === 'x') return [ny, nx, nz];
            if (axis === 'z') return [nx, nz, ny];
            return [nx, ny, nz];
          }
          for (var i = 0; i < n; i++) {
            var a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
            var x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r;
            var x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
            var p0 = toWorld(x0, -h / 2, z0), p1 = toWorld(x1, -h / 2, z1);
            var p2 = toWorld(x1, h / 2, z1), p3 = toWorld(x0, h / 2, z0);
            var am = (a0 + a1) / 2;
            faces.push({ pts: [p0, p1, p2, p3], n: toNormal(Math.cos(am), 0, Math.sin(am)), color: prim.color, mat: prim.mat });
            var topC = toWorld(0, h / 2, 0), botC = toWorld(0, -h / 2, 0);
            faces.push({ pts: [topC, p3, p2], n: toNormal(0, 1, 0), color: prim.color, mat: prim.mat });
            faces.push({ pts: [botC, p1, p0], n: toNormal(0, -1, 0), color: prim.color, mat: prim.mat });
          }
        }

        function draw(ctx, w, h, time) {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.9)';
          ctx.fillRect(0, 0, w, h);
          var prims = buildPrimitives(state.prop, state.seed, state.wear);
          var faces = [];
          for (var i = 0; i < prims.length; i++) {
            if (prims[i].kind === 'box') addBoxFaces(faces, prims[i], state.bevel);
            else addCylFaces(faces, prims[i], 8);
          }
          var ang = time * 0.35 + 0.6;
          var cosA = Math.cos(ang), sinA = Math.sin(ang);
          var viewDir = V3.normalize([0.55, 0.75, 0.55]);
          var lightDir = V3.normalize([0.4, 0.85, 0.3]);
          var projected = [];
          var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
          for (var f = 0; f < faces.length; f++) {
            var face = faces[f];
            var rp = [];
            var cx = 0, cy = 0, cz = 0;
            for (var k = 0; k < face.pts.length; k++) {
              var p = face.pts[k];
              var x = p[0] * cosA - p[2] * sinA;
              var z = p[0] * sinA + p[2] * cosA;
              rp.push([x, p[1], z]);
              cx += x; cy += p[1]; cz += z;
            }
            cx /= rp.length; cy /= rp.length; cz /= rp.length;
            var n = face.n;
            var nx = n[0] * cosA - n[2] * sinA;
            var nz = n[0] * sinA + n[2] * cosA;
            var ny = n[1];
            var facing = nx * viewDir[0] + ny * viewDir[1] + nz * viewDir[2];
            if (facing <= 0.02) continue;
            var shade = 0.32 + 0.68 * Math.max(0, nx * lightDir[0] + ny * lightDir[1] + nz * lightDir[2]);
            var depth = cx * viewDir[0] + cy * viewDir[1] + cz * viewDir[2];
            var pts2 = [];
            for (var k2 = 0; k2 < rp.length; k2++) {
              var q = rp[k2];
              var sx = (q[0] - q[2]) * 0.866;
              var sy = (q[0] + q[2]) * 0.5 - q[1];
              pts2.push([sx, sy]);
              if (sx < minX) minX = sx;
              if (sx > maxX) maxX = sx;
              if (sy < minY) minY = sy;
              if (sy > maxY) maxY = sy;
            }
            projected.push({ pts: pts2, depth: depth, shade: shade, color: face.color });
          }
          var spanX = Math.max(0.001, maxX - minX), spanY = Math.max(0.001, maxY - minY);
          var scale = Math.min((w - 60) / spanX, (h - 60) / spanY);
          var ox = w / 2 - ((minX + maxX) / 2) * scale;
          var oy = h / 2 - ((minY + maxY) / 2) * scale;
          projected.sort(function (a, b) { return a.depth - b.depth; });
          for (var j = 0; j < projected.length; j++) {
            var pr = projected[j];
            var col = pr.color;
            var r = Math.round(Math.max(0, Math.min(1, col[0] * pr.shade)) * 255);
            var g = Math.round(Math.max(0, Math.min(1, col[1] * pr.shade)) * 255);
            var b = Math.round(Math.max(0, Math.min(1, col[2] * pr.shade)) * 255);
            ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';
            ctx.strokeStyle = state.merged ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.35)';
            ctx.lineWidth = state.merged ? 0.5 : 1;
            ctx.beginPath();
            ctx.moveTo(ox + pr.pts[0][0] * scale, oy + pr.pts[0][1] * scale);
            for (var m = 1; m < pr.pts.length; m++) {
              ctx.lineTo(ox + pr.pts[m][0] * scale, oy + pr.pts[m][1] * scale);
            }
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
          var mats = {};
          var verts = 0, tris = 0;
          for (var pi = 0; pi < prims.length; pi++) {
            mats[prims[pi].mat] = true;
            if (prims[pi].kind === 'box') { verts += 24; tris += 12; }
            else { verts += 32; tris += 28; }
          }
          var matCount = Object.keys(mats).length;
          stats.prims = prims.length;
          stats.verts = verts;
          stats.tris = tris;
          stats.mats = matCount;
          stats.draws = state.merged ? matCount : prims.length;
          frameCount++;
          updateReadout();
        }

        function updateReadout() {
          if (!readoutEl) return;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">图元数</span><span class="v">' + stats.prims + '</span></span>' +
            '<span class="kv"><span class="k">顶点 / 三角形</span><span class="v">' + stats.verts + ' / ' + stats.tris + '</span></span>' +
            '<span class="kv"><span class="k">材质数</span><span class="v">' + stats.mats + '</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v ' + (state.merged ? 'good' : 'warn') + '">' + stats.draws + (state.merged ? '（合并）' : '（逐图元）') + '</span></span>' +
            '<span class="kv"><span class="k">种子</span><span class="v">' + state.seed + '</span></span>' +
            '<span class="kv"><span class="k">磨损</span><span class="v">' + T.fmt(state.wear, 2) + '</span></span>';
        }

        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          {
            type: 'select', name: 'prop', label: '道具', value: state.prop,
            options: [
              { value: 'container20', label: '集装箱 20ft' },
              { value: 'jersey_barrier', label: '水泥护栏' },
              { value: 'light_mast', label: '灯杆' },
              { value: 'bollard_post', label: '系缆柱' },
              { value: 'forklift', label: '叉车' },
            ],
            onInput: function (v) { state.prop = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'seed', label: '种子', min: 1, max: 999, step: 1, value: state.seed,
            format: function (v) { return String(v); },
            onInput: function (v) { state.seed = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'wear', label: '磨损', min: 0, max: 1, step: 0.02, value: state.wear,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.wear = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'bevel', label: '倒角', min: 0, max: 0.08, step: 0.005, value: state.bevel,
            format: function (v) { return T.fmt(v, 3) + ' m'; },
            onInput: function (v) { state.bevel = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'merged', label: '合并为单网格', value: state.merged,
            onInput: function (v) { state.merged = v; updateReadout(); },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo E — Gerstner wave cross-section: orbits, slope, normal (Canvas2D)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-slope-canvas');
        var controlsEl = root.querySelector('#ch20-slope-controls');
        var readoutEl = root.querySelector('#ch20-slope-readout');
        if (!canvas || !controlsEl) return;

        var state = { amp: 0.35, waveLen: 4.0, chop: 0.6, speed: 1.0, showOrbits: true, showNormals: true };
        var stats = { k: 0, omega: 0, c: 0, steep: 0, minJ: 1, maxSlope: 0, probeAngle: 0, foam: 0 };
        var frameCount = 0;

        function updateReadout() {
          if (!readoutEl) return;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">波数 k</span><span class="v">' + T.fmt(stats.k, 3) + ' rad/m</span></span>' +
            '<span class="kv"><span class="k">角频率 ω</span><span class="v">' + T.fmt(stats.omega, 3) + ' rad/s</span></span>' +
            '<span class="kv"><span class="k">相速度 c</span><span class="v">' + T.fmt(stats.c, 2) + ' m/s</span></span>' +
            '<span class="kv"><span class="k">最大陡度 Q·k·A</span><span class="v ' + (stats.steep > 1 ? 'bad' : stats.steep > 0.7 ? 'warn' : 'good') + '">' + T.fmt(stats.steep, 3) + '</span></span>' +
            '<span class="kv"><span class="k">最小 J</span><span class="v ' + (stats.minJ <= 0 ? 'bad' : stats.minJ < 0.35 ? 'warn' : 'good') + '">' + T.fmt(stats.minJ, 3) + '</span></span>' +
            '<span class="kv"><span class="k">最大斜率</span><span class="v">' + T.fmt(stats.maxSlope, 2) + '</span></span>' +
            '<span class="kv"><span class="k">探针法线角</span><span class="v">' + T.fmt(stats.probeAngle, 1) + '°</span></span>' +
            '<span class="kv"><span class="k">泡沫点</span><span class="v">' + stats.foam + '</span></span>';
        }

        function draw(ctx, w, h, time) {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.92)';
          ctx.fillRect(0, 0, w, h);

          var A = state.amp, L = state.waveLen, Q = state.chop;
          var k = (2 * Math.PI) / L;
          var omega = Math.sqrt(9.81 * k);
          var t = time * state.speed;
          var worldW = 12, worldH = 4.2;
          var scale = Math.min((w - 36) / worldW, (h - 46) / worldH);
          var cx = w / 2;
          var baseY = h * 0.58;
          function sx(wx) { return cx + wx * scale; }
          function sy(wy) { return baseY - wy * scale; }

          ctx.strokeStyle = 'rgba(147,164,195,0.10)';
          ctx.lineWidth = 1;
          for (var gx = -6; gx <= 6; gx++) {
            ctx.beginPath(); ctx.moveTo(sx(gx), 8); ctx.lineTo(sx(gx), h - 8); ctx.stroke();
          }
          for (var gy = -2; gy <= 2; gy++) {
            ctx.beginPath(); ctx.moveTo(8, sy(gy)); ctx.lineTo(w - 8, sy(gy)); ctx.stroke();
          }

          ctx.strokeStyle = 'rgba(76,201,240,0.35)';
          ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(8, sy(0)); ctx.lineTo(w - 8, sy(0)); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#5c6f91';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.fillText('静止水面 y = 0', w - 12, sy(0) - 6);

          if (state.showOrbits) {
            for (var ox = -5; ox <= 5; ox += 2) {
              var th = k * ox - omega * t;
              var dx = Q * A * Math.cos(th);
              var dy = A * Math.sin(th);
              ctx.strokeStyle = 'rgba(124,92,255,0.28)';
              ctx.setLineDash([3, 3]);
              ctx.beginPath(); ctx.ellipse(sx(ox), sy(0), Q * A * scale, A * scale, 0, 0, Math.PI * 2); ctx.stroke();
              ctx.setLineDash([]);
              ctx.fillStyle = 'rgba(124,92,255,0.5)';
              ctx.beginPath(); ctx.arc(sx(ox), sy(0), 2, 0, Math.PI * 2); ctx.fill();
              ctx.strokeStyle = 'rgba(255,183,3,0.45)';
              ctx.beginPath(); ctx.moveTo(sx(ox), sy(0)); ctx.lineTo(sx(ox + dx), sy(dy)); ctx.stroke();
              ctx.fillStyle = '#9d8cff';
              ctx.beginPath(); ctx.arc(sx(ox + dx), sy(dy), 3, 0, Math.PI * 2); ctx.fill();
            }
          }

          var N = 180;
          var pts = [];
          var minJ = Infinity, maxSlope = 0, foam = 0;
          for (var i = 0; i <= N; i++) {
            var x = -6 + (i / N) * 12;
            var ph = k * x - omega * t;
            var j = 1 - Q * k * A * Math.sin(ph);
            var px = x + Q * A * Math.cos(ph);
            var py = A * Math.sin(ph);
            var slope = Math.abs(j) < 0.02 ? (k * A * Math.cos(ph) >= 0 ? 60 : -60) : (k * A * Math.cos(ph)) / j;
            pts.push({ x: px, y: py, j: j, slope: slope });
            if (j < minJ) minJ = j;
            if (Math.abs(slope) > maxSlope) maxSlope = Math.abs(slope);
            if (j < 0.35) foam++;
          }
          ctx.lineWidth = 2.4;
          for (var s = 0; s < N; s++) {
            var p0 = pts[s], p1 = pts[s + 1];
            ctx.strokeStyle = p0.j <= 0 ? '#ff6b6b' : p0.j < 0.35 ? '#ffb703' : '#4cc9f0';
            ctx.beginPath();
            ctx.moveTo(sx(p0.x), sy(p0.y));
            ctx.lineTo(sx(p1.x), sy(p1.y));
            ctx.stroke();
          }

          ctx.fillStyle = 'rgba(232,238,251,0.75)';
          for (var f = 0; f < N; f += 3) {
            var pf = pts[f];
            if (pf.j < 0.35) {
              var r = 1.2 + (0.35 - Math.max(0, pf.j)) * 5;
              ctx.beginPath();
              ctx.arc(sx(pf.x), sy(pf.y) - 4 - (f % 5), r, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          if (state.showNormals) {
            for (var ax = -4; ax <= 4; ax += 2) {
              var aph = k * ax - omega * t;
              var aj = 1 - Q * k * A * Math.sin(aph);
              var apx = ax + Q * A * Math.cos(aph);
              var apy = A * Math.sin(aph);
              var aslope = Math.abs(aj) < 0.05 ? (k * A * Math.cos(aph) >= 0 ? 20 : -20) : (k * A * Math.cos(aph)) / aj;
              var tl = Math.sqrt(1 + aslope * aslope);
              var tx = 1 / tl, ty = aslope / tl;
              var nx = -aslope / tl, ny = 1 / tl;
              var len = 0.85 * scale;
              T.arrow(ctx, sx(apx), sy(apy), sx(apx) + tx * len, sy(apy) - ty * len, 'rgba(255,183,3,0.9)', 1.4);
              T.arrow(ctx, sx(apx), sy(apy), sx(apx) + nx * len, sy(apy) - ny * len, 'rgba(61,220,151,0.95)', 1.6);
            }
          }

          var pph = -omega * t;
          var pj = 1 - Q * k * A * Math.sin(pph);
          var pslope = Math.abs(pj) < 0.05 ? (k * A * Math.cos(pph) >= 0 ? 20 : -20) : (k * A * Math.cos(pph)) / pj;
          var pnx = -pslope, pny = 1;
          var pnl = Math.sqrt(pnx * pnx + pny * pny) || 1;
          pnx /= pnl; pny /= pnl;
          var probeAngle = Math.atan2(pnx, pny) * 180 / Math.PI;
          var probeX = Q * A * Math.cos(pph);
          var probeY = A * Math.sin(pph);
          ctx.strokeStyle = '#e8eefb';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(sx(probeX), sy(probeY), 6, 0, Math.PI * 2); ctx.stroke();

          ctx.textAlign = 'left';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#ffb703';
          ctx.fillText('黄 = 斜率 (1, ∂h/∂x)', 12, 18);
          ctx.fillStyle = '#3ddc97';
          ctx.fillText('绿 = 法线 N', 12, 32);
          ctx.fillStyle = '#ff6b6b';
          ctx.fillText('红 = J ≤ 0 波峰自交', 12, 46);

          stats.k = k; stats.omega = omega; stats.c = omega / k;
          stats.steep = Q * k * A; stats.minJ = minJ; stats.maxSlope = maxSlope;
          stats.probeAngle = probeAngle; stats.foam = foam;
          frameCount++;
          updateReadout();
        }

        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          {
            type: 'slider', name: 'amp', label: '振幅 A', min: 0.1, max: 0.6, step: 0.01, value: state.amp,
            format: function (v) { return T.fmt(v, 2) + ' m'; },
            onInput: function (v) { state.amp = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'waveLen', label: '波长 L', min: 2, max: 8, step: 0.1, value: state.waveLen,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.waveLen = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'chop', label: '陡度 Q', min: 0, max: 1.2, step: 0.02, value: state.chop,
            format: function (v) { return T.fmt(v, 2); },
            onInput: function (v) { state.chop = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'speed', label: '时间倍率', min: 0, max: 2, step: 0.05, value: state.speed,
            format: function (v) { return T.fmt(v, 2) + '×'; },
            onInput: function (v) { state.speed = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'showOrbits', label: '显示轨道椭圆', value: state.showOrbits,
            onInput: function (v) { state.showOrbits = v; },
          },
          {
            type: 'toggle', name: 'showNormals', label: '显示斜率/法线', value: state.showNormals,
            onInput: function (v) { state.showNormals = v; },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo F — Planar reflection step-through (Canvas2D)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-refl-steps-canvas');
        var controlsEl = root.querySelector('#ch20-refl-steps-controls');
        var readoutEl = root.querySelector('#ch20-refl-steps-readout');
        if (!canvas || !controlsEl) return;

        var state = { step: 0, auto: true, camH: 1.6, camDist: 6.0, showClip: true };
        var STEP_NAMES = ['① 镜像相机', '② 渲染到 FBO', '③ 反射矩阵 R', '④ 斜裁剪近平面', '⑤ 主 Pass 采样'];
        var BIAS = new Float32Array([
          0.5, 0, 0, 0,
          0, 0.5, 0, 0,
          0, 0, 0.5, 0,
          0.5, 0.5, 0.5, 1,
        ]);
        var syncing = false;
        var ctl = null;
        var lastAutoStep = -1;
        var frameCount = 0;

        function compute() {
          var eye = [state.camDist, state.camH, 0];
          var mirrorEye = [state.camDist, -state.camH, 0];
          var mirrorView = M4.lookAt(mirrorEye, [0, -1.2, 0], [0, -1, 0]);
          var proj = M4.perspective(T.deg(50), 16 / 9, 0.1, 100);
          var refl = M4.multiply(M4.multiply(BIAS, proj), mirrorView);
          var p = M4.transformPoint(refl, 0, 3.0, 0);
          var uv = [p[0] / p[3], p[1] / p[3]];
          return { eye: eye, mirrorEye: mirrorEye, refl: refl, uv: uv };
        }

        function drawFboPreview(ctx, x, y, w, h, step) {
          ctx.save();
          T.roundRect(ctx, x, y, w, h, 8);
          ctx.fillStyle = 'rgba(10,16,32,0.95)';
          ctx.fill();
          ctx.strokeStyle = step === 1 ? '#ffb703' : 'rgba(255,183,3,0.45)';
          ctx.lineWidth = step === 1 ? 2 : 1;
          ctx.stroke();
          ctx.clip();
          var g = ctx.createLinearGradient(0, y, 0, y + h);
          g.addColorStop(0, '#1a2740');
          g.addColorStop(0.55, '#6b4a3a');
          g.addColorStop(1, '#c98a5a');
          ctx.fillStyle = g;
          ctx.fillRect(x, y, w, h);
          var hy = y + h * 0.42;
          ctx.strokeStyle = 'rgba(76,201,240,0.6)';
          ctx.beginPath(); ctx.moveTo(x, hy); ctx.lineTo(x + w, hy); ctx.stroke();
          ctx.fillStyle = 'rgba(12,18,30,0.85)';
          ctx.fillRect(x + w * 0.55, hy, w * 0.08, h * 0.34);
          ctx.fillRect(x + w * 0.42, hy + h * 0.30, w * 0.34, h * 0.06);
          ctx.fillRect(x + w * 0.72, hy + h * 0.30, w * 0.05, h * 0.22);
          ctx.fillStyle = 'rgba(61,220,151,0.55)';
          ctx.fillRect(x + w * 0.18, hy, w * 0.12, h * 0.26);
          ctx.restore();
          ctx.fillStyle = '#ffb703';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'left';
          ctx.fillText('FBO 反射纹理（上下颠倒）', x + 8, y + 16);
        }

        function draw(ctx, w, h, time) {
          if (state.auto) {
            var autoStep = Math.floor(time / 2.2) % 5;
            if (autoStep !== lastAutoStep) {
              lastAutoStep = autoStep;
              state.step = autoStep;
              if (ctl) {
                syncing = true;
                ctl.set('step', autoStep);
                syncing = false;
              }
              updateReadout();
            }
          }
          var step = state.step;
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.92)';
          ctx.fillRect(0, 0, w, h);

          var planeY = h * 0.62;
          var scale = Math.min((w - 120) / 14, (h * 0.33) / 6);
          var originX = 60;
          function sx(wx) { return originX + wx * scale; }
          function sy(wy) { return planeY - wy * scale; }

          ctx.strokeStyle = 'rgba(147,164,195,0.10)';
          ctx.lineWidth = 1;
          for (var gx = -2; gx <= 14; gx += 2) {
            ctx.beginPath(); ctx.moveTo(sx(gx), 8); ctx.lineTo(sx(gx), h - 8); ctx.stroke();
          }
          for (var gy = -6; gy <= 6; gy += 2) {
            ctx.beginPath(); ctx.moveTo(8, sy(gy)); ctx.lineTo(w - 8, sy(gy)); ctx.stroke();
          }

          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(8, planeY); ctx.lineTo(w - 8, planeY); ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.font = '11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'right';
          ctx.fillText('镜面 y = 0', w - 12, planeY - 6);

          if (state.showClip || step >= 3) {
            ctx.strokeStyle = step === 3 ? '#ffb703' : 'rgba(255,183,3,0.55)';
            ctx.lineWidth = step === 3 ? 2 : 1;
            ctx.setLineDash([6, 4]);
            ctx.beginPath(); ctx.moveTo(8, sy(-0.01)); ctx.lineTo(w - 8, sy(-0.01)); ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#ffb703';
            ctx.fillText('斜裁剪近平面 y = -0.01', w - 12, sy(-0.01) + 14);
          }

          var objX = sx(0), objY = sy(3.0), objGroundY = sy(0);
          ctx.fillStyle = 'rgba(61,220,151,0.18)';
          ctx.strokeStyle = '#3ddc97';
          ctx.lineWidth = 1.5;
          ctx.fillRect(objX - 18, objY, 36, objGroundY - objY);
          ctx.strokeRect(objX - 18, objY, 36, objGroundY - objY);
          ctx.fillStyle = '#3ddc97';
          ctx.textAlign = 'center';
          ctx.fillText('物体', objX, objY - 8);

          ctx.strokeStyle = 'rgba(124,92,255,0.5)';
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(objX - 18, objGroundY, 36, sy(-3.0) - objGroundY);
          ctx.setLineDash([]);

          var camX = sx(state.camDist), camY = sy(state.camH);
          ctx.fillStyle = 'rgba(76,201,240,0.25)';
          ctx.strokeStyle = '#4cc9f0';
          ctx.beginPath(); ctx.arc(camX, camY, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('真实相机 C', camX, camY - 16);

          var mcamX = sx(state.camDist), mcamY = sy(-state.camH);
          if (step === 0) {
            var pulse = 10 + Math.sin(time * 5) * 3;
            ctx.strokeStyle = 'rgba(124,92,255,0.8)';
            ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(mcamX, mcamY, pulse, 0, Math.PI * 2); ctx.stroke();
          }
          ctx.fillStyle = 'rgba(124,92,255,0.25)';
          ctx.strokeStyle = '#7c5cff';
          ctx.beginPath(); ctx.arc(mcamX, mcamY, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#9d8cff';
          ctx.fillText('镜像相机 C′', mcamX, mcamY + 16);

          if (step === 0) {
            T.arrow(ctx, camX + 14, camY, camX + 14, mcamY, 'rgba(124,92,255,0.8)', 1.4);
          }

          var t = state.camH / (state.camH + 3.0);
          var px = state.camDist + t * (0 - state.camDist);
          var pX = sx(px), pY = sy(0);
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(camX, camY); ctx.lineTo(pX, pY); ctx.lineTo(objX, objY); ctx.stroke();
          ctx.strokeStyle = 'rgba(124,92,255,0.8)';
          ctx.setLineDash([5, 4]);
          ctx.beginPath(); ctx.moveTo(mcamX, mcamY); ctx.lineTo(objX, objY); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#ffb703';
          ctx.beginPath(); ctx.arc(pX, pY, step === 2 ? 6 : 4, 0, Math.PI * 2); ctx.fill();
          ctx.fillText('P', pX, pY - 8);

          var fw = Math.min(156, w * 0.34), fh = Math.min(96, h * 0.3);
          var fx = w - fw - 12, fy = 12;
          drawFboPreview(ctx, fx, fy, fw, fh, step);
          if (step === 1) {
            T.arrow(ctx, mcamX + 10, mcamY - 6, fx - 6, fy + fh * 0.5, 'rgba(255,183,3,0.8)', 1.4);
          }
          if (step === 2) {
            T.arrow(ctx, pX, pY - 8, fx - 6, fy + fh * 0.5, 'rgba(255,183,3,0.8)', 1.4);
          }
          if (step === 4) {
            ctx.fillStyle = 'rgba(61,220,151,0.35)';
            ctx.fillRect(objX - 18, planeY + 4, 36, 26);
            ctx.strokeStyle = '#3ddc97';
            ctx.strokeRect(objX - 18, planeY + 4, 36, 26);
            T.arrow(ctx, fx - 6, fy + fh * 0.5, objX + 22, planeY + 16, 'rgba(61,220,151,0.8)', 1.4);
          }

          ctx.textAlign = 'left';
          ctx.fillStyle = 'rgba(19,32,60,0.85)';
          T.roundRect(ctx, 12, 12, Math.min(230, w * 0.5), 30, 6);
          ctx.fill();
          ctx.fillStyle = '#e8eefb';
          ctx.font = '12px ui-monospace, Menlo, monospace';
          ctx.fillText(STEP_NAMES[step], 22, 32);

          frameCount++;
          updateReadout();
        }

        function updateReadout() {
          if (!readoutEl) return;
          var c = compute();
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">当前步骤</span><span class="v">' + STEP_NAMES[state.step] + '</span></span>' +
            '<span class="kv"><span class="k">镜像相机 C′</span><span class="v">(' + T.fmt(c.mirrorEye[0], 2) + ', ' + T.fmt(c.mirrorEye[1], 2) + ', ' + T.fmt(c.mirrorEye[2], 2) + ')</span></span>' +
            '<span class="kv"><span class="k">物体投影 uv</span><span class="v">(' + T.fmt(c.uv[0], 3) + ', ' + T.fmt(c.uv[1], 3) + ')</span></span>' +
            '<span class="kv"><span class="k">裁剪平面</span><span class="v">y = -0.01</span></span>' +
            '<span class="kv"><span class="k">FBO 格式</span><span class="v">RGBA16F + depth24</span></span>' +
            '<span class="kv"><span class="k">更新频率</span><span class="v">每 2 帧</span></span>';
        }

        T.canvas2d(canvas, draw, { animate: true });
        ctl = T.controls(controlsEl, [
          {
            type: 'slider', name: 'step', label: '步骤', min: 0, max: 4, step: 1, value: state.step,
            format: function (v) { return STEP_NAMES[Math.round(v)]; },
            onInput: function (v) {
              state.step = Math.round(v);
              if (!syncing) {
                state.auto = false;
                if (ctl) ctl.set('auto', false);
              }
              updateReadout();
            },
          },
          {
            type: 'toggle', name: 'auto', label: '自动播放', value: state.auto,
            onInput: function (v) { state.auto = v; lastAutoStep = -1; },
          },
          {
            type: 'slider', name: 'camH', label: '相机高度', min: 0.5, max: 5, step: 0.1, value: state.camH,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.camH = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'camDist', label: '相机距离', min: 2, max: 12, step: 0.2, value: state.camDist,
            format: function (v) { return T.fmt(v, 1) + ' m'; },
            onInput: function (v) { state.camDist = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'showClip', label: '显示裁剪平面', value: state.showClip,
            onInput: function (v) { state.showClip = v; },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo G — Backdrop assembly: crane / ship from primitives (Canvas2D)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-assembly-canvas');
        var controlsEl = root.querySelector('#ch20-assembly-controls');
        var readoutEl = root.querySelector('#ch20-assembly-readout');
        if (!canvas || !controlsEl) return;

        var state = { model: 'crane', playing: true, speed: 1.0, progress: 0.0, merged: true };
        var syncing = false;
        var ctl = null;
        var lastSync = 0;
        var frameCount = 0;
        var stats = { total: 0, placed: 0, mats: 0, draws: 0, tris: 0 };

        var MAT_COLORS = {
          concrete: [0.5, 0.5, 0.48],
          steel: [0.42, 0.45, 0.48],
          yellow: [0.78, 0.6, 0.16],
          dark: [0.12, 0.13, 0.15],
          red: [0.62, 0.16, 0.12],
          blue: [0.16, 0.32, 0.62],
          green: [0.16, 0.5, 0.3],
          white: [0.78, 0.78, 0.76],
          glass: [0.25, 0.45, 0.6],
        };

        function craneParts() {
          var p = [];
          function add(mat, x, y, z, w, h, d, start) {
            p.push({ mat: mat, c: [x, y, z], s: [w, h, d], start: start });
          }
          add('concrete', 0, 0.4, 0, 3.2, 0.8, 3.2, 0.0);
          for (var i = 0; i < 4; i++) add('steel', 0, 1.6 + i * 1.6, 0, 0.9, 1.5, 0.9, 0.08 + i * 0.08);
          add('yellow', 0.9, 7.2, 0, 1.6, 1.2, 1.4, 0.42);
          for (var b = 0; b < 4; b++) add('steel', 2.4 + b * 2.0, 7.8, 0, 2.0, 0.5, 0.6, 0.5 + b * 0.06);
          add('concrete', -1.6, 7.2, 0, 1.4, 1.0, 1.6, 0.74);
          add('dark', 8.6, 6.4, 0, 0.12, 2.4, 0.12, 0.8);
          add('yellow', 8.6, 5.0, 0, 0.5, 0.6, 0.5, 0.86);
          add('red', 9.2, 8.2, 0, 0.3, 0.3, 0.3, 0.92);
          return p;
        }

        function shipParts() {
          var p = [];
          function add(mat, x, y, z, w, h, d, start) {
            p.push({ mat: mat, c: [x, y, z], s: [w, h, d], start: start });
          }
          add('dark', 0, 0.6, 0, 10, 1.2, 2.6, 0.0);
          add('steel', 0, 1.5, 0, 9, 0.8, 2.2, 0.08);
          add('steel', 5.2, 1.0, 0, 1.4, 1.4, 1.8, 0.16);
          add('concrete', 0, 2.0, 0, 8.6, 0.2, 2.0, 0.24);
          add('white', -2.5, 3.0, 0, 2.2, 1.8, 1.8, 0.34);
          add('glass', -2.5, 3.3, 0.95, 1.8, 0.5, 0.1, 0.42);
          add('red', -3.8, 3.4, 0, 0.8, 1.6, 0.8, 0.5);
          add('red', 0.2, 2.6, 0, 2.0, 1.0, 1.6, 0.58);
          add('blue', 2.4, 2.6, 0, 2.0, 1.0, 1.6, 0.64);
          add('green', 0.2, 3.6, 0, 2.0, 1.0, 1.6, 0.7);
          add('yellow', 2.4, 3.6, 0, 2.0, 1.0, 1.6, 0.76);
          add('steel', -2.5, 4.4, 0, 0.15, 1.2, 0.15, 0.84);
          add('red', -2.5, 5.1, 0, 0.25, 0.25, 0.25, 0.9);
          return p;
        }

        function project(p) {
          var x = p[0], y = p[1], z = p[2];
          return { x: (x - z) * 0.866, y: (x + z) * 0.5 - y, depth: x + z + y * 0.6 };
        }

        function drawBox(ctx, part, ox, oy, scale, yOff, alpha) {
          var c = part.c, s = part.s;
          var x0 = c[0] - s[0] / 2, x1 = c[0] + s[0] / 2;
          var y0 = c[1] - s[1] / 2 + yOff, y1 = c[1] + s[1] / 2 + yOff;
          var z0 = c[2] - s[2] / 2, z1 = c[2] + s[2] / 2;
          var col = MAT_COLORS[part.mat] || [0.5, 0.5, 0.5];
          var faces = [
            { pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], shade: 1.0 },
            { pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], shade: 0.78 },
            { pts: [[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], shade: 0.6 },
          ];
          for (var f = 0; f < faces.length; f++) {
            var face = faces[f];
            ctx.beginPath();
            for (var k = 0; k < face.pts.length; k++) {
              var q = project(face.pts[k]);
              var px = ox + q.x * scale, py = oy + q.y * scale;
              if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.closePath();
            var r = Math.round(Math.max(0, Math.min(1, col[0] * face.shade)) * 255);
            var g = Math.round(Math.max(0, Math.min(1, col[1] * face.shade)) * 255);
            var b = Math.round(Math.max(0, Math.min(1, col[2] * face.shade)) * 255);
            ctx.fillStyle = 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.18)';
            ctx.lineWidth = 0.6;
            ctx.stroke();
          }
        }

        function draw(ctx, w, h, time, dt) {
          if (state.playing) {
            state.progress += (dt || 0.016) * 0.16 * state.speed;
            if (state.progress > 1.25) state.progress = 0;
            if (ctl && time - lastSync > 0.12) {
              lastSync = time;
              syncing = true;
              ctl.set('progress', Math.min(1, state.progress));
              syncing = false;
            }
          }
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.92)';
          ctx.fillRect(0, 0, w, h);

          var parts = state.model === 'crane' ? craneParts() : shipParts();
          var prog = Math.min(1, state.progress);
          var visible = [];
          var matSet = {};
          for (var i = 0; i < parts.length; i++) {
            if (prog >= parts[i].start) {
              visible.push(parts[i]);
              matSet[parts[i].mat] = true;
            }
          }
          var matCount = Object.keys(matSet).length;

          var minPX = Infinity, maxPX = -Infinity, minPY = Infinity, maxPY = -Infinity;
          for (var bi = 0; bi < parts.length; bi++) {
            var bp = parts[bi];
            for (var bx = 0; bx < 2; bx++) {
              for (var by = 0; by < 2; by++) {
                for (var bz = 0; bz < 2; bz++) {
                  var corner = project([
                    bp.c[0] + (bx ? 1 : -1) * bp.s[0] / 2,
                    bp.c[1] + (by ? 1 : -1) * bp.s[1] / 2,
                    bp.c[2] + (bz ? 1 : -1) * bp.s[2] / 2,
                  ]);
                  if (corner.x < minPX) minPX = corner.x;
                  if (corner.x > maxPX) maxPX = corner.x;
                  if (corner.y < minPY) minPY = corner.y;
                  if (corner.y > maxPY) maxPY = corner.y;
                }
              }
            }
          }
          var spanX = Math.max(0.001, maxPX - minPX);
          var spanY = Math.max(0.001, maxPY - minPY);
          var availH = Math.max(80, h - 84);
          var scale = Math.min((w - 40) / spanX, availH / spanY);
          var ox = w / 2 - ((minPX + maxPX) / 2) * scale;
          var oy = 60 + availH / 2 - ((minPY + maxPY) / 2) * scale;

          ctx.strokeStyle = 'rgba(147,164,195,0.10)';
          ctx.lineWidth = 1;
          for (var gx = -6; gx <= 6; gx += 2) {
            var a = project([gx, 0, -4]), b = project([gx, 0, 4]);
            ctx.beginPath(); ctx.moveTo(ox + a.x * scale, oy + a.y * scale); ctx.lineTo(ox + b.x * scale, oy + b.y * scale); ctx.stroke();
          }
          for (var gz = -4; gz <= 4; gz += 2) {
            var c1 = project([-6, 0, gz]), c2 = project([6, 0, gz]);
            ctx.beginPath(); ctx.moveTo(ox + c1.x * scale, oy + c1.y * scale); ctx.lineTo(ox + c2.x * scale, oy + c2.y * scale); ctx.stroke();
          }

          visible.sort(function (a, b) {
            var pa = project(a.c), pb = project(b.c);
            return pa.depth - pb.depth;
          });
          for (var v = 0; v < visible.length; v++) {
            var part = visible[v];
            var t = Math.max(0, Math.min(1, (prog - part.start) / 0.08));
            var ease = 1 - Math.pow(1 - t, 3);
            var yOff = (1 - ease) * 3.0;
            drawBox(ctx, part, ox, oy, scale, yOff, 0.25 + 0.75 * ease);
          }

          if (state.merged) {
            ctx.textAlign = 'left';
            ctx.font = '10px ui-monospace, Menlo, monospace';
            var ly = 18;
            ctx.fillStyle = '#93a4c3';
            ctx.fillText('材质桶（合并后每个桶 1 次 draw call）', 12, ly);
            ly += 16;
            var keys = Object.keys(matSet);
            for (var m = 0; m < keys.length && m < 7; m++) {
              var mc = MAT_COLORS[keys[m]] || [0.5, 0.5, 0.5];
              ctx.fillStyle = 'rgb(' + Math.round(mc[0] * 255) + ',' + Math.round(mc[1] * 255) + ',' + Math.round(mc[2] * 255) + ')';
              ctx.fillRect(12, ly - 8, 10, 10);
              ctx.fillStyle = '#b9c9e6';
              ctx.fillText(keys[m], 28, ly);
              ly += 14;
            }
          }

          var barW = Math.min(220, w - 24);
          ctx.fillStyle = 'rgba(147,164,195,0.18)';
          ctx.fillRect(12, h - 18, barW, 6);
          ctx.fillStyle = '#4cc9f0';
          ctx.fillRect(12, h - 18, barW * prog, 6);

          stats.total = parts.length;
          stats.placed = visible.length;
          stats.mats = matCount;
          stats.draws = state.merged ? matCount : visible.length;
          stats.tris = visible.length * 12;
          frameCount++;
          updateReadout();
        }

        function updateReadout() {
          if (!readoutEl) return;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">模型</span><span class="v">' + (state.model === 'crane' ? '岸桥吊机' : '货船') + '</span></span>' +
            '<span class="kv"><span class="k">已装配</span><span class="v">' + stats.placed + ' / ' + stats.total + '</span></span>' +
            '<span class="kv"><span class="k">材质数</span><span class="v">' + stats.mats + '</span></span>' +
            '<span class="kv"><span class="k">draw calls</span><span class="v ' + (state.merged ? 'good' : 'warn') + '">' + stats.draws + (state.merged ? '（合并）' : '（逐零件）') + '</span></span>' +
            '<span class="kv"><span class="k">三角形</span><span class="v">' + stats.tris + '</span></span>' +
            '<span class="kv"><span class="k">进度</span><span class="v">' + T.fmt(Math.min(1, state.progress) * 100, 0) + '%</span></span>';
        }

        T.canvas2d(canvas, draw, { animate: true });
        ctl = T.controls(controlsEl, [
          {
            type: 'select', name: 'model', label: '模型', value: state.model,
            options: [
              { value: 'crane', label: '岸桥吊机' },
              { value: 'ship', label: '货船' },
            ],
            onInput: function (v) { state.model = v; state.progress = 0; updateReadout(); },
          },
          {
            type: 'toggle', name: 'playing', label: '自动装配', value: state.playing,
            onInput: function (v) { state.playing = v; },
          },
          {
            type: 'slider', name: 'speed', label: '速度', min: 0.2, max: 2, step: 0.1, value: state.speed,
            format: function (v) { return T.fmt(v, 1) + '×'; },
            onInput: function (v) { state.speed = v; },
          },
          {
            type: 'slider', name: 'progress', label: '装配进度', min: 0, max: 1, step: 0.01, value: state.progress,
            format: function (v) { return T.fmt(v * 100, 0) + '%'; },
            onInput: function (v) {
              if (!syncing) {
                state.progress = v;
                state.playing = false;
                if (ctl) ctl.set('playing', false);
              }
              updateReadout();
            },
          },
          {
            type: 'toggle', name: 'merged', label: '按材质合并', value: state.merged,
            onInput: function (v) { state.merged = v; updateReadout(); },
          },
        ]);
        updateReadout();
      })();

      // ---------------------------------------------------------------------
      // Demo H — Rotated collision boxes: single AABB vs split pieces (Canvas2D)
      // ---------------------------------------------------------------------
      (function () {
        var canvas = root.querySelector('#ch20-collision-canvas');
        var controlsEl = root.querySelector('#ch20-collision-controls');
        var readoutEl = root.querySelector('#ch20-collision-readout');
        if (!canvas || !controlsEl) return;

        var PROPS = {
          container40: { label: '集装箱 40ft', w: 12.19, d: 2.44 },
          jersey_barrier: { label: '水泥护栏', w: 3.0, d: 0.6 },
          forklift: { label: '叉车', w: 2.2, d: 1.1 },
          light_mast: { label: '灯杆', w: 0.5, d: 0.5 },
        };
        var state = { prop: 'container40', yaw: 0.6, split: true, shrink: true, navGrid: true, autoRotate: false };
        var syncing = false;
        var ctl = null;
        var lastSync = 0;
        var frameCount = 0;
        var stats = { pieces: 0, singleArea: 0, splitArea: 0, actualArea: 0, blocked: 0 };

        function rotPoint(cx, cz, yaw) {
          var c = Math.cos(yaw), s = Math.sin(yaw);
          return [cx * c + cz * s, -cx * s + cz * c];
        }

        function computeBoxes() {
          var prop = PROPS[state.prop];
          var hw = prop.w / 2, hd = prop.d / 2;
          var corners = [
            rotPoint(-hw, -hd, state.yaw),
            rotPoint(hw, -hd, state.yaw),
            rotPoint(hw, hd, state.yaw),
            rotPoint(-hw, hd, state.yaw),
          ];
          var minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (var i = 0; i < 4; i++) {
            if (corners[i][0] < minX) minX = corners[i][0];
            if (corners[i][0] > maxX) maxX = corners[i][0];
            if (corners[i][1] < minZ) minZ = corners[i][1];
            if (corners[i][1] > maxZ) maxZ = corners[i][1];
          }
          var single = { minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ };
          var rotated = Math.abs(Math.sin(2 * state.yaw)) > 0.2;
          var pieces = [];
          if (state.split && rotated) {
            var dx = prop.w, dz = prop.d;
            var axis = dx >= dz ? 0 : 2;
            var long = Math.max(dx, dz);
            var short = Math.max(0.25, Math.min(dx, dz));
            var count = Math.min(10, Math.max(1, Math.round(long / short)));
            if (count > 1) {
              for (var k = 0; k < count; k++) {
                var lminX = -hw, lmaxX = hw, lminZ = -hd, lmaxZ = hd;
                if (axis === 0) {
                  lminX = -hw + (prop.w * k) / count;
                  lmaxX = -hw + (prop.w * (k + 1)) / count;
                } else {
                  lminZ = -hd + (prop.d * k) / count;
                  lmaxZ = -hd + (prop.d * (k + 1)) / count;
                }
                var pc = [
                  rotPoint(lminX, lminZ, state.yaw),
                  rotPoint(lmaxX, lminZ, state.yaw),
                  rotPoint(lmaxX, lmaxZ, state.yaw),
                  rotPoint(lminX, lmaxZ, state.yaw),
                ];
                var pminX = Infinity, pmaxX = -Infinity, pminZ = Infinity, pmaxZ = -Infinity;
                for (var q = 0; q < 4; q++) {
                  if (pc[q][0] < pminX) pminX = pc[q][0];
                  if (pc[q][0] > pmaxX) pmaxX = pc[q][0];
                  if (pc[q][1] < pminZ) pminZ = pc[q][1];
                  if (pc[q][1] > pmaxZ) pmaxZ = pc[q][1];
                }
                if (state.shrink) {
                  var sx = (pmaxX - pminX) * 0.07;
                  var sz = (pmaxZ - pminZ) * 0.07;
                  pminX += sx; pmaxX -= sx; pminZ += sz; pmaxZ -= sz;
                }
                pieces.push({ minX: pminX, maxX: pmaxX, minZ: pminZ, maxZ: pmaxZ });
              }
            }
          }
          if (!pieces.length) {
            var b = { minX: single.minX, maxX: single.maxX, minZ: single.minZ, maxZ: single.maxZ };
            if (state.shrink && rotated) {
              var sx2 = (b.maxX - b.minX) * 0.07;
              var sz2 = (b.maxZ - b.minZ) * 0.07;
              b.minX += sx2; b.maxX -= sx2; b.minZ += sz2; b.maxZ -= sz2;
            }
            pieces.push(b);
          }
          return { prop: prop, corners: corners, single: single, pieces: pieces, rotated: rotated };
        }

        function draw(ctx, w, h, time, dt) {
          if (state.autoRotate) {
            state.yaw += (dt || 0.016) * 0.45;
            if (state.yaw > Math.PI / 2) state.yaw -= Math.PI / 2;
            if (ctl && time - lastSync > 0.12) {
              lastSync = time;
              syncing = true;
              ctl.set('yaw', state.yaw);
              syncing = false;
            }
          }
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = 'rgba(8,12,24,0.92)';
          ctx.fillRect(0, 0, w, h);

          var data = computeBoxes();
          var prop = data.prop;
          var span = Math.max(prop.w, prop.d) * 1.5 + 2.0;
          var scale = Math.min((w - 50) / span, (h - 50) / span);
          var cx = w / 2, cy = h / 2;
          function sx(wx) { return cx + wx * scale; }
          function sy(wz) { return cy + wz * scale; }

          var gridStep = state.navGrid ? 0.5 : 1.0;
          var half = Math.ceil(span / 2 / gridStep) * gridStep;
          ctx.strokeStyle = 'rgba(147,164,195,0.10)';
          ctx.lineWidth = 1;
          for (var gx = -half; gx <= half + 1e-6; gx += gridStep) {
            ctx.beginPath(); ctx.moveTo(sx(gx), sy(-half)); ctx.lineTo(sx(gx), sy(half)); ctx.stroke();
          }
          for (var gz = -half; gz <= half + 1e-6; gz += gridStep) {
            ctx.beginPath(); ctx.moveTo(sx(-half), sy(gz)); ctx.lineTo(sx(half), sy(gz)); ctx.stroke();
          }

          var s = data.single;
          var blocked = 0;
          if (state.navGrid) {
            var boxes = data.pieces;
            var cell = 0.5;
            var ix0 = Math.floor((s.minX - cell) / cell), ix1 = Math.ceil((s.maxX + cell) / cell);
            var iz0 = Math.floor((s.minZ - cell) / cell), iz1 = Math.ceil((s.maxZ + cell) / cell);
            for (var iz = iz0; iz < iz1; iz++) {
              for (var ix = ix0; ix < ix1; ix++) {
                var wx = (ix + 0.5) * cell, wz = (iz + 0.5) * cell;
                var hit = false;
                for (var bi = 0; bi < boxes.length; bi++) {
                  var bb = boxes[bi];
                  if (wx >= bb.minX && wx <= bb.maxX && wz >= bb.minZ && wz <= bb.maxZ) { hit = true; break; }
                }
                if (hit) {
                  blocked++;
                  ctx.fillStyle = 'rgba(255,107,107,0.16)';
                  ctx.fillRect(sx(ix * cell), sy(iz * cell), cell * scale, cell * scale);
                }
              }
            }
          }

          ctx.strokeStyle = 'rgba(255,107,107,0.9)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(sx(s.minX), sy(s.minZ), (s.maxX - s.minX) * scale, (s.maxZ - s.minZ) * scale);
          ctx.setLineDash([]);

          if (state.split && data.pieces.length > 1) {
            for (var pi = 0; pi < data.pieces.length; pi++) {
              var pb = data.pieces[pi];
              ctx.fillStyle = 'rgba(61,220,151,0.12)';
              ctx.fillRect(sx(pb.minX), sy(pb.minZ), (pb.maxX - pb.minX) * scale, (pb.maxZ - pb.minZ) * scale);
              ctx.strokeStyle = 'rgba(61,220,151,0.9)';
              ctx.lineWidth = 1.2;
              ctx.strokeRect(sx(pb.minX), sy(pb.minZ), (pb.maxX - pb.minX) * scale, (pb.maxZ - pb.minZ) * scale);
            }
          }

          ctx.beginPath();
          for (var ci = 0; ci < 4; ci++) {
            var px = sx(data.corners[ci][0]), py = sy(data.corners[ci][1]);
            if (ci === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(76,201,240,0.18)';
          ctx.fill();
          ctx.strokeStyle = '#4cc9f0';
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.textAlign = 'left';
          ctx.font = '10px ui-monospace, Menlo, monospace';
          ctx.fillStyle = '#4cc9f0';
          ctx.fillText('蓝 = 真实旋转轮廓', 12, 18);
          ctx.fillStyle = '#ff6b6b';
          ctx.fillText('红虚线 = 单 AABB', 12, 32);
          ctx.fillStyle = '#3ddc97';
          ctx.fillText('绿 = 切块 AABB', 12, 46);

          var singleArea = (s.maxX - s.minX) * (s.maxZ - s.minZ);
          var splitArea = 0;
          for (var ai = 0; ai < data.pieces.length; ai++) {
            var ab = data.pieces[ai];
            splitArea += (ab.maxX - ab.minX) * (ab.maxZ - ab.minZ);
          }
          stats.pieces = data.pieces.length;
          stats.singleArea = singleArea;
          stats.splitArea = splitArea;
          stats.actualArea = prop.w * prop.d;
          stats.blocked = blocked;
          frameCount++;
          updateReadout();
        }

        function updateReadout() {
          if (!readoutEl) return;
          var singleWaste = stats.actualArea > 0 ? (stats.singleArea - stats.actualArea) / stats.actualArea * 100 : 0;
          var splitWaste = stats.actualArea > 0 ? (stats.splitArea - stats.actualArea) / stats.actualArea * 100 : 0;
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">道具</span><span class="v">' + PROPS[state.prop].label + '</span></span>' +
            '<span class="kv"><span class="k">偏航角</span><span class="v">' + T.fmt(state.yaw * 180 / Math.PI, 1) + '°</span></span>' +
            '<span class="kv"><span class="k">切块数</span><span class="v">' + stats.pieces + '</span></span>' +
            '<span class="kv"><span class="k">单 AABB 面积</span><span class="v">' + T.fmt(stats.singleArea, 1) + ' m²</span></span>' +
            '<span class="kv"><span class="k">切块总面积</span><span class="v">' + T.fmt(stats.splitArea, 1) + ' m²</span></span>' +
            '<span class="kv"><span class="k">空白占比</span><span class="v ' + (splitWaste < singleWaste ? 'good' : 'warn') + '">' + T.fmt(singleWaste, 0) + '% → ' + T.fmt(splitWaste, 0) + '%</span></span>' +
            '<span class="kv"><span class="k">阻挡导航格</span><span class="v">' + stats.blocked + '</span></span>';
        }

        T.canvas2d(canvas, draw, { animate: true });
        ctl = T.controls(controlsEl, [
          {
            type: 'select', name: 'prop', label: '道具', value: state.prop,
            options: [
              { value: 'container40', label: '集装箱 40ft' },
              { value: 'jersey_barrier', label: '水泥护栏' },
              { value: 'forklift', label: '叉车' },
              { value: 'light_mast', label: '灯杆' },
            ],
            onInput: function (v) { state.prop = v; updateReadout(); },
          },
          {
            type: 'slider', name: 'yaw', label: '偏航角 yaw', min: 0, max: 1.5708, step: 0.01, value: state.yaw,
            format: function (v) { return T.fmt(v * 180 / Math.PI, 0) + '°'; },
            onInput: function (v) {
              state.yaw = v;
              if (!syncing) {
                state.autoRotate = false;
                if (ctl) ctl.set('autoRotate', false);
              }
              updateReadout();
            },
          },
          {
            type: 'toggle', name: 'split', label: '切块 AABB', value: state.split,
            onInput: function (v) { state.split = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'shrink', label: '收缩 7%', value: state.shrink,
            onInput: function (v) { state.shrink = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'navGrid', label: '导航网格 0.5 m', value: state.navGrid,
            onInput: function (v) { state.navGrid = v; updateReadout(); },
          },
          {
            type: 'toggle', name: 'autoRotate', label: '自动旋转', value: state.autoRotate,
            onInput: function (v) { state.autoRotate = v; },
          },
        ]);
        updateReadout();
      })();
    },
  });
})();
