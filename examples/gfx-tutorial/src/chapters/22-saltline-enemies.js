/**
 * Chapter 22 — Saltline enemies: Gull (flying drone) and Hound (legged walker).
 *
 * Standards-first tour of enemy AI and procedural animation: state machines,
 * perception, steering, 2-bone IK, damped springs, procedural gait, A* grid
 * navigation, hit detection and health, then how Saltline implements each.
 */
(function () {
  'use strict';
  var T = window.GfxTutorial;

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  function wrapAngle(a) {
    var t = a % (Math.PI * 2);
    if (t > Math.PI) t -= Math.PI * 2;
    else if (t < -Math.PI) t += Math.PI * 2;
    return t;
  }
  function smoothstep(t) { return t * t * (3 - 2 * t); }

  // ---------------------------------------------------------------------------
  // SVG diagrams
  // ---------------------------------------------------------------------------

  var ARCH_SVG = [
    '<svg viewBox="0 0 760 190" width="100%" role="img" aria-label="Saltline 敌人子系统数据流">',
    '<defs><marker id="ch22-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker></defs>',
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">',
    '<rect x="8" y="18" width="128" height="64" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="72" y="44" fill="#e8eefb" font-size="12">EnemyManager</text>',
    '<text x="72" y="62" fill="#93a4c3" font-size="9">think() · token · rally</text>',
    '<rect x="160" y="18" width="128" height="64" rx="10" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.6"/>',
    '<text x="224" y="44" fill="#e8eefb" font-size="12">EnemyState</text>',
    '<text x="224" y="62" fill="#93a4c3" font-size="9">mode · hp · pos · vel</text>',
    '<rect x="312" y="18" width="150" height="64" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>',
    '<text x="387" y="42" fill="#e8eefb" font-size="10">updateGull / updateHound</text>',
    '<text x="387" y="60" fill="#93a4c3" font-size="10">状态机 · 转向 · IK · 步态</text>',
    '<rect x="486" y="18" width="118" height="64" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>',
    '<text x="545" y="44" fill="#e8eefb" font-size="12">anim signals</text>',
    '<text x="545" y="62" fill="#93a4c3" font-size="8.5">reactive-signals ref()</text>',
    '<rect x="628" y="18" width="124" height="64" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="690" y="44" fill="#e8eefb" font-size="12">Rig → gfx</text>',
    '<text x="690" y="62" fill="#93a4c3" font-size="10">group + Surface</text>',
    '<rect x="8" y="116" width="128" height="56" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.5"/>',
    '<text x="72" y="140" fill="#e8eefb" font-size="12">hooks</text>',
    '<text x="72" y="157" fill="#93a4c3" font-size="8.2">onFire · onStep · onSmoke</text>',
    '<rect x="160" y="116" width="128" height="56" rx="10" fill="rgba(124,92,255,0.10)" stroke="#7c5cff" stroke-opacity="0.5"/>',
    '<text x="224" y="140" fill="#e8eefb" font-size="12">manager.tick</text>',
    '<text x="224" y="157" fill="#93a4c3" font-size="10">感知节流 · token 冷却</text>',
    '<rect x="312" y="116" width="150" height="56" rx="10" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="387" y="140" fill="#e8eefb" font-size="12">physics</text>',
    '<text x="387" y="157" fill="#93a4c3" font-size="10">raycast · nav.findPath</text>',
    '<rect x="486" y="116" width="118" height="56" rx="10" fill="rgba(255,107,107,0.08)" stroke="#ff6b6b" stroke-opacity="0.5"/>',
    '<text x="545" y="140" fill="#e8eefb" font-size="12">死亡 / 残骸</text>',
    '<text x="545" y="157" fill="#93a4c3" font-size="10">爆炸 · 下沉 · 回收</text>',
    '<rect x="628" y="116" width="124" height="56" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>',
    '<text x="690" y="140" fill="#e8eefb" font-size="12">玩家 / 子弹</text>',
    '<text x="690" y="157" fill="#93a4c3" font-size="10">命中检测 · 伤害</text>',
    '</g>',
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch22-arrow)">',
    '<line x1="138" y1="50" x2="156" y2="50"/>',
    '<line x1="290" y1="50" x2="308" y2="50"/>',
    '<line x1="464" y1="50" x2="482" y2="50"/>',
    '<line x1="606" y1="50" x2="624" y2="50"/>',
    '<line x1="387" y1="114" x2="387" y2="86"/>',
    '<line x1="224" y1="114" x2="224" y2="86"/>',
    '<line x1="330" y1="84" x2="140" y2="128"/>',
    '<line x1="440" y1="84" x2="520" y2="114"/>',
    '</g>',
    '</svg>',
  ].join('');

  var FSM_SVG = [
    '<svg viewBox="0 0 760 310" width="100%" role="img" aria-label="Saltline 敌人状态机">',
    '<defs><marker id="ch22-arrow2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4cc9f0"/></marker></defs>',
    '<g font-family="ui-monospace, Menlo, monospace" text-anchor="middle">',
    '<text x="20" y="18" fill="#93a4c3" font-size="11" text-anchor="start">共享模式（manager.think）</text>',
    '<rect x="20" y="30" width="130" height="54" rx="10" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.6"/>',
    '<text x="85" y="53" fill="#e8eefb" font-size="12">patrol</text>',
    '<text x="85" y="70" fill="#93a4c3" font-size="10">绕 home 巡逻</text>',
    '<rect x="210" y="30" width="130" height="54" rx="10" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.6"/>',
    '<text x="275" y="53" fill="#e8eefb" font-size="12">investigate</text>',
    '<text x="275" y="70" fill="#93a4c3" font-size="10">前往 lastKnown</text>',
    '<rect x="400" y="30" width="130" height="54" rx="10" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b" stroke-opacity="0.6"/>',
    '<text x="465" y="53" fill="#e8eefb" font-size="12">engage</text>',
    '<text x="465" y="70" fill="#93a4c3" font-size="10">交战 · 申请 token</text>',
    '<rect x="590" y="30" width="130" height="54" rx="10" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.6"/>',
    '<text x="655" y="53" fill="#e8eefb" font-size="12">search</text>',
    '<text x="655" y="70" fill="#93a4c3" font-size="10">搜索 lastKnown</text>',
    '<text x="178" y="50" fill="#93a4c3" font-size="9">噪音 / rally</text>',
    '<text x="368" y="50" fill="#93a4c3" font-size="9">los &amp; seeT</text>',
    '<text x="558" y="50" fill="#93a4c3" font-size="9">noSeeT &gt; 4s</text>',
    '<text x="370" y="128" fill="#93a4c3" font-size="9">modeT ≤ 0</text>',
    '<text x="180" y="162" fill="#93a4c3" font-size="9">modeT ≤ 0</text>',
    '<text x="560" y="14" fill="#93a4c3" font-size="9">再次 los</text>',
    '<text x="20" y="190" fill="#93a4c3" font-size="11" text-anchor="start">Gull 攻击子状态（state.attack）</text>',
    '<rect x="20" y="200" width="80" height="36" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="60" y="223" fill="#e8eefb" font-size="11">idle</text>',
    '<rect x="140" y="200" width="80" height="36" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>',
    '<text x="180" y="223" fill="#e8eefb" font-size="11">tele</text>',
    '<rect x="260" y="200" width="80" height="36" rx="8" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b" stroke-opacity="0.55"/>',
    '<text x="300" y="223" fill="#e8eefb" font-size="11">burst</text>',
    '<text x="120" y="216" fill="#93a4c3" font-size="9">对准</text>',
    '<text x="240" y="216" fill="#93a4c3" font-size="9">0.55s</text>',
    '<text x="360" y="216" fill="#93a4c3" font-size="9">3 发</text>',
    '<text x="346" y="235" fill="#93a4c3" font-size="9">打完 → idle</text>',
    '<text x="20" y="258" fill="#93a4c3" font-size="11" text-anchor="start">Hound 交战子状态（state.action）</text>',
    '<rect x="10" y="268" width="64" height="34" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="42" y="290" fill="#e8eefb" font-size="10">move</text>',
    '<rect x="94" y="268" width="64" height="34" rx="8" fill="rgba(76,201,240,0.10)" stroke="#4cc9f0" stroke-opacity="0.55"/>',
    '<text x="126" y="290" fill="#e8eefb" font-size="10">aim</text>',
    '<rect x="178" y="268" width="64" height="34" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>',
    '<text x="210" y="290" fill="#e8eefb" font-size="10">tele</text>',
    '<rect x="262" y="268" width="64" height="34" rx="8" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b" stroke-opacity="0.55"/>',
    '<text x="294" y="290" fill="#e8eefb" font-size="10">burst</text>',
    '<rect x="346" y="268" width="64" height="34" rx="8" fill="rgba(124,92,255,0.12)" stroke="#7c5cff" stroke-opacity="0.55"/>',
    '<text x="378" y="290" fill="#e8eefb" font-size="10">cool</text>',
    '<rect x="430" y="268" width="64" height="34" rx="8" fill="rgba(255,183,3,0.10)" stroke="#ffb703" stroke-opacity="0.55"/>',
    '<text x="462" y="290" fill="#e8eefb" font-size="10">wind</text>',
    '<rect x="514" y="268" width="64" height="34" rx="8" fill="rgba(255,107,107,0.10)" stroke="#ff6b6b" stroke-opacity="0.55"/>',
    '<text x="546" y="290" fill="#e8eefb" font-size="10">lunge</text>',
    '<rect x="598" y="268" width="64" height="34" rx="8" fill="rgba(61,220,151,0.10)" stroke="#3ddc97" stroke-opacity="0.55"/>',
    '<text x="630" y="290" fill="#e8eefb" font-size="10">recover</text>',
    '<text x="690" y="290" fill="#93a4c3" font-size="9">→ move</text>',
    '</g>',
    '<g stroke="#4cc9f0" stroke-width="1.5" fill="none" marker-end="url(#ch22-arrow2)">',
    '<line x1="150" y1="57" x2="206" y2="57"/>',
    '<line x1="340" y1="57" x2="396" y2="57"/>',
    '<line x1="530" y1="57" x2="586" y2="57"/>',
    '<path d="M655,84 C655,132 85,132 85,84"/>',
    '<path d="M275,84 C275,168 85,168 85,84"/>',
    '<path d="M655,30 C655,6 465,6 465,30"/>',
    '<line x1="100" y1="218" x2="136" y2="218"/>',
    '<line x1="220" y1="218" x2="256" y2="218"/>',
    '<path d="M300,236 C300,252 60,252 60,240"/>',
    '<line x1="74" y1="285" x2="90" y2="285"/>',
    '<line x1="158" y1="285" x2="174" y2="285"/>',
    '<line x1="242" y1="285" x2="258" y2="285"/>',
    '<line x1="326" y1="285" x2="342" y2="285"/>',
    '<line x1="410" y1="285" x2="426" y2="285"/>',
    '<line x1="494" y1="285" x2="510" y2="285"/>',
    '<line x1="578" y1="285" x2="594" y2="285"/>',
    '</g>',
    '</svg>',
  ].join('');

  var IK_SVG = [
    '<svg viewBox="0 0 760 280" width="100%" role="img" aria-label="两骨骼 IK 余弦定理几何">',
    '<g font-family="ui-monospace, Menlo, monospace">',
    '<circle cx="180" cy="50" r="7" fill="#4cc9f0"/>',
    '<text x="160" y="38" fill="#e8eefb" font-size="12">髋 H</text>',
    '<line x1="180" y1="50" x2="330" y2="90" stroke="#4cc9f0" stroke-width="4"/>',
    '<line x1="330" y1="90" x2="400" y2="240" stroke="#3ddc97" stroke-width="4"/>',
    '<line x1="180" y1="50" x2="400" y2="240" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="6 5"/>',
    '<line x1="400" y1="240" x2="423" y2="260" stroke="#ffb703" stroke-width="1.5" stroke-dasharray="3 4"/>',
    '<circle cx="330" cy="90" r="6" fill="#3ddc97"/>',
    '<circle cx="400" cy="240" r="7" fill="#ffb703"/>',
    '<text x="240" y="58" fill="#4cc9f0" font-size="12">L1</text>',
    '<text x="378" y="160" fill="#3ddc97" font-size="12">L2</text>',
    '<text x="300" y="160" fill="#ffb703" font-size="12">u</text>',
    '<text x="430" y="272" fill="#ffb703" font-size="10">可达上限 L1+L2</text>',
    '<path d="M228.3,62.9 A50,50 0 0 1 217.8,82.7" fill="none" stroke="#ff6b6b" stroke-width="2"/>',
    '<text x="242" y="82" fill="#ff6b6b" font-size="12">α</text>',
    '<path d="M346.9,126.3 A40,40 0 0 1 291.4,79.6" fill="none" stroke="#7c5cff" stroke-width="2"/>',
    '<text x="312" y="128" fill="#7c5cff" font-size="12">β</text>',
    '<text x="480" y="42" fill="#e8eefb" font-size="12">余弦定理（2-bone IK）</text>',
    '<text x="480" y="70" fill="#cfe0fb" font-size="10">u = |T − H|，先夹到 [|L1−L2|+ε, 0.995(L1+L2)]</text>',
    '<text x="480" y="98" fill="#cfe0fb" font-size="11">cos α = (L1² + u² − L2²) / (2·L1·u)</text>',
    '<text x="480" y="126" fill="#cfe0fb" font-size="11">cos β = (L1² + L2² − u²) / (2·L1·L2)</text>',
    '<text x="480" y="154" fill="#cfe0fb" font-size="11">大腿方向 = φ ± α，φ = atan2(Ty, Tx)</text>',
    '<text x="480" y="182" fill="#cfe0fb" font-size="11">膝盖弯曲角 = π − β</text>',
    '<text x="480" y="210" fill="#93a4c3" font-size="9">Saltline：hip = hipAngle − elevation</text>',
    '<text x="480" y="222" fill="#93a4c3" font-size="9">knee = −(π − kneeAngle)</text>',
    '<text x="480" y="236" fill="#93a4c3" font-size="10">三维版本先用 l0 求外展角 abd，再在矢状面解 2-bone</text>',
    '</g>',
    '</svg>',
  ].join('');

  var ASTAR_SVG = [
    '<svg viewBox="0 0 760 220" width="100%" role="img" aria-label="A* 网格寻路示意">',
    '<g font-family="ui-monospace, Menlo, monospace">',
    '<rect x="30" y="30" width="272" height="170" rx="6" fill="rgba(10,16,32,0.6)" stroke="#1e2a44"/>',
    '<g stroke="#1e2a44" stroke-width="1">',
    '<line x1="64" y1="30" x2="64" y2="200"/><line x1="98" y1="30" x2="98" y2="200"/><line x1="132" y1="30" x2="132" y2="200"/><line x1="166" y1="30" x2="166" y2="200"/><line x1="200" y1="30" x2="200" y2="200"/><line x1="234" y1="30" x2="234" y2="200"/><line x1="268" y1="30" x2="268" y2="200"/>',
    '<line x1="30" y1="64" x2="302" y2="64"/><line x1="30" y1="98" x2="302" y2="98"/><line x1="30" y1="132" x2="302" y2="132"/><line x1="30" y1="166" x2="302" y2="166"/>',
    '</g>',
    '<rect x="166" y="98" width="34" height="34" fill="rgba(255,107,107,0.28)"/>',
    '<rect x="166" y="132" width="34" height="34" fill="rgba(255,107,107,0.28)"/>',
    '<rect x="166" y="166" width="34" height="34" fill="rgba(255,107,107,0.28)"/>',
    '<rect x="98" y="132" width="34" height="34" fill="rgba(255,107,107,0.28)"/>',
    '<rect x="98" y="166" width="34" height="34" fill="rgba(255,107,107,0.28)"/>',
    '<rect x="64" y="64" width="34" height="34" fill="rgba(61,220,151,0.35)"/>',
    '<rect x="234" y="98" width="34" height="34" fill="rgba(255,183,3,0.35)"/>',
    '<rect x="98" y="98" width="34" height="34" fill="rgba(76,201,240,0.22)"/>',
    '<rect x="132" y="98" width="34" height="34" fill="rgba(76,201,240,0.22)"/>',
    '<rect x="200" y="98" width="34" height="34" fill="rgba(76,201,240,0.22)"/>',
    '<rect x="98" y="64" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<rect x="132" y="64" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<rect x="166" y="64" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<rect x="200" y="64" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<rect x="234" y="64" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<rect x="64" y="98" width="34" height="34" fill="rgba(124,92,255,0.32)"/>',
    '<polyline points="81,81 81,47 115,47 149,47 183,47 217,47 251,47 251,81 251,115" fill="none" stroke="#ffb703" stroke-width="3"/>',
    '<text x="81" y="86" fill="#06101f" font-size="11" text-anchor="middle" font-weight="700">S</text>',
    '<text x="251" y="120" fill="#06101f" font-size="11" text-anchor="middle" font-weight="700">G</text>',
    '<text x="330" y="42" fill="#e8eefb" font-size="12">A*：f(n) = g(n) + h(n)</text>',
    '<text x="330" y="68" fill="#cfe0fb" font-size="11">g：起点到 n 的实际代价（直走 1，斜走 √2）</text>',
    '<text x="330" y="94" fill="#cfe0fb" font-size="11">h：八方向 octile 启发式</text>',
    '<text x="330" y="120" fill="#ffb703" font-size="11">h = dx + dz + (√2 − 2)·min(dx, dz)</text>',
    '<text x="330" y="146" fill="#cfe0fb" font-size="11">对角移动禁止穿角：两侧正交格必须可走</text>',
    '<text x="330" y="172" fill="#cfe0fb" font-size="11">路径平滑：从当前点找最远可直达点</text>',
    '<text x="330" y="198" fill="#93a4c3" font-size="10">青=open（待扩展） 紫=closed（已扩展） 黄=路径</text>',
    '</g>',
    '</svg>',
  ].join('');

  // ---------------------------------------------------------------------------
  // Real source excerpts (Saltline)
  // ---------------------------------------------------------------------------

  var RIG_SRC = [
    'export class RigBuilder {',
    '  bones: BoneDef[] = []',
    '  private index: Record<string, number> = {}',
    '  private slots = new Map<string, Map<string, SlotEntry[]>>()',
    '',
    '  bone(name: string, parent: string | null, x = 0, y = 0, z = 0): BoneDef {',
    '    const parentBone = parent ? this.bones[this.index[parent]] : null',
    '    if (parent && !parentBone) throw new Error(`rig: unknown parent bone ${parent}`)',
    '    const world: [number, number, number] = [',
    '      x + (parentBone ? parentBone.world[0] : 0),',
    '      y + (parentBone ? parentBone.world[1] : 0),',
    '      z + (parentBone ? parentBone.world[2] : 0),',
    '    ]',
    '    const def: BoneDef = { name, parent, local: [x, y, z], world, children: [] }',
    '    if (parentBone) parentBone.children.push(name)',
    '    this.index[name] = this.bones.length',
    '    this.bones.push(def)',
    '    return def',
    '  }',
  ].join('\n');

  var MANAGER_THINK_SRC = [
    '      state.senseT -= dt',
    '      if (state.senseT <= 0) {',
    '        state.senseT = 0.11 + rng() * 0.08',
    '        let los = false',
    '        if (player.alive !== false) {',
    '          // ... distance / view-cone dot test, then physics.lineOfSight(state.sensor, eye)',
    '        }',
    '        state.los = los',
    '      }',
    '      if (state.los) {',
    '        state.seeT += dt',
    '        state.noSeeT = 0',
    '        // ... lastKnown = player.pos; exposure += dt * ENEMY_TUNING.exposureUp',
    '      } else {',
    '        state.noSeeT += dt',
    '        state.seeT = Math.max(0, state.seeT - dt * 0.6)',
    '        // ... exposure -= dt * ENEMY_TUNING.exposureDown',
    '      }',
    '      if (state.mode === \'engage\') {',
    '        if (state.noSeeT > ENEMY_TUNING.loseSight || player.alive === false) {',
    '          state.mode = \'search\'',
    '          state.modeT = ENEMY_TUNING.searchTime + rng() * 3',
    '          manager.releaseToken(state)',
    '        }',
    '      } else if (state.los && state.seeT > (state.mode === \'patrol\' ? threshold : threshold * 0.45)) {',
    '        state.mode = \'engage\'',
    '        state.noSeeT = 0',
    '        manager.events?.emit(\'enemy:alert\', { enemy: state })',
    '        manager.rally(state.pos, 18, player.pos, state)',
    '      } else if (state.mode !== \'patrol\') {',
    '        state.modeT -= dt',
    '        if (state.modeT <= 0) {',
    '          state.mode = \'patrol\'',
    '          state.home.x = state.pos.x',
    '          state.home.z = state.pos.z',
    '        }',
    '      }',
  ].join('\n');

  var GULL_STEER_SRC = [
    '  const accel = state.scratchAccel',
    '  accel.x = (targetX - state.pos.x) * 2.2 - state.vel.x * 2.4',
    '  accel.y = (targetY - state.pos.y) * 5 - state.vel.y * 3.6',
    '  accel.z = (targetZ - state.pos.z) * 2.2 - state.vel.z * 2.4',
    '  state.feeler = (state.feeler + 1) % 3',
    '  const horizontalSpeed = Math.hypot(state.vel.x, state.vel.z)',
    '  // Feeler 0: horizontal obstacle probe; 1: ground probe; 2: ceiling probe.',
    '  if (state.feeler === 0 && horizontalSpeed > 0.6) {',
    '    const dir = state.scratchDir',
    '    dir.x = state.vel.x / horizontalSpeed; dir.y = 0; dir.z = state.vel.z / horizontalSpeed',
    '    const probeLen = 2.2 + horizontalSpeed * 0.5',
    '    const hit = physics.raycast(state.pos, dir, probeLen)',
    '    if (hit) {',
    '      const strength = 1 - hit.dist / probeLen',
    '      state.avoid.x = hit.normal.x * 26 * strength',
    '      state.avoid.y = hit.normal.y * 26 * strength + 9 * strength',
    '      state.avoid.z = hit.normal.z * 26 * strength',
    '      if (strength > 0.5) { state.orbitDir = -state.orbitDir; state.flipT = 2.5 }',
    '    }',
    '  } else if (state.feeler === 1) {',
    '    const groundHit = physics.raycast(state.pos, DOWN, 2.4)',
    '    if (groundHit && !state.hoverFixed) state.avoid.y += (2.4 - groundHit.dist) * 10',
    '  } else if (state.feeler === 2) {',
    '    // ... ceiling probe (runs every 0.35 s)',
    '  }',
    '  accel.x += state.avoid.x; accel.y += state.avoid.y; accel.z += state.avoid.z',
    '  const avoidDecay = Math.exp(-6 * dt)',
    '  state.avoid.x *= avoidDecay; state.avoid.y *= avoidDecay; state.avoid.z *= avoidDecay',
  ].join('\n');

  var GULL_GIMBAL_SRC = [
    '  const toTarget = state.scratchToTarget',
    '  toTarget.x = aimPoint.x - state.sensor.x',
    '  toTarget.y = aimPoint.y - state.sensor.y',
    '  toTarget.z = aimPoint.z - state.sensor.z',
    '  const localX = toTarget.x * aimCosYaw - toTarget.z * aimSinYaw',
    '  const localZ = toTarget.x * aimSinYaw + toTarget.z * aimCosYaw',
    '  const localY = toTarget.y',
    '  const gimbalYawTarget = Math.atan2(localX, localZ)',
    '  const gimbalPitchTarget = clamp(Math.atan2(-localY, Math.hypot(localX, localZ)), -0.5, 1.5)',
    '  const gimbalBlend = 1 - Math.exp(-9 * dt)',
    '  state.gimbalYaw += wrapAngle(gimbalYawTarget - state.gimbalYaw) * gimbalBlend',
    '  state.gimbalPitch += (gimbalPitchTarget - state.gimbalPitch) * gimbalBlend',
    '  state.anim.gimbalYaw.value = state.gimbalYaw',
    '  state.anim.ballPitch.value = state.gimbalPitch - state.pitch',
    '  state.anim.gunPitch.value = clamp(state.gimbalPitch, -0.2, 1.3) - state.pitch',
  ].join('\n');

  var MATH_SPRING_SRC = [
    'export function springStep(',
    '  spring: Spring,',
    '  target: number,',
    '  stiffness: number,',
    '  damping: number,',
    '  dt: number',
    '): number {',
    '  spring.v += ((target - spring.x) * stiffness - spring.v * damping) * dt',
    '  spring.x += spring.v * dt',
    '  return spring.x',
    '}',
  ].join('\n');

  var MATH_IK_SRC = [
    'export function solveLegIK(',
    '  out: LegIK,',
    '  e: number,',
    '  t: number,',
    '  n: number,',
    '  side: number,',
    '  l0: number,',
    '  l1: number,',
    '  l2: number',
    '): LegIK {',
    '  const radial = e * e + t * t',
    '  const lateral = Math.sqrt(Math.max(radial - l0 * l0, 1e-6))',
    '  out.abd = Math.atan2(t, e) - Math.atan2(-lateral, side * l0)',
    '  // ... wrap abd to [-PI, PI]',
    '  let reach = Math.hypot(lateral, n)',
    '  const maxReach = (l1 + l2) * 0.995',
    '  const minReach = Math.abs(l1 - l2) + 0.03',
    '  out.reach = reach / (l1 + l2)',
    '  if (reach > maxReach) reach = maxReach',
    '  else if (reach < minReach) reach = minReach',
    '  const elevation = Math.atan2(n, lateral)',
    '  const hipCos = (l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach)',
    '  const kneeCos = (l1 * l1 + l2 * l2 - reach * reach) / (2 * l1 * l2)',
    '  const hipAngle = Math.acos(hipCos < -1 ? -1 : hipCos > 1 ? 1 : hipCos)',
    '  const kneeAngle = Math.acos(kneeCos < -1 ? -1 : kneeCos > 1 ? 1 : kneeCos)',
    '  out.hip = hipAngle - elevation',
    '  out.knee = -(Math.PI - kneeAngle)',
    '  return out',
    '}',
  ].join('\n');

  var HOUND_WALK_SRC = [
    'function updateHoundWalk(state: HoundState, dt: number): void {',
    '  const velX = Math.sin(state.yaw) * state.speed + state.push.x',
    '  const velZ = Math.cos(state.yaw) * state.speed + state.push.z',
    '  const moving = state.speed > 0.15 || Math.abs(state.yawRate) > 0.25',
    '  if (state.swingPair < 0) {',
    '    state.idleT = moving ? 0 : state.idleT + dt',
    '    const travel = state.speed + Math.abs(state.yawRate) * 0.5',
    '    const lead = clamp(0.27 - travel * 0.026, 0.14, 0.27)',
    '    let bestPair = -1, bestReach = 0',
    '    for (let pairIndex = 0; pairIndex < 2; pairIndex++) {',
    '      let reach = 0',
    '      for (const leg of PAIRS[pairIndex]) {',
    '        footTarget(state.scratchPos, leg, state.pos.x + velX * lead, state.pos.z + velZ * lead, state.yaw + state.yawRate * lead)',
    '        const footReach = Math.hypot(state.scratchPos.x - state.feet[leg].cur.x, state.scratchPos.z - state.feet[leg].cur.z)',
    '        if (footReach > reach) reach = footReach',
    '      }',
    '      if (pairIndex !== state.lastPair) reach *= 1.25',
    '      if (reach > bestReach) { bestReach = reach; bestPair = pairIndex }',
    '    }',
    '    const threshold = moving ? 0.09 : state.idleT > 0.25 ? 0.035 : 1e9',
    '    if (bestPair >= 0 && bestReach > threshold) {',
    '      state.swingPair = bestPair; state.swingT = 0; state.swingDur = lead',
    '      state.lift = 0.065 + Math.min(0.09, travel * 0.02)',
    '      // ... record from/cur and predict to with 1.5x lead, sample ground height',
    '    }',
    '  } else {',
    '    state.swingT += dt / state.swingDur',
    '    const progress = state.swingT >= 1 ? 1 : state.swingT',
    '    const eased = progress * progress * (3 - 2 * progress)',
    '    for (const leg of PAIRS[state.swingPair]) {',
    '      const foot = state.feet[leg]',
    '      foot.cur.x = foot.from.x + (foot.to.x - foot.from.x) * eased',
    '      foot.cur.y = foot.from.y + (foot.to.y - foot.from.y) * eased + Math.sin(Math.PI * progress) * state.lift',
    '      foot.cur.z = foot.from.z + (foot.to.z - foot.from.z) * eased',
    '    }',
    '    if (state.swingT >= 1) {',
    '      const frontFoot = state.feet[PAIRS[state.swingPair][0]]',
    '      hooks?.onStep?.(state, frontFoot.cur, \'hound\', state.speed)',
    '      state.bobSpring.v -= 0.12 + state.speed * 0.03',
    '      state.lastPair = state.swingPair; state.swingPair = -1',
    '    }',
    '  }',
    '}',
  ].join('\n');

  var HOUND_POSE_SRC = [
    'function updateHoundPose(state: HoundState, dt: number): void {',
    '  const cosYaw = Math.cos(state.yaw), sinYaw = Math.sin(state.yaw)',
    '  const frontHeight = (state.feet[0].cur.y + state.feet[1].cur.y) * 0.5',
    '  const rearHeight = (state.feet[2].cur.y + state.feet[3].cur.y) * 0.5',
    '  const leftHeight = (state.feet[0].cur.y + state.feet[2].cur.y) * 0.5',
    '  const rightHeight = (state.feet[1].cur.y + state.feet[3].cur.y) * 0.5',
    '  const avgFootLift = (frontHeight + rearHeight) * 0.5 - state.pos.y',
    '  const accel = dt > 0 ? (state.speed - state.prevSpeed) / dt : 0',
    '  let pitchTarget = Math.atan2(rearHeight - frontHeight, 0.8) * 0.6 + clamp(accel * 0.006, -0.07, 0.07)',
    '  let rollTarget = Math.atan2(leftHeight - rightHeight, 0.55) * 0.6 + clamp(state.yawRate * state.speed * 0.02, -0.12, 0.12)',
    '  let liftTarget = avgFootLift * 0.45 - Math.min(0.05, state.speed * 0.011)',
    '  if (state.alive) {',
    '    springStep(state.bobSpring, liftTarget, 160, 17, dt)',
    '    springStep(state.pitchSpring, pitchTarget, 130, 15, dt)',
    '    springStep(state.rollSpring, rollTarget, 130, 15, dt)',
    '    springStep(state.swaySpring, 0, 110, 13, dt)',
    '  }',
    '  const bob = state.alive ? Math.sin(state.t * 1.7 + state.phase) * 0.004 : 0',
    '  const bodySway = state.swaySpring.x',
    '  const bodyY = HOUND_MODEL.stand + state.bobSpring.x - state.crouch + bob',
    '  const pitch = state.pitchSpring.x, roll = state.rollSpring.x',
    '  // ... write root/body/turret signals; antenna springs use 60/5',
    '  const cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch)',
    '  const cosRoll = Math.cos(roll), sinRoll = Math.sin(roll)',
    '  for (let leg = 0; leg < 4; leg++) {',
    '    const footPos = state.feet[leg].cur',
    '    const footDx = footPos.x - state.pos.x',
    '    const footDy = footPos.y + HOUND_MODEL.footR * 0.6 - state.pos.y',
    '    const footDz = footPos.z - state.pos.z',
    '    const legX = footDx * cosYaw - footDz * sinYaw - bodySway',
    '    const legY = footDy - bodyY',
    '    const legZ = footDx * sinYaw + footDz * cosYaw',
    '    const pitchedY = legY * cosPitch + legZ * sinPitch',
    '    const pitchedZ = -legY * sinPitch + legZ * cosPitch',
    '    const rolledX = legX * cosRoll + pitchedY * sinRoll',
    '    const rolledY = -legX * sinRoll + pitchedY * cosRoll',
    '    solveLegIK(state.legIK, rolledX - HOUND_MODEL.side[leg] * HOUND_MODEL.hipX, rolledY - HOUND_MODEL.hipY, pitchedZ - HOUND_MODEL.fore[leg] * HOUND_MODEL.hipZ, HOUND_MODEL.side[leg], HOUND_MODEL.hipOffset, HOUND_MODEL.thighLength, HOUND_MODEL.shinLength - HOUND_MODEL.footR * 0.6)',
    '    state.anim.legs[leg].abdZ.value = state.legIK.abd',
    '    state.anim.legs[leg].thighX.value = state.legIK.hip',
    '    state.anim.legs[leg].shinX.value = state.legIK.knee',
    '  }',
    '}',
  ].join('\n');

  var ASTAR_SRC = [
    '  function aStar(start: number, goal: number): number[] | null {',
    '    // ... heapGen++ / clear openHeap, openF',
    '    const gx = goal % NAV_W',
    '    const gz = Math.floor(goal / NAV_W)',
    '    const heuristic = (node: number): number => {',
    '      const dx = Math.abs((node % NAV_W) - gx)',
    '      const dz = Math.abs(Math.floor(node / NAV_W) - gz)',
    '      return dx + dz + (1.4142 - 2) * Math.min(dx, dz)',
    '    }',
    '    gScore[start] = 0',
    '    seenGen[start] = heapGen',
    '    cameFrom[start] = -1',
    '    heapPush(start, heuristic(start))',
    '    let expanded = 0',
    '    while (openHeap.length) {',
    '      const node = heapPop()',
    '      if (node === goal) break',
    '      if (closedGen[node] === heapGen) continue',
    '      closedGen[node] = heapGen',
    '      if (++expanded > 9000) return null',
    '      // ... for each of 8 neighbors: skip blocked / corner-cutting,',
    '      //     relax gScore and push (next, cost + heuristic(next))',
    '    }',
    '    if (seenGen[goal] !== heapGen) return null',
    '    const path: number[] = []',
    '    for (let node = goal; node !== -1; node = cameFrom[node]) path.push(node)',
    '    path.reverse()',
    '    return path',
    '  }',
  ].join('\n');

  var FINDPATH_SRC = [
    '    findPath(from, to) {',
    '      ensureNav()',
    '      const start = nearestOpen(from.x, from.z)',
    '      const goal = nearestOpen(to.x, to.z)',
    '      if (start < 0 || goal < 0) return null',
    '      if (start === goal) return [{ x: to.x, y: 0, z: to.z }]',
    '      const cells = aStar(start, goal)',
    '      if (!cells) return null',
    '      const path: Vec3[] = []',
    '      let i = 0',
    '      while (i < cells.length - 1) {',
    '        let next = i + 1',
    '        for (let j = cells.length - 1; j > i + 1; j--) {',
    '          if (clearCells(cells[i], cells[j])) { next = j; break }',
    '        }',
    '        path.push(cellCenter(cells[next]))',
    '        i = next',
    '      }',
    '      // ... snap last waypoint to exact target when it is in the goal cell',
    '      return path',
    '    },',
  ].join('\n');

  var RAYCAST_SRC = [
    '        if (enemy.kind === \'gull\') {',
    '          const rx = origin.x - enemy.pos.x',
    '          const ry = (origin.y - enemy.pos.y + 0.03) * 2.3',
    '          const rz = origin.z - enemy.pos.z',
    '          const dx = dir.x',
    '          const dy = dir.y * 2.3',
    '          const dz = dir.z',
    '          const q = dx * dx + dy * dy + dz * dz',
    '          const u = rx * dx + ry * dy + rz * dz',
    '          const t = rx * rx + ry * ry + rz * rz - 0.5 * 0.5',
    '          const disc = u * u - q * t',
    '          if (disc < 0) continue',
    '          const dist = (-u - Math.sqrt(disc)) / q',
    '          if (dist < 0 || dist > maxDist || dist >= hit.dist) continue',
    '          hit.dist = dist',
    '          hit.part = \'body\'',
    '          hit.enemy = enemy',
    '          // ... hit.point / hit.normal ...',
    '        } else {',
    '          const hound = enemy',
    '          if (raySphere(origin, dir, hound.headPos, 0.155, maxDist, hit)) {',
    '            hit.part = \'weak\'',
    '            hit.enemy = enemy',
    '          }',
    '          // ... two rayCapsule(...) tests for upper / lower body',
    '        }',
  ].join('\n');

  var CONE_VERTEX_SRC = [
    '#version 300 es',
    'in vec3 a_position;',
    'in vec3 a_normal;',
    'in vec2 a_uv;',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    'uniform vec3 u_cameraPos;',
    'out float vT;',
    'out vec3 vN;',
    'out vec3 vV;',
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  vN = mat3(u_model) * a_normal;',
    '  vV = u_cameraPos - world.xyz;',
    '  vT = 1.0 - a_uv.y;',
    '  gl_Position = u_viewProj * world;',
    '}',
  ].join('\n');

  var CONE_FRAGMENT_SRC = [
    '#version 300 es',
    'precision highp float;',
    'uniform vec3 u_color;',
    'uniform float u_gain;',
    'in float vT;',
    'in vec3 vN;',
    'in vec3 vV;',
    'out vec4 fragColor;',
    'void main() {',
    '  float f = abs(dot(normalize(vN), normalize(vV)));',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  float t = clamp(vT, 0.0, 1.0);',
    '  float k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));',
    '  fragColor = vec4(u_color * (u_gain * f * k), 1.0);',
    '}',
  ].join('\n');

  var CONE_WGSL_SRC = [
    '// sceneWgsl(...) declares u_color/u_gain inside MaterialUniforms and appends',
    '// the scene built-ins (u_viewProj, u_model, u_cameraPos, ...):',
    'struct MaterialUniforms {',
    '  u_color: vec4<f32>,',
    '  u_gain: vec4<f32>,',
    '  // ... scene built-ins injected by sceneWgsl()',
    '};',
    '@group(0) @binding(0) var<uniform> u: MaterialUniforms;',
    '',
    'struct ConeIn {',
    '  @location(0) a_position: vec3<f32>,',
    '  @location(1) a_normal: vec3<f32>,',
    '  @location(2) a_uv: vec2<f32>,',
    '};',
    '',
    'struct ConeOut {',
    '  @builtin(position) position: vec4<f32>,',
    '  @location(0) vT: f32,',
    '  @location(1) vN: vec3<f32>,',
    '  @location(2) vV: vec3<f32>,',
    '};',
    '',
    '@vertex fn vertexMain(input: ConeIn) -> ConeOut {',
    '  var out: ConeOut;',
    '  let world = u.u_model * vec4<f32>(input.a_position, 1.0);',
    '  out.vN = (u.u_model * vec4<f32>(input.a_normal, 0.0)).xyz;',
    '  out.vV = u.u_cameraPos.xyz - world.xyz;',
    '  out.vT = 1.0 - input.a_uv.y;',
    '  out.position = u.u_viewProj * world;',
    '  return out;',
    '}',
    '',
    'struct ConeFsIn {',
    '  @location(0) vT: f32,',
    '  @location(1) vN: vec3<f32>,',
    '  @location(2) vV: vec3<f32>,',
    '};',
    '',
    '@fragment fn fragmentMain(input: ConeFsIn) -> @location(0) vec4<f32> {',
    '  var f = abs(dot(normalize(input.vN), normalize(input.vV)));',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  let t = clamp(input.vT, 0.0, 1.0);',
    '  let k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));',
    '  return vec4<f32>(u.u_color.xyz * (u.u_gain.x * f * k), 1.0);',
    '}',
  ].join('\n');

  var CONE_GL1_SRC = [
    '// --- vertex shader ---',
    'attribute vec3 a_position;',
    'attribute vec3 a_normal;',
    'attribute vec2 a_uv;',
    'uniform mat4 u_viewProj;',
    'uniform mat4 u_model;',
    'uniform vec3 u_cameraPos;',
    'varying float vT;',
    'varying vec3 vN;',
    'varying vec3 vV;',
    'void main() {',
    '  vec4 world = u_model * vec4(a_position, 1.0);',
    '  vN = mat3(u_model) * a_normal;',
    '  vV = u_cameraPos - world.xyz;',
    '  vT = 1.0 - a_uv.y;',
    '  gl_Position = u_viewProj * world;',
    '}',
    '',
    '// --- fragment shader ---',
    'precision highp float;',
    'uniform vec3 u_color;',
    'uniform float u_gain;',
    'varying float vT;',
    'varying vec3 vN;',
    'varying vec3 vV;',
    'void main() {',
    '  float f = abs(dot(normalize(vN), normalize(vV)));',
    '  f = f * f * (3.0 - 2.0 * f);',
    '  float t = clamp(vT, 0.0, 1.0);',
    '  float k = pow(1.0 - t, 1.7) * (0.35 + 0.65 * smoothstep(0.0, 0.06, t));',
    '  gl_FragColor = vec4(u_color * (u_gain * f * k), 1.0);',
    '}',
  ].join('\n');

  // ---------------------------------------------------------------------------
  // Chapter registration
  // ---------------------------------------------------------------------------

  T.registerChapter({
    id: 'saltline-enemies',
    num: '22',
    group: 'Saltline 实战',
    title: '敌人 AI 与程序化动画：Gull 与 Hound',
    subtitle: '从状态机、感知、转向，到两骨骼 IK、阻尼弹簧步态、A* 寻路和命中检测——先讲行业通用做法，再看 Saltline 的实现选择。',

    render: function () {
      var html = [];

      html.push(
        '<style>' +
        '@media (max-width: 640px) {' +
        '  #ch-saltline-enemies .formula { font-size: 11px; }' +
        '  #ch-saltline-enemies .diagram { padding: 8px; }' +
        '}' +
        '</style>'
      );

      // ---- Intro ----
      html.push(
        '<div class="prose">' +
        '<p>Saltline 里只有两种敌人：<strong>Gull</strong>（四旋翼飞行无人机）和 <strong>Hound</strong>（四足步行机甲）。它们共用一套感知与模式状态机，但运动方式完全不同：Gull 靠<strong>转向力 + 射线触须</strong>在空中悬停、绕圈和避障；Hound 靠<strong>两骨骼 IK + 阻尼弹簧 + 程序化步态</strong>在地面行走，并用 <strong>A* 网格寻路</strong>追击玩家。</p>' +
        '<p>本章坚持<strong>标准优先</strong>：先解释行业里通用的概念和数学（有限状态机、视锥感知、PD 转向、余弦定理 IK、弹簧-阻尼器、程序化步态、A*、射线求交），再说明 Saltline 具体怎么选、为什么这么写。Saltline 只是这些标准的一种实现，不是规则本身。</p>' +
        '<p>所有代码片段都摘自 <code>examples/saltline/src/</code> 下的真实源码，并标注了文件与行号。</p>' +
        '<div class="callout tip"><div class="callout-title">先认识几个词</div>' +
        '<p><strong>IK（Inverse Kinematics，反向运动学）</strong>：已知脚要踩在哪里，反推大腿和小腿该弯多少度。<strong>FSM（Finite State Machine，有限状态机）</strong>：把敌人行为拆成巡逻、调查、交战等互斥状态，由条件触发切换。<strong>PD 控制器（Proportional-Derivative，比例-微分）</strong>：像“拉弹簧 + 踩刹车”一样把物体拉向目标。<strong>A*（读作 A-star）</strong>：在网格上找最短路径的搜索算法，用“已走代价 + 到终点的估计”决定先探索哪一格。<strong>LOS（Line of Sight，视线）</strong>：从敌人眼睛到玩家之间有没有被墙挡住。<strong>步态（gait）</strong>：四足动物走路时腿的抬落节奏，比如对角小跑（trot）。</p></div>' +
        '</div>'
      );

      // ---- Subsystem map ----
      html.push(
        '<div class="prose"><h3>一、敌人子系统地图</h3>' +
        '<p>先看文件分工。Saltline 没有引入物理引擎或动画库：数学工具、骨骼绑定、模型几何、状态更新、寻路和命中检测都拆成了独立模块。</p></div>' +
        '<div class="grid-3">' +
        [
          { tag: 'src/enemies/math.ts', title: '数学工具', body: '角度归一化 <code>wrapAngle</code>、向量归一化、<code>springStep</code>（阻尼弹簧）和 <code>solveLegIK</code>（三维腿部 IK，反向运动学）。' },
          { tag: 'src/enemies/rig.tsx · models.ts', title: '骨骼与模型', body: '<code>RigBuilder</code> 建立骨骼层级并把几何体按骨骼/材质分组；<code>HOUND_MODEL</code> / <code>GULL_MODEL</code> 保存尺寸常量与旋翼、云台位置。' },
          { tag: 'src/enemies/Gull.tsx', title: 'Gull 飞行无人机', body: '悬停/绕圈转向、三条射线触须避障、云台注视、旋翼与频闪、攻击子状态机、死亡坠落。' },
          { tag: 'src/enemies/Hound.tsx', title: 'Hound 四足步行者', body: '巡逻/调查/交战子状态机、A* 路径跟随、选射击位、四足步态、身体姿态弹簧、腿部 IK、受击与死亡。' },
          { tag: 'src/enemies/manager.ts', title: '共享管理器', body: '感知节流与视锥判定、模式切换、攻击 token（令牌，限制同时开火数量）仲裁、rally（集结同伴）、共享 RNG（随机数生成器）与物理接口。' },
          { tag: 'src/port/physics.ts', title: '物理与导航', body: 'AABB（轴对齐包围盒）射线、视线检测、0.5 m 导航网格、A* + 路径平滑（string-pull，把折线拉直）。' },
          { tag: 'src/enemies/system.ts', title: '游戏层系统', body: '敌人池、子弹更新、射线命中检测（球/胶囊/椭球）、弱点部位、残骸回收。' },
          { tag: 'src/enemies/effects.tsx', title: '专属材质效果', body: '旋翼半透明圆盘与探照灯加色锥体，用小型自定义着色器实现。' },
          { tag: 'src/enemies/index.ts', title: '公共 API', body: '<code>createEnemy</code> / <code>activateEnemy</code> / <code>updateEnemy</code> / <code>damageEnemy</code>，把两种敌人统一成 <code>EnemyState</code>。' },
        ].map(function (c) {
          return '<div class="card"><div class="card-tag">' + c.tag + '</div><h4>' + c.title + '</h4><p>' + c.body + '</p></div>';
        }).join('') +
        '</div>'
      );

      // ---- Architecture ----
      html.push(
        '<div class="prose"><h3>二、架构：数据流与“无蒙皮”骨骼绑定</h3>' +
        '<p><strong>通用做法：</strong>实时游戏里的角色通常由“逻辑状态 → 动画状态 → 渲染变换”三层组成。逻辑层只关心位置、速度、生命值和 AI 模式；动画层把逻辑量转换成骨骼旋转/位移；渲染层读取骨骼矩阵绘制网格。骨骼动画常见两种实现：<strong>蒙皮网格</strong>（顶点带骨骼权重，GPU 顶点着色器做线性混合蒙皮）和<strong>刚性部件层级</strong>（每个部件绑定一根骨骼，直接挂在父子变换树上）。</p>' +
        '<p><strong>Saltline 的实现：</strong>Rasen 的 gfx 没有蒙皮管线，所以 Saltline 选择<strong>刚性部件层级</strong>：<code>RigBuilder</code> 定义骨骼的父子关系和局部偏移，把同一骨骼、同一材质的几何体合并成一个 <code>RigPart</code>，再用 <code>&lt;group&gt;</code> 嵌套 + <code>&lt;Surface&gt;</code> 绘制。动画量全部放在 <code>@rasenjs/reactive-signals</code> 的 <code>ref()</code>（响应式信号：值一变，依赖它的组件自动更新）里（<code>anim.rootX</code>、<code>anim.legs[i].thighX</code> 等），更新循环只写信号，组件树自动响应。</p>' +
        '<p>每帧的调用顺序是：<code>manager.tick(dt)</code> 更新共享计时与 token 冷却 → <code>updateEnemy(state, dt)</code> 把 <code>dt</code> 夹到 0.05 s 以内 → 具体敌人的 <code>updateGull</code> / <code>updateHound</code> 先调用 <code>manager.think()</code> 做感知与模式切换，再更新运动、动画信号和攻击状态。</p>' +
        '</div>' +
        '<div class="diagram">' + ARCH_SVG +
        '<div class="diagram-caption">敌人子系统数据流：管理器感知 → 状态更新 → 动画信号 → 骨骼层级 → gfx 绘制</div></div>' +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是骨骼名、父骨骼名和相对父骨骼的偏移 <code>(x, y, z)</code>；先找到父骨骼，把偏移累加到父骨骼的 <code>world</code> 上得到自己的模型空间位置，再登记父子关系。输出是一条可嵌套的骨骼链，后面用 <code>&lt;group&gt;</code> 就能一层层旋转。</p></div>' +
        T.code(RIG_SRC, { file: 'examples/saltline/src/enemies/rig.tsx', lines: '71-89', title: 'RigBuilder.bone · 骨骼层级' }) +
        '<div class="prose">' +
        '<p>注意 <code>bone()</code> 同时记录 <code>local</code>（相对父骨骼）和 <code>world</code>（累加后的模型空间位置）。<code>world</code> 只用于建模时把几何体从模型空间平移到骨骼局部空间；运行时真正的变换由 <code>&lt;group&gt;</code> 的嵌套旋转/平移完成。Hound 的腿就是一条链：<code>body → abd → thigh → shin</code>，Gull 的云台是 <code>body → gimbalYaw → ball → lamp</code>。</p>' +
        '</div>'
      );

      // ---- State machines & perception ----
      html.push(
        '<div class="prose"><h3>三、状态机与感知：敌人“怎么想”</h3>' +
        '<p><strong>通用做法：</strong>游戏 AI 最常用的是<strong>有限状态机（FSM）</strong>：把行为拆成若干互斥状态，每个状态有自己的进入/更新/退出逻辑，状态之间由明确的条件触发。感知层通常包括：<strong>距离</strong>、<strong>视锥</strong>（目标是否在视野角度内）、<strong>视线遮挡</strong>（LOS，用射线检测墙是否挡住）、以及<strong>暴露度/警觉度</strong>这类随时间累积的量。多个敌人同时开火时，还会用<strong>攻击 token</strong>（令牌）限制同时进攻的数量，避免“一拥而上”。</p>' +
        '<p><strong>视锥的数学：</strong>设敌人朝向单位向量 <code>fwd</code>（水平面），敌人到目标的水平向量为 <code>d</code>，则夹角余弦为：</p>' +
        '<div class="formula">' +
        'cos &theta; = (d<sub>x</sub>&middot;fwd<sub>x</sub> + d<sub>z</sub>&middot;fwd<sub>z</sub>) / |d|<sub>horiz</sub><br>' +
        '在视锥内 &hArr; cos &theta; &gt; cos(cone / 2) &nbsp;（Saltline 预计算 <span class="hl">BC = cos(sightCone/2)</span>，sightCone = 200&deg;）<br>' +
        '距离 &lt; 3.5 m 时无视视锥（贴脸必被看见）；进入 engage 后也不再检查视锥' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong><code>manager.think(state, dt, threshold)</code> 每 0.11–0.19 s 才做一次感知（节流，避免每帧射线检测），结果写入 <code>state.los</code>。看见时 <code>seeT</code> 累积、<code>noSeeT</code> 清零、<code>lastKnown</code> 更新为玩家位置、<code>exposure</code> 上升；看不见时相反。模式切换条件：</p>' +
        '<ul>' +
        '<li><strong>patrol → engage</strong>：<code>los</code> 且 <code>seeT &gt; threshold</code>（Gull 0.4 s，Hound 0.55 s），同时 <code>rally()</code> 通知 18 m 内的同伴进入 investigate。</li>' +
        '<li><strong>investigate / search → engage</strong>：再次获得视线且 <code>seeT &gt; threshold &times; 0.45</code>（已有警觉，确认更快）。</li>' +
        '<li><strong>engage → search</strong>：<code>noSeeT &gt; loseSight</code>（4 s）或玩家死亡，并释放 token。</li>' +
        '<li><strong>investigate / search → patrol</strong>：<code>modeT</code> 倒计时归零，把当前位置设为新的 <code>home</code>。</li>' +
        '</ul>' +
        '<p>攻击 token 由 <code>manager.requestToken()</code> 仲裁：默认最多 2 个（存活敌人 &gt; 5 时 3 个），两次授予至少间隔 1.25 s，并尽量避免同一类型连续抢到 token。Gull 和 Hound 各自还有独立的<strong>攻击子状态机</strong>（见下图下半部分）。</p>' +
        '</div>' +
        '<div class="diagram">' + FSM_SVG +
        '<div class="diagram-caption">上半：共享模式状态机（manager.think）；下半：Gull 的 state.attack 与 Hound 的 state.action 攻击子状态</div></div>' +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是 <code>dt</code>、玩家位置和当前模式。第一步做“感知节流”：每 0.11–0.19s 才测一次距离、视锥和视线，结果写进 <code>state.los</code>；第二步根据看见/看不见更新 <code>seeT</code>、<code>noSeeT</code>、<code>lastKnown</code> 和 <code>exposure</code>；第三步按优先级切换模式：交战且丢失视线 → search，看见且确认时间够 → engage 并集结同伴，其他模式倒计时结束 → patrol。</p></div>' +
        T.code(MANAGER_THINK_SRC, { file: 'examples/saltline/src/enemies/manager.ts', lines: '180-230 (trimmed)', title: 'manager.think · 感知与模式切换' }) +
        '<div class="prose">' +
        '<p>下面的演示把感知和状态机放在一张俯视图里：拖动玩家圆点，观察视锥、遮挡墙、<code>seeT</code>/<code>noSeeT</code> 和模式切换。点击“制造噪音”相当于 <code>alertEnemies()</code> / <code>provoke()</code>，会把敌人直接推入 investigate。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>感知与状态机：视锥、遮挡与模式切换</h3><span class="demo-hint">拖动玩家 · Canvas2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-ai-canvas"></canvas>' +
        '<div class="stage-caption"><span>拖动玩家圆点；墙会挡住视线</span><span id="ch22-ai-caption">patrol</span></div></div>' +
        '<div class="controls" id="ch22-ai-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-ai-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>动画演示：状态机单步。</strong>下面把 <code>manager.think</code> 的四个模式单独做成状态机面板：点按钮模拟“看见玩家 / 失去视线 / 制造噪音 / 等待超时”，观察 <code>seeT</code>、<code>noSeeT</code>、<code>modeT</code> 如何累积并触发切换；打开“自动演示”可以看一整轮巡逻 → 交战 → 搜索 → 巡逻。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>敌人状态机：单步切换与计时器</h3><span class="demo-hint">Canvas2D · 可单步/自动</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-fsm-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>高亮当前模式；下方是 seeT / noSeeT / modeT / exposure 计时条</span><span id="ch22-fsm-caption">patrol</span></div></div>' +
        '<div class="controls" id="ch22-fsm-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-fsm-readout"></div>' +
        '</div>'
      );

      // ---- Gull ----
      html.push(
        '<div class="prose"><h3>四、Gull：飞行无人机的转向与云台</h3>' +
        '<p><strong>通用做法：</strong>飞行/悬浮单位通常用<strong>转向力（steering force）</strong>驱动：先算一个期望位置或期望速度，再用比例-微分（PD）控制器把当前位置/速度拉过去。最简形式是：</p>' +
        '<div class="formula">' +
        'a = k<sub>p</sub>&middot;(target &minus; pos) &minus; k<sub>d</sub>&middot;vel<br>' +
        'v &larr; v + a&middot;dt，&nbsp; pos &larr; pos + v&middot;dt<br>' +
        'Saltline Gull：水平 k<sub>p</sub>=2.2, k<sub>d</sub>=2.4；垂直 k<sub>p</sub>=5, k<sub>d</sub>=3.6' +
        '</div>' +
        '<p>避障常用<strong>触须（whisker / feeler）</strong>：沿速度方向、下方、上方轮流发射短射线，命中越近，排斥力越大。朝向则用 <code>atan2</code> 求目标偏航角，再用<strong>角速度上限</strong>限制转向速度，避免瞬间转身。云台/炮塔的“注视”本质是把目标向量变换到本地坐标系，再求偏航角和俯仰角。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>updateGullAlive()</code> 先根据模式选期望点 <code>(targetX, targetY, targetZ)</code>：</p>' +
        '<ul>' +
        '<li><strong>patrol</strong>：绕 <code>home</code> 以 <code>patrolRadius</code> 为半径盘旋，高度回到 <code>home.y</code>（或固定悬停高度）。</li>' +
        '<li><strong>investigate / search</strong>：绕 <code>lastKnown</code> 以 4.5 m 半径盘旋，高度取 <code>Math.min(altitude, 5.5)</code>。</li>' +
        '<li><strong>engage</strong>：绕玩家以 <code>orbitRadius</code>（初始 14–22 m，之后在 13–23 m 内随机调整）盘旋，角速度 <code>orbitDir &times; 3.6 / orbitRadius</code>（开火时降到 0.9）；每隔 3–8 s 随机反转方向或调整半径；丢失视线超过 1.5 s 则飞向 <code>lastKnown</code> 上方。</li>' +
        '</ul>' +
        '<p>然后计算 PD 转向力 <code>accel</code>，叠加三条触须的避障力（每帧轮换一条：0 前方、1 下方、2 上方），避障力按 <code>exp(-6&middot;dt)</code> 衰减；总加速度夹到 <code>GULL_TUNING.accel = 11</code>，速度夹到当前最大速度 <code>maxSpeed</code>（巡逻 3，调查/搜索 5.5，交战 8）。位置更新前还会沿三个坐标轴各做一次扫掠射线检测，撞墙则反弹 25% 并回退。受损（HP &lt; 50%）时叠加正弦抖动，并周期性冒烟。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是期望点 <code>(targetX, targetY, targetZ)</code> 和当前速度；前三行是 PD 转向力（比例项把位置拉向目标，微分项用速度“踩刹车”）；后面按 <code>feeler</code> 轮换三条触须，命中时把法线方向乘上“越近越强”的系数写进 <code>state.avoid</code>。输出是这一帧的加速度和避障力。</p>' +
        '</div>' +
        T.code(GULL_STEER_SRC, { file: 'examples/saltline/src/enemies/Gull.tsx', lines: '433-474 (trimmed)', title: 'updateGullAlive · PD 转向 + 触须避障' }) +
        '<div class="prose">' +
        '<p><strong>动画演示：Gull 悬停与旋翼。</strong>下面把 PD 转向、旋翼转速、云台注视和探照灯放在一张俯视图里：Gull 会追着绕圈的目标点飞，四个旋翼按 <code>41 &times; throttle &times; dt</code> 旋转，云台始终指向目标。拖动“目标半径 / 悬停高度”滑块，观察速度、加速度和云台角度如何变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>Gull 悬停：PD 转向、旋翼与云台</h3><span class="demo-hint">Canvas2D · 实时物理</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-gull-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>俯视：四旋翼 + 云台探照灯；左下为高度与速度</span><span id="ch22-gull-caption">—</span></div></div>' +
        '<div class="controls" id="ch22-gull-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-gull-readout"></div>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>云台注视：</strong>目标点 <code>aimPoint</code> 减去传感器位置得到世界向量 <code>toTarget</code>，再用当前偏航角 <code>yaw</code> 的旋转矩阵投影到本地：<code>localX = dx&middot;cos(yaw) &minus; dz&middot;sin(yaw)</code>（右）、<code>localZ = dx&middot;sin(yaw) + dz&middot;cos(yaw)</code>（前）、<code>localY = dy</code>（上）。于是偏航目标 <code>atan2(localX, localZ)</code>，俯仰目标 <code>clamp(atan2(&minus;localY, &radic;(localX&sup2;+localZ&sup2;)), &minus;0.5, 1.5)</code>，再用指数平滑 <code>1 &minus; exp(&minus;9&middot;dt)</code> 逼近，避免云台抖动。</p>' +
        '</div>' +
        T.code(GULL_GIMBAL_SRC, { file: 'examples/saltline/src/enemies/Gull.tsx', lines: '597-615', title: 'updateGullAlive · 云台 look-at' }) +
        '<div class="prose">' +
        '<p><strong>旋翼与频闪：</strong>四个旋翼的旋转角按 <code>41 &times; throttle &times; dt</code> 累加（<code>throttle</code> 是推力/油门，约 0 到 1.4），相邻旋翼方向相反、转速略有差异（1.03 / 0.98 / 1.01），看起来更自然；<code>throttle</code> 随垂直加速度和水平速度变化。频闪灯用 <code>(time &times; 0.9 + phase &times; 0.1) % 1</code> 的相位窗口（0–0.05 与 0.13–0.18 全亮，0.5–0.56 白灯亮）控制缩放信号（1 或 1e-4）。探照灯锥体则是一个加色混合的自定义着色器。</p>' +
        '</div>' +
        T.shaderTabs({
          title: '探照灯锥体着色器（effects.tsx）',
          file: 'examples/saltline/src/enemies/effects.tsx',
          webgpu: CONE_WGSL_SRC,
          webgl2: '// --- vertex shader ---\n' + CONE_VERTEX_SRC + '\n\n// --- fragment shader ---\n' + CONE_FRAGMENT_SRC,
          webgl1: CONE_GL1_SRC,
          note: 'Saltline 原版是 GLSL ES 3.00（WebGL2）。WGSL 版本由 <code>sceneWgsl()</code> 生成 <code>MaterialUniforms</code> 与 <code>u</code> uniform 块：<code>u_color</code>/<code>u_gain</code> 按 <code>vec4&lt;f32&gt;</code> 槽位声明，场景内建（<code>u.u_viewProj</code>、<code>u.u_model</code>、<code>u.u_cameraPos</code>）自动追加；法线用 <code>(u.u_model * vec4(normal, 0.0)).xyz</code> 变换（忽略平移），顶点/片元通过 <code>ConeIn</code>/<code>ConeOut</code>/<code>ConeFsIn</code> 传递 <code>@location</code>。WebGL1 的 GLSL ES 1.00 完全能表达这个效果：只需把 <code>in/out</code> 换成 <code>attribute/varying</code>、<code>fragColor</code> 换成 <code>gl_FragColor</code>；加色混合与关闭深度写入是管线状态，不是着色器特性。部分低端 WebGL1 设备片元着色器不支持 <code>highp</code>，可降级为 <code>mediump</code>。'
        }) +
        '<div class="prose">' +
        '<p>着色器本身很轻：<code>f = |dot(N, V)|</code> 是视线与法线的夹角余弦（正对视线处更亮、轮廓边缘更暗），再用 <code>f&sup2;(3&minus;2f)</code> 做 smoothstep 软化；<code>t = 1 &minus; uv.y</code> 沿锥体长度从 0 到 1，<code>(1&minus;t)<sup>1.7</sup></code> 让光锥向远端衰减，<code>smoothstep(0, 0.06, t)</code> 在灯口附近压暗避免过曝。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是每个像素的锥体参数 <code>t</code>（灯口 0 → 远端 1）、法线 <code>N</code> 和视线 <code>V</code>；先算 <code>f</code>（正对视线更亮），再算 <code>k</code>（沿长度衰减 + 灯口压暗），最后乘上颜色和增益 <code>u_gain</code>。输出是加色混合用的亮度。</p>' +
        '</div>' +
        '<div class="prose">' +
        '<p><strong>动画演示：探照灯锥体。</strong>下面把锥体着色器的两个因子画出来：左边是来回扫描的光锥，右边是 <code>k(t)</code> 衰减曲线和 <code>f</code> 随视角的变化。拖动“增益 / 锥角 / 扫描速度”，观察光锥亮度和衰减形状。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>探照灯锥体：着色器衰减可视化</h3><span class="demo-hint">Canvas2D · 实时扫描</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-cone-canvas"></canvas>' +
        '<div class="stage-caption"><span>左：扫描光锥；右：k(t) 与 f 曲线</span><span id="ch22-cone-caption">—</span></div></div>' +
        '<div class="controls" id="ch22-cone-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-cone-readout"></div>' +
        '</div>'
      );

      // ---- Hound ----
      html.push(
        '<div class="prose"><h3>五、Hound：四足步行者的 IK、弹簧与步态</h3>' +
        '<p>Hound 是本章数学最密集的部分。它没有预制动画片段，所有动作都是每帧算出来的：<strong>脚放在哪</strong>（程序化步态）、<strong>身体怎么晃</strong>（阻尼弹簧）、<strong>腿怎么弯</strong>（两骨骼 IK）。</p>' +
        '<h4>1. 两骨骼 IK：余弦定理</h4>' +
        '<p><strong>通用做法：</strong>反向运动学（IK）是“已知脚的位置，反推关节角度”。两骨骼链（大腿 L1 + 小腿 L2）在平面内是一个三角形：髋 H、膝 K、脚 F。已知 H 到 F 的距离 u，三条边都已知，直接用<strong>余弦定理</strong>求两个角：</p>' +
        '<div class="formula">' +
        'u = |F &minus; H|，先夹到 [ |L1 &minus; L2| + &epsilon;, &nbsp;0.995&middot;(L1 + L2) ]<br>' +
        'cos &alpha; = (L1&sup2; + u&sup2; &minus; L2&sup2;) / (2&middot;L1&middot;u) &nbsp;&rarr;&nbsp; &alpha; = acos(...)<br>' +
        'cos &beta; = (L1&sup2; + L2&sup2; &minus; u&sup2;) / (2&middot;L1&middot;L2) &nbsp;&rarr;&nbsp; &beta; = acos(...)<br>' +
        '大腿方向 = &phi; &plusmn; &alpha;，&phi; = atan2(F<sub>y</sub>, F<sub>x</sub>)；膝盖弯曲角 = &pi; &minus; &beta;' +
        '</div>' +
        '<p>夹紧 u 很重要：目标太远时腿会“拉直”（u 上限 0.995&middot;(L1+L2) 留一点弯曲余量），太近时膝盖会折叠到极限（下限 |L1&minus;L2|+&epsilon;）。<code>acos</code> 的参数也必须夹到 [-1, 1]，否则浮点误差会产生 <code>NaN</code>。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>solveLegIK()</code> 处理的是三维腿：髋关节先有一个横向偏移 <code>l0</code>（外展连杆），先用 <code>atan2</code> 求外展角 <code>abd</code>（腿向侧面张开的角），把脚投影到矢状面（sagittal plane：身体前后方向的竖直平面）后得到距离 <code>reach = Math.hypot(lateral, n)</code>，再在矢状面里做上面的两骨骼余弦定理。输出 <code>abd</code>、<code>hip</code>、<code>knee</code> 三个角度和 <code>reach = reach/(l1+l2)</code>（用于调试/诊断）；<code>hipAngle</code> 减去仰角 <code>elevation</code> 得到 <code>hip</code>，<code>knee = &minus;(&pi; &minus; kneeAngle)</code>。</p>' +
        '</div>' +
        '<div class="diagram">' + IK_SVG +
        '<div class="diagram-caption">两骨骼 IK 的三角形：L1、L2、u 三条边已知，用余弦定理求髋角 α 与膝内角 β</div></div>' +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是脚相对髋的坐标 <code>(e, t, n)</code> 和腿长 <code>l0/l1/l2</code>；先算外展角 <code>abd</code>，再把脚投影到矢状面得到 <code>reach</code> 并夹到可达范围，然后用余弦定理求 <code>hipAngle</code>（髋角）和 <code>kneeAngle</code>（膝内角）。输出是三个关节角度 <code>abd / hip / knee</code> 与 <code>reach</code>。</p></div>' +
        T.code(MATH_IK_SRC, { file: 'examples/saltline/src/enemies/math.ts', lines: '77-106 (trimmed)', title: 'solveLegIK · 三维腿部 IK' }) +
        '<div class="prose">' +
        '<p>下面的演示是二维矢状面版本（对应 Saltline 里 <code>l0 = 0</code> 的平面情形）。拖动目标点，观察三角形如何随目标位置变化；把目标拖到可达圆之外，看 <code>u</code> 如何被夹紧、腿如何伸直。切换“膝盖反向”相当于改变 <code>&phi; &plusmn; &alpha;</code> 的符号。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>两骨骼腿部 IK：余弦定理</h3><span class="demo-hint">拖动目标点 · Canvas2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-ik-canvas"></canvas>' +
        '<div class="stage-caption"><span>髋关节固定；拖动十字目标</span><span id="ch22-ik-caption">L1=0.40 · L2=0.42</span></div></div>' +
        '<div class="controls" id="ch22-ik-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-ik-readout"></div>' +
        '</div>' +

        '<div class="prose">' +
        '<h4>2. 阻尼弹簧：身体姿态的“惯性”</h4>' +
        '<p><strong>通用做法：</strong>弹簧-阻尼器（spring-damper）是游戏里最常用的程序化动画工具之一：它让一个量平滑地追向目标，同时保留一点过冲和回弹，看起来有重量。连续方程是：</p>' +
        '<div class="formula">' +
        'a = k&middot;(target &minus; x) &minus; c&middot;v<br>' +
        '半隐式欧拉：v &larr; v + a&middot;dt，&nbsp; x &larr; x + v&middot;dt<br>' +
        '阻尼比 &zeta; = c / (2&middot;&radic;(k&middot;m))，固有频率 &omega;<sub>0</sub> = &radic;(k/m)<br>' +
        '&zeta; &lt; 1 欠阻尼（会过冲回弹）；&zeta; = 1 临界阻尼；&zeta; &gt; 1 过阻尼（慢但不回弹）' +
        '</div>' +
        '<p><strong>Saltline 的实现：</strong><code>springStep()</code> 就是上面两行半隐式欧拉（质量 m = 1）。Hound 的身体用四个弹簧：<code>bobSpring</code>（身体高度，k=160, c=17）、<code>pitchSpring</code>（俯仰，130/15）、<code>rollSpring</code>（侧倾，130/15）、<code>swaySpring</code>（前后位移，110/13）；天线另用 <code>antennaSpring</code>/<code>antennaRollSpring</code>（60/5）。目标值来自四只脚的高度：前后脚平均高度差决定俯仰，左右脚平均高度差决定侧倾，四脚平均高度决定身体高度；落地时还会给 <code>bobSpring.v</code> 一个向下的冲量，产生“踩地一沉”的效果。</p>' +
        '</div>' +
        T.code(MATH_SPRING_SRC, { file: 'examples/saltline/src/enemies/math.ts', lines: '45-55', title: 'springStep · 半隐式欧拉' }) +

        '<div class="prose">' +
        '<h4>3. 程序化步态：脚什么时候抬、抬到哪</h4>' +
        '<p><strong>通用做法：</strong>程序化步态（procedural gait）不依赖动画片段，而是每帧根据身体运动预测每只脚的“理想落点”，当实际脚与理想落点偏差超过阈值时，就抬起这只脚，沿平滑曲线摆到新落点。常见要素：</p>' +
        '<ul>' +
        '<li><strong>步态分组</strong>：四足动物常用对角小跑（trot），即左前+右后一组、右前+左后一组交替。</li>' +
        '<li><strong>预测落点</strong>：落点不是当前位置，而是身体速度 &times; 半步时间后的位置，这样脚落地后不会立刻又被拖走。</li>' +
        '<li><strong>摆动插值</strong>：用 smoothstep（<code>s(t) = 3t&sup2; &minus; 2t&sup3;</code>，起止速度为零的平滑曲线）让起脚/落脚速度为零；垂直方向叠加 <code>sin(&pi;t)&middot;lift</code> 的抬脚弧线。</li>' +
        '<li><strong>交替约束</strong>：优先选误差更大的那一组，但给上一组刚走过的另一组加权，避免同一组连续迈步。</li>' +
        '</ul>' +
        '<p><strong>Saltline 的实现：</strong><code>HOUND_MODEL</code> 给出腿的尺寸：<code>thighLength=0.4</code>、<code>shinLength=0.42</code>、<code>hipOffset=0.075</code>、<code>footX=0.275</code>、<code>footZ=[0.37, 0.37, -0.42, -0.42]</code>、<code>side=[1,-1,1,-1]</code>、<code>fore=[1,1,-1,-1]</code>。步态分组是 <code>PAIRS = [[0,3],[1,2]]</code>（左前+右后、右前+左后）。<code>updateHoundWalk()</code> 每帧：</p>' +
        '<ol>' +
        '<li>算摆动时长 <code>lead = clamp(0.27 &minus; travel&middot;0.026, 0.14, 0.27)</code>，<code>travel = speed + |yawRate|&middot;0.5</code>：跑得越快、转得越急，迈步越快。</li>' +
        '<li>对两组分别计算“理想落点”（身体位置 + 速度 &times; N，朝向 + 角速度 &times; N）与实际脚位置的最大水平误差；非上一组误差 &times; 1.25。</li>' +
        '<li>误差超过阈值（移动时 0.09 m，静止 0.25 s 后 0.035 m）就开始摆动：记录 <code>from</code>，把 <code>to</code> 设为 1.5&times;lead 后的预测落点 <code>foot.to</code>，并采样地面高度。</li>' +
        '<li>摆动期间 <code>swingT += dt / swingDur</code>，用 smoothstep 插值水平位置，叠加 <code>sin(&pi;&middot;progress)&middot;lift</code> 抬脚；落地时触发 <code>onStep</code> 钩子并给 <code>bobSpring.v</code> 一个向下冲量。</li>' +
        '</ol>' +
        '<p><strong>看懂这段代码：</strong>输入是身体速度、朝向和四只脚的当前位置。分支一（<code>swingPair &lt; 0</code>，没有脚在摆动）：预测两组脚各自的理想落点，选误差更大的一组开始摆动；分支二（有脚在摆动）：用 smoothstep 把脚从 <code>from</code> 插值到 <code>to</code>，并叠加 <code>sin(&pi;&middot;progress) &middot; lift</code> 的抬脚弧线，落地时给 <code>bobSpring</code> 一个向下冲量。输出是四只脚的当前位置 <code>cur</code>。</p>' +
        '</div>' +
        T.code(HOUND_WALK_SRC, { file: 'examples/saltline/src/enemies/Hound.tsx', lines: '1117-1193 (trimmed)', title: 'updateHoundWalk · 对角小跑步态' }) +
        '<div class="prose">' +
        '<p>脚的位置算好后，<code>updateHoundPose()</code> 把每只脚从世界坐标变换到身体局部坐标：先按偏航角旋转，减去身体前后位移 <code>swaySpring.x</code> 和高度 <code>HOUND_MODEL.stand + bobSpring.x &minus; crouch</code>，再按身体俯仰 <code>pitchSpring.x</code>、侧倾 <code>rollSpring.x</code> 旋转，最后减去髋关节偏移，送入 <code>solveLegIK()</code>。结果写入 <code>anim.legs[leg].abdZ / thighX / shinX</code> 三个信号，驱动 <code>abd → thigh → shin</code> 骨骼链。</p>' +
        '<p><strong>看懂这段代码：</strong>输入是四只脚的世界坐标和身体弹簧状态。前半段用四脚高度差算出身体俯仰 <code>F</code>、侧倾 <code>X</code>、高度 <code>ne</code>，再用四个弹簧平滑；后半段对每条腿做“世界 → 身体局部”的坐标变换，调用 <code>solveLegIK</code> 得到三个关节角并写进动画信号。输出是四条腿的骨骼旋转。</p>' +
        '</div>' +
        T.code(HOUND_POSE_SRC, { file: 'examples/saltline/src/enemies/Hound.tsx', lines: '1195-1282 (trimmed)', title: 'updateHoundPose · 身体弹簧 + 四腿 IK' }) +
        '<div class="prose">' +
        '<p>下面的演示把步态和弹簧放在一起：俯视图里 Hound 沿圆周行走，四只脚按 <code>PAIRS</code> 对角小跑；左上角实时画出身体高度弹簧 <code>bobSpring.x</code> 的响应曲线。拖动“刚度/阻尼”滑块，观察阻尼比 &zeta; 如何改变过冲和回弹；拖动“速度”观察步频与抬脚高度如何变化。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">实时</span><h3>程序化步态 + 阻尼弹簧</h3><span class="demo-hint">俯视四足 · Canvas2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-gait-canvas"></canvas>' +
        '<div class="stage-caption"><span>对角小跑 PAIRS=[[0,3],[1,2]] · 左上为 bobSpring 弹簧曲线</span><span id="ch22-gait-caption">ζ = 0.67</span></div></div>' +
        '<div class="controls" id="ch22-gait-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-gait-readout"></div>' +
        '</div>'
      );

      // ---- Navigation ----
      html.push(
        '<div class="prose"><h3>六、导航：A* 网格寻路</h3>' +
        '<p><strong>通用做法：</strong>网格寻路把可行走区域离散成格子，在格子上搜索路径。最经典的是 <strong>A*</strong>：每个节点维护两个代价——<code>g</code>（从起点到当前节点的实际代价）和 <code>h</code>（到终点的启发式估计），按 <code>f = g + h</code> 从小到大扩展。只要 <code>h</code> 不高估真实代价（可采纳），A* 就能找到最优路径；<code>h</code> 越接近真实代价，扩展的节点越少。</p>' +
        '<div class="formula">' +
        'f(n) = g(n) + h(n)<br>' +
        '八方向网格：直走代价 1，斜走代价 &radic;2<br>' +
        'octile 启发式：h = dx + dz + (&radic;2 &minus; 2)&middot;min(dx, dz)<br>' +
        '&nbsp;&nbsp;等价于 max(dx, dz) + (&radic;2 &minus; 1)&middot;min(dx, dz)（不高估，可采纳）' +
        '</div>' +
        '<p>实现要点：<strong>开放集（open）</strong>用优先队列（通常是二叉堆）按 <code>f</code> 取最小；<strong>关闭集（closed）</strong>记录已扩展节点；对角移动要<strong>禁止穿角</strong>（两侧正交格有障碍就不能斜穿）；找到路径后通常做<strong>路径平滑</strong>（string-pull）：从当前点尽量找最远的、视线可直达的路径点，把折线拉直。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>port/physics.ts</code> 用 0.5 m 网格（x 从 -40 到 31、z 从 -32 到 30，共 142&times;124 格）。<code>rebuildNav()</code> 把顶面不低于 0.47 m 且底面不高于 1.5 m、非 <code>noNav</code>/<code>bulletOnly</code> 的 AABB（轴对齐包围盒，用最小/最大角点表示的盒子）按 0.5 m 余量标记为阻挡，并封住边界和码头线。A* 用两个 <code>Uint32Array</code> 代际计数器（<code>seenGen</code> / <code>closedGen</code>，用“第几轮搜索”代替每次清空数组）代替每次清空数组；开放集是并行数组实现的二叉堆（<code>openHeap</code> / <code>openF</code>，一种每次能快速取出最小值的树形结构）；扩展上限 9000 个节点防止卡死。路径平滑用 <code>clearCells()</code> 做 supercover Bresenham 视线检查（一种逐格检查线段经过哪些格子的算法），从后往前找最远可直达点。</p>' +
        '</div>' +
        '<div class="diagram">' + ASTAR_SVG +
        '<div class="diagram-caption">A*：f = g + h；青=open，紫=closed，黄=最终路径；对角移动禁止穿角</div></div>' +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是起点格和终点格。先定义启发式 <code>heuristic</code>（octile 距离：直走 1、斜走 √2 的估计），把起点放进二叉堆；循环里每次弹出 <code>f</code> 最小的格子，标记为 closed，再检查 8 个邻居：跳过墙、已关闭和“穿角”的斜走，算出新代价 <code>g</code>，如果更优就记录来路并压入堆。找到终点后沿 <code>cameFrom</code> 倒推回起点，反转得到路径。</p></div>' +
        T.code(ASTAR_SRC, { file: 'examples/saltline/src/port/physics.ts', lines: '547-595 (trimmed)', title: 'aStar · 二叉堆 + octile 启发式' }) +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是世界坐标的起点和终点；先吸附到最近的可走格，调用 <code>aStar</code> 得到格子路径；然后做 string-pull：从当前格尽量往后找最远的、<code>clearCells</code> 视线可直达的格子，只保留那个拐点。输出是更少的路径点。</p></div>' +
        T.code(FINDPATH_SRC, { file: 'examples/saltline/src/port/physics.ts', lines: '604-629 (trimmed)', title: 'nav.findPath · string-pull 路径平滑' }) +
        '<div class="prose">' +
        '<p>Hound 的 <code>moveToGoal()</code> 每 <code>replan + rng()&middot;0.15</code>（约 0.6–0.75 s）重新规划一次路径，沿路径点前进，距离路径点 0.55 m 内就切到下一个；如果被卡住 0.5 s 就清空 <code>planT</code> 立即重规划（交战移动时重选射击位）。下面的演示可以点击设置起点/终点/墙，单步或自动展开 A*，并切换对角移动与路径平滑。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">交互</span><h3>A* 网格寻路：open / closed / 路径平滑</h3><span class="demo-hint">点击格子 · Canvas2D</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-astar-canvas"></canvas>' +
        '<div class="stage-caption"><span>青=open · 紫=closed · 黄=路径 · 虚线=平滑后</span><span id="ch22-astar-caption">就绪</span></div></div>' +
        '<div class="controls" id="ch22-astar-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-astar-readout"></div>' +
        '</div>'
      );

      // ---- Hit detection & health ----
      html.push(
        '<div class="prose"><h3>七、命中检测与生命值</h3>' +
        '<p><strong>通用做法：</strong>射击游戏常用<strong>射线求交</strong>做命中检测。最基础的是射线-球：设射线 <code>o + t&middot;d</code>（<code>d</code> 为单位向量），球心 <code>c</code>、半径 <code>r</code>，代入球方程得到关于 <code>t</code> 的二次方程：</p>' +
        '<div class="formula">' +
        '|o + t&middot;d &minus; c|&sup2; = r&sup2;<br>' +
        '令 u = (o &minus; c)&middot;d，q = d&middot;d，t<sub>0</sub> = |o &minus; c|&sup2; &minus; r&sup2;<br>' +
        '判别式 &Delta; = u&sup2; &minus; q&middot;t<sub>0</sub>；&nbsp; t = (&minus;u &minus; &radic;&Delta;) / q（取较近交点）' +
        '</div>' +
        '<p><strong>胶囊体</strong>可以看成“沿线段扫过的球”：先把射线投影到线段轴上，找到射线上离线段最近的点（参数 <code>s</code> 夹到 [0,1]），再以该点为球心做射线-球检测。<strong>椭球</strong>则可以通过对坐标轴缩放变成球（Saltline 对 Gull 的 y 轴乘 2.3）。命中后按部位（<code>body</code> / <code>weak</code>）结算伤害，并给受击者施加冲量；生命值归零进入死亡状态。</p>' +
        '<p><strong>Saltline 的实现：</strong><code>enemies/system.ts</code> 的 <code>raycast()</code> 先做粗筛（沿射线方向距离、到射线距离平方 &gt; 1.7 直接跳过），再按敌人类型精确求交：</p>' +
        '<ul>' +
        '<li><strong>Gull</strong>：把 y 轴放大 2.3 倍后做半径 0.5 的球求交，等价于一个扁椭球机身；命中部位固定为 <code>body</code>。</li>' +
        '<li><strong>Hound</strong>：头部球（半径 0.155）标记为 <code>weak</code> 弱点；机身用两段胶囊（半径 0.27 和 0.25）覆盖上半身和下半身。</li>' +
        '</ul>' +
        '<p><strong>看懂这段代码：</strong>输入是射线起点 <code>origin</code>、方向 <code>dir</code> 和最大距离。Gull 分支把 y 坐标乘 2.3 把椭球“压”成球，再解二次方程 <code>disc = u² - q·t</code> 求最近交点；Hound 分支先用 <code>raySphere</code> 测头部弱点，再用两段 <code>rayCapsule</code> 测机身。输出是命中距离、部位和敌人引用。</p>' +
        '<p>伤害结算在 <code>damageGull()</code> / <code>damageHound()</code>：扣血、触发 <code>onHit</code> 钩子、按命中方向施加冲量（Gull 直接改速度和滚转/俯仰；Hound 把冲量投影到本地坐标，分别加到 <code>swaySpring</code>、<code>rollSpring</code>、<code>pitchSpring</code>、<code>bobSpring</code> 四个弹簧的速度上，其中 <code>pitchSpring</code> 冲量在弱点命中时 &times;1.6），然后调用 <code>manager.provoke()</code> 让敌人警觉并集结同伴。HP &le; 0 时进入死亡状态：Gull 失去一个旋翼、旋转坠落并爆炸；Hound 倒地、脚部滑动、冒烟，成为残骸（最多保留 5 个，超出后最旧的残骸下沉回收）。</p>' +
        '</div>' +
        T.code(RAYCAST_SRC, { file: 'examples/saltline/src/enemies/system.ts', lines: '302-360 (trimmed)', title: 'EnemySystem.raycast · 椭球 / 球 / 胶囊命中' }) +
        '<div class="prose"><p><strong>看懂这段代码：</strong>输入是伤害值 <code>amount</code>、命中点、方向和部位。先扣血并触发 <code>onHit</code>；如果给了方向，就把方向投影到 Hound 的本地前后/左右轴，按伤害大小算出冲量 <code>strength</code>，分别加到四个弹簧的速度上（弱点命中时 <code>pitchSpring</code> 冲量 &times;1.6）；最后 <code>provoke</code> 让敌人警觉，血量归零则调用 <code>killHound</code>。输出是“是否击杀”。</p></div>' +
        T.code([
          'export function damageHound(',
          '  state: HoundState,',
          '  amount: number,',
          '  point?: Vec3,',
          '  dir?: Vec3,',
          '  part?: string',
          '): boolean {',
          '  if (!state.alive) return false',
          '  state.hp -= amount',
          '  state.hooks?.onHit?.(state, point ?? state.pos, part ?? \'body\')',
          '  if (dir) {',
          '    const cosYaw = Math.cos(state.yaw)',
          '    const sinYaw = Math.sin(state.yaw)',
          '    const strength = Math.min(1.6, amount / 28)',
          '    // Split the hit direction into forward and lateral components.',
          '    const along = dir.x * sinYaw + dir.z * cosYaw',
          '    const lateral = dir.x * cosYaw - dir.z * sinYaw',
          '    state.swaySpring.v += lateral * 1.4 * strength',
          '    state.rollSpring.v += -lateral * 3.2 * strength',
          '    state.pitchSpring.v += along * 2.4 * strength * (part === \'weak\' ? 1.6 : 1)',
          '    state.bobSpring.v -= 0.5 * strength',
          '  }',
          '  state.manager.provoke(state)',
          '  if (state.hp <= 0) {',
          '    killHound(state)',
          '    return true',
          '  }',
          '  return false',
          '}',
        ].join('\n'), { file: 'examples/saltline/src/enemies/Hound.tsx', lines: '674-702', title: 'damageHound · 伤害与弹簧冲量' }) +
        '<div class="prose">' +
        '<p>注意受击冲量不是直接改动画，而是改<strong>弹簧速度</strong>：身体会自然回弹、晃动，和步态产生的弹簧运动叠加在一起。这就是“物理量驱动动画”的好处——不需要为受击单独做动画片段。</p>' +
        '<p><strong>动画演示：受击反应。</strong>下面把 <code>damageHound</code> 的四个弹簧画成侧视图：点“命中身体 / 命中弱点”，观察身体高度 <code>bobSpring</code>、俯仰 <code>pitchSpring</code>、侧倾 <code>rollSpring</code>、前后位移 <code>swaySpring</code> 如何回弹；拖动“刚度 / 阻尼”滑块，看阻尼比如何改变晃动。</p>' +
        '</div>' +
        '<div class="demo">' +
        '<div class="demo-head"><span class="demo-tag">动画</span><h3>受击反应：弹簧冲量与回弹</h3><span class="demo-hint">Canvas2D · 实时弹簧</span></div>' +
        '<div class="demo-body">' +
        '<div class="stage"><canvas id="ch22-hit-canvas" class="tall"></canvas>' +
        '<div class="stage-caption"><span>侧视 Hound：身体随 bobSpring / pitchSpring / rollSpring / swaySpring 晃动；下方为弹簧曲线</span><span id="ch22-hit-caption">—</span></div></div>' +
        '<div class="controls" id="ch22-hit-controls"></div>' +
        '</div>' +
        '<div class="readout" id="ch22-hit-readout"></div>' +
        '</div>'
      );

      // ---- Glossary ----
      html.push(
        '<div class="prose"><h3>术语表</h3><p>读到这里如果还有卡住的词，可以回来查这张表。</p></div>' +
        '<div class="grid-2">' +
        [
          { t: 'FSM（有限状态机）', d: 'Finite State Machine，把行为拆成互斥状态（patrol / investigate / search / engage），由条件触发切换。' },
          { t: '视锥 / LOS', d: '视锥是敌人视野的角度范围，用点积 dot(fwd, dir) > cos(cone/2) 判断；LOS（Line of Sight）是视线，用射线检查墙有没有挡住。' },
          { t: 'PD 控制器', d: 'Proportional-Derivative，比例-微分控制器：比例项把物体拉向目标，微分项用速度“踩刹车”，公式 a = kp(target − pos) − kd·vel。' },
          { t: '触须（whisker / feeler）', d: '沿速度、下方、上方轮流发射的短射线，命中越近排斥力越大，用来避障。' },
          { t: '云台（gimbal）', d: '可以独立旋转的底座/炮塔；look-at 是把目标向量转到本地坐标，再求偏航角和俯仰角。' },
          { t: 'IK（反向运动学）', d: 'Inverse Kinematics，已知脚的位置反推关节角度；两骨骼链用余弦定理求髋角和膝角。' },
          { t: '矢状面 / 外展', d: '矢状面是身体前后方向的竖直平面；外展（abduction）是腿向侧面张开的动作，用 l0（HOUND_MODEL.hipOffset）连杆和 abd 角表示。' },
          { t: '弹簧-阻尼 / 阻尼比 ζ', d: 'a = k(target − x) − c·v；ζ = c/(2√(km)) 决定过冲：ζ<1 会回弹，ζ=1 最快停下，ζ>1 更慢。' },
          { t: '半隐式欧拉', d: '先用加速度更新速度、再用新速度更新位置的积分方法；每帧拆成小步更稳定。' },
          { t: '程序化步态 / 对角小跑', d: '不靠动画片段，每帧预测落脚点并抬起偏差最大的脚；对角小跑（trot）是左前+右后、右前+左后两组交替。' },
          { t: 'A* / 启发式 / octile', d: 'A* 按 f = g + h 搜索最短路径；h 是到终点的估计（启发式），八方向网格用 octile 距离 h = dx + dz + (√2−2)·min(dx,dz)。' },
          { t: 'open / closed / 二叉堆', d: 'open 是待扩展格子，closed 是已扩展格子；二叉堆是能快速取出最小 f 值的优先队列。' },
          { t: 'string-pull / supercover Bresenham', d: 'string-pull 把折线路径拉直，只保留视线可直达的拐点；supercover Bresenham 逐格检查线段经过哪些格子。' },
          { t: '射线求交 / 胶囊 / 椭球', d: '射线求交判断子弹是否打中；胶囊是沿线段扫过的球，椭球可通过对坐标轴缩放变成球。' },
          { t: 'token / rally / exposure', d: 'token 是攻击令牌，限制同时开火数量；rally 是集结附近同伴；exposure 是暴露度/警觉度，随时间累积。' },
          { t: '蒙皮 / 刚性部件层级', d: '蒙皮让顶点按骨骼权重变形；刚性部件层级是每个部件直接挂在父子骨骼上，Saltline 用后者。' },
        ].map(function (g) {
          return '<div class="card"><h4>' + g.t + '</h4><p>' + g.d + '</p></div>';
        }).join('') +
        '</div>'
      );

      // ---- Summary ----
      html.push(
        '<div class="summary"><h4>本章要点</h4><ul>' +
        '<li>Saltline 敌人 = 共享管理器（感知、模式、token）+ 两种运动实现（Gull 飞行转向、Hound 四足 IK/步态）+ 无蒙皮骨骼层级（<code>RigBuilder</code> + <code>&lt;group&gt;</code> + <code>&lt;Surface&gt;</code>）。</li>' +
        '<li>感知：视锥用点积 <code>dot(fwd, dir) &gt; cos(cone/2)</code>，配合距离、LOS 射线和 <code>seeT</code>/<code>noSeeT</code>/<code>exposure</code> 时间量；模式状态机 patrol / investigate / search / engage，攻击 token 限制同时开火数量。</li>' +
        '<li>Gull：PD 转向力 <code>k_p(target&minus;pos) &minus; k_d&middot;vel</code> + 三条轮换射线触须避障 + 角速度上限转向 + 云台 look-at（本地坐标 <code>atan2</code>）+ 指数平滑。</li>' +
        '<li>两骨骼 IK：余弦定理 <code>cos &alpha; = (L1&sup2;+u&sup2;&minus;L2&sup2;)/(2L1u)</code>、<code>cos &beta; = (L1&sup2;+L2&sup2;&minus;u&sup2;)/(2L1L2)</code>；u 必须夹紧，<code>acos</code> 参数必须夹到 [-1,1]。</li>' +
        '<li>阻尼弹簧：<code>v += (k(target&minus;x) &minus; c&middot;v)&middot;dt; x += v&middot;dt</code>；阻尼比 &zeta; 决定过冲与回弹；Hound 用四个弹簧驱动身体高度/俯仰/侧倾/前后位移。</li>' +
        '<li>程序化步态：对角小跑 <code>PAIRS=[[0,3],[1,2]]</code>，按预测落点误差触发摆动，smoothstep 水平插值 + <code>sin(&pi;t)&middot;lift</code> 抬脚，落地给身体弹簧冲量。</li>' +
        '<li>A*：<code>f = g + h</code>，八方向 octile 启发式，二叉堆开放集，禁止穿角，supercover 视线做 string-pull 平滑；Saltline 用代际计数器避免清空数组。</li>' +
        '<li>命中检测：射线-球二次方程、胶囊=线段最近点+球、椭球=缩放坐标；弱点部位与弹簧冲量让受击反馈自然融入程序化动画。</li>' +
        '</ul></div>'
      );

      return html.join('');
    },

    init: function (root) {
      // =====================================================================
      // Demo A — 2-bone leg IK
      // =====================================================================
      var ikCanvas = root.querySelector('#ch22-ik-canvas');
      var ikControlsEl = root.querySelector('#ch22-ik-controls');
      var ikReadoutEl = root.querySelector('#ch22-ik-readout');
      var ikCaptionEl = root.querySelector('#ch22-ik-caption');
      var ikState = { L1: 0.4, L2: 0.42, flip: false, tx: 0.25, ty: -0.55, dragging: false };
      var ikView = null;

      function ikLayout(w, h) {
        var scale = Math.min(w * 0.9, h * 0.56);
        return { ox: w * 0.5, oy: h * 0.46, scale: scale };
      }

      function solveIK2D(L1, L2, tx, ty, flip) {
        var rawU = Math.hypot(tx, ty);
        var minU = Math.abs(L1 - L2) + 0.03;
        var maxU = (L1 + L2) * 0.995;
        var u = clamp(rawU, minU, maxU);
        var phi = Math.atan2(ty, tx);
        var cosA = clamp((L1 * L1 + u * u - L2 * L2) / (2 * L1 * u), -1, 1);
        var alpha = Math.acos(cosA);
        var cosB = clamp((L1 * L1 + L2 * L2 - u * u) / (2 * L1 * L2), -1, 1);
        var beta = Math.acos(cosB);
        var s = flip ? -1 : 1;
        var thighAngle = phi + s * alpha;
        return {
          rawU: rawU, u: u, clamped: rawU > maxU || rawU < minU,
          alpha: alpha, beta: beta, kneeBend: Math.PI - beta,
          phi: phi, thighAngle: thighAngle,
          kx: Math.cos(thighAngle) * L1, ky: Math.sin(thighAngle) * L1,
          fx: Math.cos(phi) * u, fy: Math.sin(phi) * u,
        };
      }

      function drawAngleArc(ctx, cx, cy, r, a0, a1, color) {
        var d = wrapAngle(a1 - a0);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (var i = 0; i <= 16; i++) {
          var a = a0 + d * (i / 16);
          var px = cx + Math.cos(a) * r;
          var py = cy - Math.sin(a) * r;
          if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }

      function drawIK(ctx, w, h) {
        var lay = ikLayout(w, h);
        var ox = lay.ox, oy = lay.oy, sc = lay.scale;
        function sx(x) { return ox + x * sc; }
        function sy(y) { return oy - y * sc; }
        ctx.clearRect(0, 0, w, h);
        var sol = solveIK2D(ikState.L1, ikState.L2, ikState.tx, ikState.ty, ikState.flip);
        var maxU = (ikState.L1 + ikState.L2) * 0.995;
        var minU = Math.abs(ikState.L1 - ikState.L2) + 0.03;
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = 'rgba(255,183,3,0.35)';
        ctx.beginPath(); ctx.arc(ox, oy, maxU * sc, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = 'rgba(124,92,255,0.35)';
        ctx.beginPath(); ctx.arc(ox, oy, minU * sc, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
        var hx = sx(0), hy = sy(0);
        var kx = sx(sol.kx), ky = sy(sol.ky);
        var fx = sx(sol.fx), fy = sy(sol.fy);
        ctx.fillStyle = 'rgba(76,201,240,0.08)';
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.lineTo(fx, fy); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,183,3,0.7)';
        ctx.setLineDash([6, 5]);
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(fx, fy); ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(kx, ky); ctx.stroke();
        ctx.strokeStyle = '#3ddc97'; ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(kx, ky); ctx.lineTo(fx, fy); ctx.stroke();
        drawAngleArc(ctx, hx, hy, 34, sol.phi, sol.thighAngle, '#ff6b6b');
        var aToHip = Math.atan2(-sol.ky, -sol.kx);
        var aToFoot = Math.atan2(sol.fy - sol.ky, sol.fx - sol.kx);
        drawAngleArc(ctx, kx, ky, 28, aToHip, aToFoot, '#7c5cff');
        ctx.fillStyle = '#4cc9f0'; ctx.beginPath(); ctx.arc(hx, hy, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#3ddc97'; ctx.beginPath(); ctx.arc(kx, ky, 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(fx, fy, 7, 0, Math.PI * 2); ctx.fill();
        var tx = sx(ikState.tx), ty = sy(ikState.ty);
        ctx.strokeStyle = sol.clamped ? '#ff6b6b' : '#ffb703';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx - 8, ty); ctx.lineTo(tx + 8, ty);
        ctx.moveTo(tx, ty - 8); ctx.lineTo(tx, ty + 8);
        ctx.stroke();
        if (sol.clamped) {
          ctx.strokeStyle = 'rgba(255,107,107,0.6)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(fx, fy); ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.font = '11px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#93a4c3';
        ctx.fillText('H', hx - 16, hy - 10);
        ctx.fillText('K', kx + 8, ky - 6);
        ctx.fillText('F', fx + 10, fy + 4);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText('L1', (hx + kx) / 2 - 14, (hy + ky) / 2 - 8);
        ctx.fillStyle = '#3ddc97';
        ctx.fillText('L2', (kx + fx) / 2 + 8, (ky + fy) / 2);
        ctx.fillStyle = '#ffb703';
        ctx.fillText('u', (hx + fx) / 2 - 12, (hy + fy) / 2 + 4);
        ctx.fillStyle = '#ff6b6b';
        ctx.fillText('α', hx + 38, hy + 22);
        ctx.fillStyle = '#7c5cff';
        ctx.fillText('β', kx - 4, ky + 26);
      }

      function updateIKReadout() {
        var sol = solveIK2D(ikState.L1, ikState.L2, ikState.tx, ikState.ty, ikState.flip);
        var reach = sol.u / (ikState.L1 + ikState.L2);
        ikReadoutEl.innerHTML =
          '<span class="kv"><span class="k">u</span><span class="v">' + T.fmt(sol.u, 3) + ' m</span></span>' +
          '<span class="kv"><span class="k">reach</span><span class="v ' + (sol.clamped ? 'warn' : 'good') + '">' + T.fmt(reach * 100, 1) + '%</span></span>' +
          '<span class="kv"><span class="k">α (髋)</span><span class="v">' + T.fmt(T.rad(sol.alpha), 1) + '°</span></span>' +
          '<span class="kv"><span class="k">β (膝内角)</span><span class="v">' + T.fmt(T.rad(sol.beta), 1) + '°</span></span>' +
          '<span class="kv"><span class="k">膝盖弯曲</span><span class="v">' + T.fmt(T.rad(sol.kneeBend), 1) + '°</span></span>' +
          '<span class="kv"><span class="k">夹紧</span><span class="v ' + (sol.clamped ? 'warn' : 'good') + '">' + (sol.clamped ? '是' : '否') + '</span></span>';
        if (ikCaptionEl) ikCaptionEl.textContent = 'L1=' + T.fmt(ikState.L1, 2) + ' · L2=' + T.fmt(ikState.L2, 2);
      }

      function ikSetTarget(e) {
        var rect = ikCanvas.getBoundingClientRect();
        var px = e.clientX - rect.left, py = e.clientY - rect.top;
        var lay = ikLayout(rect.width, rect.height);
        ikState.tx = clamp((px - lay.ox) / lay.scale, -0.95, 0.95);
        ikState.ty = clamp(-(py - lay.oy) / lay.scale, -0.95, 0.4);
        if (ikView) ikView.redraw();
        updateIKReadout();
      }
      function ikDown(e) {
        ikState.dragging = true;
        if (ikCanvas.setPointerCapture) { try { ikCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
        ikSetTarget(e);
        e.preventDefault();
      }
      function ikMove(e) { if (ikState.dragging) ikSetTarget(e); }
      function ikUp(e) {
        ikState.dragging = false;
        if (ikCanvas.hasPointerCapture && ikCanvas.hasPointerCapture(e.pointerId)) ikCanvas.releasePointerCapture(e.pointerId);
      }
      ikCanvas.addEventListener('pointerdown', ikDown);
      ikCanvas.addEventListener('pointermove', ikMove);
      ikCanvas.addEventListener('pointerup', ikUp);
      ikCanvas.addEventListener('pointercancel', ikUp);
      T.onCleanup(root, function () {
        ikCanvas.removeEventListener('pointerdown', ikDown);
        ikCanvas.removeEventListener('pointermove', ikMove);
        ikCanvas.removeEventListener('pointerup', ikUp);
        ikCanvas.removeEventListener('pointercancel', ikUp);
      });

      T.controls(ikControlsEl, [
        {
          type: 'slider', name: 'L1', label: '大腿 L1', min: 0.2, max: 0.6, step: 0.01, value: ikState.L1,
          format: function (v) { return T.fmt(v, 2) + ' m'; },
          onInput: function (v) { ikState.L1 = v; if (ikView) ikView.redraw(); updateIKReadout(); },
        },
        {
          type: 'slider', name: 'L2', label: '小腿 L2', min: 0.2, max: 0.6, step: 0.01, value: ikState.L2,
          format: function (v) { return T.fmt(v, 2) + ' m'; },
          onInput: function (v) { ikState.L2 = v; if (ikView) ikView.redraw(); updateIKReadout(); },
        },
        {
          type: 'toggle', name: 'flip', label: '膝盖反向', value: false,
          onInput: function (v) { ikState.flip = v; if (ikView) ikView.redraw(); updateIKReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置目标',
          onClick: function () { ikState.tx = 0.25; ikState.ty = -0.55; if (ikView) ikView.redraw(); updateIKReadout(); },
        },
      ]);
      ikView = T.canvas2d(ikCanvas, drawIK, { animate: false });
      updateIKReadout();

      // =====================================================================
      // Demo B — procedural gait + damped spring
      // =====================================================================
      var gaitCanvas = root.querySelector('#ch22-gait-canvas');
      var gaitControlsEl = root.querySelector('#ch22-gait-controls');
      var gaitReadoutEl = root.querySelector('#ch22-gait-readout');
      var gaitCaptionEl = root.querySelector('#ch22-gait-caption');
      var GAIT_SIDE = [1, -1, 1, -1];
      var GAIT_FORE = [1, 1, -1, -1];
      var GAIT_FOOT_X = 0.275;
      var GAIT_FOOT_Z = [0.37, 0.37, -0.42, -0.42];
      var GAIT_HIP_X = 0.165;
      var GAIT_HIP_Z = 0.4;
      var GAIT_PAIRS = [[0, 3], [1, 2]];
      var gaitTmp = { x: 0, z: 0 };
      var gait = {
        stiffness: 160, damping: 17, speed: 2.5, showTargets: true,
        theta: 0, sY: { x: 0, v: 0 },
        feet: [], sw: -1, swT: 0, swDur: 0.2, lift: 0.08, lastPair: -1,
        steps: 0, history: [], sampleT: 0, target: 0, frame: 0,
      };
      for (var gi = 0; gi < 4; gi++) gait.feet.push({ p: { x: 0, z: 0 }, from: { x: 0, z: 0 }, to: { x: 0, z: 0 } });

      function gaitFootTarget(out, leg, cx, cz, yaw) {
        var N = GAIT_SIDE[leg] * GAIT_FOOT_X;
        var Q = GAIT_FOOT_Z[leg];
        var K = Math.cos(yaw);
        var ie = Math.sin(yaw);
        out.x = cx + N * K + Q * ie;
        out.z = cz - N * ie + Q * K;
        return out;
      }
      for (var gi0 = 0; gi0 < 4; gi0++) gaitFootTarget(gait.feet[gi0].p, gi0, 1, 0, 0);

      function gaitSpring(s, target, k, c, dt) {
        s.v += ((target - s.x) * k - s.v * c) * dt;
        s.x += s.v * dt;
      }

      function updateGait(dt) {
        var R = 1.0;
        var speed = gait.speed;
        var yawRate = -speed / R;
        gait.theta += (speed / R) * dt;
        var px = Math.cos(gait.theta) * R;
        var pz = Math.sin(gait.theta) * R;
        var yaw = -gait.theta;
        var D = Math.sin(yaw) * speed;
        var C = Math.cos(yaw) * speed;
        var moving = speed > 0.15 || Math.abs(yawRate) > 0.25;
        var j = speed + Math.abs(yawRate) * 0.5;
        var N = clamp(0.27 - j * 0.026, 0.14, 0.27);
        if (gait.sw < 0) {
          var best = -1, bestErr = 0;
          for (var F = 0; F < 2; F++) {
            var err = 0;
            for (var pi = 0; pi < 2; pi++) {
              var leg = GAIT_PAIRS[F][pi];
              gaitFootTarget(gaitTmp, leg, px + D * N, pz + C * N, yaw + yawRate * N);
              var e = Math.hypot(gaitTmp.x - gait.feet[leg].p.x, gaitTmp.z - gait.feet[leg].p.z);
              if (e > err) err = e;
            }
            if (F !== gait.lastPair) err *= 1.25;
            if (err > bestErr) { bestErr = err; best = F; }
          }
          var threshold = moving ? 0.09 : 0.035;
          if (best >= 0 && bestErr > threshold) {
            gait.sw = best;
            gait.swT = 0;
            gait.swDur = N;
            gait.lift = 0.065 + Math.min(0.09, j * 0.02);
            for (var pj = 0; pj < 2; pj++) {
              var l2 = GAIT_PAIRS[best][pj];
              var ft = gait.feet[l2];
              ft.from.x = ft.p.x; ft.from.z = ft.p.z;
              gaitFootTarget(ft.to, l2, px + D * N * 1.5, pz + C * N * 1.5, yaw + yawRate * N * 1.5);
            }
          }
        } else {
          gait.swT += dt / gait.swDur;
          var t = gait.swT >= 1 ? 1 : gait.swT;
          var s = smoothstep(t);
          for (var pk = 0; pk < 2; pk++) {
            var l3 = GAIT_PAIRS[gait.sw][pk];
            var f3 = gait.feet[l3];
            f3.p.x = f3.from.x + (f3.to.x - f3.from.x) * s;
            f3.p.z = f3.from.z + (f3.to.z - f3.from.z) * s;
          }
          if (gait.swT >= 1) {
            gait.sY.v -= 0.12 + speed * 0.03;
            gait.lastPair = gait.sw;
            gait.sw = -1;
            gait.steps++;
          }
        }
        gait.target = -Math.min(0.05, speed * 0.011);
        gaitSpring(gait.sY, gait.target, gait.stiffness, gait.damping, dt);
        gait.sampleT += dt;
        if (gait.sampleT >= 0.03) {
          gait.sampleT = 0;
          gait.history.push({ x: gait.sY.x, target: gait.target });
          if (gait.history.length > 160) gait.history.shift();
        }
      }

      function updateGaitReadout() {
        var k = gait.stiffness, c = gait.damping;
        var zeta = c / (2 * Math.sqrt(k));
        var omega = Math.sqrt(k);
        gaitReadoutEl.innerHTML =
          '<span class="kv"><span class="k">bobSpring.x</span><span class="v">' + T.fmt(gait.sY.x, 4) + ' m</span></span>' +
          '<span class="kv"><span class="k">bobSpring.v</span><span class="v">' + T.fmt(gait.sY.v, 3) + ' m/s</span></span>' +
          '<span class="kv"><span class="k">ζ</span><span class="v ' + (zeta < 0.7 ? 'warn' : 'good') + '">' + T.fmt(zeta, 2) + '</span></span>' +
          '<span class="kv"><span class="k">ω₀</span><span class="v">' + T.fmt(omega, 1) + ' rad/s</span></span>' +
          '<span class="kv"><span class="k">步数</span><span class="v">' + gait.steps + '</span></span>' +
          '<span class="kv"><span class="k">摆动组</span><span class="v">' + (gait.sw < 0 ? '—' : (gait.sw === 0 ? '0+3' : '1+2')) + '</span></span>';
        if (gaitCaptionEl) gaitCaptionEl.textContent = 'ζ = ' + T.fmt(zeta, 2) + ' · k=' + k + ' c=' + c;
      }

      function drawGait(ctx, w, h, time, dt) {
        updateGait(dt);
        ctx.clearRect(0, 0, w, h);
        var graphH = Math.min(84, h * 0.3);
        var gx0 = 10, gy0 = 8, gw = Math.min(240, w - 20), gh = graphH - 16;
        ctx.fillStyle = 'rgba(10,16,32,0.75)';
        T.roundRect(ctx, gx0, gy0, gw, gh, 8); ctx.fill();
        ctx.strokeStyle = 'rgba(76,201,240,0.25)'; ctx.lineWidth = 1; ctx.stroke();
        var midY = gy0 + gh * 0.55;
        ctx.strokeStyle = 'rgba(147,164,195,0.25)';
        ctx.beginPath(); ctx.moveTo(gx0 + 6, midY); ctx.lineTo(gx0 + gw - 6, midY); ctx.stroke();
        var scaleY = gh * 0.9 / 0.16;
        var ty = midY - gait.target * scaleY;
        ctx.strokeStyle = 'rgba(255,183,3,0.5)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(gx0 + 6, ty); ctx.lineTo(gx0 + gw - 6, ty); ctx.stroke();
        ctx.setLineDash([]);
        var hist = gait.history;
        if (hist.length > 1) {
          ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 1.8;
          ctx.beginPath();
          for (var i = 0; i < hist.length; i++) {
            var hx = gx0 + 6 + (gw - 12) * (i / (hist.length - 1));
            var hy = midY - hist[i].x * scaleY;
            if (i === 0) ctx.moveTo(hx, hy); else ctx.lineTo(hx, hy);
          }
          ctx.stroke();
        }
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#93a4c3';
        ctx.fillText('bobSpring.x (body height)', gx0 + 8, gy0 + 13);
        ctx.fillStyle = '#4cc9f0';
        ctx.fillText(T.fmt(gait.sY.x, 3) + ' m', gx0 + gw - 58, gy0 + 13);

        var areaTop = graphH;
        var areaH = h - areaTop;
        var scale = Math.min(w * 0.36, areaH * 0.32);
        var cx = w / 2, cz = areaTop + areaH / 2;
        function sx(x) { return cx + x * scale; }
        function sz(z) { return cz + z * scale; }
        ctx.strokeStyle = 'rgba(76,201,240,0.18)';
        ctx.setLineDash([4, 6]);
        ctx.beginPath(); ctx.arc(cx, cz, 1.0 * scale, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        var yaw = -gait.theta;
        var px = Math.cos(gait.theta) * 1.0;
        var pz = Math.sin(gait.theta) * 1.0;
        var corners = [[-0.22, -0.45], [0.22, -0.45], [0.22, 0.45], [-0.22, 0.45]];
        ctx.beginPath();
        for (var ci = 0; ci < corners.length; ci++) {
          var lat = corners[ci][0], fwd = corners[ci][1];
          var wx = px + lat * Math.cos(yaw) + fwd * Math.sin(yaw);
          var wz = pz - lat * Math.sin(yaw) + fwd * Math.cos(yaw);
          if (ci === 0) ctx.moveTo(sx(wx), sz(wz)); else ctx.lineTo(sx(wx), sz(wz));
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(124,92,255,0.22)';
        ctx.fill();
        ctx.strokeStyle = '#7c5cff'; ctx.lineWidth = 2; ctx.stroke();
        var nx = px + 0.55 * Math.sin(yaw), nz = pz + 0.55 * Math.cos(yaw);
        ctx.fillStyle = '#3ddc97';
        ctx.beginPath(); ctx.arc(sx(nx), sz(nz), 4, 0, Math.PI * 2); ctx.fill();
        for (var L = 0; L < 4; L++) {
          var hipLat = GAIT_SIDE[L] * GAIT_HIP_X;
          var hipFwd = GAIT_FORE[L] * GAIT_HIP_Z;
          var hwx = px + hipLat * Math.cos(yaw) + hipFwd * Math.sin(yaw);
          var hwz = pz - hipLat * Math.sin(yaw) + hipFwd * Math.cos(yaw);
          var foot = gait.feet[L];
          var swinging = gait.sw >= 0 && (GAIT_PAIRS[gait.sw][0] === L || GAIT_PAIRS[gait.sw][1] === L);
          ctx.strokeStyle = swinging ? '#ffb703' : '#4cc9f0';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.moveTo(sx(hwx), sz(hwz)); ctx.lineTo(sx(foot.p.x), sz(foot.p.z)); ctx.stroke();
          ctx.fillStyle = swinging ? '#ffb703' : '#3ddc97';
          ctx.beginPath(); ctx.arc(sx(foot.p.x), sz(foot.p.z), 4.5, 0, Math.PI * 2); ctx.fill();
          if (gait.showTargets) {
            gaitFootTarget(gaitTmp, L, px, pz, yaw);
            ctx.strokeStyle = 'rgba(255,107,107,0.55)';
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.arc(sx(gaitTmp.x), sz(gaitTmp.z), 3, 0, Math.PI * 2); ctx.stroke();
          }
        }
        gait.frame++;
        if (gait.frame % 8 === 0) updateGaitReadout();
      }

      T.controls(gaitControlsEl, [
        {
          type: 'slider', name: 'stiffness', label: '刚度 k', min: 40, max: 300, step: 5, value: gait.stiffness,
          format: function (v) { return String(v); },
          onInput: function (v) { gait.stiffness = v; updateGaitReadout(); },
        },
        {
          type: 'slider', name: 'damping', label: '阻尼 c', min: 2, max: 40, step: 1, value: gait.damping,
          format: function (v) { return String(v); },
          onInput: function (v) { gait.damping = v; updateGaitReadout(); },
        },
        {
          type: 'slider', name: 'speed', label: '速度', min: 0, max: 6, step: 0.1, value: gait.speed,
          format: function (v) { return T.fmt(v, 1) + ' m/s'; },
          onInput: function (v) { gait.speed = v; },
        },
        {
          type: 'toggle', name: 'showTargets', label: '显示理想落点', value: true,
          onInput: function (v) { gait.showTargets = v; },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            gait.theta = 0; gait.sY.x = 0; gait.sY.v = 0; gait.history.length = 0;
            gait.steps = 0; gait.sw = -1; gait.lastPair = -1;
            for (var i = 0; i < 4; i++) gaitFootTarget(gait.feet[i].p, i, 1, 0, 0);
          },
        },
      ]);
      T.canvas2d(gaitCanvas, drawGait, { animate: true });
      updateGaitReadout();

      // =====================================================================
      // Demo C — A* grid pathfinding
      // =====================================================================
      var astarCanvas = root.querySelector('#ch22-astar-canvas');
      var astarControlsEl = root.querySelector('#ch22-astar-controls');
      var astarReadoutEl = root.querySelector('#ch22-astar-readout');
      var astarCaptionEl = root.querySelector('#ch22-astar-caption');
      var AC = 16, AR = 11;
      var astar = {
        cols: AC, rows: AR,
        blocked: new Uint8Array(AC * AR),
        start: 1 * AC + 1, goal: 9 * AC + 14,
        mode: 'wall', diagonal: true, smooth: true, auto: true,
        heapNode: [], heapF: [],
        openSet: new Set(), closed: new Set(),
        g: new Float32Array(AC * AR), f: new Float32Array(AC * AR),
        came: new Int32Array(AC * AR), seen: new Uint8Array(AC * AR),
        expanded: 0, done: false, found: false, current: -1,
        path: [], smoothPath: [], acc: 0, status: '就绪', frame: 0,
      };
      [
        [7, 1], [7, 2], [7, 3], [7, 4], [7, 5], [7, 6], [7, 7],
        [3, 5], [4, 5], [5, 5], [6, 5],
        [11, 3], [11, 4], [11, 5], [11, 6], [11, 7], [11, 8],
        [2, 8], [3, 8], [4, 8],
      ].forEach(function (c) { astar.blocked[c[1] * AC + c[0]] = 1; });

      function aHeapPush(node, f) {
        var i = astar.heapNode.length;
        astar.heapNode.push(node);
        astar.heapF.push(f);
        while (i > 0) {
          var parent = (i - 1) >> 1;
          if (astar.heapF[parent] <= f) break;
          astar.heapNode[i] = astar.heapNode[parent];
          astar.heapF[i] = astar.heapF[parent];
          i = parent;
        }
        astar.heapNode[i] = node;
        astar.heapF[i] = f;
      }
      function aHeapPop() {
        var top = astar.heapNode[0];
        var lastNode = astar.heapNode.pop();
        var lastF = astar.heapF.pop();
        var size = astar.heapNode.length;
        if (size) {
          var i = 0;
          for (;;) {
            var child = 2 * i + 1;
            if (child >= size) break;
            if (child + 1 < size && astar.heapF[child + 1] < astar.heapF[child]) child++;
            if (astar.heapF[child] >= lastF) break;
            astar.heapNode[i] = astar.heapNode[child];
            astar.heapF[i] = astar.heapF[child];
            i = child;
          }
          astar.heapNode[i] = lastNode;
          astar.heapF[i] = lastF;
        }
        return top;
      }
      function aHeuristic(node) {
        var x = node % AC, y = Math.floor(node / AC);
        var gx = astar.goal % AC, gy = Math.floor(astar.goal / AC);
        var dx = Math.abs(x - gx), dz = Math.abs(y - gy);
        return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
      }
      function aReset() {
        astar.heapNode.length = 0;
        astar.heapF.length = 0;
        astar.openSet.clear();
        astar.closed.clear();
        astar.g.fill(0);
        astar.f.fill(0);
        astar.came.fill(-1);
        astar.seen.fill(0);
        astar.expanded = 0;
        astar.done = false;
        astar.found = false;
        astar.current = -1;
        astar.path = [];
        astar.smoothPath = [];
        astar.acc = 0;
        astar.status = '搜索中…';
        var s = astar.start;
        astar.seen[s] = 1;
        astar.g[s] = 0;
        astar.came[s] = -1;
        astar.openSet.add(s);
        aHeapPush(s, aHeuristic(s));
        if (astar.start === astar.goal) {
          astar.done = true; astar.found = true;
          astar.path = [s]; astar.smoothPath = [s]; astar.status = '起点=终点';
        }
      }
      function aClearCells(from, to) {
        var x0 = from % AC, z0 = Math.floor(from / AC);
        var x1 = to % AC, z1 = Math.floor(to / AC);
        var dx = Math.abs(x1 - x0), dz = Math.abs(z1 - z0);
        var sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
        var err = dx - dz;
        for (var i = 0; i < 600; i++) {
          if (astar.blocked[z0 * AC + x0]) return false;
          if (x0 === x1 && z0 === z1) return true;
          var e2 = 2 * err;
          if (e2 > -dz && e2 < dx) {
            if (astar.blocked[z0 * AC + x0 + sx] || astar.blocked[(z0 + sz) * AC + x0]) return false;
            err += dx - dz;
            x0 += sx; z0 += sz;
          } else if (e2 > -dz) {
            err -= dz; x0 += sx;
          } else {
            err += dx; z0 += sz;
          }
        }
        return false;
      }
      function aSmooth(cells) {
        if (!astar.smooth || cells.length <= 2) return cells.slice();
        var out = [];
        var i = 0;
        while (i < cells.length - 1) {
          var next = i + 1;
          for (var j = cells.length - 1; j > i + 1; j--) {
            if (aClearCells(cells[i], cells[j])) { next = j; break; }
          }
          out.push(cells[next]);
          i = next;
        }
        return out;
      }
      function aBuildPath() {
        var cells = [];
        for (var node = astar.goal; node !== -1; node = astar.came[node]) cells.push(node);
        cells.reverse();
        astar.path = cells;
        astar.smoothPath = aSmooth(cells);
      }
      function aStep() {
        if (astar.done) return;
        var node = -1;
        while (astar.heapNode.length) {
          var cand = aHeapPop();
          if (astar.closed.has(cand)) continue;
          node = cand;
          break;
        }
        if (node < 0) {
          astar.done = true; astar.found = false; astar.status = '无路径';
          return;
        }
        astar.openSet.delete(node);
        if (node === astar.goal) {
          astar.closed.add(node);
          astar.current = node;
          astar.done = true; astar.found = true;
          astar.expanded++;
          aBuildPath();
          astar.status = '找到路径';
          return;
        }
        astar.closed.add(node);
        astar.current = node;
        astar.expanded++;
        if (astar.expanded > 9000) {
          astar.done = true; astar.found = false; astar.status = '超过扩展上限';
          return;
        }
        var nx = node % AC, nz = Math.floor(node / AC);
        for (var dz = -1; dz <= 1; dz++) {
          for (var dx = -1; dx <= 1; dx++) {
            if (!dx && !dz) continue;
            if (!astar.diagonal && dx && dz) continue;
            var x = nx + dx, z = nz + dz;
            if (x < 0 || z < 0 || x >= AC || z >= AR) continue;
            var next = z * AC + x;
            if (astar.blocked[next] || astar.closed.has(next)) continue;
            if (dx && dz && (astar.blocked[nz * AC + x] || astar.blocked[z * AC + nx])) continue;
            var cost = astar.g[node] + (dx && dz ? Math.SQRT2 : 1);
            if (!astar.seen[next] || cost < astar.g[next]) {
              astar.g[next] = cost;
              astar.seen[next] = 1;
              astar.came[next] = node;
              astar.f[next] = cost + aHeuristic(next);
              astar.openSet.add(next);
              aHeapPush(next, astar.f[next]);
            }
          }
        }
      }
      function updateAStarReadout() {
        astarReadoutEl.innerHTML =
          '<span class="kv"><span class="k">状态</span><span class="v ' + (astar.found ? 'good' : astar.done ? 'bad' : '') + '">' + astar.status + '</span></span>' +
          '<span class="kv"><span class="k">已扩展</span><span class="v">' + astar.expanded + '</span></span>' +
          '<span class="kv"><span class="k">open</span><span class="v">' + astar.openSet.size + '</span></span>' +
          '<span class="kv"><span class="k">closed</span><span class="v">' + astar.closed.size + '</span></span>' +
          '<span class="kv"><span class="k">路径格数</span><span class="v">' + astar.path.length + '</span></span>' +
          '<span class="kv"><span class="k">平滑后路点</span><span class="v">' + astar.smoothPath.length + '</span></span>';
        if (astarCaptionEl) astarCaptionEl.textContent = astar.status + ' · 扩展 ' + astar.expanded;
      }
      function drawAStar(ctx, w, h, time, dt) {
        if (astar.auto && !astar.done) {
          astar.acc += dt;
          var guard = 0;
          while (astar.acc > 0.035 && !astar.done && guard < 6) {
            aStep();
            astar.acc -= 0.035;
            guard++;
          }
        }
        ctx.clearRect(0, 0, w, h);
        var pad = 10;
        var cell = Math.min((w - pad * 2) / AC, (h - pad * 2) / AR);
        var gw = cell * AC, gh = cell * AR;
        var ox = (w - gw) / 2, oy = (h - gh) / 2;
        for (var y = 0; y < AR; y++) {
          for (var x = 0; x < AC; x++) {
            var idx = y * AC + x;
            var cx = ox + x * cell, cy = oy + y * cell;
            var fill = 'rgba(12,20,38,0.85)';
            if (astar.blocked[idx]) fill = 'rgba(255,107,107,0.22)';
            else if (astar.closed.has(idx)) fill = 'rgba(124,92,255,0.32)';
            else if (astar.openSet.has(idx)) fill = 'rgba(76,201,240,0.22)';
            ctx.fillStyle = fill;
            ctx.fillRect(cx + 1, cy + 1, cell - 2, cell - 2);
            if (idx === astar.current) {
              ctx.strokeStyle = '#ffb703'; ctx.lineWidth = 2;
              ctx.strokeRect(cx + 1.5, cy + 1.5, cell - 3, cell - 3);
            }
          }
        }
        ctx.strokeStyle = 'rgba(30,42,68,0.9)'; ctx.lineWidth = 1;
        for (var gx = 0; gx <= AC; gx++) {
          ctx.beginPath(); ctx.moveTo(ox + gx * cell, oy); ctx.lineTo(ox + gx * cell, oy + gh); ctx.stroke();
        }
        for (var gy = 0; gy <= AR; gy++) {
          ctx.beginPath(); ctx.moveTo(ox, oy + gy * cell); ctx.lineTo(ox + gw, oy + gy * cell); ctx.stroke();
        }
        function center(node) {
          return [ox + ((node % AC) + 0.5) * cell, oy + (Math.floor(node / AC) + 0.5) * cell];
        }
        if (astar.path.length > 1) {
          ctx.strokeStyle = 'rgba(255,183,3,0.55)'; ctx.lineWidth = Math.max(2, cell * 0.12);
          ctx.beginPath();
          for (var pi = 0; pi < astar.path.length; pi++) {
            var p = center(astar.path[pi]);
            if (pi === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
          }
          ctx.stroke();
        }
        if (astar.smooth && astar.smoothPath.length > 1) {
          ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = Math.max(2, cell * 0.14);
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          for (var si = 0; si < astar.smoothPath.length; si++) {
            var sp = center(astar.smoothPath[si]);
            if (si === 0) ctx.moveTo(sp[0], sp[1]); else ctx.lineTo(sp[0], sp[1]);
          }
          ctx.stroke();
          ctx.setLineDash([]);
        }
        var sP = center(astar.start), gP = center(astar.goal);
        ctx.fillStyle = '#3ddc97'; ctx.beginPath(); ctx.arc(sP[0], sP[1], Math.max(4, cell * 0.22), 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffb703'; ctx.beginPath(); ctx.arc(gP[0], gP[1], Math.max(4, cell * 0.22), 0, Math.PI * 2); ctx.fill();
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.fillStyle = '#06101f';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('S', sP[0], sP[1] + 0.5);
        ctx.fillText('G', gP[0], gP[1] + 0.5);
        ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        if (cell >= 26) {
          ctx.font = '9px ui-monospace, Menlo, monospace';
          ctx.fillStyle = 'rgba(207,224,251,0.75)';
          astar.openSet.forEach(function (node) {
            var p = center(node);
            ctx.fillText(T.fmt(astar.f[node], 1), p[0] - cell * 0.28, p[1] + cell * 0.32);
          });
        }
        astar.frame++;
        if (astar.frame % 6 === 0) updateAStarReadout();
      }
      function aCellFromEvent(e) {
        var rect = astarCanvas.getBoundingClientRect();
        var px = e.clientX - rect.left, py = e.clientY - rect.top;
        var pad = 10;
        var cell = Math.min((rect.width - pad * 2) / AC, (rect.height - pad * 2) / AR);
        var gw = cell * AC, gh = cell * AR;
        var ox = (rect.width - gw) / 2, oy = (rect.height - gh) / 2;
        var x = Math.floor((px - ox) / cell), y = Math.floor((py - oy) / cell);
        if (x < 0 || y < 0 || x >= AC || y >= AR) return -1;
        return y * AC + x;
      }
      function aClick(e) {
        var idx = aCellFromEvent(e);
        if (idx < 0) return;
        if (astar.mode === 'start') {
          if (astar.blocked[idx]) astar.blocked[idx] = 0;
          astar.start = idx;
        } else if (astar.mode === 'goal') {
          if (astar.blocked[idx]) astar.blocked[idx] = 0;
          astar.goal = idx;
        } else {
          if (idx === astar.start || idx === astar.goal) return;
          astar.blocked[idx] = astar.blocked[idx] ? 0 : 1;
        }
        aReset();
        updateAStarReadout();
        e.preventDefault();
      }
      astarCanvas.addEventListener('pointerdown', aClick);
      T.onCleanup(root, function () { astarCanvas.removeEventListener('pointerdown', aClick); });

      var astarCtl = T.controls(astarControlsEl, [
        {
          type: 'select', name: 'mode', label: '点击模式', value: 'wall',
          options: [
            { value: 'wall', label: '画墙 / 擦墙' },
            { value: 'start', label: '设起点' },
            { value: 'goal', label: '设终点' },
          ],
          onInput: function (v) { astar.mode = v; },
        },
        {
          type: 'toggle', name: 'diagonal', label: '允许对角移动', value: true,
          onInput: function (v) { astar.diagonal = v; aReset(); updateAStarReadout(); },
        },
        {
          type: 'toggle', name: 'smooth', label: '路径平滑', value: true,
          onInput: function (v) {
            astar.smooth = v;
            if (astar.found) astar.smoothPath = aSmooth(astar.path);
            updateAStarReadout();
          },
        },
        {
          type: 'toggle', name: 'auto', label: '自动展开', value: true,
          onInput: function (v) { astar.auto = v; },
        },
        {
          type: 'button', name: 'step', label: '单步',
          onClick: function () { astarCtl.set('auto', false); astar.auto = false; aStep(); updateAStarReadout(); },
        },
        {
          type: 'button', name: 'reset', label: '重置搜索',
          onClick: function () { aReset(); updateAStarReadout(); },
        },
        {
          type: 'button', name: 'clear', label: '清空墙',
          onClick: function () { astar.blocked.fill(0); aReset(); updateAStarReadout(); },
        },
      ]);
      aReset();
      T.canvas2d(astarCanvas, drawAStar, { animate: true });
      updateAStarReadout();

      // =====================================================================
      // Demo D — perception + state machine
      // =====================================================================
      var aiCanvas = root.querySelector('#ch22-ai-canvas');
      var aiControlsEl = root.querySelector('#ch22-ai-controls');
      var aiReadoutEl = root.querySelector('#ch22-ai-readout');
      var aiCaptionEl = root.querySelector('#ch22-ai-caption');
      var AI_W = 28, AI_H = 18;
      var ai = {
        sightRange: 22, coneDeg: 200, showCone: true,
        player: { x: 6, z: 3 },
        enemy: {
          x: -8, z: -4, yaw: 0, vx: 0, vz: 0,
          mode: 'patrol', modeT: 0, seeT: 0, noSeeT: 0, exposure: 0, los: false,
          lastKnown: { x: 6, z: 3 }, home: { x: -8, z: -4 },
          orbitA: 0, orbitDir: 1, token: false, scan: 0, scanning: false, scanYaw: 0,
        },
        wall: { x0: -2, z0: -6, x1: 2, z1: 2 },
        dragging: false, t: 0, frame: 0,
      };

      function aiSegmentHitsWall(x0, z0, x1, z1) {
        var w = ai.wall;
        var dx = x1 - x0, dz = z1 - z0;
        var tmin = 0, tmax = 1;
        if (Math.abs(dx) < 1e-9) {
          if (x0 < w.x0 || x0 > w.x1) return false;
        } else {
          var t1 = (w.x0 - x0) / dx, t2 = (w.x1 - x0) / dx;
          if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
          tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
          if (tmin > tmax) return false;
        }
        if (Math.abs(dz) < 1e-9) {
          if (z0 < w.z0 || z0 > w.z1) return false;
        } else {
          var t3 = (w.z0 - z0) / dz, t4 = (w.z1 - z0) / dz;
          if (t3 > t4) { var tmp2 = t3; t3 = t4; t4 = tmp2; }
          tmin = Math.max(tmin, t3); tmax = Math.min(tmax, t4);
          if (tmin > tmax) return false;
        }
        return tmax >= 0 && tmin <= 1;
      }
      function aiRayWallDist(ox, oz, dx, dz, maxD) {
        var w = ai.wall;
        var tmin = 0, tmax = maxD;
        if (Math.abs(dx) < 1e-9) {
          if (ox < w.x0 || ox > w.x1) return maxD;
        } else {
          var t1 = (w.x0 - ox) / dx, t2 = (w.x1 - ox) / dx;
          if (t1 > t2) { var tmp = t1; t1 = t2; t2 = tmp; }
          tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
          if (tmin > tmax) return maxD;
        }
        if (Math.abs(dz) < 1e-9) {
          if (oz < w.z0 || oz > w.z1) return maxD;
        } else {
          var t3 = (w.z0 - oz) / dz, t4 = (w.z1 - oz) / dz;
          if (t3 > t4) { var tmp2 = t3; t3 = t4; t4 = tmp2; }
          tmin = Math.max(tmin, t3); tmax = Math.min(tmax, t4);
          if (tmin > tmax) return maxD;
        }
        if (tmax < 0 || tmin > maxD) return maxD;
        return tmin > 0 ? tmin : 0;
      }

      function updateAI(dt) {
        ai.t += dt;
        var e = ai.enemy, p = ai.player;
        var dx = p.x - e.x, dz = p.z - e.z;
        var dist = Math.hypot(dx, dz) || 1e-4;
        var fwdX = Math.sin(e.yaw), fwdZ = Math.cos(e.yaw);
        var dot = (dx * fwdX + dz * fwdZ) / dist;
        var half = (ai.coneDeg * Math.PI / 180) / 2;
        var inCone = e.mode === 'engage' || dot > Math.cos(half) || dist < 3.5;
        var los = dist < ai.sightRange && inCone && !aiSegmentHitsWall(e.x, e.z, p.x, p.z);
        e.los = los;
        if (los) {
          e.seeT += dt; e.noSeeT = 0;
          e.lastKnown.x = p.x; e.lastKnown.z = p.z;
          e.exposure = Math.min(1, e.exposure + dt * 0.1);
        } else {
          e.noSeeT += dt;
          e.seeT = Math.max(0, e.seeT - dt * 0.6);
          e.exposure = Math.max(0, e.exposure - dt * 0.45);
        }
        if (e.mode === 'engage') {
          if (e.noSeeT > 4) {
            e.mode = 'search'; e.modeT = 8; e.token = false; e.scanning = false;
          }
        } else if (los && e.seeT > (e.mode === 'patrol' ? 0.4 : 0.18)) {
          e.mode = 'engage'; e.noSeeT = 0; e.token = true; e.scanning = false;
        } else if (e.mode !== 'patrol') {
          e.modeT -= dt;
          if (e.modeT <= 0) {
            e.mode = 'patrol';
            e.home.x = e.x; e.home.z = e.z;
            e.scanning = false;
          }
        }
        var tx = e.x, tz = e.z, speed = 0, face = null;
        if (e.mode === 'patrol') {
          e.orbitA += 0.5 * dt;
          tx = e.home.x + Math.cos(e.orbitA) * 3;
          tz = e.home.z + Math.sin(e.orbitA) * 3;
          speed = 3;
        } else if (e.mode === 'investigate' || e.mode === 'search') {
          var ld = Math.hypot(e.lastKnown.x - e.x, e.lastKnown.z - e.z);
          if (ld > 1.5) {
            tx = e.lastKnown.x; tz = e.lastKnown.z; speed = 4;
            e.scanning = false;
          } else {
            if (!e.scanning) { e.scanning = true; e.scanYaw = e.yaw; }
            e.scan += dt;
            face = e.scanYaw + Math.sin(e.scan * 1.2) * 0.9;
            speed = 0;
          }
        } else {
          if (e.noSeeT > 1.5) {
            tx = e.lastKnown.x; tz = e.lastKnown.z; speed = 5;
          } else {
            e.orbitA += (e.orbitDir * 3.6 / 6) * dt;
            tx = p.x + Math.cos(e.orbitA) * 6;
            tz = p.z + Math.sin(e.orbitA) * 6;
            speed = 6;
          }
        }
        var mx = tx - e.x, mz = tz - e.z;
        var ml = Math.hypot(mx, mz);
        var dvx = ml > 0.05 ? (mx / ml) * speed : 0;
        var dvz = ml > 0.05 ? (mz / ml) * speed : 0;
        var k = 1 - Math.exp(-4 * dt);
        e.vx += (dvx - e.vx) * k;
        e.vz += (dvz - e.vz) * k;
        var nx = e.x + e.vx * dt, nz = e.z + e.vz * dt;
        var w = ai.wall;
        if (nx > w.x0 - 0.4 && nx < w.x1 + 0.4 && nz > w.z0 - 0.4 && nz < w.z1 + 0.4) {
          e.vx *= -0.3; e.vz *= -0.3;
        } else {
          e.x = clamp(nx, -13.5, 13.5);
          e.z = clamp(nz, -8.5, 8.5);
        }
        var wantYaw = e.yaw;
        if (face !== null) wantYaw = face;
        else if (e.mode === 'engage' || e.mode === 'investigate' || e.mode === 'search') {
          var look = e.mode === 'engage' && e.noSeeT < 1.5 ? p : e.lastKnown;
          wantYaw = Math.atan2(look.x - e.x, look.z - e.z);
        } else if (Math.hypot(e.vx, e.vz) > 0.4) {
          wantYaw = Math.atan2(e.vx, e.vz);
        }
        e.yaw += clamp(wrapAngle(wantYaw - e.yaw), -3.2 * dt, 3.2 * dt);
      }

      function updateAIReadout() {
        var e = ai.enemy, p = ai.player;
        var dx = p.x - e.x, dz = p.z - e.z;
        var dist = Math.hypot(dx, dz);
        var dot = (dx * Math.sin(e.yaw) + dz * Math.cos(e.yaw)) / (dist || 1e-4);
        aiReadoutEl.innerHTML =
          '<span class="kv"><span class="k">mode</span><span class="v ' + (e.mode === 'engage' ? 'bad' : e.mode === 'patrol' ? 'good' : 'warn') + '">' + e.mode + '</span></span>' +
          '<span class="kv"><span class="k">los</span><span class="v ' + (e.los ? 'good' : '') + '">' + (e.los ? 'true' : 'false') + '</span></span>' +
          '<span class="kv"><span class="k">dist</span><span class="v">' + T.fmt(dist, 1) + ' m</span></span>' +
          '<span class="kv"><span class="k">dot</span><span class="v">' + T.fmt(dot, 2) + '</span></span>' +
          '<span class="kv"><span class="k">seeT</span><span class="v">' + T.fmt(e.seeT, 2) + ' s</span></span>' +
          '<span class="kv"><span class="k">noSeeT</span><span class="v">' + T.fmt(e.noSeeT, 2) + ' s</span></span>' +
          '<span class="kv"><span class="k">exposure</span><span class="v">' + T.fmt(e.exposure, 2) + '</span></span>' +
          '<span class="kv"><span class="k">token</span><span class="v ' + (e.token ? 'warn' : '') + '">' + (e.token ? '持有' : '无') + '</span></span>';
        if (aiCaptionEl) aiCaptionEl.textContent = e.mode + (e.los ? ' · 看见玩家' : ' · 未看见');
      }

      function aiLayout(w, h) {
        return {
          scale: Math.min(w / AI_W, (h - 24) / AI_H) * 0.92,
          cx: w / 2,
          cz: h / 2 + 10,
        };
      }

      function drawAI(ctx, w, h, time, dt) {
        updateAI(dt);
        ctx.clearRect(0, 0, w, h);
        var lay = aiLayout(w, h);
        var scale = lay.scale, cx = lay.cx, cz = lay.cz;
        function sx(x) { return cx + x * scale; }
        function sz(z) { return cz + z * scale; }
        ctx.strokeStyle = 'rgba(76,201,240,0.06)'; ctx.lineWidth = 1;
        for (var gx = -14; gx <= 14; gx += 2) {
          ctx.beginPath(); ctx.moveTo(sx(gx), sz(-9)); ctx.lineTo(sx(gx), sz(9)); ctx.stroke();
        }
        for (var gz = -9; gz <= 9; gz += 2) {
          ctx.beginPath(); ctx.moveTo(sx(-14), sz(gz)); ctx.lineTo(sx(14), sz(gz)); ctx.stroke();
        }
        var wl = ai.wall;
        ctx.fillStyle = 'rgba(255,107,107,0.18)';
        ctx.strokeStyle = 'rgba(255,107,107,0.6)';
        ctx.lineWidth = 1.5;
        ctx.fillRect(sx(wl.x0), sz(wl.z0), (wl.x1 - wl.x0) * scale, (wl.z1 - wl.z0) * scale);
        ctx.strokeRect(sx(wl.x0), sz(wl.z0), (wl.x1 - wl.x0) * scale, (wl.z1 - wl.z0) * scale);
        var e = ai.enemy, p = ai.player;
        ctx.strokeStyle = 'rgba(61,220,151,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.arc(sx(e.home.x), sz(e.home.z), 3 * scale, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
        if (ai.showCone) {
          var half = (ai.coneDeg * Math.PI / 180) / 2;
          var rays = 28;
          ctx.beginPath();
          ctx.moveTo(sx(e.x), sz(e.z));
          for (var i = 0; i <= rays; i++) {
            var a = e.yaw - half + (2 * half) * (i / rays);
            var dx = Math.sin(a), dz = Math.cos(a);
            var d = aiRayWallDist(e.x, e.z, dx, dz, ai.sightRange);
            ctx.lineTo(sx(e.x + dx * d), sz(e.z + dz * d));
          }
          ctx.closePath();
          ctx.fillStyle = e.mode === 'engage' ? 'rgba(255,107,107,0.12)' : 'rgba(76,201,240,0.10)';
          ctx.fill();
          ctx.strokeStyle = e.mode === 'engage' ? 'rgba(255,107,107,0.35)' : 'rgba(76,201,240,0.28)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        if (e.mode !== 'patrol') {
          ctx.strokeStyle = 'rgba(255,183,3,0.8)'; ctx.lineWidth = 2;
          var lx = sx(e.lastKnown.x), lz = sz(e.lastKnown.z);
          ctx.beginPath();
          ctx.moveTo(lx - 5, lz - 5); ctx.lineTo(lx + 5, lz + 5);
          ctx.moveTo(lx + 5, lz - 5); ctx.lineTo(lx - 5, lz + 5);
          ctx.stroke();
        }
        ctx.strokeStyle = e.los ? 'rgba(61,220,151,0.7)' : 'rgba(255,107,107,0.35)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.moveTo(sx(e.x), sz(e.z)); ctx.lineTo(sx(p.x), sz(p.z)); ctx.stroke();
        ctx.setLineDash([]);
        var ex = sx(e.x), ez = sz(e.z);
        var modeColor = e.mode === 'engage' ? '#ff6b6b' : e.mode === 'patrol' ? '#3ddc97' : '#ffb703';
        ctx.fillStyle = modeColor;
        ctx.beginPath(); ctx.arc(ex, ez, 8, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#e8eefb'; ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(ex + Math.sin(e.yaw) * 14, ez + Math.cos(e.yaw) * 14);
        ctx.lineTo(ex + Math.sin(e.yaw + 2.5) * 7, ez + Math.cos(e.yaw + 2.5) * 7);
        ctx.lineTo(ex + Math.sin(e.yaw - 2.5) * 7, ez + Math.cos(e.yaw - 2.5) * 7);
        ctx.closePath(); ctx.stroke();
        var px = sx(p.x), pz = sz(p.z);
        ctx.fillStyle = '#4cc9f0';
        ctx.beginPath(); ctx.arc(px, pz, 8, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = 'rgba(76,201,240,0.5)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px, pz, 13, 0, Math.PI * 2); ctx.stroke();
        var modes = ['patrol', 'investigate', 'search', 'engage'];
        var bw = Math.min(84, (w - 20) / 4 - 4);
        var bh = 20;
        var bx0 = 10, by0 = 8;
        ctx.font = '10px ui-monospace, Menlo, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        for (var mi = 0; mi < modes.length; mi++) {
          var bx = bx0 + mi * (bw + 4);
          var active = modes[mi] === e.mode;
          ctx.fillStyle = active ? 'rgba(255,183,3,0.28)' : 'rgba(10,16,32,0.7)';
          ctx.strokeStyle = active ? '#ffb703' : 'rgba(76,201,240,0.25)';
          ctx.lineWidth = 1;
          T.roundRect(ctx, bx, by0, bw, bh, 5);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = active ? '#e8eefb' : '#93a4c3';
          ctx.fillText(modes[mi], bx + bw / 2, by0 + bh / 2 + 0.5);
        }
        ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        ai.frame++;
        if (ai.frame % 6 === 0) updateAIReadout();
      }

      function aiPointer(e) {
        var rect = aiCanvas.getBoundingClientRect();
        var px = e.clientX - rect.left, py = e.clientY - rect.top;
        var lay = aiLayout(rect.width, rect.height);
        return [clamp((px - lay.cx) / lay.scale, -13.5, 13.5), clamp((py - lay.cz) / lay.scale, -8.5, 8.5)];
      }
      function aiSetPlayer(e) {
        var p = aiPointer(e);
        ai.player.x = p[0]; ai.player.z = p[1];
        updateAIReadout();
      }
      function aiDown(e) {
        ai.dragging = true;
        if (aiCanvas.setPointerCapture) { try { aiCanvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } }
        aiSetPlayer(e);
        e.preventDefault();
      }
      function aiMove(e) { if (ai.dragging) aiSetPlayer(e); }
      function aiUp(e) {
        ai.dragging = false;
        if (aiCanvas.hasPointerCapture && aiCanvas.hasPointerCapture(e.pointerId)) aiCanvas.releasePointerCapture(e.pointerId);
      }
      aiCanvas.addEventListener('pointerdown', aiDown);
      aiCanvas.addEventListener('pointermove', aiMove);
      aiCanvas.addEventListener('pointerup', aiUp);
      aiCanvas.addEventListener('pointercancel', aiUp);
      T.onCleanup(root, function () {
        aiCanvas.removeEventListener('pointerdown', aiDown);
        aiCanvas.removeEventListener('pointermove', aiMove);
        aiCanvas.removeEventListener('pointerup', aiUp);
        aiCanvas.removeEventListener('pointercancel', aiUp);
      });

      T.controls(aiControlsEl, [
        {
          type: 'slider', name: 'sightRange', label: '视距', min: 8, max: 30, step: 1, value: ai.sightRange,
          format: function (v) { return v + ' m'; },
          onInput: function (v) { ai.sightRange = v; },
        },
        {
          type: 'slider', name: 'coneDeg', label: '视锥角', min: 60, max: 300, step: 10, value: ai.coneDeg,
          format: function (v) { return v + '°'; },
          onInput: function (v) { ai.coneDeg = v; },
        },
        {
          type: 'toggle', name: 'showCone', label: '显示视锥', value: true,
          onInput: function (v) { ai.showCone = v; },
        },
        {
          type: 'button', name: 'noise', label: '制造噪音',
          onClick: function () {
            var e = ai.enemy;
            e.lastKnown.x = ai.player.x; e.lastKnown.z = ai.player.z;
            if (e.mode !== 'engage') { e.mode = 'investigate'; e.modeT = 9; e.seeT = 1; }
            e.scanning = false;
          },
        },
        {
          type: 'button', name: 'reset', label: '重置',
          onClick: function () {
            ai.player.x = 6; ai.player.z = 3;
            var e = ai.enemy;
            e.x = -8; e.z = -4; e.yaw = 0; e.vx = 0; e.vz = 0;
            e.mode = 'patrol'; e.modeT = 0; e.seeT = 0; e.noSeeT = 0; e.exposure = 0; e.los = false;
            e.lastKnown.x = 6; e.lastKnown.z = 3; e.home.x = -8; e.home.z = -4;
            e.orbitA = 0; e.token = false; e.scan = 0; e.scanning = false;
          },
        },
      ]);
      T.canvas2d(aiCanvas, drawAI, { animate: true });
      updateAIReadout();

      // =====================================================================
      // Demo E — enemy state-machine step-through
      // =====================================================================
      (function () {
        var canvas = root.querySelector('#ch22-fsm-canvas');
        var controlsEl = root.querySelector('#ch22-fsm-controls');
        var readoutEl = root.querySelector('#ch22-fsm-readout');
        var captionEl = root.querySelector('#ch22-fsm-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { threshold: 0.4, auto: false, autoT: 0, autoPhase: 0 };
        var sim = {
          mode: 'patrol', seeT: 0, noSeeT: 0, modeT: 0, exposure: 0,
          token: false, los: false, log: [], flash: 0, frame: 0,
        };
        function pushLog(text) {
          sim.log.unshift(text);
          if (sim.log.length > 5) sim.log.pop();
          sim.flash = 1;
        }
        function setLos(v) {
          sim.los = v;
          pushLog(v ? '事件：看见玩家 (los = true)' : '事件：失去视线 (los = false)');
        }
        function noise() {
          if (sim.mode !== 'engage') {
            sim.mode = 'investigate';
            sim.modeT = 9;
            sim.seeT = 1;
            pushLog('事件：噪音 → investigate');
          }
        }
        function timeout() {
          if (sim.mode !== 'patrol') {
            sim.modeT = 0.05;
            pushLog('事件：等待超时');
          }
        }
        function reset() {
          sim.mode = 'patrol'; sim.seeT = 0; sim.noSeeT = 0; sim.modeT = 0;
          sim.exposure = 0; sim.token = false; sim.los = false; sim.log = []; sim.flash = 0;
          pushLog('重置 → patrol');
        }
        function updateReadout() {
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">mode</span><span class="v ' + (sim.mode === 'engage' ? 'bad' : sim.mode === 'patrol' ? 'good' : 'warn') + '">' + sim.mode + '</span></span>' +
            '<span class="kv"><span class="k">los</span><span class="v ' + (sim.los ? 'good' : '') + '">' + (sim.los ? 'true' : 'false') + '</span></span>' +
            '<span class="kv"><span class="k">seeT</span><span class="v">' + T.fmt(sim.seeT, 2) + ' s</span></span>' +
            '<span class="kv"><span class="k">noSeeT</span><span class="v">' + T.fmt(sim.noSeeT, 2) + ' s</span></span>' +
            '<span class="kv"><span class="k">modeT</span><span class="v">' + T.fmt(sim.modeT, 2) + ' s</span></span>' +
            '<span class="kv"><span class="k">exposure</span><span class="v">' + T.fmt(sim.exposure, 2) + '</span></span>' +
            '<span class="kv"><span class="k">token</span><span class="v ' + (sim.token ? 'warn' : '') + '">' + (sim.token ? '持有' : '无') + '</span></span>' +
            '<span class="kv"><span class="k">阈值 threshold</span><span class="v">' + T.fmt(state.threshold, 2) + ' s</span></span>';
          if (captionEl) captionEl.textContent = sim.mode + (sim.los ? ' · 看见玩家' : ' · 未看见');
        }
        function step(dt) {
          if (sim.los) {
            sim.seeT += dt; sim.noSeeT = 0;
            sim.exposure = Math.min(1, sim.exposure + dt * 0.1);
          } else {
            sim.noSeeT += dt;
            sim.seeT = Math.max(0, sim.seeT - dt * 0.6);
            sim.exposure = Math.max(0, sim.exposure - dt * 0.45);
          }
          if (sim.mode === 'engage') {
            if (sim.noSeeT > 4) {
              sim.mode = 'search'; sim.modeT = 8; sim.token = false;
              pushLog('engage → search（丢失视线 4s）');
            }
          } else if (sim.los && sim.seeT > (sim.mode === 'patrol' ? state.threshold : state.threshold * 0.45)) {
            var prev = sim.mode;
            sim.mode = 'engage'; sim.noSeeT = 0; sim.token = true;
            pushLog(prev + ' → engage（确认目标）');
          } else if (sim.mode !== 'patrol') {
            sim.modeT -= dt;
            if (sim.modeT <= 0) {
              sim.mode = 'patrol';
              pushLog('倒计时结束 → patrol');
            }
          }
        }
        function draw(ctx, w, h, time, dt) {
          if (state.auto) {
            state.autoT += dt;
            if (state.autoT > 2.2) {
              state.autoT = 0;
              state.autoPhase = (state.autoPhase + 1) % 4;
              if (state.autoPhase === 0) { sim.los = true; pushLog('自动：看见玩家'); }
              else if (state.autoPhase === 1) { sim.los = false; sim.noSeeT = 3.8; pushLog('自动：失去视线'); }
              else if (state.autoPhase === 2) { noise(); }
              else { timeout(); }
            }
          }
          step(dt);
          sim.flash = Math.max(0, sim.flash - dt * 2);
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var modes = ['patrol', 'investigate', 'search', 'engage'];
          var colors = ['#3ddc97', '#ffb703', '#7c5cff', '#ff6b6b'];
          var pad = 12;
          var bw = (w - pad * 2 - 18) / 4;
          var bh = 44;
          var by = 26;
          ctx.font = '11px ui-monospace, monospace';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          for (var i = 0; i < 4; i++) {
            var bx = pad + i * (bw + 6);
            var active = modes[i] === sim.mode;
            ctx.fillStyle = active ? 'rgba(255,183,3,0.25)' : 'rgba(10,16,32,0.75)';
            ctx.strokeStyle = active ? colors[i] : 'rgba(76,201,240,0.25)';
            ctx.lineWidth = active ? 2 : 1;
            T.roundRect(ctx, bx, by, bw, bh, 8); ctx.fill(); ctx.stroke();
            ctx.fillStyle = active ? '#e8eefb' : '#93a4c3';
            ctx.fillText(modes[i], bx + bw / 2, by + bh / 2);
            if (i < 3) {
              ctx.strokeStyle = 'rgba(147,164,195,0.5)'; ctx.lineWidth = 1;
              ctx.beginPath(); ctx.moveTo(bx + bw + 1, by + bh / 2); ctx.lineTo(bx + bw + 5, by + bh / 2); ctx.stroke();
            }
          }
          var bars = [
            { label: 'seeT', value: sim.seeT, max: Math.max(1, state.threshold * 2), color: '#3ddc97' },
            { label: 'noSeeT', value: sim.noSeeT, max: 4, color: '#ff6b6b' },
            { label: 'modeT', value: sim.modeT, max: 10, color: '#ffb703' },
            { label: 'exposure', value: sim.exposure, max: 1, color: '#4cc9f0' },
          ];
          var barY = by + bh + 22;
          var barW = w - pad * 2 - 104;
          ctx.textAlign = 'left';
          bars.forEach(function (b, idx) {
            var y = barY + idx * 22;
            ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace';
            ctx.fillText(b.label, pad, y + 8);
            ctx.fillStyle = 'rgba(10,16,32,0.8)';
            ctx.fillRect(pad + 62, y, barW, 12);
            ctx.fillStyle = b.color;
            ctx.fillRect(pad + 62, y, barW * clamp(b.value / b.max, 0, 1), 12);
            ctx.fillStyle = '#e8eefb';
            ctx.textAlign = 'right';
            ctx.fillText(T.fmt(b.value, 2), w - pad, y + 9);
            ctx.textAlign = 'left';
          });
          var logY = barY + bars.length * 22 + 14;
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace';
          ctx.fillText('最近事件：', pad, logY);
          var maxLog = h < 280 ? 4 : sim.log.length;
          for (var li = 0; li < sim.log.length && li < maxLog; li++) {
            ctx.fillStyle = li === 0 ? '#ffb703' : '#6b7c9c';
            ctx.fillText(sim.log[li], pad, logY + 16 + li * 15);
          }
          ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'button', name: 'see', label: '看见玩家 (los=true)', onClick: function () { setLos(true); updateReadout(); } },
          { type: 'button', name: 'lose', label: '失去视线 (los=false)', onClick: function () { setLos(false); updateReadout(); } },
          { type: 'button', name: 'noise', label: '制造噪音', onClick: function () { noise(); updateReadout(); } },
          { type: 'button', name: 'timeout', label: '等待超时', onClick: function () { timeout(); updateReadout(); } },
          { type: 'toggle', name: 'auto', label: '自动演示', value: state.auto, onInput: function (v) { state.auto = v; state.autoT = 0; } },
          { type: 'slider', name: 'threshold', label: '感知阈值 threshold (s)', min: 0.1, max: 1.2, step: 0.05, value: state.threshold, format: function (v) { return T.fmt(v, 2) + ' s'; }, onInput: function (v) { state.threshold = v; updateReadout(); } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { reset(); updateReadout(); } },
        ]);
        updateReadout();
      })();

      // =====================================================================
      // Demo F — Gull hover / rotor animation
      // =====================================================================
      (function () {
        var canvas = root.querySelector('#ch22-gull-canvas');
        var controlsEl = root.querySelector('#ch22-gull-controls');
        var readoutEl = root.querySelector('#ch22-gull-readout');
        var captionEl = root.querySelector('#ch22-gull-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { radius: 4.5, height: 2.4, showWhiskers: true, showCone: true, paused: false };
        var sim = {
          x: 0, y: 2.4, z: 0, vx: 0, vy: 0, vz: 0,
          targetA: 0, rotor: 0, gy: 0, gp: 0, thr: 0.6,
          whiskerHit: false, frame: 0,
        };
        var OBSTACLE = { x: 2.2, z: -1.6, r: 0.9 };
        function updateReadout() {
          var speed = Math.hypot(sim.vx, sim.vy, sim.vz);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">位置 x / y / z</span><span class="v">' + T.fmt(sim.x, 2) + ' / ' + T.fmt(sim.y, 2) + ' / ' + T.fmt(sim.z, 2) + '</span></span>' +
            '<span class="kv"><span class="k">速度 |v|</span><span class="v">' + T.fmt(speed, 2) + ' m/s</span></span>' +
            '<span class="kv"><span class="k">旋翼角</span><span class="v">' + T.fmt(sim.rotor, 1) + ' rad</span></span>' +
            '<span class="kv"><span class="k">推力 thr</span><span class="v">' + T.fmt(sim.thr, 2) + '</span></span>' +
            '<span class="kv"><span class="k">云台 yaw / pitch</span><span class="v">' + T.fmt(T.rad(sim.gy), 1) + '° / ' + T.fmt(T.rad(sim.gp), 1) + '°</span></span>' +
            '<span class="kv"><span class="k">触须</span><span class="v ' + (sim.whiskerHit ? 'warn' : 'good') + '">' + (sim.whiskerHit ? '命中障碍' : '无遮挡') + '</span></span>';
          if (captionEl) captionEl.textContent = 'v = ' + T.fmt(speed, 2) + ' m/s · 高度 ' + T.fmt(sim.y, 2) + ' m';
        }
        function draw(ctx, w, h, time, dt) {
          if (!state.paused) {
            sim.targetA += dt * 0.6;
            var tx = Math.cos(sim.targetA) * state.radius;
            var tz = Math.sin(sim.targetA) * state.radius;
            var ty = state.height;
            var ax = (tx - sim.x) * 2.2 - sim.vx * 2.4;
            var ay = (ty - sim.y) * 5 - sim.vy * 3.6;
            var az = (tz - sim.z) * 2.2 - sim.vz * 2.4;
            var sp = Math.hypot(sim.vx, sim.vz);
            sim.whiskerHit = false;
            if (sp > 0.2) {
              var fx = sim.vx / sp, fz = sim.vz / sp;
              var len = 2.2 + sp * 0.5;
              var ox = OBSTACLE.x - sim.x, oz = OBSTACLE.z - sim.z;
              var proj = ox * fx + oz * fz;
              if (proj > 0 && proj < len) {
                var perp = Math.abs(ox * fz - oz * fx);
                if (perp < OBSTACLE.r) {
                  sim.whiskerHit = true;
                  var push = (1 - proj / len) * 26;
                  ax -= fx * push; az -= fz * push;
                }
              }
            }
            var al = Math.hypot(ax, ay, az);
            if (al > 11) { ax *= 11 / al; ay *= 11 / al; az *= 11 / al; }
            sim.vx += ax * dt; sim.vy += ay * dt; sim.vz += az * dt;
            var vl = Math.hypot(sim.vx, sim.vy, sim.vz);
            if (vl > 8) { sim.vx *= 8 / vl; sim.vy *= 8 / vl; sim.vz *= 8 / vl; }
            sim.x += sim.vx * dt; sim.y += sim.vy * dt; sim.z += sim.vz * dt;
            sim.y = clamp(sim.y, 0.6, 6);
            sim.thr = 0.6 + 0.4 * clamp(ay / 5 + 0.5, 0, 1);
            sim.rotor += 41 * sim.thr * dt;
            var dx = tx - sim.x, dy = ty - sim.y, dz = tz - sim.z;
            var wantYaw = Math.atan2(dx, dz);
            var wantPitch = Math.atan2(-dy, Math.hypot(dx, dz));
            var k = 1 - Math.exp(-9 * dt);
            sim.gy += wrapAngle(wantYaw - sim.gy) * k;
            sim.gp += (wantPitch - sim.gp) * k;
          }
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var scale = Math.min(w, h) * 0.085;
          var cx = w / 2, cz = h * 0.52;
          function sx(x) { return cx + x * scale; }
          function sz(z) { return cz + z * scale; }
          ctx.strokeStyle = 'rgba(76,201,240,0.08)'; ctx.lineWidth = 1;
          for (var gx = -8; gx <= 8; gx += 2) {
            ctx.beginPath(); ctx.moveTo(sx(gx), sz(-8)); ctx.lineTo(sx(gx), sz(8)); ctx.stroke();
          }
          for (var gz = -8; gz <= 8; gz += 2) {
            ctx.beginPath(); ctx.moveTo(sx(-8), sz(gz)); ctx.lineTo(sx(8), sz(gz)); ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(147,164,195,0.25)'; ctx.setLineDash([4, 5]);
          ctx.beginPath(); ctx.arc(sx(0), sz(0), state.radius * scale, 0, Math.PI * 2); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(255,107,107,0.18)'; ctx.strokeStyle = 'rgba(255,107,107,0.6)'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.arc(sx(OBSTACLE.x), sz(OBSTACLE.z), OBSTACLE.r * scale, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          var tx2 = Math.cos(sim.targetA) * state.radius;
          var tz2 = Math.sin(sim.targetA) * state.radius;
          ctx.fillStyle = '#ffb703';
          ctx.beginPath(); ctx.arc(sx(tx2), sz(tz2), 5, 0, Math.PI * 2); ctx.fill();
          if (state.showCone) {
            var gx0 = sx(sim.x), gz0 = sz(sim.z);
            var ang = sim.gy;
            var half = 0.32;
            var len2 = 4.2 * scale;
            var grad = ctx.createRadialGradient(gx0, gz0, 0, gx0, gz0, len2);
            grad.addColorStop(0, 'rgba(255,240,180,0.35)');
            grad.addColorStop(1, 'rgba(255,240,180,0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(gx0, gz0);
            ctx.lineTo(gx0 + Math.sin(ang - half) * len2, gz0 + Math.cos(ang - half) * len2);
            ctx.lineTo(gx0 + Math.sin(ang + half) * len2, gz0 + Math.cos(ang + half) * len2);
            ctx.closePath(); ctx.fill();
          }
          if (state.showWhiskers) {
            var sp2 = Math.hypot(sim.vx, sim.vz);
            if (sp2 > 0.2) {
              var fx2 = sim.vx / sp2, fz2 = sim.vz / sp2;
              var wl = (2.2 + sp2 * 0.5) * scale;
              ctx.strokeStyle = sim.whiskerHit ? '#ff6b6b' : 'rgba(76,201,240,0.6)';
              ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
              ctx.beginPath(); ctx.moveTo(sx(sim.x), sz(sim.z));
              ctx.lineTo(sx(sim.x) + fx2 * wl, sz(sim.z) + fz2 * wl); ctx.stroke();
              ctx.setLineDash([]);
            }
          }
          var bx = sx(sim.x), bz = sz(sim.z);
          ctx.save();
          ctx.translate(bx, bz);
          ctx.rotate(-sim.gy);
          ctx.fillStyle = 'rgba(124,92,255,0.35)'; ctx.strokeStyle = '#7c5cff'; ctx.lineWidth = 2;
          T.roundRect(ctx, -14, -10, 28, 20, 6); ctx.fill(); ctx.stroke();
          var arms = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
          arms.forEach(function (a, idx) {
            var rx = a[0] * 22, rz = a[1] * 16;
            ctx.strokeStyle = '#93a4c3'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(rx, rz); ctx.stroke();
            var spin = sim.rotor * (idx % 2 === 0 ? 1 : -1) * (idx === 1 ? 1.03 : idx === 2 ? 0.98 : 1.01);
            ctx.strokeStyle = 'rgba(76,201,240,0.75)'; ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(rx + Math.cos(spin) * 9, rz + Math.sin(spin) * 9);
            ctx.lineTo(rx - Math.cos(spin) * 9, rz - Math.sin(spin) * 9);
            ctx.stroke();
            ctx.fillStyle = '#4cc9f0';
            ctx.beginPath(); ctx.arc(rx, rz, 2.5, 0, Math.PI * 2); ctx.fill();
          });
          ctx.restore();
          var ix = 12, iy = h - 74, iw = Math.min(150, w - 24), ih = 62;
          ctx.fillStyle = 'rgba(7,11,22,0.82)'; ctx.strokeStyle = 'rgba(42,63,107,0.9)'; ctx.lineWidth = 1;
          T.roundRect(ctx, ix, iy, iw, ih, 8); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('高度 y = ' + T.fmt(sim.y, 2) + ' m', ix + 8, iy + 14);
          ctx.fillStyle = 'rgba(10,16,32,0.9)'; ctx.fillRect(ix + 8, iy + 22, iw - 16, 10);
          ctx.fillStyle = '#3ddc97'; ctx.fillRect(ix + 8, iy + 22, (iw - 16) * clamp(sim.y / 6, 0, 1), 10);
          ctx.fillStyle = '#93a4c3';
          ctx.fillText('vy = ' + T.fmt(sim.vy, 2) + ' m/s', ix + 8, iy + 48);
          ctx.fillStyle = '#e8eefb'; ctx.textAlign = 'right';
          ctx.fillText('rotor ' + T.fmt(sim.rotor, 1), w - 12, h - 12);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'slider', name: 'radius', label: '目标半径', min: 2, max: 7, step: 0.1, value: state.radius, format: function (v) { return T.fmt(v, 1) + ' m'; }, onInput: function (v) { state.radius = v; } },
          { type: 'slider', name: 'height', label: '悬停高度', min: 1, max: 5, step: 0.1, value: state.height, format: function (v) { return T.fmt(v, 1) + ' m'; }, onInput: function (v) { state.height = v; } },
          { type: 'toggle', name: 'showWhiskers', label: '显示触须', value: state.showWhiskers, onInput: function (v) { state.showWhiskers = v; } },
          { type: 'toggle', name: 'showCone', label: '显示探照灯', value: state.showCone, onInput: function (v) { state.showCone = v; } },
          { type: 'toggle', name: 'paused', label: '暂停', value: state.paused, onInput: function (v) { state.paused = v; } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { sim.x = 0; sim.y = state.height; sim.z = 0; sim.vx = 0; sim.vy = 0; sim.vz = 0; sim.targetA = 0; sim.rotor = 0; sim.gy = 0; sim.gp = 0; updateReadout(); } },
        ]);
        updateReadout();
      })();

      // =====================================================================
      // Demo G — searchlight cone shader visualization
      // =====================================================================
      (function () {
        var canvas = root.querySelector('#ch22-cone-canvas');
        var controlsEl = root.querySelector('#ch22-cone-controls');
        var readoutEl = root.querySelector('#ch22-cone-readout');
        var captionEl = root.querySelector('#ch22-cone-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { gain: 1.4, coneDeg: 26, sweep: 0.8, showCurve: true };
        var sim = { angle: 0, t: 0, frame: 0 };
        function kOf(t) {
          t = clamp(t, 0, 1);
          var edge = clamp(t / 0.06, 0, 1);
          edge = edge * edge * (3 - 2 * edge);
          return Math.pow(1 - t, 1.7) * (0.35 + 0.65 * edge);
        }
        function fOf(cosTheta) {
          var f = Math.abs(cosTheta);
          return f * f * (3 - 2 * f);
        }
        function updateReadout() {
          var kMid = kOf(0.5);
          var fCenter = fOf(1);
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">u_gain</span><span class="v">' + T.fmt(state.gain, 2) + '</span></span>' +
            '<span class="kv"><span class="k">锥角</span><span class="v">' + T.fmt(state.coneDeg, 0) + '°</span></span>' +
            '<span class="kv"><span class="k">扫描角</span><span class="v">' + T.fmt(T.rad(sim.angle), 1) + '°</span></span>' +
            '<span class="kv"><span class="k">k(0.5)</span><span class="v">' + T.fmt(kMid, 3) + '</span></span>' +
            '<span class="kv"><span class="k">f(正对)</span><span class="v">' + T.fmt(fCenter, 3) + '</span></span>' +
            '<span class="kv"><span class="k">中心亮度</span><span class="v good">' + T.fmt(state.gain * kMid * fCenter, 3) + '</span></span>';
          if (captionEl) captionEl.textContent = 'gain ' + T.fmt(state.gain, 2) + ' · 锥角 ' + state.coneDeg + '°';
        }
        function draw(ctx, w, h, time, dt) {
          sim.t += dt;
          sim.angle = Math.sin(sim.t * state.sweep) * 0.55;
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var splitX = w * 0.58;
          var lx = 26, ly = h * 0.55;
          var len = Math.min(splitX - 50, h * 0.8);
          var half = (state.coneDeg * Math.PI / 180) / 2;
          var a0 = sim.angle - half, a1 = sim.angle + half;
          var x0 = lx + Math.cos(a0) * len, y0 = ly + Math.sin(a0) * len;
          var x1 = lx + Math.cos(a1) * len, y1 = ly + Math.sin(a1) * len;
          var grad = ctx.createRadialGradient(lx, ly, 0, lx, ly, len);
          grad.addColorStop(0, 'rgba(255,209,102,0.0)');
          grad.addColorStop(0.08, 'rgba(255,209,102,' + T.fmt(Math.min(0.9, state.gain * 0.35), 2) + ')');
          grad.addColorStop(0.5, 'rgba(255,209,102,' + T.fmt(Math.min(0.5, state.gain * 0.16), 2) + ')');
          grad.addColorStop(1, 'rgba(255,209,102,0)');
          ctx.fillStyle = grad;
          ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(x0, y0); ctx.lineTo(x1, y1); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = 'rgba(255,209,102,0.35)'; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(x0, y0); ctx.moveTo(lx, ly); ctx.lineTo(x1, y1); ctx.stroke();
          ctx.fillStyle = '#e8eefb';
          ctx.beginPath(); ctx.arc(lx, ly, 6, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('灯口 t=0', lx - 8, ly + 22);
          ctx.fillText('远端 t=1', lx + len * 0.72, ly + 18);
          if (state.showCurve) {
            var gx = splitX + 8, gy = 26, gw = w - gx - 12, gh = Math.min(120, h * 0.36);
            ctx.fillStyle = 'rgba(10,16,32,0.7)'; ctx.strokeStyle = '#1e2f52'; ctx.lineWidth = 1;
            ctx.fillRect(gx, gy, gw, gh); ctx.strokeRect(gx, gy, gw, gh);
            ctx.strokeStyle = '#4cc9f0'; ctx.lineWidth = 2;
            ctx.beginPath();
            for (var i = 0; i <= 40; i++) {
              var t = i / 40;
              var v = kOf(t);
              var px = gx + 8 + t * (gw - 16);
              var py = gy + gh - 8 - v * (gh - 24);
              if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
            ctx.fillStyle = '#93a4c3'; ctx.font = '9px ui-monospace, monospace';
            ctx.fillText('k(t) = (1−t)^1.7 · (0.35+0.65·edge)', gx + 6, gy + 13);
            var gy2 = gy + gh + 18, gh2 = Math.min(100, h - gy2 - 20);
            ctx.fillStyle = 'rgba(10,16,32,0.7)'; ctx.strokeStyle = '#1e2f52';
            ctx.fillRect(gx, gy2, gw, gh2); ctx.strokeRect(gx, gy2, gw, gh2);
            ctx.strokeStyle = '#ffb703'; ctx.lineWidth = 2;
            ctx.beginPath();
            for (var j = 0; j <= 40; j++) {
              var c = j / 40;
              var f = fOf(c);
              var px2 = gx + 8 + c * (gw - 16);
              var py2 = gy2 + gh2 - 8 - f * (gh2 - 24);
              if (j === 0) ctx.moveTo(px2, py2); else ctx.lineTo(px2, py2);
            }
            ctx.stroke();
            ctx.fillStyle = '#93a4c3';
            ctx.fillText('f = |dot(N,V)| 软化', gx + 6, gy2 + 13);
          }
          ctx.fillStyle = '#e8eefb'; ctx.textAlign = 'right';
          ctx.fillText('u_gain ' + T.fmt(state.gain, 2), w - 12, h - 12);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'slider', name: 'gain', label: '增益 u_gain', min: 0.2, max: 3, step: 0.05, value: state.gain, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.gain = v; updateReadout(); } },
          { type: 'slider', name: 'coneDeg', label: '锥角 (°)', min: 10, max: 50, step: 1, value: state.coneDeg, format: function (v) { return T.fmt(v, 0) + '°'; }, onInput: function (v) { state.coneDeg = v; updateReadout(); } },
          { type: 'slider', name: 'sweep', label: '扫描速度', min: 0, max: 2, step: 0.05, value: state.sweep, format: function (v) { return T.fmt(v, 2); }, onInput: function (v) { state.sweep = v; } },
          { type: 'toggle', name: 'showCurve', label: '显示衰减曲线', value: state.showCurve, onInput: function (v) { state.showCurve = v; } },
        ]);
        updateReadout();
      })();

      // =====================================================================
      // Demo H — hit reaction animation
      // =====================================================================
      (function () {
        var canvas = root.querySelector('#ch22-hit-canvas');
        var controlsEl = root.querySelector('#ch22-hit-controls');
        var readoutEl = root.querySelector('#ch22-hit-readout');
        var captionEl = root.querySelector('#ch22-hit-caption');
        if (!canvas || !controlsEl || !readoutEl) return;
        var state = { amount: 28, stiffness: 160, damping: 17, hp: 100 };
        var sim = {
          sY: { x: 0, v: 0 }, sP: { x: 0, v: 0 }, sR: { x: 0, v: 0 }, sL: { x: 0, v: 0 },
          histP: [], histY: [], hitFlash: 0, frame: 0,
        };
        function springStep(s, target, k, c, dt) {
          s.v += ((target - s.x) * k - s.v * c) * dt;
          s.x += s.v * dt;
        }
        function hit(weak) {
          var Q = Math.min(1.6, state.amount / 28);
          sim.sL.v += 1.4 * Q;
          sim.sR.v += -3.2 * Q;
          sim.sP.v += 2.4 * Q * (weak ? 1.6 : 1);
          sim.sY.v -= 0.5 * Q;
          state.hp = Math.max(0, state.hp - state.amount * (weak ? 1.6 : 1));
          sim.hitFlash = 1;
        }
        function updateReadout() {
          var zeta = state.damping / (2 * Math.sqrt(state.stiffness));
          readoutEl.innerHTML =
            '<span class="kv"><span class="k">bobSpring.x (高度)</span><span class="v">' + T.fmt(sim.sY.x, 4) + ' m</span></span>' +
            '<span class="kv"><span class="k">pitchSpring.x (俯仰)</span><span class="v">' + T.fmt(T.rad(sim.sP.x), 2) + '°</span></span>' +
            '<span class="kv"><span class="k">rollSpring.x (侧倾)</span><span class="v">' + T.fmt(T.rad(sim.sR.x), 2) + '°</span></span>' +
            '<span class="kv"><span class="k">swaySpring.x (前后)</span><span class="v">' + T.fmt(sim.sL.x, 4) + ' m</span></span>' +
            '<span class="kv"><span class="k">阻尼比 ζ</span><span class="v ' + (zeta < 0.7 ? 'warn' : 'good') + '">' + T.fmt(zeta, 2) + '</span></span>' +
            '<span class="kv"><span class="k">HP</span><span class="v ' + (state.hp <= 0 ? 'bad' : '') + '">' + T.fmt(state.hp, 0) + ' / 100</span></span>';
          if (captionEl) captionEl.textContent = 'ζ = ' + T.fmt(zeta, 2) + ' · HP ' + T.fmt(state.hp, 0);
        }
        function draw(ctx, w, h, time, dt) {
          springStep(sim.sY, 0, state.stiffness, state.damping, dt);
          springStep(sim.sP, 0, state.stiffness * 0.8, state.damping, dt);
          springStep(sim.sR, 0, state.stiffness * 0.8, state.damping, dt);
          springStep(sim.sL, 0, state.stiffness * 0.7, state.damping, dt);
          sim.hitFlash = Math.max(0, sim.hitFlash - dt * 4);
          sim.histP.push(sim.sP.x);
          sim.histY.push(sim.sY.x);
          if (sim.histP.length > 140) { sim.histP.shift(); sim.histY.shift(); }
          ctx.fillStyle = '#060a14'; ctx.fillRect(0, 0, w, h);
          var topH = h * 0.58;
          var cx = w * 0.5, cy = topH * 0.62;
          var sc = Math.min(w * 0.32, topH * 0.42);
          ctx.save();
          ctx.translate(cx + sim.sL.x * sc * 2, cy - sim.sY.x * sc * 2);
          ctx.rotate(sim.sP.x * 0.8);
          ctx.fillStyle = sim.hitFlash > 0.1 ? 'rgba(255,107,107,0.45)' : 'rgba(124,92,255,0.28)';
          ctx.strokeStyle = sim.hitFlash > 0.1 ? '#ff6b6b' : '#7c5cff';
          ctx.lineWidth = 2;
          T.roundRect(ctx, -sc * 0.9, -sc * 0.28, sc * 1.8, sc * 0.56, 10);
          ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(76,201,240,0.3)'; ctx.strokeStyle = '#4cc9f0';
          ctx.beginPath(); ctx.arc(sc * 0.95, -sc * 0.12, sc * 0.2, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.strokeStyle = '#93a4c3'; ctx.lineWidth = 4; ctx.lineCap = 'round';
          var legs = [[-0.65, 0.28], [-0.35, 0.28], [0.35, 0.28], [0.65, 0.28]];
          legs.forEach(function (l) {
            ctx.beginPath();
            ctx.moveTo(l[0] * sc, l[1] * sc);
            ctx.lineTo(l[0] * sc + sim.sR.x * sc * 0.6, l[1] * sc + sc * 0.55);
            ctx.stroke();
          });
          ctx.restore();
          var hx = 12, hy = 12, hw = Math.min(180, w - 24);
          ctx.fillStyle = 'rgba(10,16,32,0.8)'; ctx.fillRect(hx, hy, hw, 12);
          ctx.fillStyle = state.hp > 50 ? '#3ddc97' : state.hp > 20 ? '#ffb703' : '#ff6b6b';
          ctx.fillRect(hx, hy, hw * clamp(state.hp / 100, 0, 1), 12);
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('HP ' + T.fmt(state.hp, 0), hx, hy + 26);
          var gx = 40, gy = topH + 14, gw = w - 80, gh = h - gy - 30;
          ctx.fillStyle = 'rgba(10,16,32,0.5)'; ctx.strokeStyle = '#1e2f52'; ctx.lineWidth = 1;
          ctx.fillRect(gx, gy, gw, gh); ctx.strokeRect(gx, gy, gw, gh);
          var maxAbs = 0.02;
          for (var i = 0; i < sim.histP.length; i++) {
            maxAbs = Math.max(maxAbs, Math.abs(sim.histP[i]), Math.abs(sim.histY[i]));
          }
          var yMax = maxAbs * 1.2;
          function plot(hist, color) {
            ctx.strokeStyle = color; ctx.lineWidth = 1.8;
            ctx.beginPath();
            for (var k = 0; k < hist.length; k++) {
              var px = gx + 6 + (gw - 12) * (k / Math.max(1, hist.length - 1));
              var py = gy + gh / 2 - (hist[k] / yMax) * (gh / 2 - 6);
              if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
            }
            ctx.stroke();
          }
          ctx.strokeStyle = 'rgba(147,164,195,0.25)';
          ctx.beginPath(); ctx.moveTo(gx, gy + gh / 2); ctx.lineTo(gx + gw, gy + gh / 2); ctx.stroke();
          plot(sim.histP, '#ffb703');
          plot(sim.histY, '#4cc9f0');
          ctx.fillStyle = '#93a4c3'; ctx.font = '10px ui-monospace, monospace'; ctx.textAlign = 'left';
          ctx.fillText('pitchSpring (黄) / bobSpring (青)', gx + 6, gy + 14);
          ctx.textAlign = 'right';
          ctx.fillText('±' + T.fmt(yMax, 3), gx + gw, gy + 14);
          ctx.textAlign = 'left';
          sim.frame++;
          if (sim.frame % 5 === 0) updateReadout();
        }
        T.canvas2d(canvas, draw, { animate: true });
        T.controls(controlsEl, [
          { type: 'button', name: 'body', label: '命中身体', onClick: function () { hit(false); updateReadout(); } },
          { type: 'button', name: 'weak', label: '命中弱点 (×1.6)', onClick: function () { hit(true); updateReadout(); } },
          { type: 'slider', name: 'amount', label: '伤害 amount', min: 5, max: 60, step: 1, value: state.amount, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.amount = v; } },
          { type: 'slider', name: 'stiffness', label: '刚度 k', min: 80, max: 260, step: 5, value: state.stiffness, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.stiffness = v; updateReadout(); } },
          { type: 'slider', name: 'damping', label: '阻尼 c', min: 4, max: 35, step: 1, value: state.damping, format: function (v) { return T.fmt(v, 0); }, onInput: function (v) { state.damping = v; updateReadout(); } },
          { type: 'button', name: 'reset', label: '重置', onClick: function () { sim.sY.x = sim.sY.v = 0; sim.sP.x = sim.sP.v = 0; sim.sR.x = sim.sR.v = 0; sim.sL.x = sim.sL.v = 0; sim.histP.length = 0; sim.histY.length = 0; state.hp = 100; updateReadout(); } },
        ]);
        updateReadout();
      })();
    },
  });
})();
