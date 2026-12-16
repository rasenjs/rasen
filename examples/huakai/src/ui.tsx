/**
 * The HTML overlay — heading, tools, dock, lens and the panel dialog.
 *
 * Same ids and classes as the original so the stylesheet applies unchanged;
 * the markup is Rasen JSX and every value is a reactive getter.
 */

import { com, getReactiveRuntime, type Mountable } from '@rasenjs/core'
import { when } from '@rasenjs/dom'
import { ref } from '@rasenjs/reactive-signals'
import { ICONS } from './icons'
import { CLASSIC_LEVELS, STORY_LEVELS } from './levels'
import type { Level, State } from './game'
import type { Dir } from './actor'

export const CHAPTERS = ['开春 · 井台', '入夏 · 菜畦', '秋收 · 晒场', '年根 · 团圆']
export const CHAPTER_IMAGES = [
  '/assets/chapter-spring.svg',
  '/assets/chapter-summer.svg',
  '/assets/chapter-autumn.svg',
  '/assets/chapter-winter.svg',
]

export interface AlbumPhoto {
  id: string
  image: string
  title: string
  text: string
}

export const ALBUM: AlbumPhoto[] = [
  {
    id: 's3',
    image: '/assets/album-spring.svg',
    title: '开春 · 井台',
    text: '“妈，蓝边盆还在呀？”照片背面，记着闺女头一回自己洗手的日子。',
  },
  {
    id: 's5',
    image: '/assets/album-summer.svg',
    title: '入夏 · 菜畦',
    text: '“歪的那行葱，还是你小时候栽的位置。”花婶年年都给它留块地。',
  },
  {
    id: 's7',
    image: '/assets/album-autumn.svg',
    title: '秋收 · 晒场',
    text: '竹筐里的旧信封上，闺女用铅笔写着“长大了，我也要种一院子的花”。',
  },
  {
    id: 's9',
    image: '/assets/album-winter.svg',
    title: '年根 · 团圆',
    text: '灯笼刚挂上，院门就响了。“妈，咱院里年年都有花，咋哪张照片都没有你？”',
  },
  {
    id: 's9',
    image: '/assets/album-homecoming.webp',
    title: '第五张 · 花婶',
    text: '“往左挪半步。对，就在那盆牡丹旁边。”咔嚓一声，四张风景旁边，终于多了照相的人。',
  },
]

export const STORY_INTRO: Record<string, string> = {
  s1: '女儿翻出了四张老照片。井台、菜畦、晒场、大门口，每一张都是花婶寄来的。',
  s2: '“这蓝边盆你还认得不？”花婶把井水打满，盆里映出几枝红梅。',
  s4: '“妈，我栽那排葱还歪着呢？” 电话这头，花婶笑得直不起腰。',
  s6: '苞米棒子挂上了房檐。花婶拎起空筐，筐底还压着一封旧信。',
  s8: '腊月里，花婶又给门上贴了个福字。远处传来熟悉的脚步声。',
}

export type PanelView = 'levels' | 'album' | 'photo' | 'help' | 'win' | 'restart' | null

/** The hint pill above the dock: plain text with an optional highlighted key sequence. */
export interface Guide {
  text: string
  bold?: string
  tail?: string
}

export interface PanelState {
  view: PanelView
  tab?: 's' | 'c'
  photo?: number
  win?: { level: Level; state: State }
}

export interface UiProps {
  level: () => Level
  state: () => State
  best: () => Record<string, { steps: number; pushes: number }>
  traces: () => Record<string, string>
  sound: () => boolean
  reduced: () => boolean
  route: () => boolean
  zoom: () => boolean
  panel: () => PanelState | null
  status: () => string
  guide: () => Guide | null
  fortune: () => boolean
  arrow: () => { dir: string; x: number; y: number } | null
  canUndo: () => boolean
  hintBusy: () => boolean
  onAction: (action: string, id?: string) => void
  onDir: (dir: Dir) => void
  onDirDown: (dir: Dir) => void
  onDirUp: () => void
  onReduced: (v: boolean) => void
}

const ARROWS: Record<string, string> = { R: '→', L: '←', U: '↑', D: '↓' }

