/**
 * Chapter 24 — Saltline in practice: game loop, input, HUD and reactive UI.
 *
 * Saltline is a procedural port FPS built with Rasen (gfx + reactive-signals +
 * dom). This chapter explains the industry-standard concepts first, then shows
 * how Saltline implements them.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  // ---------------------------------------------------------------------------
  // Shared helpers
  // ---------------------------------------------------------------------------

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function damp(a, b, lambda, dt) { return a + (b - a) * (1 - Math.exp(-lambda * dt)); }
  function fmt(n, d) { return T.fmt(n, d === undefined ? 2 : d); }

  function kv(k, v, cls) {
    return (
      '<span class="kv"><span class="k">' + T.escapeHtml(k) + '</span>' +
      '<span class="v' + (cls ? ' ' + cls : '') + '">' + T.escapeHtml(v) + '</span></span>'
    );
  }

  function setReadout(el, html) {
    if (el) el.innerHTML = html;
  }

  function virtualTransform(ctx, w, h, vw, vh, pad) {
    var p = pad === undefined ? 8 : pad;
    var s = Math.min((w - p * 2) / vw, (h - p * 2) / vh);
    var ox = (w - vw * s) / 2;
    var oy = (h - vh * s) / 2;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(s, s);
    return { s: s, ox: ox, oy: oy };
  }

  function drawText(ctx, text, x, y, color, font, align) {
    ctx.fillStyle = color || '#c3d0e6';
    ctx.font = font || '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  // ---------------------------------------------------------------------------
  // SVG helpers
  // ---------------------------------------------------------------------------

  function svgDefs(id, color) {
    return (
      '<defs><marker id="' + id + '" viewBox="0 0 10 10" refX="9" refY="5" ' +
      'markerWidth="7" markerHeight="7" orient="auto-start-reverse">' +
      '<path d="M0,0 L10,5 L0,10 z" fill="' + color + '"/></marker></defs>'
    );
  }

  function svgBox(x, y, w, h, title, sub, color, fill) {
    var cx = x + w / 2;
    var ty = sub ? y + h / 2 - 3 : y + h / 2 + 4;
    var out =
      '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="10" ' +
      'fill="' + (fill || 'rgba(19,32,60,0.75)') + '" stroke="' + color + '" stroke-opacity="0.6"/>' +
      '<text x="' + cx + '" y="' + ty + '" fill="#e8eefb" font-size="12" text-anchor="middle">' +
      T.escapeHtml(title) + '</text>';
    if (sub) {
      out +=
        '<text x="' + cx + '" y="' + (y + h / 2 + 13) + '" fill="#93a4c3" font-size="9.5" ' +
        'text-anchor="middle">' + T.escapeHtml(sub) + '</text>';
    }
    return out;
  }

  function svgArrow(x1, y1, x2, y2, color, markerId, dashed) {
    return (
      '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" ' +
      'stroke="' + color + '" stroke-width="1.5"' +
      (dashed ? ' stroke-dasharray="5 4"' : '') +
      ' marker-end="url(#' + markerId + ')"/>'
    );
  }

  function svgText(x, y, text, color, size, anchor) {
    return (
      '<text x="' + x + '" y="' + y + '" fill="' + (color || '#93a4c3') + '" ' +
      'font-size="' + (size || 10) + '" text-anchor="' + (anchor || 'middle') + '">' +
      T.escapeHtml(text) + '</text>'
    );
  }

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var LOOP_SVG =
    '<svg viewBox="0 0 640 250" width="100%" role="img" aria-label="Saltline 帧循环管线">' +
    svgDefs('ch24-loop-arrow', '#4cc9f0') +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgBox(10, 12, 170, 48, 'main.tsx heartbeat', 'runFrames(rafSchedule())', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(230, 12, 170, 48, 'runtime.update(dt)', 'time.frame++ · frameTick++', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(450, 12, 180, 48, 'game.update(step)', '状态机：title/intro/playing/...', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgArrow(182, 36, 226, 36, '#4cc9f0', 'ch24-loop-arrow') +
    svgArrow(402, 36, 446, 36, '#4cc9f0', 'ch24-loop-arrow') +
    svgBox(230, 82, 170, 44, 'active ? 模拟阶段', 'player · weapon · enemies', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgArrow(540, 62, 540, 104, '#3ddc97', 'ch24-loop-arrow') +
    '<polyline points="540,104 402,104" fill="none" stroke="#3ddc97" stroke-width="1.5" marker-end="url(#ch24-loop-arrow)"/>' +
    svgText(320, 146, '每帧固定顺序（guard() 隔离异常；paused 时跳过模拟）', '#93a4c3', 10) +
    svgBox(10, 160, 62, 46, '输入', 'update', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(80, 160, 62, 46, '流程', 'update', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(150, 160, 62, 46, '玩家', 'update', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(220, 160, 62, 46, '武器', 'update', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgBox(290, 160, 62, 46, '敌人', 'update', '#ff6b6b', 'rgba(255,107,107,0.10)') +
    svgBox(360, 160, 62, 46, '特效', 'update', '#f472b6', 'rgba(244,114,182,0.10)') +
    svgBox(430, 160, 62, 46, '音频', 'update', '#93a4c3', 'rgba(147,164,195,0.10)') +
    svgBox(500, 160, 62, 46, 'HUD', 'update', '#7ee0ff', 'rgba(126,224,255,0.10)') +
    svgBox(570, 160, 60, 46, '清帧', 'endFrame', '#c9b8ff', 'rgba(201,184,255,0.10)') +
    '<g stroke="#4cc9f0" stroke-width="1.2" fill="none" marker-end="url(#ch24-loop-arrow)">' +
    '<line x1="73" y1="183" x2="78" y2="183"/><line x1="143" y1="183" x2="148" y2="183"/>' +
    '<line x1="213" y1="183" x2="218" y2="183"/><line x1="283" y1="183" x2="288" y2="183"/>' +
    '<line x1="353" y1="183" x2="358" y2="183"/><line x1="423" y1="183" x2="428" y2="183"/>' +
    '<line x1="493" y1="183" x2="498" y2="183"/><line x1="563" y1="183" x2="568" y2="183"/>' +
    '</g>' +
    svgText(320, 232, '渲染解耦：gfx canvas 读取 cameraConfig()，通过 frameTick.value 每帧重新订阅相机', '#93a4c3', 10) +
    '</g></svg>';

  var FLOW_SVG =
    '<svg viewBox="0 0 640 300" width="100%" role="img" aria-label="Saltline 游戏状态机">' +
    svgDefs('ch24-flow-arrow', '#4cc9f0') +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgBox(40, 30, 110, 44, 'title', '标题/过场', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(230, 30, 110, 44, 'intro', '3.5s / 1.3s', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(420, 30, 120, 44, 'playing', '模拟运行', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(420, 130, 120, 44, 'paused', '菜单 + 暂停', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgBox(230, 220, 110, 44, 'dead', '1.5s 后菜单', '#ff6b6b', 'rgba(255,107,107,0.10)') +
    svgBox(40, 220, 120, 44, 'complete', '3.3s 后结算', '#f472b6', 'rgba(244,114,182,0.10)') +
    svgArrow(152, 52, 226, 52, '#4cc9f0', 'ch24-flow-arrow') +
    svgText(189, 42, 'deploy', '#bfe9ff', 9) +
    svgArrow(342, 52, 416, 52, '#4cc9f0', 'ch24-flow-arrow') +
    svgText(379, 42, '3.5s / skip', '#bfe9ff', 9) +
    svgArrow(470, 76, 470, 126, '#ffb703', 'ch24-flow-arrow') +
    svgText(440, 115, 'Esc / blur', '#ffb703', 9) +
    svgArrow(510, 130, 510, 78, '#3ddc97', 'ch24-flow-arrow') +
    svgText(548, 104, 'resume', '#3ddc97', 9) +
    svgArrow(440, 76, 330, 216, '#ff6b6b', 'ch24-flow-arrow') +
    svgText(390, 190, 'player:dead', '#ff6b6b', 9) +
    svgArrow(430, 76, 150, 216, '#f472b6', 'ch24-flow-arrow') +
    svgText(240, 190, 'extraction', '#f472b6', 9) +
    svgArrow(285, 220, 285, 78, '#4cc9f0', 'ch24-flow-arrow') +
    svgText(315, 150, 'retry', '#bfe9ff', 9) +
    svgArrow(100, 220, 250, 78, '#4cc9f0', 'ch24-flow-arrow') +
    svgText(200, 160, 'redeploy', '#bfe9ff', 9) +
    svgArrow(420, 152, 340, 76, '#ffb703', 'ch24-flow-arrow') +
    svgText(350, 135, 'restart', '#ffb703', 9) +
    svgText(320, 288, 'setState() 只在状态变化时 emit game:state；stateTimer 驱动延迟转场', '#93a4c3', 10) +
    '</g></svg>';

  var INPUT_SVG =
    '<svg viewBox="0 0 640 270" width="100%" role="img" aria-label="Saltline 输入管线">' +
    svgDefs('ch24-input-arrow', '#4cc9f0') +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgBox(10, 14, 140, 40, '键盘', 'keydown / keyup', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(10, 64, 140, 40, '鼠标', 'mousedown / mousemove', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(10, 114, 140, 40, '触屏', 'touchstart / move / end', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(10, 164, 140, 40, '手柄', 'pollGamepad(dt)', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgBox(190, 14, 150, 70, 'sources 集合', 'key / mouse / touch / pad', '#4cc9f0', 'rgba(19,32,60,0.75)') +
    svgBox(190, 104, 150, 70, 'setAction()', '任一源按住即 down', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(380, 14, 120, 86, 'downSet', '持续按住', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(380, 118, 120, 86, 'pressedSet', '只存活一帧', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgBox(520, 14, 110, 190, 'update(dt)', 'move · look · fire', '#7ee0ff', 'rgba(126,224,255,0.10)') +
    svgArrow(152, 34, 186, 44, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(152, 84, 186, 58, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(152, 134, 186, 72, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(152, 184, 186, 80, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(265, 84, 265, 100, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(342, 120, 376, 56, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(342, 150, 376, 160, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(502, 56, 516, 80, '#4cc9f0', 'ch24-input-arrow') +
    svgArrow(502, 160, 516, 130, '#4cc9f0', 'ch24-input-arrow') +
    svgBox(190, 214, 440, 34, 'endFrame()', '清空 pressedSet 与 look 增量；下一帧重新开始', '#c9b8ff', 'rgba(201,184,255,0.10)') +
    svgText(320, 264, '指针锁定失败 → drag 模式；触屏 → touch 模式；手柄摇杆先过死区再归一化', '#93a4c3', 10) +
    '</g></svg>';

  var HUD_SVG =
    '<svg viewBox="0 0 640 260" width="100%" role="img" aria-label="Saltline 响应式 HUD 绑定">' +
    svgDefs('ch24-hud-arrow', '#4cc9f0') +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgBox(10, 14, 170, 70, 'hud.update(dt)', '缓存 lastHp / lastAmmo / lastTapeX', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(10, 104, 170, 70, '事件 → hud 方法', 'hitmarker / feedItem / warn', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(200, 14, 210, 160, 'signals (ref)', 'hp · ammo · reserve · objective', '#3ddc97', 'rgba(61,220,151,0.10)') +
    '<text x="305" y="132" fill="#93a4c3" font-size="9.5" text-anchor="middle">relays · heading · tapeX · hitSeq</text>' +
    svgBox(430, 14, 200, 160, 'Hud (DOM)', 'computed / each / when 读取 signal', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgArrow(182, 49, 196, 70, '#4cc9f0', 'ch24-hud-arrow') +
    svgArrow(182, 139, 196, 110, '#4cc9f0', 'ch24-hud-arrow') +
    svgArrow(412, 94, 426, 94, '#4cc9f0', 'ch24-hud-arrow') +
    svgBox(220, 196, 410, 44, '读取即订阅 · 写入只通知依赖它的节点', 'computed 缓存派生值；each 渲染列表；when 条件渲染', '#c9b8ff', 'rgba(201,184,255,0.10)') +
    svgText(320, 254, '每帧只写“变化了”的 signal，避免整棵 DOM 每帧重绘', '#93a4c3', 10) +
    '</g></svg>';

  var SETTINGS_SVG =
    '<svg viewBox="0 0 640 260" width="100%" role="img" aria-label="Saltline 设置持久化流程">' +
    svgDefs('ch24-set-arrow', '#4cc9f0') +
    '<g font-family="ui-monospace, Menlo, monospace">' +
    svgBox(10, 14, 140, 44, 'Menus', 'slider / select / toggle', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(180, 14, 140, 44, 'menus setters', 'setSens / setVolume', '#7c5cff', 'rgba(124,92,255,0.12)') +
    svgBox(350, 14, 130, 44, 'settings 对象', 'quality · sens · fov', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(510, 14, 120, 44, 'applySettings', '立即生效', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgArrow(152, 36, 176, 36, '#4cc9f0', 'ch24-set-arrow') +
    svgArrow(322, 36, 346, 36, '#4cc9f0', 'ch24-set-arrow') +
    svgArrow(482, 36, 506, 36, '#4cc9f0', 'ch24-set-arrow') +
    svgBox(510, 86, 120, 54, '子系统', 'input · audio', '#ffb703', 'rgba(255,183,3,0.10)') +
    svgArrow(570, 60, 570, 82, '#ffb703', 'ch24-set-arrow') +
    svgBox(350, 86, 130, 54, 'saveSettings', 'JSON.stringify', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgArrow(415, 60, 415, 82, '#4cc9f0', 'ch24-set-arrow') +
    svgBox(180, 86, 140, 54, 'localStorage', 'saltline.settings.v1', '#f472b6', 'rgba(244,114,182,0.10)') +
    svgArrow(348, 113, 324, 113, '#f472b6', 'ch24-set-arrow') +
    svgBox(10, 170, 170, 60, 'loadSettings()', 'JSON.parse + try/catch', '#4cc9f0', 'rgba(76,201,240,0.10)') +
    svgBox(210, 170, 180, 60, '校验 + 钳制', 'sens · volume · fov · quality', '#3ddc97', 'rgba(61,220,151,0.10)') +
    svgBox(440, 170, 190, 60, '默认值兜底', 'DEFAULT_SETTINGS', '#93a4c3', 'rgba(147,164,195,0.10)') +
    svgArrow(200, 140, 160, 170, '#f472b6', 'ch24-set-arrow') +
    svgArrow(182, 200, 206, 200, '#4cc9f0', 'ch24-set-arrow') +
    svgArrow(436, 200, 394, 200, '#93a4c3', 'ch24-set-arrow', true) +
    svgText(415, 190, '缺失/非法', '#93a4c3', 8.5) +
    svgText(320, 252, '存储键带版本号；读取时永远不信任 localStorage 里的内容', '#93a4c3', 10) +
    '</g></svg>';

  // ---------------------------------------------------------------------------
  // Code excerpts (real excerpts from examples/saltline)
  // ---------------------------------------------------------------------------

  var CODE_HEARTBEAT = [
    'runFrames(rafSchedule(), (dtMs) => {',
    '  const now = performance.now()',
    '  const frameMs = lastFrameNow ? now - lastFrameNow : 0',
    '  lastFrameNow = now',
    '  dynRes.update(frameMs)',
    '  applyResolution()',
    '  const dt = Math.min(dtMs / 1000, 0.05)',
    '  time.value += dt',
    '  if (showcaseView) showcaseView.update?.(dt)',
    '  else gameUpdate(dt)',
    '  surfaceEnv.exposure = exposure.value',
    '  window.__frames++',
    '  if (window.__frames === 2) window.__ready = true',
    '})',
  ].join('\n');

  var CODE_RUNTIME_UPDATE = [
    '  // `Effects.update` is a class method that reads `this`; bind it once instead',
    '  // of allocating a closure every frame.',
    '  const fxUpdate = fx.update.bind(fx)',
    '',
    '  function update(dt: number): void {',
    '    const step = params.dt ? +params.dt : dt',
    '    time.dt = step',
    '    time.t += step',
    '    time.real = performance.now() / 1000',
    '    time.frame++',
    '    frameTick.value++',
    '    guard(\'input\', input.update, step)',
    '    let active = false',
    '    try {',
    '      active =',
    '        game.update(step) !== false &&',
    '        game.state !== \'title\' &&',
    '        game.state !== \'paused\'',
    '    } catch (error) {',
    '      if (!updateErrors.game) {',
    '        updateErrors.game = 1',
    '        console.error(',
    '          `[loop] game.update threw: ${(error as Error)?.stack || String(error)}`',
    '        )',
    '      }',
    '    }',
    '    if (active) {',
    '      guard(\'player\', player.update, step)',
    '      guard(\'weapon\', weapon.update, step)',
    '      guard(\'enemies\', enemies.update, step)',
    '    }',
    '    const interior = level.interiorBoxes && level.interiorBoxes[0]',
    '    if (interior) {',
    '      const p = camera.eye',
    '      const inside =',
    '        p.x > interior.min.x &&',
    '        p.x < interior.max.x &&',
    '        p.z > interior.min.z &&',
    '        p.z < interior.max.z &&',
    '        p.y < interior.max.y',
    '      weaponWetness +=',
    '        ((inside ? 0.3 : 1) - weaponWetness) *',
    '        Math.min(1, step * (inside ? 0.25 : 0.6))',
    '      guard(\'wetness\', weapon.setWetness, weaponWetness)',
    '    }',
    '    if (game.state !== \'paused\') {',
    '      guard(\'fx\', fxUpdate, step, camera.eye)',
    '      guard(\'ground\', ground.update, step)',
    '      guard(\'level\', level.update, step)',
    '      guard(\'backdrop\', backdrop.update, step)',
    '    }',
    '    guard(\'audio\', audio.update, step)',
    '    guard(\'hud\', hud.update, step)',
    '    if (params.noweapon) weapon.setVisible(false)',
    '    guard(\'input-end\', input.endFrame)',
  ].join('\n');

  var CODE_FLOW_SETSTATE = [
    '  function setState(next: GameState): void {',
    '    const prev = flow.state',
    '    if (next === prev) return',
    '    flow.state = next',
    '    stateTimer = 0',
    '    context.events.emit(\'game:state\', { state: next, prev })',
    '  }',
  ].join('\n');

  var CODE_FLOW_UPDATE = [
    '      case \'playing\': {',
    '        run.time += dt',
    '        post.fade = damp(post.fade || 0, 0, 6, dt)',
    '        if (pauseGuard > 0) pauseGuard -= dt',
    '        if (input.pressed(\'pause\')) {',
    '          pauseGame()',
    '          return false',
    '        }',
    '        updateObjectives(dt)',
    '        if (flow.state !== \'playing\') return true',
    '        updateWaves(dt)',
    '        run.alertT = Math.max(0, run.alertT - dt)',
    '        run.waveHot = Math.max(0, run.waveHot - dt)',
    '        const alive = aliveCount()',
    '        if (run.waveHot > 0 && alive === 0 && !run.queue.length && run.waveHot < 24) {',
    '          run.waveHot = 0',
    '        }',
    '        const intensity =',
    '          run.allCut || run.queue.length || (run.waveHot > 0 && alive > 0)',
    '            ? 1',
    '            : run.alertT > 0 || (alive > 0 && nearEnemy(26))',
    '              ? 0.6',
    '              : 0.15',
    '        if (intensity !== run.intensity) {',
    '          run.intensity = intensity',
    '          safeCall(context.audio, \'setIntensity\', intensity)',
    '        }',
    '        if (',
    '          input.mode === \'lock\' &&',
    '          !input.locked &&',
    '          !input.touch &&',
    '          !context.params.shot &&',
    '          !context.params.autostart',
    '        ) {',
    '          lockHintDelay -= dt',
    '          if (lockHintDelay <= 0) {',
    '            lockHintDelay = 2',
    '            hud.message(input.describeMode(), 2.6)',
    '          }',
    '        } else {',
    '          lockHintDelay = 0.8',
    '        }',
    '        if (!run.lowSaid && player.alive && player.health < 30) {',
    '          run.lowSaid = true',
    '          hud.radio(RADIO_LINES.low, 3)',
    '        }',
    '        return true',
    '      }',
    '      case \'paused\':',
    '        if (pauseGuard > 0) pauseGuard -= dt',
    '        else if (input.pressed(\'pause\')) {',
    '          if (!menus.closePanel()) resumeGame(false)',
    '        }',
    '        return false',
    '      case \'dead\':',
    '        post.saturation = damp(post.saturation ?? 1, 0.12, 2.2, dt)',
    '        post.fade = damp(post.fade || 0, 0.55, 1.4, dt)',
    '        if (stateTimer > 1.5 && menus.getScreen() !== \'dead\') {',
    '          menus.show(\'dead\')',
    '          safeCall(context.audio, \'setIntensity\', 0.15)',
    '        }',
    '        return true',
    '      case \'complete\':',
    '        post.fade = damp(post.fade || 0, 0.72, 0.9, dt)',
    '        post.saturation = damp(post.saturation ?? 1, baseSaturation * 0.7, 1, dt)',
    '        if (stateTimer > 3.3 && menus.getScreen() !== \'complete\') {',
    '          menus.show(\'complete\')',
    '          safeCall(context.audio, \'setIntensity\', 0.15)',
    '        }',
    '        return true',
  ].join('\n');

  var CODE_INPUT_SETACTION = [
    '  function setAction(',
    '    source: \'key\' | \'mouse\' | \'touch\' | \'pad\',',
    '    action: string | null,',
    '    on: boolean',
    '  ): void {',
    '    if (!action) return',
    '    const set = sources[source]',
    '    if (on) {',
    '      if (set.has(action)) return',
    '      set.add(action)',
    '      if (!downSet.has(action)) {',
    '        downSet.add(action)',
    '        pressedSet.add(action)',
    '      }',
    '    } else {',
    '      if (!set.delete(action)) return',
    '      if (',
    '        !sources.key.has(action) &&',
    '        !sources.mouse.has(action) &&',
    '        !sources.touch.has(action) &&',
    '        !sources.pad.has(action)',
    '      ) {',
    '        downSet.delete(action)',
    '      }',
    '    }',
    '  }',
  ].join('\n');

  var CODE_INPUT_UPDATE = [
    '  function update(dt: number): void {',
    '    ensureCanvas()',
    '    pollGamepad(dt)',
    '    if (lockRequestedAt && performance.now() - lockRequestedAt > 1200 && !state.locked) {',
    '      lockFailed()',
    '    }',
    '    if (state.mode === \'drag\' && gameplay && dragMoved && !state.locked) {',
    '      const turnX =',
    '        dragX < 0.12 ? -(0.12 - dragX) / 0.12 : dragX > 0.88 ? (dragX - 0.88) / 0.12 : 0',
    '      const turnY =',
    '        dragY < 0.1 ? -(0.1 - dragY) / 0.1 : dragY > 0.9 ? (dragY - 0.9) / 0.1 : 0',
    '      state.look.dx += turnX * 2.4 * dt * state.sensitivity',
    '      state.look.dy += turnY * 1.2 * dt * state.sensitivity * (state.invertY ? -1 : 1)',
    '    }',
    '',
    '    let moveX = 0',
    '    let moveY = 0',
    '    let sprint = false',
    '    if (gameplay) {',
    '      moveX = (downSet.has(\'right\') ? 1 : 0) - (downSet.has(\'left\') ? 1 : 0)',
    '      moveY = (downSet.has(\'forward\') ? 1 : 0) - (downSet.has(\'back\') ? 1 : 0)',
    '      sprint = downSet.has(\'sprint\')',
    '      if (stickId >= 0) {',
    '        moveX += stickX',
    '        moveY += stickY',
    '        if (Math.hypot(stickX, stickY) > 0.93 && stickY > 0.8) sprint = true',
    '      }',
    '      moveX += padMoveX',
    '      moveY += padMoveY',
    '      const len = Math.hypot(moveX, moveY)',
    '      if (len > 1) {',
    '        moveX /= len',
    '        moveY /= len',
    '      }',
    '      const turnX = (downSet.has(\'turnR\') ? 1 : 0) - (downSet.has(\'turnL\') ? 1 : 0)',
    '      const turnY = (downSet.has(\'turnD\') ? 1 : 0) - (downSet.has(\'turnU\') ? 1 : 0)',
    '      if (turnX) state.look.dx += turnX * TURN_SPEED * dt',
    '      if (turnY) state.look.dy += turnY * TURN_SPEED * 0.6 * dt',
    '    }',
    '    state.move.x = moveX',
    '    state.move.y = moveY',
    '    state.fire = gameplay && downSet.has(\'fire\')',
    '    state.ads = gameplay && (downSet.has(\'ads\') || adsToggle.value)',
    '    state.sprint = gameplay && sprint',
    '    state.crouch = gameplay && downSet.has(\'crouch\')',
    '  }',
    '',
    '  function endFrame(): void {',
    '    pressedSet.clear()',
    '    state.look.dx = 0',
    '    state.look.dy = 0',
    '  }',
  ].join('\n');

  var CODE_COMBAT_SHOT = [
    '    playerShot(origin, dir, { damage = 28, range = 300 } = {}) {',
    '      stats.shots++',
    '      const wall = context.physics.raycast(origin, dir, range)',
    '      const enemyHit = context.enemies.raycast(origin, dir, wall ? wall.dist : range)',
    '      if (enemyHit) {',
    '        stats.hits++',
    '        const multiplier = enemyHit.part === \'weak\' ? 2.2 : 1',
    '        const killed =',
    '          damageEnemy(',
    '            enemyHit.enemy,',
    '            damage * multiplier,',
    '            enemyHit.point,',
    '            dir,',
    '            enemyHit.part',
    '          ) === true',
    '        const impact: ImpactResult = {',
    '          point: enemyHit.point,',
    '          normal: enemyHit.normal || { x: -dir.x, y: -dir.y, z: -dir.z },',
    '          dist: enemyHit.dist,',
    '          surface: \'enemy\',',
    '          enemy: enemyHit.enemy,',
    '          part: enemyHit.part,',
    '          dir,',
    '          from: \'player\',',
    '          killed,',
    '        }',
    '        context.events.emit(\'impact\', impact)',
    '        context.events.emit(\'player:hitEnemy\', {',
    '          enemy: enemyHit.enemy,',
    '          part: enemyHit.part,',
    '          killed,',
    '          weak: enemyHit.part === \'weak\',',
    '        })',
    '        return impact',
    '      }',
    '      if (wall) {',
    '        const impact: ImpactResult = {',
    '          point: wall.point,',
    '          normal: wall.normal,',
    '          dist: wall.dist,',
    '          surface: wall.surface,',
    '          enemy: null,',
    '          dir,',
    '          from: \'player\',',
    '        }',
    '        context.events.emit(\'impact\', impact)',
    '        return impact',
    '      }',
    '      return null',
    '    },',
  ].join('\n');

  var CODE_PLAYER_MOVE = [
    '    let speedTarget = PLAYER_MOVEMENT.walk',
    '    if (player.crouching) speedTarget = PLAYER_MOVEMENT.crouch',
    '    else if (wantsSprint) speedTarget = PLAYER_MOVEMENT.sprint',
    '    speedTarget = lerp(speedTarget, Math.min(speedTarget, PLAYER_MOVEMENT.ads), player.ads)',
    '    if (moveY < 0) speedTarget *= lerp(1, 0.82, -moveY)',
    '',
    '    const sinYaw = Math.sin(player.yaw)',
    '    const cosYaw = Math.cos(player.yaw)',
    '    moveTarget.x = (moveX * cosYaw - moveY * sinYaw) * speedTarget',
    '    moveTarget.y = 0',
    '    moveTarget.z = (-moveX * sinYaw - moveY * cosYaw) * speedTarget',
    '',
    '    const accel = player.onGround',
    '      ? moving',
    '        ? PLAYER_MOVEMENT.accelGround',
    '        : PLAYER_MOVEMENT.decelGround',
    '      : moving',
    '        ? PLAYER_MOVEMENT.accelAir',
    '        : 0.6',
    '    let dx = moveTarget.x - player.vel.x',
    '    let dz = moveTarget.z - player.vel.z',
    '    if (!player.onGround && !moving) {',
    '      dx = -player.vel.x',
    '      dz = -player.vel.z',
    '    }',
    '    const deltaLen = Math.hypot(dx, dz)',
    '    const maxDelta = accel * dt',
    '    if (deltaLen <= maxDelta || deltaLen < 1e-6) {',
    '      if (player.onGround || moving) {',
    '        player.vel.x = moveTarget.x',
    '        player.vel.z = moveTarget.z',
    '      }',
    '    } else {',
    '      player.vel.x += (dx / deltaLen) * maxDelta',
    '      player.vel.z += (dz / deltaLen) * maxDelta',
    '    }',
    '',
    '    coyote = player.onGround ? PLAYER_MOVEMENT.coyote : Math.max(0, coyote - dt)',
    '    jumpBuffer =',
    '      enabled && input.pressed(\'jump\')',
    '        ? PLAYER_MOVEMENT.jumpBuffer',
    '        : Math.max(0, jumpBuffer - dt)',
    '    if (jumpBuffer > 0 && coyote > 0 && (!player.crouching || canStand())) {',
    '      player.vel.y = JUMP_SPEED',
    '      jumpBuffer = 0',
    '      coyote = 0',
    '      player.onGround = false',
    '      player.crouching = false',
    '      capsuleHeight = PLAYER_MOVEMENT.standHeight',
    '      context.events.emit(\'player:jump\', { pos: player.pos })',
    '    }',
    '',
    '    player.vel.y -= PLAYER_MOVEMENT.gravity * dt * 0.5',
    '    if (player.vel.y < -40) player.vel.y = -40',
    '',
    '    const preVy = player.vel.y',
    '    const result =',
    '      context.physics.moveCapsule(',
    '        player.pos,',
    '        player.vel,',
    '        dt,',
    '        PLAYER_DIMENSIONS.radius,',
    '        capsuleHeight,',
    '        wasOnGround',
    '      ) || { onGround: false, hitWall: false, hitCeil: false, surface: \'concrete\' }',
    '    if (!result.onGround) player.vel.y -= PLAYER_MOVEMENT.gravity * dt * 0.5',
    '',
    '    player.pos.x = clamp(player.pos.x, WORLD_BOUNDS.min.x + 0.4, WORLD_BOUNDS.max.x - 0.4)',
    '    player.pos.z = clamp(player.pos.z, WORLD_BOUNDS.min.z + 0.4, WORLD_BOUNDS.max.z - 0.4)',
  ].join('\n');

  var CODE_HUD_PROJECT = [
    'export function projectPoint(',
    '  camera: CameraState,',
    '  point: Vec3,',
    '  width: number,',
    '  height: number,',
    '  out?: ProjectedPoint',
    '): ProjectedPoint {',
    '  const relX = point.x - camera.eye.x',
    '  const relY = point.y - camera.eye.y',
    '  const relZ = point.z - camera.eye.z',
    '  const local = rotateByQuatConj(camera.quaternion, relX, relY, relZ)',
    '  const tanY = Math.tan((camera.fov * Math.PI) / 360)',
    '  const tanX = tanY * (width / Math.max(1, height))',
    '  const denom = -local.z',
    '  const safe = Math.abs(denom) < 1e-4 ? (denom < 0 ? -1e-4 : 1e-4) : denom',
    '  const result = out ?? { x: 0, y: 0, behind: false }',
    '  result.x = local.x / (safe * tanX)',
    '  result.y = local.y / (safe * tanY)',
    '  result.behind = local.z > 0',
    '  return result',
    '}',
  ].join('\n');

  var CODE_HUD_CACHE = [
    '      const nextTapeX = Math.round((compassWidth / 2 - (headingDeg - HUD_NX) * HUD_TX) * 2) / 2',
    '      if (nextTapeX !== lastTapeX) {',
    '        lastTapeX = nextTapeX',
    '        tapeX.value = nextTapeX',
    '      }',
    '      const roundedHeading = Math.round(headingDeg) % 360',
    '      if (roundedHeading !== lastHead) {',
    '        lastHead = roundedHeading',
    '        heading.value = roundedHeading',
    '      }',
  ].join('\n');

  var CODE_HUD_VIEW = [
    '  const objectiveText = computed(() =>',
    '    hud.objective.value.slice(0, hud.objectiveShown.value)',
    '  )',
    '  const relayText = computed(() => `${hud.relaysDone.value}/${hud.relaysTotal.value}`)',
    '  return (',
    '    <div ref={el} class={objClass(hud)}>',
    '      <div class="h-k">Objective</div>',
    '      <div class="h-obj-t">{objectiveText}</div>',
    '      <div class={relaysClass(hud)}>',
    '        <span>Relays</span>',
    '        {each(hud.relayPips, (pip) => (',
    '          <i class={relayPipClass(hud, pip)}></i>',
    '        ))}',
    '        <b>{relayText}</b>',
    '      </div>',
    '    </div>',
    '  )',
  ].join('\n');

  var CODE_HUD_VIEW_COMPUTED = [
    '  const headingText = computed(() => String(hud.heading.value).padStart(3, \'0\'))',
    '  const hpText = computed(() => String(hud.hp.value))',
    '  const ammoText = computed(() => String(hud.ammo.value).padStart(2, \'0\'))',
    '  const reserveText = computed(() => String(hud.reserve.value).padStart(3, \'0\'))',
    '  const tapeStyle = computed(() => ({',
    '    transform: `translate3d(${hud.tapeX.value}px,0,0)`,',
    '  }))',
  ].join('\n');

  var CODE_MENUS_LOAD = [
    'export function loadSettings(): Settings {',
    '  const out: Settings = { ...DEFAULT_SETTINGS }',
    '  try {',
    '    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || \'null\') as Partial<Settings> | null',
    '    if (raw && typeof raw === \'object\') {',
    '      if (raw.quality === \'auto\' || QUALITY_NAMES.includes(raw.quality as string)) {',
    '        out.quality = raw.quality as string',
    '      }',
    '      if (Number.isFinite(raw.sens)) out.sens = Math.min(3, Math.max(0.2, raw.sens as number))',
    '      out.invertY = !!raw.invertY',
    '      if (Number.isFinite(raw.volume)) out.volume = Math.min(1, Math.max(0, raw.volume as number))',
    '      if (Number.isFinite(raw.fov)) out.fov = Math.min(95, Math.max(60, raw.fov as number))',
    '    }',
    '  } catch {',
    '    // ignore',
    '  }',
    '  return out',
    '}',
    '',
    'export function saveSettings(settings: Settings): void {',
    '  try {',
    '    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))',
    '  } catch {',
    '    // ignore',
    '  }',
    '}',
  ].join('\n');

  var CODE_MENUS_APPLY = [
    '  function applySettings(which?: string): void {',
    '    if (!which || which === \'sens\') context.input.sensitivity = settings.sens',
    '    if (!which || which === \'invertY\') context.input.invertY = settings.invertY',
    '    if (!which || which === \'volume\') {',
    '      try {',
    '        context.audio.setVolume(settings.volume)',
    '      } catch (error) {',
    '        console.error(error)',
    '      }',
    '    }',
    '    if (!which || which === \'fov\') {',
    '      if (context.player && context.player.setFov) context.player.setFov(settings.fov)',
    '    }',
    '    if (',
    '      which === \'quality\' ||',
    '      (!which &&',
    '        settings.quality !== \'auto\' &&',
    '        !context.params.shot &&',
    '        !context.params.q &&',
    '        settings.quality !== context.quality.name)',
    '    ) {',
    '      const preset = QUALITY_PRESETS[settings.quality]',
    '      if (preset) {',
    '        try {',
    '          if (context.render && context.render.setQuality) {',
    '            context.render.setQuality({ ...preset })',
    '          } else {',
    '            Object.assign(context.quality, preset)',
    '          }',
    '        } catch (error) {',
    '          console.error(\'[game] setQuality failed\', error)',
    '        }',
    '      }',
    '    }',
    '    updateQNote()',
    '  }',
  ].join('\n');

  var CODE_MENUS_SETTER = [
    '    setSens(value) {',
    '      settings.sens = value',
    '      syncSettingsRefs()',
    '      applySettings(\'sens\')',
    '      saveSettings(settings)',
    '    },',
  ].join('\n');

  var CODE_TOUCH = [
    '    const touch = event.changedTouches[0]',
    '    if (action === \'fire\' && touch) {',
    '      fireId = touch.identifier',
    '      lastX = touch.clientX',
    '      lastY = touch.clientY',
    '    }',
    '    input.touchButton(action, true)',
    '  }',
    '',
    '  const onEnd = (event: TouchEvent): void => {',
    '    event.preventDefault()',
    '    event.stopPropagation()',
    '    if (action === \'ads\') return',
    '    if (action === \'fire\') {',
    '      let found = false',
    '      for (const touch of Array.from(event.changedTouches)) {',
    '        if (touch.identifier === fireId) found = true',
    '      }',
    '      if (!found) return',
    '      fireId = -1',
    '    }',
    '    input.touchButton(action, false)',
    '  }',
    '',
    '  const onMove = (event: TouchEvent): void => {',
    '    event.preventDefault()',
    '    if (action !== \'fire\') return',
    '    for (const touch of Array.from(event.changedTouches)) {',
    '      if (touch.identifier === fireId) {',
    '        input.touchLookDelta(touch.clientX - lastX, touch.clientY - lastY)',
    '        lastX = touch.clientX',
    '        lastY = touch.clientY',
    '      }',
    '    }',
    '  }',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-game-ui',
    num: '24',
    group: 'Saltline 实战',
    title: 'Saltline 实战：游戏循环、输入、HUD 与响应式 UI',
    subtitle: '渲染之外，一个可玩的 FPS 还需要帧循环、状态机、输入映射、命中判定、角色控制器、响应式 HUD、设置持久化和触屏控制。先讲通用做法，再看 Saltline 的选择。',

    render: function () {
      return (
        '<style>' +
        '#ch-saltline-game-ui .formula { white-space: normal; }' +
        '#ch-saltline-game-ui .demo-body .controls .btn { width: 100%; text-align: left; }' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-game-ui .demo-body .controls .btn { text-align: center; }' +
        '  #ch-saltline-game-ui .formula { font-size: 11px; line-height: 1.7; }' +
        '}' +
        '</style>' +

        '<div class="prose">' +
        '<p>前面几章讲的是 <strong>gfx 怎么把画面画出来</strong>。但一个能玩的游戏还需要另一层：<strong>游戏循环</strong>决定每帧按什么顺序推进哪些系统；<strong>状态机</strong>决定什么时候可以操作、什么时候暂停、什么时候结算；<strong>输入</strong>把键盘、鼠标、触屏、手柄统一成动作；<strong>战斗与角色控制器</strong>把输入变成命中、位移和碰撞；<strong>HUD 与菜单</strong>把状态用响应式信号映射到 DOM。</p>' +
        '<p>Saltline 是一个用 Rasen 重写的程序化港口 FPS：<code>@rasenjs/gfx</code> 负责 3D 渲染，<code>@rasenjs/reactive-signals</code> 负责 HUD/菜单状态，<code>@rasenjs/dom</code> 负责把组件挂到 DOM。本章按<strong>行业标准概念 → 数学 → Saltline 的实现选择</strong>的顺序展开。Saltline 只是这些标准的一种实现，不是规则本身。</p>' +
        '</div>' +

        '<div class="grid-3">' +
        '<div class="card"><div class="card-tag">loop</div><h4>游戏循环</h4><p>每帧采样输入、推进模拟、更新 UI、渲染。可变 dt、固定步长累加器、dt 钳制是三种常见策略。</p><div class="src-ref">src/main.tsx · src/runtime.ts · src/scene.tsx</div></div>' +
        '<div class="card"><div class="card-tag">flow</div><h4>状态机</h4><p>title → intro → playing ↔ paused；playing → dead / complete。状态变化通过事件广播。</p><div class="src-ref">src/flow.ts</div></div>' +
        '<div class="card"><div class="card-tag">input</div><h4>输入映射</h4><p>事件更新状态快照，循环轮询快照；down 持续、pressed 只存活一帧；多来源合并。</p><div class="src-ref">src/player/input.ts · src/ui/TouchControls.tsx</div></div>' +
        '<div class="card"><div class="card-tag">combat</div><h4>Hitscan 命中</h4><p>从相机沿准星发射射线，取最近交点；弱点倍率 2.2；爆炸按距离衰减。</p><div class="src-ref">src/player/combat.ts</div></div>' +
        '<div class="card"><div class="card-tag">player</div><h4>角色控制器</h4><p>目标速度 + 最大加速度、半重力步进、土狼时间、跳跃缓冲、蹲下站起检测。</p><div class="src-ref">src/player/player.ts</div></div>' +
        '<div class="card"><div class="card-tag">ui</div><h4>HUD / 菜单 / 触屏</h4><p>signal → computed/each/when → DOM；设置写入 localStorage 并在读取时校验钳制。</p><div class="src-ref">src/ui/hud.ts · Hud.tsx · menus.ts · Menus.tsx · TouchControls.tsx</div></div>' +
        '</div>' +

        // ---------------------------------------------------------------------
        // 1. Game loop
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>1. 游戏循环：dt、固定步长与累加器</h3>' +
        '<p><strong>通用做法：</strong>实时游戏的主循环每帧做四件事：<em>采样输入 → 按 dt 推进模拟 → 更新 UI → 渲染</em>。难点在于 <code>dt</code>（这一帧距离上一帧过了多久）并不稳定：显示器刷新率、浏览器调度、切后台都会让它变化。常见有三种策略：</p>' +
        '<ul>' +
        '<li><strong>可变步长（variable timestep）：</strong>直接用真实 <code>dt</code> 积分。实现最简单，但物理结果依赖帧率；一次卡顿产生的大 <code>dt</code> 可能让角色穿墙或数值发散。</li>' +
        '<li><strong>固定步长（fixed timestep）：</strong>把真实时间累加进累加器 <code>acc</code>，每次消耗固定步长 <code>h</code> 推进模拟；渲染时可以用剩余比例 <code>α = acc / h</code> 做插值。结果确定、稳定，代价是要管理累加器和子步上限。</li>' +
        '<li><strong>钳制（clamp）：</strong>把 <code>dt</code> 限制在最大值以内（例如 50 ms）。切标签页回来时不会一次跳完几秒；但钳制只是止血，不解决帧率相关的物理差异。</li>' +
        '</ul>' +
        '<p>积分本身也有讲究。最朴素的显式欧拉用旧速度更新位置；<strong>半隐式欧拉</strong>先用加速度更新速度，再用新速度更新位置，对重力、弹簧这类系统更稳定。Saltline 的玩家重力甚至把一步拆成两半：移动前减 <code>g·dt/2</code>，移动后如果仍在空中再减 <code>g·dt/2</code>，让碰撞求解前后的速度更对称。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">显式欧拉：</span> p<sub>n+1</sub> = p<sub>n</sub> + v<sub>n</sub> &middot; &Delta;t &nbsp;&nbsp; v<sub>n+1</sub> = v<sub>n</sub> + a &middot; &Delta;t</div>' +
        '<div><span class="hl">半隐式欧拉：</span> v<sub>n+1</sub> = v<sub>n</sub> + a &middot; &Delta;t &nbsp;&nbsp; p<sub>n+1</sub> = p<sub>n</sub> + v<sub>n+1</sub> &middot; &Delta;t</div>' +
        '<div><span class="hl">固定步长累加器：</span> acc &larr; acc + &Delta;t；while acc &ge; h：step(h)，acc &larr; acc &minus; h；&alpha; = acc / h</div>' +
        '<div><span class="hl">钳制：</span> &Delta;t = min(&Delta;t<sub>raw</sub>, 0.05 s) &nbsp;&nbsp; <span class="hl2">螺旋死亡：</span>若单步耗时 &gt; h，积压会越滚越大 → 限制子步数并丢弃积压</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/main.tsx</code> 用 <code>@rasenjs/animation</code> 的 <code>runFrames(rafSchedule(), ...)</code> 驱动心跳。<code>rafSchedule()</code> 是一次性帧源（每帧重新订阅），<code>runFrames</code> 在闭包里维护上一帧时间并计算 <code>dtMs</code>（内部上限 100 ms），主循环再把它钳制到 <code>0.05 s</code>。随后调用 <code>gameUpdate(dt)</code>（由 <code>src/scene.tsx</code> 导出，内部就是 <code>getGame().update(dt)</code>），也就是 <code>runtime.update(dt)</code>。</p>' +
        '<p><code>runtime.update</code> 的顺序是固定的：时间记账 → <code>frameTick.value++</code>（让 gfx 的响应式相机每帧重新求值）→ <code>input.update</code> → <code>game.update</code>（状态机）→ 如果处于可模拟状态，再更新 <code>player</code>、<code>weapon</code>、<code>enemies</code> → 非暂停时更新 <code>fx</code>（用预先 <code>fx.update.bind(fx)</code> 的引用，避免每帧建闭包）、<code>ground</code>、<code>level</code>、<code>backdrop</code> → <code>audio</code> → <code>hud</code> → <code>input.endFrame()</code>。每个阶段都包在 <code>guard()</code> 里：某个子系统抛异常只记录一次日志，不会把整个循环打死。</p>' +
        '<p>注意 <code>game.update</code> 的返回值：<code>title</code> 和 <code>paused</code> 返回 <code>false</code>，于是玩家/武器/敌人这些模拟阶段被跳过；但 <code>hud.update</code> 和 <code>input.endFrame</code> 仍然执行，保证 UI 和输入边沿状态不会卡住。渲染则完全解耦：gfx 的 <code>&lt;canvas&gt;</code> 读取 <code>cameraConfig()</code>，而 <code>cameraConfig()</code> 读取 <code>frameTick.value</code>，所以相机每帧都会重新计算。</p>' +
        '</div>' +

        '<div class="diagram">' + LOOP_SVG +
        '<div class="diagram-caption">Saltline 帧循环：main.tsx 心跳 → runtime.update 固定阶段顺序 → gfx 响应式相机</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>游戏循环时间线：可变 dt vs 固定步长</h3><span class="demo-hint">Canvas2D · 帧预算与累加器</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-loop-canvas"></canvas>' +
        '<div class="stage-caption"><span>每列 = 一帧；高度 = dt；色块 = 各阶段耗时</span><span id="ch24-loop-status">运行中</span></div></div>' +
        '<div class="controls" id="ch24-loop-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-loop-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>拖动 <strong>帧间隔 dt</strong> 模拟卡顿，切换三种模式观察区别：可变模式下每列高度直接等于 dt；固定步长模式下累加器把时间切成固定 <code>h</code> 的子步，列上会标出 <code>×N</code>；钳制模式下超过 50 ms 的帧会被压到 50 ms。把 <code>h</code> 调得很小、<code>dt</code> 调得很大，就能看到“螺旋保护”丢弃积压。</p>' +
        '</div>' +

        T.code(CODE_HEARTBEAT, { file: 'examples/saltline/src/main.tsx', lines: '52-65', title: '心跳：runFrames + dt 钳制' }) +
        T.code(CODE_RUNTIME_UPDATE, { file: 'examples/saltline/src/runtime.ts', lines: '498-552 (trimmed)', title: '每帧固定阶段顺序 + guard()' }) +

        '<div class="callout tip"><div class="callout-title">诊断与首帧就绪</div>' +
        '<p><code>src/diagnostics.ts</code> 在启动时初始化 <code>window.__frames</code>、<code>window.__ready</code>、<code>window.__fatal</code>、<code>window.__errors</code>，监听全局 <code>error</code> 并包装 <code>console.error</code> 把错误收集到 <code>__errors</code>；<code>showFatalError()</code> 会在 <code>#app</code> 里插入 <code>#fatal</code> 节点显示启动失败信息。心跳里 <code>window.__frames === 2</code> 时把 <code>__ready</code> 置为 <code>true</code>，测试和基准模式据此判断首帧是否已经跑起来。</p></div>' +

        // ---------------------------------------------------------------------
        // 2. Flow state machine
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>2. 状态机：title → intro → playing ↔ paused → dead / complete</h3>' +
        '<p><strong>通用做法：</strong>游戏流程通常用<strong>有限状态机（FSM）</strong>描述：一组状态、一组触发事件、一张转移表，以及可选的守卫条件（guard）和进入/退出动作。状态机的好处是把“现在能不能操作”“暂停时哪些系统继续跑”“死亡后多久弹菜单”这些问题集中到一处，而不是散落在各个系统里用布尔标志互相判断。</p>' +
        '<p>Saltline 的状态集合是 <code>title | intro | playing | paused | dead | complete</code>。几个容易忽略的细节：</p>' +
        '<ul>' +
        '<li><strong>暂停守卫：</strong><code>pauseGuard = 0.35</code> 秒。按下 Esc 暂停后，同一个按键的后续事件不会立刻把游戏恢复；<code>paused</code> 状态下要等守卫结束才响应 <code>pause</code>。</li>' +
        '<li><strong>失焦暂停：</strong>指针锁定丢失（<code>input:lock</code> 且 <code>locked=false</code>）或页面 <code>visibilitychange</code> 变隐藏时，如果正在 <code>playing</code> 就自动暂停。</li>' +
        '<li><strong>延迟转场：</strong><code>dead</code> 状态先让后处理把饱和度/淡出拉低，1.5 秒后才显示死亡菜单；<code>complete</code> 3.3 秒后才显示结算。转场期间 <code>update</code> 仍返回 <code>true</code>，让后处理继续动画。</li>' +
        '<li><strong>事件广播：</strong><code>setState</code> 只在状态真正变化时 emit <code>game:state</code>，音频等系统订阅这个事件即可同步。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="diagram">' + FLOW_SVG +
        '<div class="diagram-caption">Saltline 游戏状态机：实线为正常转移，标注了触发事件与延迟</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>状态机演练：哪些转移是合法的？</h3><span class="demo-hint">Canvas2D · 点击按钮触发事件</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-flow-canvas"></canvas>' +
        '<div class="stage-caption"><span>高亮节点 = 当前状态；箭头 = 合法转移</span><span>非法转移会闪红提示</span></div></div>' +
        '<div class="controls" id="ch24-flow-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-flow-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>先点“部署 deploy”进入 <code>intro</code>，等 3.5 秒自动进入 <code>playing</code>（或点“跳过 intro”）。在 <code>playing</code> 下可以暂停、死亡、完成；在 <code>paused</code> 下只能继续或重开；在 <code>dead</code> / <code>complete</code> 下只能重试/重新部署。试着在 <code>title</code> 下点“暂停”，观察非法转移提示。</p>' +
        '</div>' +

        T.code(CODE_FLOW_SETSTATE, { file: 'examples/saltline/src/flow.ts', lines: '327-333', title: 'setState：只在变化时广播' }) +
        T.code(CODE_FLOW_UPDATE, { file: 'examples/saltline/src/flow.ts', lines: '1000-1069', title: 'update(dt) 的 switch：playing / paused / dead / complete' }) +

        // ---------------------------------------------------------------------
        // 3. Input
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>3. 输入：事件驱动 + 每帧轮询 + 动作映射</h3>' +
        '<p><strong>通用做法：</strong>浏览器输入是<strong>事件驱动</strong>的（<code>keydown</code>、<code>keyup</code>、<code>mousedown</code>、<code>touchstart</code>、<code>pointerlockchange</code>…），而游戏模拟是<strong>每帧轮询</strong>的。标准做法是两层：事件回调只负责更新一份“输入状态快照”；游戏循环每帧读快照，而不是在事件回调里直接改游戏对象。这样同一帧内多个事件会被合并，模拟顺序也可预测。</p>' +
        '<p>另外两个常见概念：</p>' +
        '<ul>' +
        '<li><strong>动作映射（action mapping）：</strong>物理按键（<code>KeyW</code>、<code>Space</code>、鼠标左键、手柄 A）映射到语义动作（<code>forward</code>、<code>jump</code>、<code>fire</code>）。改键位只改映射表，游戏逻辑只认动作名。</li>' +
        '<li><strong>边沿检测：</strong><code>down(action)</code> 表示“当前按住”，<code>pressed(action)</code> 表示“这一帧刚按下”。<code>pressed</code> 在每帧末尾清空，所以跳跃、交互、暂停这类一次性动作不会因为按住而重复触发。</li>' +
        '</ul>' +
        '<p>Saltline 还处理了多来源合并：键盘、鼠标、触屏、手柄各自维护一个 <code>Set</code>；只要任意一个来源还按着，动作就保持 <code>down</code>；只有所有来源都松开才从 <code>downSet</code> 删除。指针锁定（Pointer Lock）是 FPS 鼠标视角的常用方案；如果浏览器拒绝或环境不支持（例如嵌入式浏览器），Saltline 会退到 <strong>drag 模式</strong>：鼠标移动直接转视角，鼠标停在屏幕边缘时持续转向。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">手柄死区重映射：</span> d&prime; = sign(v) &middot; max(0, |v| &minus; 0.16) / 0.84</div>' +
        '<div><span class="hl">摇杆钳制：</span> 若 |d| &gt; R：d &larr; d &middot; R / |d|；归一化 stick = d / R（R = 58 px）</div>' +
        '<div><span class="hl">移动向量归一化：</span> 若 |m| &gt; 1：m &larr; m / |m|（斜向不会比直向快 &radic;2 倍）</div>' +
        '<div><span class="hl">鼠标视角：</span> &Delta;yaw = &minus;dx &middot; 0.0021 &middot; sensitivity &middot; lookScale；&Delta;pitch = &minus;dy &middot; 0.0021 &middot; sensitivity &middot; (invertY ? &minus;1 : 1) &middot; lookScale（开镜 lookScale = 0.6）</div>' +
        '<div><span class="hl">触屏冲刺：</span> |stick| &gt; 0.93 且 stick<sub>y</sub> &gt; 0.8</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/player/input.ts</code> 的 <code>KEY_BINDINGS</code> 把 <code>event.code</code> 映射到动作名；<code>setAction(source, action, on)</code> 维护四个来源集合与 <code>downSet</code>/<code>pressedSet</code>；<code>update(dt)</code> 每帧计算 <code>move</code>、<code>look</code>、<code>fire</code>、<code>ads</code>、<code>sprint</code>、<code>crouch</code>；<code>endFrame()</code> 清空 <code>pressedSet</code> 和 <code>look</code> 增量。窗口失焦时 <code>clearAll()</code> 防止按键“卡住”。</p>' +
        '</div>' +

        '<div class="diagram">' + INPUT_SVG +
        '<div class="diagram-caption">输入管线：事件 → 来源集合 → down/pressed → update(dt) → 玩家/武器；endFrame 清边沿</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>输入映射与边沿检测：按一下 W / Space / Shift</h3><span class="demo-hint">Canvas2D · 点击画布后按键，或用右侧开关</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-input-canvas" tabindex="0"></canvas>' +
        '<div class="stage-caption"><span>键盘事件 → action → down / pressed</span><span>pressed 只存活一帧</span></div></div>' +
        '<div class="controls" id="ch24-input-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-input-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>点击画布后按 <code>W A S D</code>、<code>Space</code>、<code>Shift</code>、<code>C</code>、<code>E</code>，观察左侧按键高亮、右侧动作状态和下方 <code>move</code> 向量。按住 <code>W</code> 时 <code>forward</code> 持续为 <code>down</code>；按一下 <code>Space</code> 时 <code>jump</code> 只闪一帧 <code>pressed</code>，下一帧就被 <code>endFrame()</code> 清掉。同时按 <code>W</code> 和 <code>D</code>，向量长度仍为 1（归一化）。</p>' +
        '</div>' +

        T.code(CODE_INPUT_SETACTION, { file: 'examples/saltline/src/player/input.ts', lines: '227-252', title: 'setAction：多来源合并 + 边沿检测' }) +
        T.code(CODE_INPUT_UPDATE, { file: 'examples/saltline/src/player/input.ts', lines: '625-676', title: 'update(dt) 与 endFrame()' }) +

        // ---------------------------------------------------------------------
        // 4. Combat / hitscan
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>4. 战斗：Hitscan 射线、遮挡与伤害衰减</h3>' +
        '<p><strong>通用做法：</strong>射击游戏里子弹有两种常见模型：<strong>抛射物（projectile）</strong>是真实飞行的实体，需要每帧推进和碰撞；<strong>Hitscan</strong> 是瞬时射线：开火时从相机原点沿准星方向发射一条射线，求它与场景/敌人的最近交点，立刻结算伤害。Hitscan 没有飞行时间，适合步枪、手枪这类高速弹道；代价是看不到子弹轨迹，需要靠曳光、命中特效和音效补足反馈。</p>' +
        '<p>射线求交的数学很直接。二维/三维中射线写成 <code>P(t) = O + tD</code>（<code>t &ge; 0</code>，<code>|D| = 1</code>）。与球/圆求交得到二次方程；与轴对齐包围盒（AABB）求交用<strong>平板法（slab method）</strong>：分别求射线与每个轴的两块“平板”的交区间，取交集。多个候选命中时取 <code>t</code> 最小的那个；如果墙的 <code>t</code> 比敌人小，敌人就被墙挡住了。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">射线：</span> P(t) = O + t &middot; D，t &ge; 0，|D| = 1</div>' +
        '<div><span class="hl">射线-圆：</span> 令 f = O &minus; C，b = f &middot; D，c = |f|<sup>2</sup> &minus; r<sup>2</sup>；&Delta; = b<sup>2</sup> &minus; c；t = &minus;b &plusmn; &radic;&Delta;（取最小非负根）</div>' +
        '<div><span class="hl">射线-AABB（slab）：</span> t<sub>min</sub> = max<sub>i</sub> min((min<sub>i</sub> &minus; O<sub>i</sub>)/D<sub>i</sub>, (max<sub>i</sub> &minus; O<sub>i</sub>)/D<sub>i</sub>)；t<sub>max</sub> = min<sub>i</sub> max(&hellip;)；命中当 t<sub>min</sub> &le; t<sub>max</sub> 且 t<sub>max</sub> &ge; 0</div>' +
        '<div><span class="hl">敌人射击的投影判定：</span> h = (P &minus; O) &middot; D；最近点 Q = O + hD；命中当 0 &lt; h &lt; maxDist，水平距离 &lt; 0.38，垂直距离 &lt; 0.95</div>' +
        '<div><span class="hl">爆炸衰减：</span> damage(d) = damage<sub>0</sub> &middot; (1 &minus; d / R)，d &lt; R 且视线可达</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/player/combat.ts</code> 的 <code>playerShot</code> 先对物理世界做 <code>physics.raycast(origin, dir, range)</code>，再把敌人射线检测的范围限制到墙的距离（<code>wall ? wall.dist : range</code>），这样墙后的敌人不会被命中。命中敌人时，弱点部位（<code>part === \'weak\'</code>）伤害乘以 <code>2.2</code>，默认伤害 28、射程 300。命中后 emit <code>impact</code> 和 <code>player:hitEnemy</code>，HUD 订阅后者来触发命中标记和击杀信息流。敌人射击 <code>enemyShot</code> 用投影法判断是否打中玩家胶囊的近似圆柱；<code>explode</code> 按距离线性衰减并检查 <code>lineOfSight</code>。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>Hitscan 射线：墙、敌人身体与弱点</h3><span class="demo-hint">Canvas2D · 俯视示意 · 拖动角度/距离</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-ray-canvas"></canvas>' +
        '<div class="stage-caption"><span>射线从玩家出发，取最近交点</span><span>墙会遮挡后面的敌人</span></div></div>' +
        '<div class="controls" id="ch24-ray-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-ray-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>拖动角度让射线扫过敌人：命中身体伤害 28，命中弱点伤害 61.6（28 × 2.2）。打开“墙”并把敌人放到墙后，射线会先撞墙，敌人被遮挡。注意弱点圆在身体圆内部：射线先进入身体，但敌人射线检测按部位返回 <code>weak</code>，所以只要射线穿过弱点区域就按弱点结算。</p>' +
        '</div>' +

        T.code(CODE_COMBAT_SHOT, { file: 'examples/saltline/src/player/combat.ts', lines: '89-138', title: 'playerShot：墙遮挡 + 弱点倍率 + 事件' }) +

        // ---------------------------------------------------------------------
        // 5. Player controller
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>5. 角色控制器：加速、重力、跳跃与蹲下</h3>' +
        '<p><strong>通用做法：</strong>第一人称角色控制器通常是<strong>运动学</strong>的：不模拟真实受力，而是直接设定目标速度，再用最大加速度把当前速度推向目标；重力单独作用在竖直速度上；最后把胶囊体按速度移动并做碰撞求解（撞墙滑动、落地、顶头）。为了让手感跟手，还会加几个经典技巧：</p>' +
        '<ul>' +
        '<li><strong>土狼时间（coyote time）：</strong>离开平台后的一小段时间（Saltline 是 0.12 s）内仍然允许起跳，减少“明明按了跳却掉下去”的挫败感。</li>' +
        '<li><strong>跳跃缓冲（jump buffer）：</strong>落地前一小段时间（0.13 s）内按下的跳跃会被记住，落地瞬间自动起跳。</li>' +
        '<li><strong>蹲下站起检测：</strong>松开蹲下键时先检查头顶是否有空间（<code>canStand()</code>），否则保持蹲姿，避免卡进天花板。</li>' +
        '<li><strong>指数阻尼：</strong>相机晃动、后坐力恢复、FOV 过渡等用 <code>damp(a, b, &lambda;, dt)</code>，与帧率无关。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">按 yaw 旋转移动输入：</span> worldX = moveX &middot; cos yaw &minus; moveY &middot; sin yaw；worldZ = &minus;moveX &middot; sin yaw &minus; moveY &middot; cos yaw</div>' +
        '<div><span class="hl">向目标速度加速：</span> &Delta;v = v<sub>target</sub> &minus; v；若 |&Delta;v| &le; a &middot; &Delta;t 则 v = v<sub>target</sub>，否则 v &larr; v + (&Delta;v / |&Delta;v|) &middot; a &middot; &Delta;t</div>' +
        '<div><span class="hl">跳跃初速度：</span> v<sub>0</sub> = &radic;(2 &middot; g &middot; h<sub>apex</sub>) = &radic;(2 &middot; 21 &middot; 1) &asymp; 6.48 m/s</div>' +
        '<div><span class="hl">半重力步进：</span> v<sub>y</sub> &larr; v<sub>y</sub> &minus; g &middot; &Delta;t / 2；移动并碰撞；若仍在空中 v<sub>y</sub> &larr; v<sub>y</sub> &minus; g &middot; &Delta;t / 2</div>' +
        '<div><span class="hl">指数阻尼：</span> damp(a, b, &lambda;, &Delta;t) = a + (b &minus; a) &middot; (1 &minus; e<sup>&minus;&lambda;&Delta;t</sup>)</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/player/player.ts</code> 的 <code>PLAYER_MOVEMENT</code> 给出全部手感参数：步行 3.8、冲刺 6.4、蹲行 1.9、开镜 2.4 m/s；地面加速 34、地面减速 26、空中加速 9；重力 21、跳跃顶点 1 m。每帧先根据蹲下/冲刺/开镜/后退选择目标速度，按 yaw 旋转到世界空间，再用 <code>accel * dt</code> 限制速度变化量；然后处理土狼时间、跳跃缓冲和起跳；最后用半重力步进调用 <code>physics.moveCapsule</code>。落地时根据下落速度触发落地音效、镜头下沉和摔落伤害；掉进海里会被拉回最近的安全点并扣 12 血。</p>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>角色控制器：加速、跳跃、土狼时间与低矮顶棚</h3><span class="demo-hint">Canvas2D · 侧视示意 · 可调加速度/重力</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-move-canvas"></canvas>' +
        '<div class="stage-caption"><span>低矮顶棚：蹲下（C）才能通过；松开时检查 canStand()</span><span id="ch24-move-status">运行中</span></div></div>' +
        '<div class="controls" id="ch24-move-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-move-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>角色会自动来回走。打开“蹲下”让它钻过低矮顶棚；在顶棚下关闭“蹲下”，<code>canStand()</code> 返回 false，角色会保持蹲姿。点“跳跃”时如果角色在空中，跳跃会被缓冲 0.13 秒，落地瞬间自动起跳；走出平台边缘后的 0.12 秒内仍可起跳（土狼时间）。拖动加速度和重力，观察速度箭头和跳跃高度的变化。</p>' +
        '</div>' +

        T.code(CODE_PLAYER_MOVE, { file: 'examples/saltline/src/player/player.ts', lines: '529-597', title: '水平加速、跳跃、半重力步进与 moveCapsule' }) +

        // ---------------------------------------------------------------------
        // 6. HUD / reactive UI
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>6. HUD 与响应式 UI：signal → computed → DOM</h3>' +
        '<p><strong>通用做法：</strong>把游戏状态显示到 DOM 有三条常见路线：<strong>每帧直接改 DOM</strong>（简单但容易触发大量样式/布局计算）、<strong>虚拟 DOM diff</strong>（每帧构造新树再比较）、<strong>细粒度响应式绑定</strong>（signal 记录依赖，写入时只通知真正读取它的节点）。Saltline 走第三条：<code>@rasenjs/reactive-signals</code> 提供 <code>ref</code> / <code>computed</code>，<code>@rasenjs/dom</code> 把组件里的读取变成订阅。</p>' +
        '<p>响应式的核心规则是<strong>读取即订阅</strong>：在 effect/computed 执行期间读取某个 signal，就把这个 effect 加入该 signal 的订阅集合；signal 写入时只重新运行这些订阅者。派生值用 <code>computed</code> 缓存，只有依赖变化才重新计算。对于每帧都在变的游戏数据，还要加一层<strong>脏检查</strong>：在 <code>hud.update(dt)</code> 里缓存上一次的值（<code>lastHp</code>、<code>lastAmmo</code>、<code>lastTapeX</code>…），只有值真的变了才写 signal，避免每帧触发 DOM 更新。</p>' +
        '<p>HUD 里还有两类几何计算：把世界坐标投影到屏幕（屏幕标记、罗盘刻度），以及把视角/散布换算成像素（准星间隙）。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">依赖集合：</span> deps(effect) = { s | effect 执行期间读取了 s }</div>' +
        '<div><span class="hl">写入通知：</span> write(s) &rarr; 对每个 effect &isin; subs(s) 重新执行 effect</div>' +
        '<div><span class="hl">computed 缓存：</span> 仅当 deps 中任一 signal 变化时重新求值，否则返回缓存值</div>' +
        '<div><span class="hl">脏检查：</span> 每帧写入次数 = &Sigma;<sub>node</sub> [value<sub>node</sub> &ne; last<sub>node</sub>]；朴素实现 = N<sub>node</sub> 次/帧</div>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">朝向角：</span> heading = ((&minus;yaw &middot; 180/&pi;) mod 360 + 360) mod 360</div>' +
        '<div><span class="hl">罗盘带平移：</span> tapeX = W/2 &minus; (heading &minus; HUD_NX) &middot; HUD_TX，HUD_NX = &minus;90，HUD_TX = 4 px/&deg;</div>' +
        '<div><span class="hl">标记方位角回绕：</span> angle = ((atan2(dx, &minus;dz) &middot; 180/&pi; &minus; heading + 540) mod 360) &minus; 180；cX = clamp(angle &middot; HUD_TX, &plusmn;(W/2 &minus; 14))</div>' +
        '<div><span class="hl">世界点投影：</span> local = R(q<sup>*</sup>) &middot; (P &minus; eye)；tanY = tan(fov/2)；tanX = tanY &middot; W/H；ndcX = local.x / (&minus;local.z &middot; tanX)；ndcY = local.y / (&minus;local.z &middot; tanY)</div>' +
        '<div><span class="hl">准星间隙：</span> gap = tan(spread) / tan(fov/2) &middot; (H/2) + 4 + (sprinting ? 10 : 0)</div>' +
        '<div><span class="hl">血量分段：</span> seg = ceil(hp / maxHp &middot; 10)</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/ui/hud.ts</code> 把 HUD 的每个显示值都做成 <code>ref</code>（<code>hp</code>、<code>hpSeg</code>、<code>ammo</code>、<code>reserve</code>、<code>objective</code>、<code>relaysDone</code>、<code>heading</code>、<code>tapeX</code>、<code>hitSeq</code>、<code>promptT</code>…）。<code>hud.update(dt)</code> 每帧计算这些值，但只在变化时写入；<code>projectPoint</code> 用相机四元数的共轭把世界点转到相机空间，再按 FOV 和宽高比投影到 NDC。<code>src/ui/Hud.tsx</code> 用 <code>computed</code> 派生文本/样式，用 <code>each</code> 渲染列表，用 <code>when</code> 做条件渲染；命中标记和提示环的动画通过 <code>runtime.subscribe</code> 监听 <code>hitSeq</code> / <code>promptT</code> 后直接操作 DOM/Web Animations API。</p>' +
        '</div>' +

        '<div class="diagram">' + HUD_SVG +
        '<div class="diagram-caption">响应式 HUD：hud.update 只写变化的 signal；Hud 读取即订阅，只更新依赖它的 DOM 节点</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>响应式 HUD 绑定：signal → DOM 节点</h3><span class="demo-hint">Canvas2D · 点击按钮改状态，观察写入次数</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-hud-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：HUD 模拟；右：signal → DOM 依赖图</span><span>对比“脏检查”与“每帧直接写 DOM”</span></div></div>' +
        '<div class="controls" id="ch24-hud-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-hud-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>点“受到伤害”“开火”“换弹”“切断中继”“命中敌人”，只有依赖对应 signal 的 DOM 节点会闪亮并增加写入计数。打开“每帧直接写 DOM”，模拟不做脏检查的朴素实现：每帧 8 个节点全部重写，写入次数会迅速飙升。这就是 Saltline 在 <code>hud.update</code> 里缓存 <code>lastHp</code> / <code>lastAmmo</code> 的原因。</p>' +
        '</div>' +

        T.code(CODE_HUD_PROJECT, { file: 'examples/saltline/src/ui/hud.ts', lines: '183-203', title: 'projectPoint：世界点 → NDC' }) +
        T.code(CODE_HUD_CACHE, { file: 'examples/saltline/src/ui/hud.ts', lines: '540-549', title: '脏检查：只在变化时写 signal' }) +
        T.code(CODE_HUD_VIEW, { file: 'examples/saltline/src/ui/Hud.tsx', lines: '184-200', title: 'computed / each 绑定到 DOM' }) +
        T.code(CODE_HUD_VIEW_COMPUTED, { file: 'examples/saltline/src/ui/Hud.tsx', lines: '269-275', title: '派生文本与样式' }) +

        // ---------------------------------------------------------------------
        // 7. Menus & persistence
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>7. 菜单与设置持久化：校验、钳制、立即生效</h3>' +
        '<p><strong>通用做法：</strong>设置面板通常包含：一份带默认值的 schema、一个带版本号的存储键（例如 <code>saltline.settings.v1</code>）、序列化/反序列化、以及<strong>读取时的校验与钳制</strong>。永远不要信任 <code>localStorage</code> 里的内容：它可能来自旧版本、被手动改过、或者根本不存在；<code>localStorage</code> 在隐私模式/配额满时也可能抛异常，所以读写都要 <code>try/catch</code>。设置修改后应当<strong>立即应用</strong>到对应子系统，而不是等重启。</p>' +
        '<p>Saltline 的 <code>Settings</code> 有五个字段：<code>quality</code>（<code>auto</code> 或 <code>low/medium/high/ultra</code>）、<code>sens</code>（0.2–3）、<code>invertY</code>（布尔）、<code>volume</code>（0–1）、<code>fov</code>（60–95）。<code>loadSettings()</code> 先复制默认值，再逐字段校验：数值用 <code>Number.isFinite</code> 判断后钳制，<code>quality</code> 走白名单，<code>invertY</code> 强制转布尔。任何异常都被吞掉并返回默认值。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">钳制：</span> x&prime; = min(max(x, lo), hi)</div>' +
        '<div><span class="hl">sens：</span> [0.2, 3] &nbsp;&nbsp; <span class="hl">volume：</span> [0, 1] &nbsp;&nbsp; <span class="hl">fov：</span> [60, 95]</div>' +
        '<div><span class="hl">quality 白名单：</span> { auto, low, medium, high, ultra }；其余值回退到 auto</div>' +
        '<div><span class="hl">存储：</span> localStorage[&quot;saltline.settings.v1&quot;] = JSON.stringify(settings)</div>' +
        '</div>' +

        '<div class="prose">' +
        '<p><strong>Saltline 的实现：</strong><code>src/ui/menus.ts</code> 的 <code>loadSettings</code> / <code>saveSettings</code> 负责持久化；每个 setter（<code>setSens</code>、<code>setVolume</code>、<code>setFov</code>、<code>setQuality</code>、<code>setInvertY</code>）都按同一顺序执行：改 <code>settings</code> → <code>syncSettingsRefs()</code> 同步响应式 ref → <code>applySettings(which)</code> 立即应用到 input/audio/player/render → <code>saveSettings(settings)</code> 写回 localStorage。<code>applySettings</code> 的 <code>which</code> 参数让单字段修改只触碰对应子系统；不传参数时应用全部。菜单显示或打开面板时 <code>syncSettingsRefs()</code> 把存储值同步到 UI ref，<code>Menus</code> 用 <code>computed</code> 显示 <code>1.00×</code>、<code>80%</code>、<code>74°</code> 等文本。</p>' +
        '</div>' +

        '<div class="diagram">' + SETTINGS_SVG +
        '<div class="diagram-caption">设置持久化：setter → settings → applySettings（立即生效）+ saveSettings（localStorage）；loadSettings 读取时校验钳制</div></div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>设置持久化：保存、加载、损坏数据与钳制</h3><span class="demo-hint">Canvas2D · 模拟 localStorage</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-settings-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：合法范围与钳制；右：存储的 JSON</span><span>读取时永远校验</span></div></div>' +
        '<div class="controls" id="ch24-settings-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-settings-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>把 sens / volume / fov 拖到合法范围外，点“保存”再点“加载并校验”，观察右侧 JSON 里的原始值如何被钳制到绿色区间。点“注入损坏 JSON”会写入一个包含非法 quality、超大 sens、负 volume、超大 fov 的对象，再点“加载并校验”，所有字段都会回退或钳制到合法值。</p>' +
        '</div>' +

        T.code(CODE_MENUS_LOAD, { file: 'examples/saltline/src/ui/menus.ts', lines: '51-77', title: 'loadSettings / saveSettings：校验、钳制、try/catch' }) +
        T.code(CODE_MENUS_APPLY, { file: 'examples/saltline/src/ui/menus.ts', lines: '236-271', title: 'applySettings：按字段分发到子系统' }) +
        T.code(CODE_MENUS_SETTER, { file: 'examples/saltline/src/ui/menus.ts', lines: '361-366', title: 'setter：同步 ref → 应用 → 保存' }) +

        // ---------------------------------------------------------------------
        // 8. Touch controls
        // ---------------------------------------------------------------------
        '<div class="prose">' +
        '<h3>8. 触屏控制：虚拟摇杆、多点触控与拖拽视角</h3>' +
        '<p><strong>通用做法：</strong>移动端 FPS 通常把屏幕分成两块：左半屏是<strong>虚拟摇杆</strong>（按下位置作为圆心，拖动产生归一化向量），右半屏是<strong>视角拖动</strong>（手指移动量转成 yaw/pitch 增量）。多点触控用 <code>touch.identifier</code> 或 Pointer Events 的 <code>pointerId</code> 区分每根手指；画布设置 <code>touch-action: none</code> 阻止浏览器滚动/缩放；按钮用 <code>touchstart</code>/<code>touchend</code>/<code>touchcancel</code> 处理按下与松开，并阻止事件冒泡到画布。开镜（ADS）通常做成切换而不是按住，因为手指不够用。</p>' +
        '<p>Saltline 的触屏实现分两层：<code>src/player/input.ts</code> 在画布上处理摇杆和视角拖动，并把摇杆/按钮状态暴露成响应式 ref（<code>touchStick</code>、<code>touchButtons</code>、<code>adsToggle</code>、<code>touchActive</code>、<code>touchMode</code>）；<code>src/ui/TouchControls.tsx</code> 用 Rasen 组件渲染摇杆圆环、摇杆头和一排按钮（FIRE / AIM / RLD / JUMP / USE / II）。FIRE 按钮支持按住并拖动来同时转视角（<code>onMove</code> 里调用 <code>input.touchLookDelta</code>）。</p>' +
        '</div>' +

        '<div class="formula">' +
        '<div><span class="hl">摇杆向量：</span> d = touch &minus; start；若 |d| &gt; R：d &larr; d &middot; R / |d|；stick = (d<sub>x</sub>/R, &minus;d<sub>y</sub>/R)</div>' +
        '<div><span class="hl">触屏视角：</span> &Delta;look = (touch &minus; last) &middot; 0.0052 &middot; sensitivity</div>' +
        '<div><span class="hl">冲刺阈值：</span> |stick| &gt; 0.93 且 stick<sub>y</sub> &gt; 0.8</div>' +
        '<div><span class="hl">左半屏判定：</span> touch.clientX &lt; window.innerWidth &middot; 0.45 且当前没有摇杆手指</div>' +
        '</div>' +

        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>虚拟摇杆与拖拽视角：左半屏移动，右半屏转视角</h3><span class="demo-hint">Canvas2D · 支持鼠标/触屏拖动</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch24-touch-canvas"></canvas>' +
        '<div class="stage-caption"><span>左半屏：摇杆（R = 58 px）；右半屏：视角拖动</span><span id="ch24-touch-status">等待输入</span></div></div>' +
        '<div class="controls" id="ch24-touch-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch24-touch-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<p>在左半屏按下并拖动，观察摇杆头被限制在半径 58 px 的圆内，归一化向量长度不超过 1；推到最上方且长度超过 0.93 时触发冲刺。在右半屏拖动，观察视角增量累积和准星移动。鼠标和触屏都可以操作。演示为了对称使用 50% 分屏；Saltline 实际用 <code>clientX &lt; innerWidth * 0.45</code> 判定左半屏摇杆。</p>' +
        '</div>' +

        T.code(CODE_TOUCH, { file: 'examples/saltline/src/ui/TouchControls.tsx', lines: '55-89', title: 'TouchButton：按下/松开/拖动转视角' }) +

        // ---------------------------------------------------------------------
        // Summary
        // ---------------------------------------------------------------------
        '<div class="summary">' +
        '<h4>本章要点</h4>' +
        '<ul>' +
        '<li><strong>游戏循环：</strong>可变 dt 简单但依赖帧率；固定步长用累加器保证稳定；钳制 dt 防止切后台后一次跳完。Saltline 用 <code>runFrames(rafSchedule())</code> + 0.05 s 钳制 + 固定阶段顺序 + <code>guard()</code> 隔离异常。</li>' +
        '<li><strong>状态机：</strong>用状态 + 事件 + 转移表集中管理流程；暂停守卫、失焦暂停、延迟转场都是状态机里的常见细节。</li>' +
        '<li><strong>输入：</strong>事件更新快照，循环轮询快照；动作映射解耦物理按键；<code>down</code> 持续、<code>pressed</code> 只存活一帧；多来源合并；指针锁定失败退到 drag 模式。</li>' +
        '<li><strong>Hitscan：</strong>射线 <code>P(t)=O+tD</code> 与圆/AABB 求交，取最近交点；墙遮挡用墙的距离限制敌人检测范围；弱点倍率 2.2；爆炸按距离衰减。</li>' +
        '<li><strong>角色控制器：</strong>目标速度 + 最大加速度；半重力步进；跳跃初速度 <code>&radic;(2gh)</code>；土狼时间与跳跃缓冲；蹲下站起检测。</li>' +
        '<li><strong>响应式 HUD：</strong>读取即订阅，写入只通知依赖节点；每帧数据先做脏检查再写 signal；世界点投影与罗盘/准星几何。</li>' +
        '<li><strong>设置持久化：</strong>带版本号的存储键；读取时校验并钳制；setter 同步 ref → 立即应用 → 保存；读写都包 <code>try/catch</code>。</li>' +
        '<li><strong>触屏：</strong>左半屏虚拟摇杆、右半屏拖拽视角；多点触控按 identifier 区分；<code>touch-action: none</code>；ADS 做成切换。</li>' +
        '</ul>' +
        '</div>' +

        '<div class="prose">' +
        '<h3>关键源码索引</h3>' +
        '<div class="grid-2">' +
        '<div class="card"><div class="card-tag">loop</div><h4>心跳与帧更新</h4><p><code>src/main.tsx:52-65</code> · <code>src/runtime.ts:498-552</code> · <code>src/scene.tsx</code> · <code>src/diagnostics.ts</code></p></div>' +
        '<div class="card"><div class="card-tag">flow</div><h4>状态机与转场</h4><p><code>src/flow.ts:327-333</code> · <code>1000-1069</code></p></div>' +
        '<div class="card"><div class="card-tag">input</div><h4>输入映射与触屏</h4><p><code>src/player/input.ts:227-252</code> · <code>625-676</code> · <code>src/ui/TouchControls.tsx:55-89</code></p></div>' +
        '<div class="card"><div class="card-tag">combat</div><h4>Hitscan 与爆炸</h4><p><code>src/player/combat.ts:89-138</code></p></div>' +
        '<div class="card"><div class="card-tag">player</div><h4>移动与跳跃</h4><p><code>src/player/player.ts:529-597</code></p></div>' +
        '<div class="card"><div class="card-tag">ui</div><h4>HUD 与菜单</h4><p><code>src/ui/hud.ts:183-203, 540-549</code> · <code>src/ui/Hud.tsx:184-200, 269-275</code> · <code>src/ui/menus.ts:51-77, 236-271, 361-366</code></p></div>' +
        '</div>' +
        '</div>'
      );
    },

    init: function (root) {
      initLoopDemo(root);
      initFlowDemo(root);
      initInputDemo(root);
      initRayDemo(root);
      initMoveDemo(root);
      initHudDemo(root);
      initSettingsDemo(root);
      initTouchDemo(root);
    },
  });

  // ---------------------------------------------------------------------------
  // Demo 1 — game loop timeline
  // ---------------------------------------------------------------------------

  function initLoopDemo(root) {
    var canvas = root.querySelector('#ch24-loop-canvas');
    var controlsEl = root.querySelector('#ch24-loop-controls');
    var readoutEl = root.querySelector('#ch24-loop-readout');
    var statusEl = root.querySelector('#ch24-loop-status');
    if (!canvas || !controlsEl) return;

    var STAGES = [
      { name: '输入', w: 0.06, color: '#4cc9f0' },
      { name: '流程', w: 0.10, color: '#7c5cff' },
      { name: '玩家', w: 0.14, color: '#3ddc97' },
      { name: '武器', w: 0.08, color: '#ffb703' },
      { name: '敌人', w: 0.16, color: '#ff6b6b' },
      { name: '特效', w: 0.12, color: '#f472b6' },
      { name: '音频', w: 0.06, color: '#93a4c3' },
      { name: 'HUD', w: 0.08, color: '#7ee0ff' },
      { name: '渲染', w: 0.20, color: '#c9b8ff' },
    ];
    var state = {
      mode: 'variable',
      dtMs: 16.7,
      fixedMs: 16.7,
      jitter: false,
      paused: false,
      acc: 0,
      simTime: 0,
      frames: [],
      totalFrames: 0,
      dropped: 0,
      lastRaw: 0,
      lastSim: 0,
      lastSub: 0,
      lastAcc: 0,
      status: '运行中',
      readoutTick: 0,
    };

    function updateReadout() {
      if (!readoutEl) return;
      var fps = state.lastRaw > 0 ? 1000 / state.lastRaw : 0;
      setReadout(readoutEl,
        kv('原始 dt', fmt(state.lastRaw, 1) + ' ms') +
        kv('模拟 dt', fmt(state.lastSim, 1) + ' ms') +
        kv('等效 FPS', fmt(fps, 1)) +
        kv('子步数', String(state.lastSub)) +
        kv('累加器', fmt(state.lastAcc, 1) + ' ms') +
        kv('模拟时间', fmt(state.simTime, 2) + ' s') +
        kv('帧数', String(state.totalFrames)) +
        kv('丢弃积压', String(state.dropped), state.dropped > 0 ? 'warn' : '')
      );
    }

    function draw(ctx, w, h) {
      if (!state.paused) {
        var rawMs = state.dtMs;
        if (state.jitter) rawMs *= 0.55 + Math.random() * 0.9;
        var dt = rawMs / 1000;
        var substeps = 1;
        var accMs = 0;
        var simMs = rawMs;
        state.status = '运行中';
        if (state.mode === 'clamped') {
          if (dt > 0.05) {
            dt = 0.05;
            simMs = 50;
            state.status = 'dt 被钳制到 50 ms';
          }
        } else if (state.mode === 'fixed') {
          var hStep = state.fixedMs / 1000;
          state.acc += dt;
          var maxSub = 5;
          substeps = Math.floor(state.acc / hStep);
          if (substeps > maxSub) {
            substeps = maxSub;
            state.acc = 0;
            state.dropped++;
            state.status = '螺旋保护：丢弃积压';
          } else {
            state.acc -= substeps * hStep;
          }
          accMs = state.acc * 1000;
          simMs = substeps * state.fixedMs;
        }
        state.simTime += simMs / 1000;
        state.totalFrames++;
        state.lastRaw = rawMs;
        state.lastSim = simMs;
        state.lastSub = substeps;
        state.lastAcc = accMs;
        state.frames.push({ raw: rawMs, sim: simMs, sub: substeps, acc: accMs });
        while (state.frames.length > 120) state.frames.shift();
        state.readoutTick++;
        if (state.readoutTick % 6 === 0) updateReadout();
      }
      if (statusEl) statusEl.textContent = state.paused ? '已暂停' : state.status;

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var pad = 12;
      var labelW = 46;
      var timelineX = pad + labelW;
      var timelineW = Math.max(40, w - timelineX - pad);
      var timelineTop = 26;
      var timelineH = Math.max(90, h * 0.48);
      var timelineBottom = timelineTop + timelineH;
      var graphTop = timelineBottom + 26;
      var graphH = Math.max(40, h - graphTop - 18);

      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      var rowH = timelineH / STAGES.length;
      for (var i = 0; i < STAGES.length; i++) {
        var sy = timelineTop + i * rowH + rowH / 2;
        ctx.fillStyle = STAGES[i].color;
        ctx.fillRect(pad, sy - 3, 6, 6);
        ctx.fillStyle = '#93a4c3';
        ctx.fillText(STAGES[i].name, pad + 10, sy);
      }

      var scaleX = timelineW / 1000;
      var scaleY = timelineH / 60;
      var x = timelineX + timelineW;
      ctx.save();
      ctx.beginPath();
      ctx.rect(timelineX, timelineTop, timelineW, timelineH);
      ctx.clip();
      for (var f = state.frames.length - 1; f >= 0; f--) {
        var fr = state.frames[f];
        var colW = Math.max(2, fr.raw * scaleX - 1);
        x -= colW + 1;
        if (x + colW < timelineX) break;
        var totalH = Math.min(timelineH, fr.raw * scaleY);
        var y = timelineBottom - totalH;
        for (var s = 0; s < STAGES.length; s++) {
          var sh = STAGES[s].w * totalH;
          ctx.fillStyle = STAGES[s].color;
          ctx.globalAlpha = 0.75;
          ctx.fillRect(x, y, colW, Math.max(0.5, sh));
          y += sh;
        }
        ctx.globalAlpha = 1;
        if (fr.sub === 0) {
          ctx.strokeStyle = '#ffb703';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, timelineBottom - totalH + 0.5, Math.max(1, colW - 1), Math.max(1, totalH - 1));
        }
        if (fr.sub > 1 && colW >= 9) {
          ctx.fillStyle = '#06101f';
          ctx.font = 'bold 9px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('×' + fr.sub, x + colW / 2, timelineBottom - 6);
        }
      }
      ctx.restore();

      ctx.strokeStyle = 'rgba(147,164,195,0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(timelineX + 0.5, timelineTop + 0.5, timelineW - 1, timelineH - 1);

      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('dt (ms)', pad, graphTop - 10);
      var maxMs = 80;
      var gy = function (ms) { return graphTop + graphH - (ms / maxMs) * graphH; };
      var lines = [
        { ms: 16.7, label: '16.7 (60fps)', color: 'rgba(61,220,151,0.45)' },
        { ms: 33.3, label: '33.3 (30fps)', color: 'rgba(255,183,3,0.45)' },
        { ms: 50, label: '50 钳制', color: 'rgba(255,107,107,0.6)' },
      ];
      for (var l = 0; l < lines.length; l++) {
        var ly = gy(lines[l].ms);
        ctx.strokeStyle = lines[l].color;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(timelineX, ly);
        ctx.lineTo(timelineX + timelineW, ly);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = lines[l].color;
        ctx.textAlign = 'right';
        ctx.fillText(lines[l].label, timelineX + timelineW - 4, ly - 7);
      }
      var n = state.frames.length;
      if (n > 1) {
        var stepX = timelineW / Math.max(1, n - 1);
        ctx.beginPath();
        for (var k = 0; k < n; k++) {
          var px = timelineX + k * stepX;
          var py = gy(Math.min(maxMs, state.frames[k].raw));
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = '#4cc9f0';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.lineTo(timelineX + (n - 1) * stepX, graphTop + graphH);
        ctx.lineTo(timelineX, graphTop + graphH);
        ctx.closePath();
        ctx.fillStyle = 'rgba(76,201,240,0.10)';
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(147,164,195,0.25)';
      ctx.strokeRect(timelineX + 0.5, graphTop + 0.5, timelineW - 1, graphH - 1);
    }

    T.canvas2d(canvas, draw, { animate: true });
    T.controls(controlsEl, [
      {
        type: 'select', name: 'mode', label: '时间步进', value: state.mode,
        options: [
          { value: 'variable', label: '可变 dt' },
          { value: 'fixed', label: '固定步长 + 累加器' },
          { value: 'clamped', label: '可变 dt + 钳制 50ms' },
        ],
        onInput: function (v) { state.mode = v; state.acc = 0; state.frames.length = 0; updateReadout(); },
      },
      {
        type: 'slider', name: 'dtMs', label: '帧间隔 dt', min: 4, max: 80, step: 0.1, value: state.dtMs,
        format: function (v) { return fmt(v, 1) + ' ms'; },
        onInput: function (v) { state.dtMs = v; updateReadout(); },
      },
      {
        type: 'slider', name: 'fixedMs', label: '固定步长 h', min: 4, max: 33.3, step: 0.1, value: state.fixedMs,
        format: function (v) { return fmt(v, 1) + ' ms'; },
        onInput: function (v) { state.fixedMs = v; state.acc = 0; updateReadout(); },
      },
      {
        type: 'toggle', name: 'jitter', label: '帧时间抖动', value: state.jitter,
        onInput: function (v) { state.jitter = v; },
      },
      {
        type: 'toggle', name: 'paused', label: '暂停模拟', value: state.paused,
        onInput: function (v) { state.paused = v; },
      },
      {
        type: 'button', name: 'clear', label: '清空时间线',
        onClick: function () {
          state.frames.length = 0;
          state.acc = 0;
          state.dropped = 0;
          state.totalFrames = 0;
          state.simTime = 0;
          updateReadout();
        },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 2 — flow state machine
  // ---------------------------------------------------------------------------

  function initFlowDemo(root) {
    var canvas = root.querySelector('#ch24-flow-canvas');
    var controlsEl = root.querySelector('#ch24-flow-controls');
    var readoutEl = root.querySelector('#ch24-flow-readout');
    if (!canvas || !controlsEl) return;

    var TRANSITIONS = {
      title: { deploy: 'intro' },
      intro: { skip: 'playing' },
      playing: { pause: 'paused', die: 'dead', complete: 'complete' },
      paused: { resume: 'playing', restart: 'intro' },
      dead: { retry: 'intro' },
      complete: { redeploy: 'intro' },
    };
    var NODES = [
      { id: 'title', x: 40, y: 30, w: 110, h: 44, label: 'title', sub: '标题/过场', color: '#4cc9f0' },
      { id: 'intro', x: 230, y: 30, w: 110, h: 44, label: 'intro', sub: '3.5s / 1.3s', color: '#7c5cff' },
      { id: 'playing', x: 420, y: 30, w: 120, h: 44, label: 'playing', sub: '模拟运行', color: '#3ddc97' },
      { id: 'paused', x: 420, y: 130, w: 120, h: 44, label: 'paused', sub: '菜单 + 暂停', color: '#ffb703' },
      { id: 'dead', x: 230, y: 220, w: 110, h: 44, label: 'dead', sub: '1.5s 后菜单', color: '#ff6b6b' },
      { id: 'complete', x: 40, y: 220, w: 120, h: 44, label: 'complete', sub: '3.3s 后结算', color: '#f472b6' },
    ];
    var EDGES = [
      { from: 'title', to: 'intro', label: 'deploy', x1: 150, y1: 52, x2: 226, y2: 52 },
      { from: 'intro', to: 'playing', label: '3.5s / skip', x1: 340, y1: 52, x2: 416, y2: 52 },
      { from: 'playing', to: 'paused', label: 'Esc / blur', x1: 470, y1: 74, x2: 470, y2: 126 },
      { from: 'paused', to: 'playing', label: 'resume', x1: 510, y1: 130, x2: 510, y2: 78 },
      { from: 'playing', to: 'dead', label: 'player:dead', x1: 440, y1: 74, x2: 330, y2: 216 },
      { from: 'playing', to: 'complete', label: 'extraction', x1: 430, y1: 74, x2: 150, y2: 216 },
      { from: 'dead', to: 'intro', label: 'retry', x1: 285, y1: 220, x2: 285, y2: 78 },
      { from: 'complete', to: 'intro', label: 'redeploy', x1: 100, y1: 220, x2: 250, y2: 78 },
      { from: 'paused', to: 'intro', label: 'restart', x1: 425, y1: 152, x2: 340, y2: 74 },
    ];
    var state = {
      state: 'title',
      timer: 0,
      transitions: 0,
      log: [],
      flash: 0,
      flashMsg: '',
      lastAction: '初始状态',
    };

    function updateReadout() {
      if (!readoutEl) return;
      var allowed = Object.keys(TRANSITIONS[state.state] || {});
      setReadout(readoutEl,
        kv('当前状态', state.state, 'good') +
        kv('状态计时', fmt(state.timer, 2) + ' s') +
        kv('转移次数', String(state.transitions)) +
        kv('允许动作', allowed.length ? allowed.join(', ') : '—') +
        kv('最近', state.lastAction, state.flash > 0 ? 'bad' : '')
      );
    }

    function tryTransition(action) {
      var map = TRANSITIONS[state.state] || {};
      var next = map[action];
      if (!next) {
        state.flash = 1;
        state.flashMsg = '非法转移：' + state.state + ' 不能 ' + action;
        state.lastAction = state.flashMsg;
        updateReadout();
        return;
      }
      var prev = state.state;
      state.state = next;
      state.timer = 0;
      state.transitions++;
      state.flash = 0;
      state.flashMsg = '';
      state.lastAction = prev + ' → ' + next + ' (' + action + ')';
      state.log.unshift(state.lastAction);
      if (state.log.length > 4) state.log.pop();
      updateReadout();
    }

    function draw(ctx, w, h, time, dt) {
      state.timer += dt;
      if (state.state === 'intro' && state.timer >= 3.5) {
        state.state = 'playing';
        state.timer = 0;
        state.transitions++;
        state.lastAction = 'intro → playing (3.5s 自动)';
        state.log.unshift(state.lastAction);
        if (state.log.length > 4) state.log.pop();
        updateReadout();
      }
      if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 1.5);

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      virtualTransform(ctx, w, h, 640, 300, 6);
      for (var i = 0; i < EDGES.length; i++) {
        var e = EDGES[i];
        var active = e.from === state.state || e.to === state.state;
        var color = active ? '#4cc9f0' : 'rgba(147,164,195,0.35)';
        T.arrow(ctx, e.x1, e.y1, e.x2, e.y2, color, active ? 1.8 : 1);
        var mx = (e.x1 + e.x2) / 2;
        var my = (e.y1 + e.y2) / 2;
        ctx.font = '9px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        var tw = ctx.measureText(e.label).width;
        ctx.fillStyle = 'rgba(6,10,20,0.85)';
        ctx.fillRect(mx - tw / 2 - 3, my - 7, tw + 6, 13);
        ctx.fillStyle = active ? '#bfe9ff' : '#6b7c9c';
        ctx.fillText(e.label, mx, my);
      }
      for (var n = 0; n < NODES.length; n++) {
        var node = NODES[n];
        var isActive = node.id === state.state;
        ctx.save();
        if (isActive) {
          ctx.shadowColor = node.color;
          ctx.shadowBlur = 18;
        }
        T.roundRect(ctx, node.x, node.y, node.w, node.h, 10);
        ctx.fillStyle = isActive ? 'rgba(76,201,240,0.22)' : 'rgba(19,32,60,0.75)';
        ctx.fill();
        ctx.strokeStyle = isActive ? node.color : 'rgba(147,164,195,0.35)';
        ctx.lineWidth = isActive ? 2 : 1;
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = isActive ? '#eaf7ff' : '#c3d0e6';
        ctx.font = 'bold 12px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(node.label, node.x + node.w / 2, node.y + 17);
        ctx.fillStyle = isActive ? '#bfe9ff' : '#93a4c3';
        ctx.font = '9px ui-monospace, Menlo, monospace';
        ctx.fillText(node.sub, node.x + node.w / 2, node.y + 32);
      }
      ctx.textAlign = 'left';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('转移日志：', 20, 286);
      ctx.fillStyle = '#bfe9ff';
      ctx.fillText(state.log.length ? state.log[0] : '—', 86, 286);
      if (state.flash > 0) {
        ctx.fillStyle = 'rgba(255,107,107,' + (0.5 + 0.5 * state.flash) + ')';
        ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(state.flashMsg, 320, 286);
      }
      ctx.restore();
    }

    T.canvas2d(canvas, draw, { animate: true });
    T.controls(controlsEl, [
      { type: 'button', name: 'deploy', label: '部署 deploy', onClick: function () { tryTransition('deploy'); } },
      { type: 'button', name: 'skip', label: '跳过 intro', onClick: function () { tryTransition('skip'); } },
      { type: 'button', name: 'pause', label: '暂停 pause', onClick: function () { tryTransition('pause'); } },
      { type: 'button', name: 'resume', label: '继续 resume', onClick: function () { tryTransition('resume'); } },
      { type: 'button', name: 'die', label: '死亡 die', onClick: function () { tryTransition('die'); } },
      { type: 'button', name: 'complete', label: '完成 complete', onClick: function () { tryTransition('complete'); } },
      {
        type: 'button', name: 'restart', label: '重开 restart / retry / redeploy',
        onClick: function () {
          if (state.state === 'paused') tryTransition('restart');
          else if (state.state === 'dead') tryTransition('retry');
          else if (state.state === 'complete') tryTransition('redeploy');
          else tryTransition('restart');
        },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 3 — input mapping and edge detection
  // ---------------------------------------------------------------------------

  function initInputDemo(root) {
    var canvas = root.querySelector('#ch24-input-canvas');
    var controlsEl = root.querySelector('#ch24-input-controls');
    var readoutEl = root.querySelector('#ch24-input-readout');
    if (!canvas || !controlsEl) return;

    var KEY_MAP = {
      KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right',
      Space: 'jump', ShiftLeft: 'sprint', ShiftRight: 'sprint',
      KeyC: 'crouch', KeyE: 'interact', KeyR: 'reload', KeyF: 'melee',
      Escape: 'pause', KeyQ: 'alt',
    };
    var KEY_ROWS = [
      [{ code: 'KeyW', label: 'W' }],
      [{ code: 'KeyA', label: 'A' }, { code: 'KeyS', label: 'S' }, { code: 'KeyD', label: 'D' }],
      [{ code: 'Space', label: 'Space' }, { code: 'ShiftLeft', label: 'Shift' }, { code: 'KeyC', label: 'C' }, { code: 'KeyE', label: 'E' }],
      [{ code: 'KeyR', label: 'R' }, { code: 'KeyF', label: 'F' }, { code: 'Escape', label: 'Esc' }],
    ];
    var ACTIONS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'crouch', 'interact', 'reload', 'melee', 'pause'];
    var state = {
      down: new Set(),
      pressed: new Set(),
      lastPressed: new Set(),
      sources: { key: new Set(), touch: new Set() },
      pulse: {},
      move: { x: 0, y: 0 },
      frame: 0,
      lastAction: '—',
    };

    function setAction(source, action, on) {
      if (!action) return;
      var set = state.sources[source];
      if (on) {
        if (set.has(action)) return;
        set.add(action);
        if (!state.down.has(action)) {
          state.down.add(action);
          state.pressed.add(action);
          state.pulse[action] = 1;
          state.lastAction = source + ' → ' + action + ' (pressed)';
        }
      } else {
        if (!set.delete(action)) return;
        if (!state.sources.key.has(action) && !state.sources.touch.has(action)) {
          state.down.delete(action);
        }
      }
    }

    function clearSource(source) {
      var set = state.sources[source];
      Array.from(set).forEach(function (action) { setAction(source, action, false); });
    }

    function onKeyDown(e) {
      var action = KEY_MAP[e.code];
      if (!action) return;
      if (e.code === 'Space' || e.code.indexOf('Arrow') === 0) e.preventDefault();
      if (!e.repeat) setAction('key', action, true);
    }
    function onKeyUp(e) {
      var action = KEY_MAP[e.code];
      if (action) setAction('key', action, false);
    }
    function onBlur() { clearSource('key'); }
    function onPointerDown() {
      try { canvas.focus(); } catch (err) { /* ignore */ }
    }
    canvas.tabIndex = 0;
    canvas.addEventListener('keydown', onKeyDown);
    canvas.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('blur', onBlur);
    canvas.addEventListener('pointerdown', onPointerDown);
    T.onCleanup(root, function () {
      canvas.removeEventListener('keydown', onKeyDown);
      canvas.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onPointerDown);
    });

    function updateReadout() {
      if (!readoutEl) return;
      var pressedNow = Object.keys(state.pulse).filter(function (k) { return state.pulse[k] > 0; });
      setReadout(readoutEl,
        kv('move', '[' + fmt(state.move.x, 2) + ', ' + fmt(state.move.y, 2) + ']') +
        kv('|move|', fmt(Math.hypot(state.move.x, state.move.y), 2)) +
        kv('down', state.down.size ? Array.from(state.down).join(', ') : '—') +
        kv('pressed', pressedNow.length ? pressedNow.join(', ') : '—', pressedNow.length ? 'good' : '') +
        kv('帧', String(state.frame)) +
        kv('最近', state.lastAction)
      );
    }

    function draw(ctx, w, h, time, dt) {
      var moveX = (state.down.has('right') ? 1 : 0) - (state.down.has('left') ? 1 : 0);
      var moveY = (state.down.has('forward') ? 1 : 0) - (state.down.has('back') ? 1 : 0);
      var len = Math.hypot(moveX, moveY);
      if (len > 1) { moveX /= len; moveY /= len; }
      state.move.x = moveX;
      state.move.y = moveY;
      state.lastPressed = new Set(state.pressed);
      state.frame++;
      Object.keys(state.pulse).forEach(function (k) {
        state.pulse[k] = Math.max(0, state.pulse[k] - dt * 4);
      });
      state.pressed.clear();
      if (state.frame % 6 === 0) updateReadout();

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      virtualTransform(ctx, w, h, 640, 300, 6);

      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('键盘事件 → action（点击画布后按键）', 20, 22);
      var keyW = 46, keyH = 34, gap = 6;
      var startY = 40;
      for (var r = 0; r < KEY_ROWS.length; r++) {
        var row = KEY_ROWS[r];
        for (var k = 0; k < row.length; k++) {
          var key = row[k];
          var action = KEY_MAP[key.code];
          var isDown = state.down.has(action);
          var pulse = state.pulse[action] || 0;
          var x = 20 + k * (keyW + gap);
          var y = startY + r * (keyH + gap);
          T.roundRect(ctx, x, y, keyW, keyH, 7);
          ctx.fillStyle = isDown ? 'rgba(76,201,240,0.28)' : 'rgba(19,32,60,0.8)';
          ctx.fill();
          ctx.strokeStyle = pulse > 0 ? '#ffb703' : isDown ? '#4cc9f0' : 'rgba(147,164,195,0.35)';
          ctx.lineWidth = pulse > 0 ? 2 : 1;
          ctx.stroke();
          ctx.fillStyle = isDown ? '#eaf7ff' : '#c3d0e6';
          ctx.font = 'bold 11px ui-monospace, Menlo, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(key.label, x + keyW / 2, y + 13);
          ctx.fillStyle = isDown ? '#bfe9ff' : '#6b7c9c';
          ctx.font = '8px ui-monospace, Menlo, monospace';
          ctx.fillText(action, x + keyW / 2, y + 25);
        }
      }

      var ax = 380, ay = 40;
      ctx.textAlign = 'left';
      ctx.font = '11px ui-monospace, Menlo, monospace';
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('动作状态（down / pressed）', ax, 22);
      for (var a = 0; a < ACTIONS.length; a++) {
        var act = ACTIONS[a];
        var down = state.down.has(act);
        var pressed = state.lastPressed.has(act) || (state.pulse[act] || 0) > 0;
        var yy = ay + a * 20;
        ctx.fillStyle = down ? '#3ddc97' : '#2a3f6b';
        ctx.beginPath();
        ctx.arc(ax + 6, yy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = down ? '#eaf7ff' : '#93a4c3';
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillText(act, ax + 18, yy);
        if (pressed) {
          ctx.fillStyle = '#ffb703';
          ctx.font = 'bold 9px ui-monospace, Menlo, monospace';
          ctx.fillText('pressed', ax + 92, yy);
        }
      }

      var cx = 100, cy = 220, R = 52;
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
      ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
      ctx.stroke();
      ctx.fillStyle = '#93a4c3';
      ctx.font = '9px ui-monospace, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('move 向量（归一化）', cx, cy + R + 16);
      if (Math.hypot(moveX, moveY) > 0.001) {
        T.arrow(ctx, cx, cy, cx + moveX * R, cy - moveY * R, '#4cc9f0', 2);
      }
      ctx.fillStyle = '#bfe9ff';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('x=' + fmt(moveX, 2) + '  y=' + fmt(moveY, 2), cx, cy - R - 10);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#93a4c3';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('每帧末尾 input.endFrame() 清空 pressedSet 与 look 增量', 220, 220);
      ctx.fillStyle = '#bfe9ff';
      ctx.fillText('pressed 只存活一帧 → 适合 jump / interact / pause', 220, 240);
      ctx.fillStyle = '#93a4c3';
      ctx.fillText('down 持续到所有来源都松开 → 适合移动 / 开火', 220, 260);
      ctx.restore();
    }

    T.canvas2d(canvas, draw, { animate: true });
    T.controls(controlsEl, [
      { type: 'toggle', name: 'forward', label: '前进 forward (W)', value: false, onInput: function (v) { setAction('touch', 'forward', v); } },
      { type: 'toggle', name: 'left', label: '左移 left (A)', value: false, onInput: function (v) { setAction('touch', 'left', v); } },
      { type: 'toggle', name: 'jump', label: '跳跃 jump (Space)', value: false, onInput: function (v) { setAction('touch', 'jump', v); } },
      { type: 'toggle', name: 'sprint', label: '冲刺 sprint (Shift)', value: false, onInput: function (v) { setAction('touch', 'sprint', v); } },
      { type: 'toggle', name: 'crouch', label: '蹲下 crouch (C)', value: false, onInput: function (v) { setAction('touch', 'crouch', v); } },
      { type: 'toggle', name: 'interact', label: '交互 interact (E)', value: false, onInput: function (v) { setAction('touch', 'interact', v); } },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 4 — hitscan raycast
  // ---------------------------------------------------------------------------

  function initRayDemo(root) {
    var canvas = root.querySelector('#ch24-ray-canvas');
    var controlsEl = root.querySelector('#ch24-ray-controls');
    var readoutEl = root.querySelector('#ch24-ray-readout');
    if (!canvas || !controlsEl) return;

    var state = { angle: 18, enemyDist: 8, wall: true, weak: true, radius: 0.9 };

    function rayCircle(ox, oy, dx, dy, cx, cy, r) {
      var fx = ox - cx, fy = oy - cy;
      var b = fx * dx + fy * dy;
      var c = fx * fx + fy * fy - r * r;
      var disc = b * b - c;
      if (disc < 0) return null;
      var sq = Math.sqrt(disc);
      var t1 = -b - sq;
      var t2 = -b + sq;
      if (t1 >= 0) return t1;
      if (t2 >= 0) return t2;
      return null;
    }

    function rayAABB(ox, oy, dx, dy, minX, minY, maxX, maxY) {
      var tmin = -Infinity, tmax = Infinity;
      var axes = [[ox, dx, minX, maxX], [oy, dy, minY, maxY]];
      for (var i = 0; i < 2; i++) {
        var o = axes[i][0], d = axes[i][1], lo = axes[i][2], hi = axes[i][3];
        if (Math.abs(d) < 1e-8) {
          if (o < lo || o > hi) return null;
        } else {
          var t1 = (lo - o) / d;
          var t2 = (hi - o) / d;
          if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
          if (t1 > tmin) tmin = t1;
          if (t2 < tmax) tmax = t2;
          if (tmin > tmax) return null;
        }
      }
      if (tmax < 0) return null;
      return tmin >= 0 ? tmin : tmax;
    }

    function compute() {
      var rad = state.angle * Math.PI / 180;
      var dx = Math.cos(rad), dy = Math.sin(rad);
      var wallHit = state.wall ? rayAABB(0, 0, dx, dy, 4.2, -2.5, 4.8, 2.5) : null;
      var bodyHit = rayCircle(0, 0, dx, dy, state.enemyDist, 0, state.radius);
      var weakHit = state.weak ? rayCircle(0, 0, dx, dy, state.enemyDist, -0.35, 0.35) : null;
      var wallDist = wallHit !== null ? wallHit : Infinity;
      var enemyDist = bodyHit !== null ? bodyHit : Infinity;
      var weakDist = weakHit !== null ? weakHit : Infinity;
      var hit = { type: 'none', dist: Infinity, damage: 0 };
      if (wallDist < enemyDist && wallDist < weakDist) {
        hit = { type: 'wall', dist: wallDist, damage: 0 };
      } else if (weakDist < Infinity) {
        hit = { type: 'weak', dist: weakDist, damage: 28 * 2.2 };
      } else if (enemyDist < Infinity) {
        hit = { type: 'body', dist: enemyDist, damage: 28 };
      }
      return { dx: dx, dy: dy, wallDist: wallDist, enemyDist: enemyDist, weakDist: weakDist, hit: hit };
    }

    function updateReadout() {
      if (!readoutEl) return;
      var r = compute();
      var typeLabel = r.hit.type === 'none' ? '未命中' : r.hit.type === 'wall' ? '墙' : r.hit.type === 'weak' ? '弱点' : '身体';
      var cls = r.hit.type === 'weak' ? 'good' : r.hit.type === 'wall' ? 'warn' : r.hit.type === 'none' ? 'bad' : '';
      setReadout(readoutEl,
        kv('命中', typeLabel, cls) +
        kv('距离', r.hit.dist < Infinity ? fmt(r.hit.dist, 2) + ' m' : '—') +
        kv('伤害', r.hit.damage > 0 ? fmt(r.hit.damage, 1) : '0') +
        kv('墙距离', r.wallDist < Infinity ? fmt(r.wallDist, 2) + ' m' : '—') +
        kv('身体距离', r.enemyDist < Infinity ? fmt(r.enemyDist, 2) + ' m' : '—') +
        kv('弱点距离', r.weakDist < Infinity ? fmt(r.weakDist, 2) + ' m' : '—')
      );
    }

    function draw(ctx, w, h) {
      var r = compute();
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      virtualTransform(ctx, w, h, 640, 300, 6);

      var ox = 40, oy = 150, scale = 30;
      function wx(x) { return ox + x * scale; }
      function wy(y) { return oy + y * scale; }

      ctx.strokeStyle = 'rgba(147,164,195,0.12)';
      ctx.lineWidth = 1;
      for (var gx = 0; gx <= 14; gx++) {
        ctx.beginPath();
        ctx.moveTo(wx(gx), wy(-4.5));
        ctx.lineTo(wx(gx), wy(4.5));
        ctx.stroke();
      }
      for (var gy = -4; gy <= 4; gy++) {
        ctx.beginPath();
        ctx.moveTo(wx(0), wy(gy));
        ctx.lineTo(wx(14), wy(gy));
        ctx.stroke();
      }

      if (state.wall) {
        ctx.fillStyle = 'rgba(147,164,195,0.35)';
        ctx.strokeStyle = '#93a4c3';
        ctx.lineWidth = 1.5;
        ctx.fillRect(wx(4.2), wy(-2.5), (4.8 - 4.2) * scale, 5 * scale);
        ctx.strokeRect(wx(4.2), wy(-2.5), (4.8 - 4.2) * scale, 5 * scale);
        drawText(ctx, '墙', wx(4.5), wy(-2.9), '#c3d0e6', '10px ui-monospace, Menlo, monospace', 'center');
      }

      var ex = wx(state.enemyDist), ey = wy(0);
      ctx.beginPath();
      ctx.arc(ex, ey, state.radius * scale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,107,107,0.18)';
      ctx.fill();
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (state.weak) {
        ctx.beginPath();
        ctx.arc(ex, wy(-0.35), 0.35 * scale, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,183,3,0.35)';
        ctx.fill();
        ctx.strokeStyle = '#ffb703';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        drawText(ctx, 'weak', ex, wy(-0.35), '#ffb703', '8px ui-monospace, Menlo, monospace', 'center');
      }
      drawText(ctx, '敌人', ex, ey + state.radius * scale + 12, '#ff6b6b', '10px ui-monospace, Menlo, monospace', 'center');

      ctx.beginPath();
      ctx.arc(wx(0), wy(0), 0.35 * scale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(76,201,240,0.25)';
      ctx.fill();
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      drawText(ctx, '玩家', wx(0), wy(0) + 22, '#4cc9f0', '10px ui-monospace, Menlo, monospace', 'center');

      var maxT = 14;
      var endT = r.hit.dist < Infinity ? r.hit.dist : maxT;
      var hx = wx(r.dx * endT), hy = wy(r.dy * endT);
      ctx.strokeStyle = r.hit.type === 'none' ? 'rgba(76,201,240,0.45)' : '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(wx(0), wy(0));
      ctx.lineTo(hx, hy);
      ctx.stroke();

      if (r.hit.type !== 'none') {
        ctx.strokeStyle = r.hit.type === 'weak' ? '#ffb703' : r.hit.type === 'wall' ? '#93a4c3' : '#ff6b6b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hx - 6, hy - 6); ctx.lineTo(hx + 6, hy + 6);
        ctx.moveTo(hx + 6, hy - 6); ctx.lineTo(hx - 6, hy + 6);
        ctx.stroke();
      }

      var tx = 500;
      drawText(ctx, '射线求交结果', tx, 40, '#e8eefb', 'bold 12px ui-monospace, Menlo, monospace', 'left');
      var typeLabel = r.hit.type === 'none' ? '未命中' : r.hit.type === 'wall' ? '墙（遮挡）' : r.hit.type === 'weak' ? '弱点 ×2.2' : '身体 ×1';
      drawText(ctx, '命中：' + typeLabel, tx, 66, r.hit.type === 'weak' ? '#3ddc97' : r.hit.type === 'wall' ? '#ffb703' : '#c3d0e6', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 't = ' + (r.hit.dist < Infinity ? fmt(r.hit.dist, 2) + ' m' : '—'), tx, 88, '#bfe9ff', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '伤害 = ' + (r.hit.damage > 0 ? fmt(r.hit.damage, 1) : '0'), tx, 110, '#bfe9ff', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '墙 t = ' + (r.wallDist < Infinity ? fmt(r.wallDist, 2) : '—'), tx, 140, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '身体 t = ' + (r.enemyDist < Infinity ? fmt(r.enemyDist, 2) : '—'), tx, 160, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '弱点 t = ' + (r.weakDist < Infinity ? fmt(r.weakDist, 2) : '—'), tx, 180, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '取最小非负 t；墙更近则遮挡', tx, 214, '#6b7c9c', '9px ui-monospace, Menlo, monospace', 'left');
      ctx.restore();
    }

    var view = T.canvas2d(canvas, draw, { animate: false });
    T.controls(controlsEl, [
      {
        type: 'slider', name: 'angle', label: '瞄准角度', min: -45, max: 45, step: 1, value: state.angle,
        format: function (v) { return fmt(v, 0) + '°'; },
        onInput: function (v) { state.angle = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'slider', name: 'enemyDist', label: '敌人距离', min: 2, max: 12, step: 0.1, value: state.enemyDist,
        format: function (v) { return fmt(v, 1) + ' m'; },
        onInput: function (v) { state.enemyDist = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'slider', name: 'radius', label: '敌人半径', min: 0.5, max: 1.5, step: 0.05, value: state.radius,
        format: function (v) { return fmt(v, 2) + ' m'; },
        onInput: function (v) { state.radius = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'toggle', name: 'wall', label: '墙（遮挡）', value: state.wall,
        onInput: function (v) { state.wall = v; view.redraw(); updateReadout(); },
      },
      {
        type: 'toggle', name: 'weak', label: '弱点部位', value: state.weak,
        onInput: function (v) { state.weak = v; view.redraw(); updateReadout(); },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 5 — player movement physics
  // ---------------------------------------------------------------------------

  function initMoveDemo(root) {
    var canvas = root.querySelector('#ch24-move-canvas');
    var controlsEl = root.querySelector('#ch24-move-controls');
    var readoutEl = root.querySelector('#ch24-move-readout');
    var statusEl = root.querySelector('#ch24-move-status');
    if (!canvas || !controlsEl) return;

    var OVERHANG = { minX: 5.2, maxX: 7.2, minY: 1.15, maxY: 2.4 };
    var RADIUS = 0.32;
    var WALK = 3.8, CROUCH_SPEED = 1.9, STAND_H = 1.8, CROUCH_H = 1.15;
    var COYOTE = 0.12, JUMP_BUFFER = 0.13, APEX = 1.0;

    var state = {
      x: 2.2, y: 0, vx: 0, vy: 0,
      onGround: true, crouching: false,
      coyote: 0, jumpBuffer: 0,
      accel: 34, gravity: 21,
      autoRun: true, dir: 1,
      crouchToggle: false,
      jumpQueued: false,
      height: STAND_H,
      canStand: true,
      time: 0,
      trail: [],
      readoutTick: 0,
    };

    function canStand() {
      if (state.x + RADIUS <= OVERHANG.minX || state.x - RADIUS >= OVERHANG.maxX) return true;
      if (state.y >= OVERHANG.maxY) return true;
      return state.y + STAND_H <= OVERHANG.minY;
    }

    function step(dt) {
      state.time += dt;
      if (state.crouchToggle) state.crouching = true;
      else if (state.crouching && canStand()) state.crouching = false;
      state.canStand = canStand();
      state.height = state.crouching ? CROUCH_H : STAND_H;

      var moveX = state.autoRun ? state.dir : 0;
      var speedTarget = state.crouching ? CROUCH_SPEED : WALK;
      var targetVx = moveX * speedTarget;
      var accel = state.onGround ? (moveX !== 0 ? state.accel : 26) : (moveX !== 0 ? 9 : 0.6);
      var dv = targetVx - state.vx;
      var maxDelta = accel * dt;
      if (Math.abs(dv) <= maxDelta) state.vx = targetVx;
      else state.vx += Math.sign(dv) * maxDelta;

      var nextX = state.x + state.vx * dt;
      if (!state.crouching && nextX + RADIUS > OVERHANG.minX && nextX - RADIUS < OVERHANG.maxX && state.y < OVERHANG.maxY && state.y + STAND_H > OVERHANG.minY) {
        if (state.vx > 0) nextX = OVERHANG.minX - RADIUS;
        else if (state.vx < 0) nextX = OVERHANG.maxX + RADIUS;
        state.vx = 0;
        if (state.autoRun) state.dir *= -1;
      }
      if (nextX < 0.5) { nextX = 0.5; state.vx = 0; if (state.autoRun) state.dir = 1; }
      if (nextX > 11.5) { nextX = 11.5; state.vx = 0; if (state.autoRun) state.dir = -1; }
      state.x = nextX;

      if (state.jumpQueued) { state.jumpBuffer = JUMP_BUFFER; state.jumpQueued = false; }
      state.coyote = state.onGround ? COYOTE : Math.max(0, state.coyote - dt);
      state.jumpBuffer = Math.max(0, state.jumpBuffer - dt);
      if (state.jumpBuffer > 0 && state.coyote > 0 && (!state.crouching || canStand())) {
        state.vy = Math.sqrt(2 * state.gravity * APEX);
        state.jumpBuffer = 0;
        state.coyote = 0;
        state.onGround = false;
        state.crouching = false;
        state.height = STAND_H;
      }

      state.vy -= state.gravity * dt * 0.5;
      state.y += state.vy * dt;
      if (state.x + RADIUS > OVERHANG.minX && state.x - RADIUS < OVERHANG.maxX && state.y + state.height > OVERHANG.minY && state.y < OVERHANG.maxY) {
        if (state.vy > 0) {
          state.y = OVERHANG.minY - state.height;
          state.vy = 0;
        }
      }
      if (state.y <= 0) {
        state.y = 0;
        if (state.vy < 0) state.vy = 0;
        state.onGround = true;
      } else {
        state.onGround = false;
        state.vy -= state.gravity * dt * 0.5;
      }
      state.trail.push({ x: state.x, y: state.y });
      if (state.trail.length > 80) state.trail.shift();
    }

    function updateReadout() {
      if (!readoutEl) return;
      setReadout(readoutEl,
        kv('x', fmt(state.x, 2) + ' m') +
        kv('y', fmt(state.y, 2) + ' m') +
        kv('vx', fmt(state.vx, 2) + ' m/s') +
        kv('vy', fmt(state.vy, 2) + ' m/s') +
        kv('onGround', state.onGround ? 'true' : 'false', state.onGround ? 'good' : 'warn') +
        kv('coyote', fmt(state.coyote, 2) + ' s') +
        kv('jumpBuffer', fmt(state.jumpBuffer, 2) + ' s') +
        kv('height', fmt(state.height, 2) + ' m') +
        kv('canStand', state.canStand ? 'true' : 'false', state.canStand ? 'good' : 'bad')
      );
    }

    function draw(ctx, w, h, time, dt) {
      step(dt);
      state.readoutTick++;
      if (state.readoutTick % 6 === 0) updateReadout();
      if (statusEl) statusEl.textContent = state.onGround ? (state.crouching ? '蹲下中' : '在地面') : '空中';

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      virtualTransform(ctx, w, h, 640, 300, 6);

      var ox = 20, groundY = 230, scale = 50;
      function wx(x) { return ox + x * scale; }
      function wy(y) { return groundY - y * scale; }

      ctx.fillStyle = 'rgba(76,201,240,0.06)';
      ctx.fillRect(wx(0), wy(3), 12 * scale, 3 * scale);
      ctx.strokeStyle = 'rgba(147,164,195,0.35)';
      ctx.lineWidth = 1;
      for (var gx = 0; gx <= 12; gx++) {
        ctx.beginPath();
        ctx.moveTo(wx(gx), wy(0));
        ctx.lineTo(wx(gx), wy(3));
        ctx.stroke();
      }
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(wx(0), wy(0));
      ctx.lineTo(wx(12), wy(0));
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,183,3,0.18)';
      ctx.strokeStyle = '#ffb703';
      ctx.lineWidth = 1.5;
      ctx.fillRect(wx(OVERHANG.minX), wy(OVERHANG.maxY), (OVERHANG.maxX - OVERHANG.minX) * scale, (OVERHANG.maxY - OVERHANG.minY) * scale);
      ctx.strokeRect(wx(OVERHANG.minX), wy(OVERHANG.maxY), (OVERHANG.maxX - OVERHANG.minX) * scale, (OVERHANG.maxY - OVERHANG.minY) * scale);
      drawText(ctx, '低矮顶棚（高 1.15 m）', wx((OVERHANG.minX + OVERHANG.maxX) / 2), wy(OVERHANG.maxY) - 10, '#ffb703', '9px ui-monospace, Menlo, monospace', 'center');

      for (var t = 0; t < state.trail.length; t += 4) {
        var tr = state.trail[t];
        ctx.fillStyle = 'rgba(76,201,240,0.18)';
        ctx.beginPath();
        ctx.arc(wx(tr.x), wy(tr.y + state.height * 0.5), 2, 0, Math.PI * 2);
        ctx.fill();
      }

      var px = wx(state.x) - RADIUS * scale;
      var py = wy(state.y + state.height);
      var pw = RADIUS * 2 * scale;
      var ph = state.height * scale;
      T.roundRect(ctx, px, py, pw, ph, 6);
      ctx.fillStyle = state.crouching ? 'rgba(255,183,3,0.35)' : 'rgba(61,220,151,0.35)';
      ctx.fill();
      ctx.strokeStyle = state.crouching ? '#ffb703' : '#3ddc97';
      ctx.lineWidth = 2;
      ctx.stroke();

      var cx = wx(state.x), cy = wy(state.y + state.height * 0.5);
      if (Math.abs(state.vx) > 0.05 || Math.abs(state.vy) > 0.05) {
        T.arrow(ctx, cx, cy, cx + state.vx * 8, cy - state.vy * 8, '#4cc9f0', 2);
      }

      drawText(ctx, 'x = ' + fmt(state.x, 2) + ' m', 20, 24, '#bfe9ff', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'vx = ' + fmt(state.vx, 2) + '  vy = ' + fmt(state.vy, 2), 20, 44, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'onGround = ' + state.onGround + '  height = ' + fmt(state.height, 2), 20, 64, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'coyote = ' + fmt(state.coyote, 2) + ' s  jumpBuffer = ' + fmt(state.jumpBuffer, 2) + ' s', 20, 84, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'canStand = ' + state.canStand, 20, 104, state.canStand ? '#3ddc97' : '#ff6b6b', '10px ui-monospace, Menlo, monospace', 'left');

      var barX = 430, barY = 24, barW = 180, barH = 8;
      drawText(ctx, 'coyote', barX, barY - 8, '#93a4c3', '9px ui-monospace, Menlo, monospace', 'left');
      ctx.fillStyle = 'rgba(147,164,195,0.2)';
      ctx.fillRect(barX, barY, barW, barH);
      ctx.fillStyle = '#3ddc97';
      ctx.fillRect(barX, barY, barW * clamp(state.coyote / COYOTE, 0, 1), barH);
      drawText(ctx, 'jumpBuffer', barX, barY + 30, '#93a4c3', '9px ui-monospace, Menlo, monospace', 'left');
      ctx.fillStyle = 'rgba(147,164,195,0.2)';
      ctx.fillRect(barX, barY + 38, barW, barH);
      ctx.fillStyle = '#ffb703';
      ctx.fillRect(barX, barY + 38, barW * clamp(state.jumpBuffer / JUMP_BUFFER, 0, 1), barH);
      ctx.restore();
    }

    T.canvas2d(canvas, draw, { animate: true });
    var ctl = T.controls(controlsEl, [
      {
        type: 'slider', name: 'accel', label: '地面加速度', min: 10, max: 60, step: 1, value: state.accel,
        format: function (v) { return fmt(v, 0) + ' m/s²'; },
        onInput: function (v) { state.accel = v; updateReadout(); },
      },
      {
        type: 'slider', name: 'gravity', label: '重力 g', min: 10, max: 30, step: 0.5, value: state.gravity,
        format: function (v) { return fmt(v, 1) + ' m/s²'; },
        onInput: function (v) { state.gravity = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'autoRun', label: '自动来回走', value: state.autoRun,
        onInput: function (v) { state.autoRun = v; },
      },
      {
        type: 'toggle', name: 'crouch', label: '蹲下（C）', value: state.crouchToggle,
        onInput: function (v) { state.crouchToggle = v; },
      },
      {
        type: 'button', name: 'jump', label: '跳跃（Space）',
        onClick: function () { state.jumpQueued = true; },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () {
          state.x = 2.2; state.y = 0; state.vx = 0; state.vy = 0;
          state.onGround = true; state.crouching = false;
          state.coyote = 0; state.jumpBuffer = 0;
          state.dir = 1; state.crouchToggle = false;
          state.trail.length = 0;
          ctl.set('crouch', false);
          ctl.set('autoRun', true);
          updateReadout();
        },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 6 — reactive HUD binding
  // ---------------------------------------------------------------------------

  function initHudDemo(root) {
    var canvas = root.querySelector('#ch24-hud-canvas');
    var controlsEl = root.querySelector('#ch24-hud-controls');
    var readoutEl = root.querySelector('#ch24-hud-readout');
    if (!canvas || !controlsEl) return;

    var activeEffect = null;
    var currentDeps = null;

    function makeSignal(id, initial) {
      var value = initial;
      var subs = new Set();
      return {
        id: id,
        read: function () {
          if (activeEffect) {
            subs.add(activeEffect);
            if (currentDeps) currentDeps.add(id);
          }
          return value;
        },
        write: function (v) {
          if (Object.is(v, value)) return false;
          value = v;
          Array.from(subs).forEach(function (fn) { fn(); });
          return true;
        },
        peek: function () { return value; },
      };
    }

    var S = {
      hp: makeSignal('hp', 100),
      ammo: makeSignal('ammo', 30),
      reserve: makeSignal('reserve', 120),
      objective: makeSignal('objective', 'Cut the three uplink relays'),
      relaysDone: makeSignal('relaysDone', 0),
      relaysTotal: makeSignal('relaysTotal', 3),
      hitSeq: makeSignal('hitSeq', 0),
      hitKind: makeSignal('hitKind', ''),
    };

    var NODES = [
      { id: 'hpText', label: '.h-hp-n', deps: ['hp'], writes: 0, flash: 0 },
      { id: 'hpBar', label: '.h-hp-bar i', deps: ['hp'], writes: 0, flash: 0 },
      { id: 'ammoText', label: '.h-ammo-n', deps: ['ammo'], writes: 0, flash: 0 },
      { id: 'pips', label: '.h-pips i', deps: ['ammo'], writes: 0, flash: 0 },
      { id: 'reserveText', label: '.h-ammo-r', deps: ['reserve'], writes: 0, flash: 0 },
      { id: 'objectiveText', label: '.h-obj-t', deps: ['objective'], writes: 0, flash: 0 },
      { id: 'relayPips', label: '.h-relays', deps: ['relaysDone', 'relaysTotal'], writes: 0, flash: 0 },
      { id: 'hitMarker', label: '.h-hit', deps: ['hitSeq', 'hitKind'], writes: 0, flash: 0 },
    ];

    var SIGNAL_NODES = [
      { id: 'hp', label: 'hp', y: 44 },
      { id: 'ammo', label: 'ammo', y: 78 },
      { id: 'reserve', label: 'reserve', y: 112 },
      { id: 'objective', label: 'objective', y: 146 },
      { id: 'relays', label: 'relaysDone/Total', y: 180 },
      { id: 'hit', label: 'hitSeq/Kind', y: 214 },
    ];

    function signalGroup(dep) {
      if (dep === 'relaysDone' || dep === 'relaysTotal') return 'relays';
      if (dep === 'hitSeq' || dep === 'hitKind') return 'hit';
      return dep;
    }

    var state = {
      naive: false,
      totalWrites: 0,
      writeTimes: [],
      now: 0,
      hitFlash: 0,
      lastHitKind: '',
      readoutTick: 0,
    };

    function recordWrite() {
      state.totalWrites++;
      state.writeTimes.push(state.now);
      if (state.writeTimes.length > 4000) state.writeTimes.shift();
    }

    NODES.forEach(function (node) {
      var effect = function () {
        currentDeps = new Set();
        node.deps.forEach(function (d) { S[d].read(); });
        currentDeps = null;
        node.writes++;
        node.flash = 1;
        recordWrite();
      };
      activeEffect = effect;
      effect();
      activeEffect = null;
    });

    function damage() { S.hp.write(Math.max(0, S.hp.peek() - 25)); }
    function heal() { S.hp.write(Math.min(100, S.hp.peek() + 25)); }
    function fire() { S.ammo.write(Math.max(0, S.ammo.peek() - 1)); }
    function reload() {
      var need = 30 - S.ammo.peek();
      if (need <= 0) return;
      var take = Math.min(need, S.reserve.peek());
      S.ammo.write(S.ammo.peek() + take);
      S.reserve.write(S.reserve.peek() - take);
    }
    function cutRelay() {
      var next = Math.min(3, S.relaysDone.peek() + 1);
      S.relaysDone.write(next);
      var remaining = 3 - next;
      S.objective.write(
        next >= 3
          ? 'Get to the boat'
          : remaining === 1
            ? 'Cut the last relay'
            : 'Cut the remaining ' + remaining + ' relays'
      );
    }
    function hit() {
      S.hitKind.write('weak');
      S.hitSeq.write(S.hitSeq.peek() + 1);
      state.hitFlash = 1;
      state.lastHitKind = 'weak';
    }
    function reset() {
      S.hp.write(100);
      S.ammo.write(30);
      S.reserve.write(120);
      S.relaysDone.write(0);
      S.objective.write('Cut the three uplink relays');
      S.hitSeq.write(0);
      S.hitKind.write('');
      state.hitFlash = 0;
    }

    function updateReadout() {
      if (!readoutEl) return;
      var cutoff = state.now - 1;
      var recent = 0;
      for (var i = 0; i < state.writeTimes.length; i++) {
        if (state.writeTimes[i] >= cutoff) recent++;
      }
      setReadout(readoutEl,
        kv('hp', String(S.hp.peek())) +
        kv('ammo', String(S.ammo.peek()) + ' / ' + String(S.reserve.peek())) +
        kv('relays', String(S.relaysDone.peek()) + '/' + String(S.relaysTotal.peek())) +
        kv('总写入', String(state.totalWrites)) +
        kv('写入/秒', String(recent), state.naive ? 'bad' : 'good') +
        kv('模式', state.naive ? '每帧直接写 DOM' : 'signal + 脏检查', state.naive ? 'warn' : 'good')
      );
    }

    function draw(ctx, w, h, time, dt) {
      state.now = time;
      if (state.hitFlash > 0) state.hitFlash = Math.max(0, state.hitFlash - dt * 2.5);
      NODES.forEach(function (node) {
        if (node.flash > 0) node.flash = Math.max(0, node.flash - dt * 2.2);
      });
      if (state.naive) {
        NODES.forEach(function (node) {
          node.writes++;
          node.flash = 1;
          recordWrite();
        });
      }
      state.readoutTick++;
      if (state.readoutTick % 6 === 0) updateReadout();

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      virtualTransform(ctx, w, h, 640, 300, 6);

      // HUD mock
      var hx = 20, hy = 20, hw = 280, hh = 260;
      T.roundRect(ctx, hx, hy, hw, hh, 10);
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(147,164,195,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();

      drawText(ctx, 'OBJECTIVE', hx + 14, hy + 20, '#6b7c9c', '9px ui-monospace, Menlo, monospace', 'left');
      var obj = S.objective.peek();
      if (obj.length > 30) obj = obj.slice(0, 29) + '…';
      drawText(ctx, obj, hx + 14, hy + 38, '#e8eefb', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'Relays', hx + 14, hy + 62, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      for (var rp = 0; rp < 3; rp++) {
        ctx.beginPath();
        ctx.arc(hx + 70 + rp * 18, hy + 62, 5, 0, Math.PI * 2);
        ctx.fillStyle = rp < S.relaysDone.peek() ? '#3ddc97' : '#2a3f6b';
        ctx.fill();
      }
      drawText(ctx, S.relaysDone.peek() + '/' + S.relaysTotal.peek(), hx + 130, hy + 62, '#bfe9ff', '10px ui-monospace, Menlo, monospace', 'left');

      drawText(ctx, 'VITALS', hx + 14, hy + 96, '#6b7c9c', '9px ui-monospace, Menlo, monospace', 'left');
      var hp = S.hp.peek();
      drawText(ctx, String(hp), hx + 14, hy + 118, hp <= 30 ? '#ff6b6b' : '#e8eefb', 'bold 18px ui-monospace, Menlo, monospace', 'left');
      var segs = Math.ceil((hp / 100) * 10);
      for (var s = 0; s < 10; s++) {
        ctx.fillStyle = s < segs ? (segs <= 3 ? '#ff6b6b' : '#3ddc97') : '#22314f';
        ctx.fillRect(hx + 56 + s * 20, hy + 110, 16, 12);
      }

      drawText(ctx, 'AMMO', hx + 14, hy + 154, '#6b7c9c', '9px ui-monospace, Menlo, monospace', 'left');
      var ammo = S.ammo.peek();
      drawText(ctx, String(ammo).padStart(2, '0'), hx + 14, hy + 178, ammo <= 8 ? '#ffb703' : '#e8eefb', 'bold 18px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, String(S.reserve.peek()).padStart(3, '0'), hx + 58, hy + 180, '#93a4c3', '11px ui-monospace, Menlo, monospace', 'left');
      for (var p = 0; p < 30; p++) {
        var col = p % 15;
        var row = Math.floor(p / 15);
        ctx.fillStyle = p < ammo ? '#4cc9f0' : '#22314f';
        ctx.fillRect(hx + 14 + col * 16, hy + 196 + row * 10, 12, 6);
      }

      var hitAlpha = state.hitFlash;
      if (hitAlpha > 0) {
        var mx = hx + hw / 2, my = hy + hh / 2;
        ctx.strokeStyle = 'rgba(255,183,3,' + hitAlpha + ')';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx - 14, my - 14); ctx.lineTo(mx - 5, my - 5);
        ctx.moveTo(mx + 14, my - 14); ctx.lineTo(mx + 5, my - 5);
        ctx.moveTo(mx - 14, my + 14); ctx.lineTo(mx - 5, my + 5);
        ctx.moveTo(mx + 14, my + 14); ctx.lineTo(mx + 5, my + 5);
        ctx.stroke();
      }

      // dependency graph
      var gx = 330;
      drawText(ctx, 'signal', gx + 40, 24, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'center');
      drawText(ctx, 'DOM 节点', gx + 190, 24, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'center');
      var signalY = {};
      for (var sn = 0; sn < SIGNAL_NODES.length; sn++) {
        var sig = SIGNAL_NODES[sn];
        signalY[sig.id] = sig.y;
        T.roundRect(ctx, gx, sig.y - 12, 90, 24, 6);
        ctx.fillStyle = 'rgba(61,220,151,0.12)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(61,220,151,0.5)';
        ctx.lineWidth = 1;
        ctx.stroke();
        drawText(ctx, sig.label, gx + 45, sig.y, '#bfe9ff', '9px ui-monospace, Menlo, monospace', 'center');
      }
      var nodeY = {};
      for (var nn = 0; nn < NODES.length; nn++) {
        var node = NODES[nn];
        var ny = 40 + nn * 29;
        nodeY[node.id] = ny;
        var flash = node.flash;
        for (var d = 0; d < node.deps.length; d++) {
          var group = signalGroup(node.deps[d]);
          var sy = signalY[group];
          if (sy === undefined) continue;
          ctx.strokeStyle = flash > 0.05 ? 'rgba(255,183,3,' + (0.25 + 0.75 * flash) + ')' : 'rgba(147,164,195,0.16)';
          ctx.lineWidth = flash > 0.05 ? 1.6 : 1;
          ctx.beginPath();
          ctx.moveTo(gx + 90, sy);
          ctx.bezierCurveTo(gx + 130, sy, gx + 140, ny, gx + 170, ny);
          ctx.stroke();
        }
      }
      for (var n2 = 0; n2 < NODES.length; n2++) {
        var nd = NODES[n2];
        var y2 = nodeY[nd.id];
        T.roundRect(ctx, gx + 170, y2 - 11, 130, 22, 6);
        ctx.fillStyle = nd.flash > 0.05 ? 'rgba(255,183,3,0.22)' : 'rgba(19,32,60,0.8)';
        ctx.fill();
        ctx.strokeStyle = nd.flash > 0.05 ? '#ffb703' : 'rgba(147,164,195,0.3)';
        ctx.lineWidth = 1;
        ctx.stroke();
        drawText(ctx, nd.label, gx + 178, y2, '#c3d0e6', '9px ui-monospace, Menlo, monospace', 'left');
        drawText(ctx, String(nd.writes), gx + 294, y2, '#93a4c3', '8px ui-monospace, Menlo, monospace', 'right');
      }
      ctx.restore();
    }

    T.canvas2d(canvas, draw, { animate: true });
    T.controls(controlsEl, [
      { type: 'button', name: 'damage', label: '受到伤害 -25', onClick: damage },
      { type: 'button', name: 'heal', label: '治疗 +25', onClick: heal },
      { type: 'button', name: 'fire', label: '开火 -1', onClick: fire },
      { type: 'button', name: 'reload', label: '换弹', onClick: reload },
      { type: 'button', name: 'cut', label: '切断中继', onClick: cutRelay },
      { type: 'button', name: 'hit', label: '命中敌人（弱点）', onClick: hit },
      { type: 'button', name: 'reset', label: '重置', onClick: reset },
      {
        type: 'toggle', name: 'naive', label: '每帧直接写 DOM（不做脏检查）', value: state.naive,
        onInput: function (v) { state.naive = v; updateReadout(); },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 7 — settings persistence
  // ---------------------------------------------------------------------------

  function initSettingsDemo(root) {
    var canvas = root.querySelector('#ch24-settings-canvas');
    var controlsEl = root.querySelector('#ch24-settings-controls');
    var readoutEl = root.querySelector('#ch24-settings-readout');
    if (!canvas || !controlsEl) return;

    var DEFAULTS = { quality: 'auto', sens: 1, invertY: false, volume: 0.8, fov: 74 };
    var QUALITY_NAMES = ['low', 'medium', 'high', 'ultra'];
    var state = {
      raw: { quality: 'auto', sens: 1, invertY: false, volume: 0.8, fov: 74 },
      stored: null,
      loaded: { quality: 'auto', sens: 1, invertY: false, volume: 0.8, fov: 74 },
      clamped: { sens: false, volume: false, fov: false, quality: false },
      lastAction: '初始状态',
      saveCount: 0,
      loadCount: 0,
    };

    function validate(raw) {
      var out = { quality: 'auto', sens: 1, invertY: false, volume: 0.8, fov: 74 };
      var clamped = { sens: false, volume: false, fov: false, quality: false };
      if (raw && typeof raw === 'object') {
        if (raw.quality === 'auto' || QUALITY_NAMES.indexOf(raw.quality) >= 0) {
          out.quality = raw.quality;
        } else if (raw.quality !== undefined) {
          clamped.quality = true;
        }
        if (Number.isFinite(raw.sens)) {
          out.sens = Math.min(3, Math.max(0.2, raw.sens));
          if (out.sens !== raw.sens) clamped.sens = true;
        }
        out.invertY = !!raw.invertY;
        if (Number.isFinite(raw.volume)) {
          out.volume = Math.min(1, Math.max(0, raw.volume));
          if (out.volume !== raw.volume) clamped.volume = true;
        }
        if (Number.isFinite(raw.fov)) {
          out.fov = Math.min(95, Math.max(60, raw.fov));
          if (out.fov !== raw.fov) clamped.fov = true;
        }
      }
      return { settings: out, clamped: clamped };
    }

    function updateReadout() {
      if (!readoutEl) return;
      var c = state.clamped;
      var clampedList = [];
      if (c.sens) clampedList.push('sens');
      if (c.volume) clampedList.push('volume');
      if (c.fov) clampedList.push('fov');
      if (c.quality) clampedList.push('quality');
      setReadout(readoutEl,
        kv('存储', state.stored === null ? '(空)' : state.stored) +
        kv('加载后', 'sens ' + fmt(state.loaded.sens, 2) + ' · vol ' + fmt(state.loaded.volume, 2) + ' · fov ' + fmt(state.loaded.fov, 0) + ' · ' + state.loaded.quality) +
        kv('钳制字段', clampedList.length ? clampedList.join(', ') : '无', clampedList.length ? 'warn' : 'good') +
        kv('保存/加载', state.saveCount + ' / ' + state.loadCount) +
        kv('最近', state.lastAction)
      );
    }

    function drawClampBar(ctx, x, y, w, label, raw, lo, hi, domainLo, domainHi, loaded, clamped) {
      drawText(ctx, label, x, y - 12, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      var trackY = y;
      var trackH = 10;
      ctx.fillStyle = 'rgba(255,107,107,0.25)';
      ctx.fillRect(x, trackY, w, trackH);
      var loX = x + ((lo - domainLo) / (domainHi - domainLo)) * w;
      var hiX = x + ((hi - domainLo) / (domainHi - domainLo)) * w;
      ctx.fillStyle = 'rgba(61,220,151,0.35)';
      ctx.fillRect(loX, trackY, hiX - loX, trackH);
      ctx.strokeStyle = 'rgba(147,164,195,0.4)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, trackY + 0.5, w - 1, trackH - 1);
      var rawX = x + clamp((raw - domainLo) / (domainHi - domainLo), 0, 1) * w;
      ctx.fillStyle = '#ffb703';
      ctx.fillRect(rawX - 1.5, trackY - 4, 3, trackH + 8);
      var loadedX = x + clamp((loaded - domainLo) / (domainHi - domainLo), 0, 1) * w;
      ctx.fillStyle = '#4cc9f0';
      ctx.beginPath();
      ctx.arc(loadedX, trackY + trackH + 8, 4, 0, Math.PI * 2);
      ctx.fill();
      drawText(ctx, 'raw ' + fmt(raw, 2) + ' → ' + fmt(loaded, 2) + (clamped ? '  (钳制)' : ''), x + w, y - 12, clamped ? '#ffb703' : '#93a4c3', '9px ui-monospace, Menlo, monospace', 'right');
    }

    function draw(ctx, w, h) {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);
      virtualTransform(ctx, w, h, 640, 300, 6);

      drawText(ctx, '合法范围（绿）与钳制', 20, 24, '#e8eefb', 'bold 11px ui-monospace, Menlo, monospace', 'left');
      drawClampBar(ctx, 20, 56, 270, 'sens [0.2, 3]', state.raw.sens, 0.2, 3, 0, 5, state.loaded.sens, state.clamped.sens);
      drawClampBar(ctx, 20, 104, 270, 'volume [0, 1]', state.raw.volume, 0, 1, -0.5, 1.5, state.loaded.volume, state.clamped.volume);
      drawClampBar(ctx, 20, 152, 270, 'fov [60, 95]', state.raw.fov, 60, 95, 30, 120, state.loaded.fov, state.clamped.fov);
      drawText(ctx, 'quality: raw ' + state.raw.quality + ' → ' + state.loaded.quality + (state.clamped.quality ? '  (回退 auto)' : ''), 20, 200, state.clamped.quality ? '#ffb703' : '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, 'invertY: ' + (state.raw.invertY ? 'true' : 'false') + ' → ' + (state.loaded.invertY ? 'true' : 'false'), 20, 220, '#93a4c3', '10px ui-monospace, Menlo, monospace', 'left');

      var jx = 330, jy = 30, jw = 290, jh = 190;
      T.roundRect(ctx, jx, jy, jw, jh, 10);
      ctx.fillStyle = 'rgba(10,16,32,0.85)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(147,164,195,0.25)';
      ctx.lineWidth = 1;
      ctx.stroke();
      drawText(ctx, 'localStorage["saltline.settings.v1"]', jx + 12, jy + 20, '#4cc9f0', '10px ui-monospace, Menlo, monospace', 'left');
      var text = state.stored === null ? '(空)' : state.stored;
      var lines = [];
      var line = '';
      for (var i = 0; i < text.length; i++) {
        line += text[i];
        if (line.length >= 34) { lines.push(line); line = ''; }
      }
      if (line) lines.push(line);
      for (var l = 0; l < lines.length && l < 9; l++) {
        drawText(ctx, lines[l], jx + 12, jy + 44 + l * 15, '#c3d0e6', '10px ui-monospace, Menlo, monospace', 'left');
      }
      drawText(ctx, '读取时：JSON.parse → 校验 → 钳制 → 默认值兜底', jx + 12, jy + jh - 14, '#6b7c9c', '9px ui-monospace, Menlo, monospace', 'left');

      drawText(ctx, '最近操作：' + state.lastAction, 20, 270, '#bfe9ff', '10px ui-monospace, Menlo, monospace', 'left');
      ctx.restore();
    }

    var view = T.canvas2d(canvas, draw, { animate: false });

    function refresh() { view.redraw(); updateReadout(); }

    var ctl = T.controls(controlsEl, [
      {
        type: 'slider', name: 'sens', label: '原始 sens', min: 0, max: 5, step: 0.05, value: state.raw.sens,
        format: function (v) { return fmt(v, 2); },
        onInput: function (v) { state.raw.sens = v; refresh(); },
      },
      {
        type: 'slider', name: 'volume', label: '原始 volume', min: -0.5, max: 1.5, step: 0.05, value: state.raw.volume,
        format: function (v) { return fmt(v, 2); },
        onInput: function (v) { state.raw.volume = v; refresh(); },
      },
      {
        type: 'slider', name: 'fov', label: '原始 fov', min: 30, max: 120, step: 1, value: state.raw.fov,
        format: function (v) { return fmt(v, 0) + '°'; },
        onInput: function (v) { state.raw.fov = v; refresh(); },
      },
      {
        type: 'select', name: 'quality', label: '原始 quality', value: state.raw.quality,
        options: [
          { value: 'auto', label: 'auto' },
          { value: 'low', label: 'low' },
          { value: 'medium', label: 'medium' },
          { value: 'high', label: 'high' },
          { value: 'ultra', label: 'ultra' },
          { value: 'invalid', label: 'invalid（非法）' },
        ],
        onInput: function (v) { state.raw.quality = v; refresh(); },
      },
      {
        type: 'toggle', name: 'invertY', label: '原始 invertY', value: state.raw.invertY,
        onInput: function (v) { state.raw.invertY = v; refresh(); },
      },
      {
        type: 'button', name: 'save', label: '保存到 localStorage',
        onClick: function () {
          state.stored = JSON.stringify(state.raw);
          state.saveCount++;
          state.lastAction = 'saveSettings → localStorage';
          refresh();
        },
      },
      {
        type: 'button', name: 'load', label: '加载并校验',
        onClick: function () {
          if (state.stored === null) {
            state.loaded = { quality: DEFAULTS.quality, sens: DEFAULTS.sens, invertY: DEFAULTS.invertY, volume: DEFAULTS.volume, fov: DEFAULTS.fov };
            state.clamped = { sens: false, volume: false, fov: false, quality: false };
            state.lastAction = '无存储 → 使用默认值';
          } else {
            var parsed = null;
            try { parsed = JSON.parse(state.stored); } catch (err) { parsed = null; }
            var res = validate(parsed);
            state.loaded = res.settings;
            state.clamped = res.clamped;
            state.lastAction = 'loadSettings → 校验/钳制';
          }
          state.loadCount++;
          refresh();
        },
      },
      {
        type: 'button', name: 'corrupt', label: '注入损坏 JSON',
        onClick: function () {
          state.stored = JSON.stringify({ quality: 'ultra-max', sens: 99, invertY: 1, volume: -3, fov: 500 });
          state.lastAction = '注入损坏 JSON（尚未加载）';
          refresh();
        },
      },
      {
        type: 'button', name: 'reset', label: '重置默认',
        onClick: function () {
          state.raw = { quality: DEFAULTS.quality, sens: DEFAULTS.sens, invertY: DEFAULTS.invertY, volume: DEFAULTS.volume, fov: DEFAULTS.fov };
          state.stored = null;
          state.loaded = { quality: DEFAULTS.quality, sens: DEFAULTS.sens, invertY: DEFAULTS.invertY, volume: DEFAULTS.volume, fov: DEFAULTS.fov };
          state.clamped = { sens: false, volume: false, fov: false, quality: false };
          state.lastAction = '重置默认';
          ctl.set('sens', DEFAULTS.sens);
          ctl.set('volume', DEFAULTS.volume);
          ctl.set('fov', DEFAULTS.fov);
          ctl.set('quality', DEFAULTS.quality);
          ctl.set('invertY', DEFAULTS.invertY);
          refresh();
        },
      },
    ]);
    updateReadout();
  }

  // ---------------------------------------------------------------------------
  // Demo 8 — touch joystick and drag look
  // ---------------------------------------------------------------------------

  function initTouchDemo(root) {
    var canvas = root.querySelector('#ch24-touch-canvas');
    var controlsEl = root.querySelector('#ch24-touch-controls');
    var readoutEl = root.querySelector('#ch24-touch-readout');
    var statusEl = root.querySelector('#ch24-touch-status');
    if (!canvas || !controlsEl) return;

    var R = 58;
    var state = {
      stick: { active: false, id: -1, startX: 0, startY: 0, dx: 0, dy: 0, nx: 0, ny: 0 },
      look: { active: false, id: -1, lastX: 0, lastY: 0, dx: 0, dy: 0, crossX: 0, crossY: 0 },
      sens: 1,
      showThreshold: true,
      trail: [],
      readoutTick: 0,
    };

    function localPoint(e) {
      var rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top, w: rect.width, h: rect.height };
    }

    function onDown(e) {
      var p = localPoint(e);
      if (p.x < p.w * 0.5 && !state.stick.active) {
        state.stick.active = true;
        state.stick.id = e.pointerId;
        state.stick.startX = p.x;
        state.stick.startY = p.y;
        state.stick.dx = 0;
        state.stick.dy = 0;
        state.stick.nx = 0;
        state.stick.ny = 0;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      } else if (!state.look.active) {
        state.look.active = true;
        state.look.id = e.pointerId;
        state.look.lastX = p.x;
        state.look.lastY = p.y;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
        e.preventDefault();
      }
    }

    function onMove(e) {
      var p = localPoint(e);
      if (state.stick.active && e.pointerId === state.stick.id) {
        var dx = p.x - state.stick.startX;
        var dy = p.y - state.stick.startY;
        var len = Math.hypot(dx, dy);
        if (len > R) {
          dx *= R / len;
          dy *= R / len;
        }
        state.stick.dx = dx;
        state.stick.dy = dy;
        state.stick.nx = dx / R;
        state.stick.ny = -dy / R;
        e.preventDefault();
      } else if (state.look.active && e.pointerId === state.look.id) {
        var ldx = p.x - state.look.lastX;
        var ldy = p.y - state.look.lastY;
        state.look.dx += ldx * 0.0052 * state.sens;
        state.look.dy += ldy * 0.0052 * state.sens;
        state.look.lastX = p.x;
        state.look.lastY = p.y;
        var maxX = Math.max(20, p.w * 0.5 - 30);
        var maxY = Math.max(20, p.h * 0.5 - 30);
        state.look.crossX = clamp(state.look.crossX + ldx * 0.6, -maxX, maxX);
        state.look.crossY = clamp(state.look.crossY + ldy * 0.6, -maxY, maxY);
        state.trail.push({ x: state.look.crossX, y: state.look.crossY });
        if (state.trail.length > 40) state.trail.shift();
        e.preventDefault();
      }
    }

    function onUp(e) {
      if (state.stick.active && e.pointerId === state.stick.id) {
        state.stick.active = false;
        state.stick.id = -1;
        state.stick.dx = 0;
        state.stick.dy = 0;
        state.stick.nx = 0;
        state.stick.ny = 0;
      }
      if (state.look.active && e.pointerId === state.look.id) {
        state.look.active = false;
        state.look.id = -1;
      }
    }

    canvas.addEventListener('pointerdown', onDown, { passive: false });
    canvas.addEventListener('pointermove', onMove, { passive: false });
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    T.onCleanup(root, function () {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
    });

    function updateReadout() {
      if (!readoutEl) return;
      var mag = Math.hypot(state.stick.nx, state.stick.ny);
      var sprint = mag > 0.93 && state.stick.ny > 0.8;
      setReadout(readoutEl,
        kv('stick', '[' + fmt(state.stick.nx, 2) + ', ' + fmt(state.stick.ny, 2) + ']') +
        kv('|stick|', fmt(mag, 2)) +
        kv('sprint', sprint ? 'true' : 'false', sprint ? 'good' : '') +
        kv('look Δ', '[' + fmt(state.look.dx, 2) + ', ' + fmt(state.look.dy, 2) + ']') +
        kv('灵敏度', fmt(state.sens, 2) + '×') +
        kv('模式', state.stick.active ? '摇杆' : state.look.active ? '视角' : '等待输入')
      );
    }

    function draw(ctx, w, h, time, dt) {
      state.readoutTick++;
      if (state.readoutTick % 6 === 0) updateReadout();
      if (statusEl) statusEl.textContent = state.stick.active ? '摇杆中' : state.look.active ? '视角拖动中' : '等待输入';

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#060a14';
      ctx.fillRect(0, 0, w, h);

      var half = w * 0.5;
      ctx.fillStyle = 'rgba(76,201,240,0.05)';
      ctx.fillRect(0, 0, half, h);
      ctx.fillStyle = 'rgba(124,92,255,0.05)';
      ctx.fillRect(half, 0, w - half, h);
      ctx.strokeStyle = 'rgba(147,164,195,0.2)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(half, 0);
      ctx.lineTo(half, h);
      ctx.stroke();
      drawText(ctx, '左半屏：移动摇杆', 12, 18, '#4cc9f0', '11px ui-monospace, Menlo, monospace', 'left');
      drawText(ctx, '右半屏：视角拖动', half + 12, 18, '#c9b8ff', '11px ui-monospace, Menlo, monospace', 'left');

      var baseX = state.stick.active ? state.stick.startX : half * 0.5;
      var baseY = state.stick.active ? state.stick.startY : h * 0.6;
      ctx.strokeStyle = 'rgba(76,201,240,0.45)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(baseX, baseY, R, 0, Math.PI * 2);
      ctx.stroke();
      if (state.showThreshold) {
        ctx.strokeStyle = 'rgba(255,183,3,0.55)';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(baseX, baseY, R * 0.93, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        drawText(ctx, '冲刺阈值 0.93', baseX, baseY - R - 10, '#ffb703', '9px ui-monospace, Menlo, monospace', 'center');
      }
      var nubX = baseX + state.stick.dx;
      var nubY = baseY + state.stick.dy;
      ctx.beginPath();
      ctx.arc(nubX, nubY, 18, 0, Math.PI * 2);
      ctx.fillStyle = state.stick.active ? 'rgba(76,201,240,0.45)' : 'rgba(76,201,240,0.18)';
      ctx.fill();
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      if (state.stick.active && Math.hypot(state.stick.dx, state.stick.dy) > 1) {
        T.arrow(ctx, baseX, baseY, nubX, nubY, '#4cc9f0', 2);
      }
      drawText(ctx, 'stick = (' + fmt(state.stick.nx, 2) + ', ' + fmt(state.stick.ny, 2) + ')', 12, h - 14, '#bfe9ff', '10px ui-monospace, Menlo, monospace', 'left');

      var lookCx = half + (w - half) * 0.5;
      var lookCy = h * 0.5;
      var cx = lookCx + state.look.crossX;
      var cy = lookCy + state.look.crossY;
      for (var t = 0; t < state.trail.length; t++) {
        var tr = state.trail[t];
        ctx.fillStyle = 'rgba(201,184,255,' + (0.05 + 0.35 * (t / state.trail.length)) + ')';
        ctx.beginPath();
        ctx.arc(lookCx + tr.x, lookCy + tr.y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#c9b8ff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.moveTo(cx - 22, cy); ctx.lineTo(cx - 8, cy);
      ctx.moveTo(cx + 8, cy); ctx.lineTo(cx + 22, cy);
      ctx.moveTo(cx, cy - 22); ctx.lineTo(cx, cy - 8);
      ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, cy + 22);
      ctx.stroke();
      drawText(ctx, 'look Δ = (' + fmt(state.look.dx, 2) + ', ' + fmt(state.look.dy, 2) + ')', half + 12, h - 14, '#c9b8ff', '10px ui-monospace, Menlo, monospace', 'left');
    }

    T.canvas2d(canvas, draw, { animate: true });
    T.controls(controlsEl, [
      {
        type: 'slider', name: 'sens', label: '灵敏度', min: 0.5, max: 2, step: 0.05, value: state.sens,
        format: function (v) { return fmt(v, 2) + '×'; },
        onInput: function (v) { state.sens = v; updateReadout(); },
      },
      {
        type: 'toggle', name: 'threshold', label: '显示冲刺阈值', value: state.showThreshold,
        onInput: function (v) { state.showThreshold = v; },
      },
      {
        type: 'button', name: 'reset', label: '重置',
        onClick: function () {
          state.stick.active = false;
          state.stick.id = -1;
          state.stick.dx = 0; state.stick.dy = 0;
          state.stick.nx = 0; state.stick.ny = 0;
          state.look.active = false;
          state.look.id = -1;
          state.look.dx = 0; state.look.dy = 0;
          state.look.crossX = 0; state.look.crossY = 0;
          state.trail.length = 0;
          updateReadout();
        },
      },
    ]);
    updateReadout();
  }
})();