export const Ui = com((props: UiProps): Mountable<HTMLElement> => {
  const ui = props
  const level = () => ui.level()
  const state = () => ui.state()
  const panel = () => ui.panel()

  const storyList = STORY_LEVELS
  const classicList = CLASSIC_LEVELS

  const levelButton = (id: string, index: number, title: string, classic: boolean) => {
    const best = () => ui.best()[id]
    const trace = () => ui.traces()[id]
    const selected = () => level().id === id
    return (
      <button
        class={() => `${selected() ? 'selected ' : ''}${best() ? 'cleared' : ''}`}
        aria-label={() => `第 ${index + 1} 关 ${classic ? '' : title} ${best() ? `已过关，最佳 ${best()!.steps} 步` : trace() ? '进行中' : ''}`}
        title={() => (best() ? `已过关，最佳 ${best()!.steps} 步` : trace() ? '进行中' : '')}
        onClick={() => ui.onAction('load', id)}
      >
        {classic ? String(index + 1) : [<b>{String(index + 1).padStart(2, "0")}</b>, title]}
      </button>
    )
  }

  interface PanelParts {
    title: string
    tabs?: Mountable<HTMLElement>
    body: Mountable<HTMLElement>
    note?: string
    actions?: Mountable<HTMLElement>
  }

  const panelParts = (): PanelParts | null => {
    const pn = panel()
    if (!pn) return null
    switch (pn.view) {
      case 'levels': {
        const classic = pn.tab === 'c'
        const done = classic
          ? classicList.filter((_, i) => ui.best()[`c${i + 1}`]).length
          : storyList.filter((l) => ui.best()[l.id]).length
        const total = classic ? classicList.length : storyList.length
        return {
          title: '选一座小院',
          tabs: (
            <div class="tabs">
              <button class={classic ? '' : 'chosen'} onClick={() => ui.onAction('story-list')}>
                四季故事 · 9
              </button>
              <button class={classic ? 'chosen' : ''} onClick={() => ui.onAction('classic-list')}>
                经典挑战 · 103
              </button>
            </div>
          ),
          body: (
            <div class={`panel-body levels ${classic ? 'classic' : 'story'}`}>
              {classic
                ? classicList.map((_, i) => levelButton(`c${i + 1}`, i, `经典 · 第 ${i + 1} 关`, true))
                : storyList.map((l, i) => levelButton(l.id, i, l.title, false))}
            </div>
          ),
          note: `已完成 ${done} / ${total}　·　选关时自动保留进度`,
        }
      }
      case 'album':
        return {
          title: '小院旧影',
          body: (
            <div class="panel-body album">
              {ALBUM.map((photo, i) => {
                const unlocked = () => !!ui.best()[photo.id]
                return (
                  <button
                    disabled={() => !unlocked()}
                    onClick={() => ui.onAction('photo', String(i))}
                  >
                    <img src={() => (unlocked() ? photo.image : ICONS.locked)} alt="" />
                    <span>{() => (unlocked() ? photo.title : `通过故事第 ${photo.id.slice(1)} 关`)}</span>
                  </button>
                )
              })}
            </div>
          ),
          note: '四季有花，等你回家。',
        }
      case 'photo': {
        const photo = ALBUM[pn.photo ?? 0]
        if (!photo) return null
        return {
          title: photo.title,
          body: (
            <div class="panel-body">
              <img class="photo" alt={photo.title} src={photo.image} />
              <p class="line">{photo.text}</p>
            </div>
          ),
          actions: (
            <footer class="row">
              <button class="plain" onClick={() => ui.onAction('album')}>翻看相册</button>
              <button class="primary" onClick={() => ui.onAction(pn.photo === 4 ? 'classic-list' : 'close')}>
                {pn.photo === 4 ? '经典挑战' : '回到小院'}
              </button>
            </footer>
          ),
        }
      }
      case 'help':
        return {
          title: '怎么玩',
          body: (
            <div class="panel-body help">
              <p><b>走石板路</b>方向键、WASD 或划动走一格。点浅色地砖就会自动绕路。选“路线”可看到所有能走到的位置。</p>
              <p><b>捧起花盆</b>站在花盆后面，朝花盆移动，或点紧挨着的花盆。前方必须留一格空地。按住方向可连续往前搬，不能拉盆、越墙或同时推两盆。</p>
              <p><b>一推花开</b>对准白底红花印，所有花盆同时盛开即可过关。已开花的盆也能移动。卡住时用 Z 撤销、R 重开、H 提示。</p>
            </div>
          ),
          actions: (
            <footer class="row">
              <label class="setting">
                减少动态效果
                <input
                  id="reduced"
                  type="checkbox"
                  checked={() => ui.reduced()}
                  onChange={(e: Event) => ui.onReduced((e.target as HTMLInputElement).checked)}
                />
              </label>
              <button class="primary" onClick={() => ui.onAction('close')}>回到小院</button>
            </footer>
          ),
        }
      case 'restart':
        return {
          title: '重新开始？',
          body: <div class="panel-body"><p>回到本关最初的摆法，已收集的照片会保留。</p></div>,
          actions: (
            <footer class="row">
              <button class="plain" onClick={() => ui.onAction('close')}>继续玩</button>
              <button class="primary" onClick={() => ui.onAction('again')}>确认重开</button>
            </footer>
          ),
        }
      case 'win': {
        const win = pn.win!
        const lvl = win.level
        const st = win.state
        const classic = lvl.id[0] === 'c'
        const lastClassic = lvl.id === `c${classicList.length}`
        const lastStory = lvl.id === 's9'
        const photo = ALBUM.find((a) => a.id === lvl.id)
        const best = ui.best()[lvl.id]
        const line = classic
          ? lastClassic
            ? '最后一方院子也开满了花。'
            : '一推花开，富贵自来。'
          : photo?.text || STORY_INTRO[lvl.id] || ''
        return {
          title: lvl.title,
          body: (
            <div class="panel-body">
              <img class="win" src="/assets/level-clear.svg" alt="过关" />
              <p class="result">
                <span>步数<b>{String(st.steps)}</b></span>
                <span>推动<b>{String(st.pushes)}</b></span>
                <span>开花<b>{String(lvl.goals.length)}</b></span>
              </p>
              {photo ? <img class="photo" alt={photo.title} src={photo.image} /> : null}
              <p class="line">{line}</p>
              {best ? <p class="small">本关最佳　{String(best.steps)} 步 · {String(best.pushes)} 推</p> : null}
            </div>
          ),
          actions: (
            <footer class="row">
              <button class="plain" onClick={() => ui.onAction('again')}>再玩一次</button>
              <button class="plain" onClick={() => ui.onAction('levels')}>选关</button>
              {lastClassic ? (
                <button class="primary" onClick={() => ui.onAction('ending')}>看留影</button>
              ) : lastStory ? (
                <button class="primary" onClick={() => ui.onAction('story-list')}>四季故事</button>
              ) : (
                <button class="primary" onClick={() => ui.onAction('next')}>下一关</button>
              )}
            </footer>
          ),
        }
      }
      default:
        return null
    }
  }

  const dialogRef = ref<HTMLDialogElement | null>(null)
  getReactiveRuntime().subscribe(
    () => !!panel(),
    (open) => {
      const el = dialogRef.value
      if (!el) return
      if (open) {
        if (!el.open) el.showModal()
      } else if (el.open) {
        el.close()
      }
    }
  )

  return (
    <>
      <div class="vignette"></div>

      <div id="heading">
        <div class="brand">
          <h1><img src="/assets/title.svg" alt="花开富贵" /></h1>
          <div class="ribbon">一推花开，富贵自来</div>
        </div>
        <section class="scoreboard" aria-label="关卡信息">
          <div class="caption">
            <img id="season" src={() => CHAPTER_IMAGES[level().chapter] ?? CHAPTER_IMAGES[0]} alt="" />
            <div class="titles">
              <div id="chapter">{() => CHAPTERS[level().chapter] ?? CHAPTERS[0]}</div>
              <div id="stage">{() => level().title}</div>
            </div>
            <div class="progress">
              <b id="num">{() => String(levelNumber()).padStart(2, '0')}</b>
              <span id="total">{() => ` / ${String(levelTotal()).padStart(2, '0')}`}</span>
            </div>
          </div>
          <div class="meters">
            <span>
              <img src={ICONS.steps} alt="" />步数 <b id="steps">{() => String(state().steps)}</b>
            </span>
            <span>
              <img src={ICONS.pushes} alt="" />推动 <b id="pushes">{() => String(state().pushes)}</b>
            </span>
            <span>
              <img src="/assets/peony.svg" alt="已开花" />
              <b id="flowers">{() => `${state().pots.filter((c) => level().goals.includes(c)).length}/${level().goals.length}`}</b>
            </span>
          </div>
        </section>
      </div>

      <div class="tools" aria-label="游戏工具">
        <button class="key" title="四季相册" aria-label="四季相册" onClick={() => ui.onAction('album')}>
          <img src={ICONS.album} alt="" />
        </button>
        <button
          class="key"
          title="切换音效"
          aria-label="音效"
          aria-pressed={() => ui.sound()}
          onClick={() => ui.onAction('sound')}
        >
          <img src={() => (ui.sound() ? ICONS.soundOn : ICONS.soundOff)} alt="" />
        </button>
        <button class="key" title="玩法与设置" aria-label="玩法与设置" onClick={() => ui.onAction('help')}>?</button>
      </div>

      <div id="fortune" hidden={() => !ui.fortune()}>
        <img src="/assets/fortune.svg" alt="富贵" />
      </div>
      <div id="arrow" hidden={() => !ui.arrow()} aria-hidden="true">
        {() => (ui.arrow() ? ARROWS[ui.arrow()!.dir] : '')}
      </div>
      <div id="status" role="status" aria-live="polite" hidden={() => !ui.status()}>
        {() => ui.status()}
      </div>

      <section id="dock" aria-label="操作">
        <div id="guide" hidden={() => !ui.guide()}>
          {() => ui.guide()?.text ?? ''}
          <b>{() => ui.guide()?.bold ?? ''}</b>
          {() => ui.guide()?.tail ?? ''}
        </div>
        <div class="dock-main">
          <button
            class="sign"
            title="撤销一步 (Z)"
            aria-label="撤销"
            disabled={() => !ui.canUndo()}
            onClick={() => ui.onAction('undo')}
          >
            <img src={ICONS.undo} alt="" />
            撤销
            <kbd>Z</kbd>
          </button>
          <button class="sign" title="重新开始 (R)" aria-label="重开" onClick={() => ui.onAction('restart')}>
            <img src={ICONS.restart} alt="" />
            重开
            <kbd>R</kbd>
          </button>
          <button class="sign" aria-label="选关" onClick={() => ui.onAction('levels')}>
            <img src={ICONS.levels} alt="" />
            选关
          </button>
          <button
            class="sign"
            title="提示下一步 (H)"
            aria-label="提示"
            aria-busy={() => ui.hintBusy()}
            onClick={() => ui.onAction('hint')}
          >
            <img src={ICONS.hint} alt="" />
            提示
          </button>
        </div>
        <div id="pad" aria-label="方向键">
          <button
            data-dir="U"
            aria-label="向上"
            onPointerDown={() => ui.onDirDown('U')}
            onPointerUp={() => ui.onDirUp()}
            onPointerCancel={() => ui.onDirUp()}
          ></button>
          <button
            data-dir="L"
            aria-label="向左"
            onPointerDown={() => ui.onDirDown('L')}
            onPointerUp={() => ui.onDirUp()}
            onPointerCancel={() => ui.onDirUp()}
          ></button>
          <span></span>
          <button
            data-dir="R"
            aria-label="向右"
            onPointerDown={() => ui.onDirDown('R')}
            onPointerUp={() => ui.onDirUp()}
            onPointerCancel={() => ui.onDirUp()}
          ></button>
          <button
            data-dir="D"
            aria-label="向下"
            onPointerDown={() => ui.onDirDown('D')}
            onPointerUp={() => ui.onDirUp()}
            onPointerCancel={() => ui.onDirUp()}
          ></button>
        </div>
      </section>

      <div class="lens">
        <button
          class="mini"
          aria-label="显示可走路线"
          title="可走路线 (P)"
          aria-pressed={() => ui.route()}
          onClick={() => ui.onAction('route')}
        >
          <img src={ICONS.route} alt="" />
          <span>路线</span>
        </button>
        <button
          class="mini"
          title="切换棋盘视角 (F)"
          aria-label={() => (ui.zoom() ? '全景视角' : '放大棋盘')}
          aria-pressed={() => ui.zoom()}
          onClick={() => ui.onAction('zoom')}
        >
          <img src={ICONS.zoom} alt="" />
          <span>{() => (ui.zoom() ? '全景' : '放大')}</span>
        </button>
      </div>

      <div id="mapDescription" class="sr" aria-live="polite">
        {() => {
          const lv = level()
          const st = state()
          const bloomed = st.pots.filter((c) => lv.goals.includes(c)).length
          return `${lv.title}，第${Math.floor(st.player / lv.cols) + 1}行，第${(st.player % lv.cols) + 1}列，开花${bloomed}盆，共${lv.goals.length}盆`
        }}
      </div>

      <dialog
        id="panel"
        ref={dialogRef}
        onCancel={(e: Event) => {
          e.preventDefault()
          if (panel()?.view !== 'win') ui.onAction('close')
        }}
        onClick={(e: Event) => {
          if (e.target === dialogRef.value && panel()?.view !== 'win') ui.onAction('close')
        }}
      >
        <div id="sheet" data-view={() => panel()?.view ?? ''}>
          {when({
            condition: () => !!panel(),
            then: () => {
              const parts = panelParts()!
              return (
                <>
                  {when({
                    condition: () => panel()?.view !== 'win',
                    then: () => (
                      <button aria-label="关闭" class="close" onClick={() => ui.onAction('close')}>
                        <img alt="" src={ICONS.close} />
                      </button>
                    ),
                  })}
                  <h2 id="panelTitle">{parts.title}</h2>
                  {parts.tabs ?? null}
                  {parts.body}
                  {parts.note ? <p class="small">{parts.note}</p> : null}
                  {parts.actions ?? null}
                </>
              )
            },
          })}
        </div>
      </dialog>
    </>
  )

  function levelNumber(): number {
    const id = level().id
    if (id[0] === 'c') return Number(id.slice(1))
    return STORY_LEVELS.findIndex((l) => l.id === id) + 1
  }

  function levelTotal(): number {
    return level().id[0] === 'c' ? CLASSIC_LEVELS.length : STORY_LEVELS.length
  }
})
