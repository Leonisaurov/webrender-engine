// User-supplied Antigravity Sunny Cluck, adapted for Aurora's native Lua playground.
export const sunnyCluck = {
  html: `<main class="shell">
    <header class="topbar">
      <div class="brand">
        <span class="badge-dot" aria-hidden="true"></span>
        <div>
          <h1 class="title">Sunny Cluck</h1>
          <span class="subtitle" id="level-name">Level 1 · Morning Meadow</span>
        </div>
      </div>
      <div class="hud">
        <div class="hud-pill" aria-label="Lives">
          <span class="hud-label">LIVES</span>
          <span class="hud-val hearts" id="hud-lives">♥♥♥</span>
        </div>
        <div class="hud-pill" aria-label="Corn collected">
          <span class="hud-label">CORN</span>
          <span class="hud-val" id="hud-corn">0/5</span>
        </div>
        <div class="hud-pill" aria-label="Score">
          <span class="hud-label">SCORE</span>
          <span class="hud-val" id="hud-score">0</span>
        </div>
        <div class="hud-pill" aria-label="Best score">
          <span class="hud-label">BEST</span>
          <span class="hud-val" id="hud-best">0</span>
        </div>
        <button type="button" id="btn-restart" class="icon-btn" title="Restart level (R)" aria-label="Restart level">↺</button>
      </div>
    </header>

    <section id="viewport-wrap" class="viewport-wrap">
      <div id="stage" class="stage" data-theme="meadow" data-state="title" role="application" aria-label="Sunny Cluck 2D platformer">
        <div class="sky-layer" aria-hidden="true">
          <div class="sun-orb" id="sun-orb"></div>
          <div class="render-slot"><div class="star s1" id="star-1"></div></div>
          <div class="render-slot"><div class="star s2" id="star-2"></div></div>
          <div class="render-slot"><div class="star s3" id="star-3"></div></div>
          <div class="render-slot"><div class="star s4" id="star-4"></div></div>
          <div class="render-slot"><div class="star s5" id="star-5"></div></div>
          <div class="render-slot"><div class="star s6" id="star-6"></div></div>
          <div class="render-slot"><div class="cloud c1" id="cloud-1"></div></div>
          <div class="render-slot"><div class="cloud c2" id="cloud-2"></div></div>
          <div class="render-slot"><div class="cloud c3" id="cloud-3"></div></div>
          <div class="hill hill-back"></div>
          <div class="hill hill-front"></div>
          <div class="fence-strip"></div>
        </div>

        <div class="render-slot"><div id="plat-1" class="plat"></div></div>
        <div class="render-slot"><div id="plat-2" class="plat"></div></div>
        <div class="render-slot"><div id="plat-3" class="plat"></div></div>
        <div class="render-slot"><div id="plat-4" class="plat"></div></div>
        <div class="render-slot"><div id="plat-5" class="plat"></div></div>
        <div class="render-slot"><div id="plat-6" class="plat"></div></div>
        <div class="render-slot"><div id="plat-7" class="plat"></div></div>
        <div class="render-slot"><div id="plat-8" class="plat"></div></div>
        <div class="render-slot"><div id="plat-9" class="plat"></div></div>
        <div class="render-slot"><div id="plat-10" class="plat"></div></div>

        <div class="render-slot"><div id="spring-1" class="spring"><span class="spring-band"></span></div></div>
        <div class="render-slot"><div id="spring-2" class="spring"><span class="spring-band"></span></div></div>

        <div class="render-slot"><div id="haz-1" class="hazard"><span class="spike sp1"></span><span class="spike sp2"></span><span class="spike sp3"></span></div></div>
        <div class="render-slot"><div id="haz-2" class="hazard"><span class="spike sp1"></span><span class="spike sp2"></span><span class="spike sp3"></span></div></div>
        <div class="render-slot"><div id="haz-3" class="hazard"><span class="spike sp1"></span><span class="spike sp2"></span><span class="spike sp3"></span></div></div>
        <div class="render-slot"><div id="haz-4" class="hazard"><span class="spike sp1"></span><span class="spike sp2"></span><span class="spike sp3"></span></div></div>
        <div class="render-slot"><div id="haz-5" class="hazard"><span class="spike sp1"></span><span class="spike sp2"></span><span class="spike sp3"></span></div></div>

        <div class="render-slot"><div id="corn-1" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-2" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-3" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-4" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-5" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-6" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-7" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>
        <div class="render-slot"><div id="corn-8" class="collectible" data-kind="corn"><span class="c-leaf"></span></div></div>

        <div class="render-slot"><div id="enemy-1" class="enemy"><span class="e-eye e-l"></span><span class="e-eye e-r"></span><span class="e-spot"></span><span class="e-leg l1"></span><span class="e-leg l2"></span></div></div>
        <div class="render-slot"><div id="enemy-2" class="enemy"><span class="e-eye e-l"></span><span class="e-eye e-r"></span><span class="e-spot"></span><span class="e-leg l1"></span><span class="e-leg l2"></span></div></div>
        <div class="render-slot"><div id="enemy-3" class="enemy"><span class="e-eye e-l"></span><span class="e-eye e-r"></span><span class="e-spot"></span><span class="e-leg l1"></span><span class="e-leg l2"></span></div></div>

        <div class="render-slot"><div id="checkpoint" class="checkpoint" data-active="false" aria-label="Checkpoint">⚑</div></div>
        <div class="render-slot">
        <div id="nest" class="nest" aria-label="Goal nest">
          <div class="render-slot"><div id="nest-egg" class="nest-egg"></div></div>
          <div class="nest-rim"></div>
          <div class="nest-base"></div>
          <div class="render-slot"><div id="nest-marker" class="nest-marker">▼</div></div>
        </div>
        </div>

        <div class="render-slot"><div id="part-1" class="particle"></div></div>
        <div class="render-slot"><div id="part-2" class="particle"></div></div>
        <div class="render-slot"><div id="part-3" class="particle"></div></div>
        <div class="render-slot"><div id="part-4" class="particle"></div></div>
        <div class="render-slot"><div id="part-5" class="particle"></div></div>
        <div class="render-slot"><div id="part-6" class="particle"></div></div>

        <div class="render-slot"><div id="player-shadow" class="player-shadow"></div></div>
        <div class="render-slot">
        <div id="player" class="chicken" data-pose="idle">
          <span class="render-slot"><span id="p-leg-l" class="c-leg leg-l"></span></span>
          <span class="render-slot"><span id="p-leg-r" class="c-leg leg-r"></span></span>
          <span class="c-tail"></span>
          <span class="c-body">
            <span class="c-belly"></span>
          </span>
          <span class="c-comb"></span>
          <span class="c-comb-b"></span>
          <span class="c-wattle"></span>
          <span class="c-beak"></span>
          <span class="render-slot"><span id="p-eye" class="c-eye"><span class="c-glint"></span></span></span>
          <span class="render-slot"><span id="p-wing" class="c-wing"></span></span>
        </div>
        </div>

        <div class="render-slot"><div id="toast" class="toast"></div></div>

        <div class="render-slot">
        <div id="overlay" class="overlay" data-mode="title">
          <div class="overlay-card">
            <div class="overlay-chick" aria-hidden="true">
              <span class="oc-comb"></span>
              <span class="oc-beak"></span>
              <span class="oc-eye"></span>
              <span class="oc-wing"></span>
            </div>
            <p class="overlay-kicker" id="overlay-kicker">4 BARNYARD STAGES</p>
            <h2 class="overlay-title" id="overlay-title">Sunny Cluck</h2>
            <p class="overlay-body" id="overlay-body">Guide Pip the little yellow chicken through meadows, orchards, pumpkin patches, and starry rooftops. Gather corn, bounce on hay bales, stomp beetles, and reach the Golden Nest!</p>
            <p class="overlay-stats" id="overlay-stats">Arrows / A D to run · Space / W / Up to jump &amp; flutter · R to restart</p>
            <div class="overlay-actions">
              <button type="button" id="overlay-primary" class="cta-btn">PLAY</button>
              <button type="button" id="overlay-secondary" class="ghost-btn">NEW RUN</button>
            </div>
          </div>
        </div>
        </div>
      </div>
    </section>

    <footer class="controls-bar" aria-label="Touch and game controls">
      <div class="dpad">
        <button type="button" id="btn-left" class="pad-btn" aria-label="Move left">◀</button>
        <button type="button" id="btn-right" class="pad-btn" aria-label="Move right">▶</button>
      </div>
      <div class="hint-strip">
        <span id="status-line">Level 1/4 · Flutter in mid-air!</span>
      </div>
      <div class="action-pad">
        <button type="button" id="btn-jump" class="pad-btn jump-btn" aria-label="Jump">▲ JUMP</button>
      </div>
    </footer>
  </main>`,
  css: `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 2px;
  min-height: 100vh;
  background: #14221d;
  color: #f8f3e3;
  font: 14px/1.3 system-ui, -apple-system, sans-serif;
}

.checkpoint {
  position: absolute; z-index: 4; width: 24px; height: 34px;
  color: #fff8cc; background: #385e4c; border: 2px solid #f9d66e;
  border-radius: 5px 5px 10px 5px; text-align: center;
  font: bold 21px/30px sans-serif; pointer-events: none;
}
.checkpoint[data-active="true"] { background:#267a48; color:#fff; border-color:#b7f2ad; }

.shell {
  max-width: 792px;
  margin: 0 auto;
  background: #23332c;
  border: 2px solid #486455;
  border-radius: 12px;
  padding: 5px 10px;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 4px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.badge-dot {
  width: 22px;
  height: 22px;
  flex-shrink: 0;
  border-radius: 50%;
  background: radial-gradient(circle at 35% 30%, #fff39a 0%, #ffd23f 62%, #d89614 100%);
  border: 2px solid #a8640b;
}

.title {
  margin: 0;
  font-size: 17px;
  line-height: 1.05;
  color: #ffe36e;
  letter-spacing: 0.2px;
  white-space: nowrap;
}

.subtitle {
  display: block;
  font-size: 10px;
  color: #c2d6c7;
  margin-top: 1px;
  white-space: nowrap;
}

.hud {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  flex-shrink: 1;
}

.hud-pill {
  background: #18251f;
  border: 1px solid #446251;
  border-radius: 7px;
  padding: 2px 7px;
  text-align: center;
  min-width: 48px;
}

.hud-label {
  display: block;
  font-size: 8px;
  font-weight: bold;
  letter-spacing: 0.8px;
  color: #9cbba7;
}

.hud-val {
  display: block;
  font-size: 13px;
  font-weight: bold;
  color: #fff6d1;
  line-height: 1.15;
}

.hearts {
  color: #ff6b6b;
  letter-spacing: 1px;
}

button {
  font: inherit;
  cursor: pointer;
}

.icon-btn {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  border: 2px solid #597b67;
  background: #2f463b;
  color: #fff2be;
  font-size: 16px;
  font-weight: bold;
  line-height: 1;
  flex-shrink: 0;
}

.icon-btn:hover {
  background: #3d5b4c;
  border-color: #ffd75c;
}

.viewport-wrap {
  width: 100%;
  border-radius: 10px;
}

.stage {
  position: relative;
  width: 764px;
  height: 404px;
  margin: 0;
  transform-origin: top left;
  overflow: hidden;
  border-radius: 10px;
  border: 2px solid #121e18;
  background: linear-gradient(180deg, #4db6f5 0%, #9ae0ff 56%, #fff1be 100%);
}

/* Each object keeps its original formatting box and paint order, but style
   mutations no longer invalidate unrelated DOM siblings. */
.render-slot { display: contents; }

/* Themes */
.stage[data-theme="meadow"] {
  background: linear-gradient(180deg, #4db6f5 0%, #9ce0ff 58%, #fff1be 100%);
}
.stage[data-theme="orchard"] {
  background: linear-gradient(180deg, #4690cf 0%, #a5c9e0 44%, #ffd38c 82%, #ffae68 100%);
}
.stage[data-theme="autumn"] {
  background: linear-gradient(180deg, #4b4d8a 0%, #b5687a 42%, #f09562 76%, #ffd482 100%);
}
.stage[data-theme="twilight"] {
  background: linear-gradient(180deg, #10193b 0%, #1e2d61 48%, #3c4278 78%, #6d507a 100%);
}

.sky-layer {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
}

.sun-orb {
  position: absolute;
  right: 70px;
  top: 32px;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: radial-gradient(circle at 38% 36%, #fffdf0 0%, #ffe577 65%, #ffbd3b 100%);
}

.stage[data-theme="orchard"] .sun-orb {
  top: 62px;
  right: 112px;
  background: radial-gradient(circle at 38% 36%, #fff8dc 0%, #ffd26e 60%, #f59238 100%);
}

.stage[data-theme="autumn"] .sun-orb {
  top: 112px;
  right: 190px;
  width: 74px;
  height: 74px;
  background: radial-gradient(circle at 40% 35%, #fff2c2 0%, #ffb15e 60%, #e06a4a 100%);
}

.stage[data-theme="twilight"] .sun-orb {
  top: 34px;
  right: 84px;
  width: 52px;
  height: 52px;
  background: radial-gradient(circle at 36% 35%, #ffffff 0%, #f5f2d6 68%, #c9c3a2 100%);
}

.star {
  position: absolute;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #fff7c2;
  opacity: 0;
}
.star.s1 { left: 78px; top: 36px; }
.star.s2 { left: 174px; top: 68px; width: 5px; height: 5px; }
.star.s3 { left: 298px; top: 28px; }
.star.s4 { left: 416px; top: 58px; width: 5px; height: 5px; }
.star.s5 { left: 534px; top: 30px; }
.star.s6 { left: 660px; top: 96px; }

.cloud {
  position: absolute;
  width: 92px;
  height: 26px;
  border-radius: 14px;
  background: linear-gradient(180deg, #ffffff 0%, #e3f3ff 100%);
}
.cloud.c1 { top: 44px; left: 90px; width: 96px; }
.cloud.c2 { top: 82px; left: 370px; width: 78px; height: 22px; opacity: 0.9; }
.cloud.c3 { top: 48px; left: 600px; width: 104px; opacity: 0.94; }

.stage[data-theme="autumn"] .cloud { background: #ffe4c4cc; }
.stage[data-theme="twilight"] .cloud { background: #465082aa; }

.hill {
  position: absolute;
  border-radius: 50%;
}
.hill-back {
  left: -60px;
  bottom: -140px;
  width: 520px;
  height: 260px;
  background: #77c26d;
}
.hill-front {
  right: -80px;
  bottom: -155px;
  width: 540px;
  height: 270px;
  background: #5ca65b;
}
.stage[data-theme="orchard"] .hill-back { background: #8bb056; }
.stage[data-theme="orchard"] .hill-front { background: #6b8f42; }
.stage[data-theme="autumn"] .hill-back { background: #875563; }
.stage[data-theme="autumn"] .hill-front { background: #6a444d; }
.stage[data-theme="twilight"] .hill-back { background: #262e54; }
.stage[data-theme="twilight"] .hill-front { background: #1c2442; }

.fence-strip {
  position: absolute;
  left: 0;
  bottom: 0;
  width: 100%;
  height: 46px;
  background: repeating-linear-gradient(90deg, #8c6239 0px, #8c6239 10px, #00000000 10px, #00000000 44px);
  border-top: 4px solid #754e2a;
  opacity: 0.35;
}

/* Platforms */
.plat {
  position: absolute;
  display: none;
  border-radius: 8px;
  border: 2px solid #4a311a;
  background: linear-gradient(180deg, #9d683b 0%, #6d4323 100%);
  z-index: 2;
}
.plat[data-kind="grass"] {
  border: 2px solid #3f2b18;
  background: linear-gradient(180deg, #7be35b 0px, #4eb83e 10px, #9c6a3e 10px, #6d4423 100%);
}
.stage[data-theme="orchard"] .plat[data-kind="grass"] {
  background: linear-gradient(180deg, #b8e36b 0px, #7db542 10px, #9c6a3e 10px, #6d4423 100%);
}
.stage[data-theme="autumn"] .plat[data-kind="grass"] {
  background: linear-gradient(180deg, #f7b052 0px, #d97a38 10px, #855233 10px, #59331e 100%);
}
.stage[data-theme="twilight"] .plat[data-kind="grass"] {
  border-color: #2c3547;
  background: linear-gradient(180deg, #7bb2a5 0px, #4d7b74 10px, #545b78 10px, #373b52 100%);
}
.plat[data-kind="wood"] {
  border: 2px solid #573517;
  background: repeating-linear-gradient(180deg, #d19652 0px, #d19652 9px, #a3682e 9px, #a3682e 11px);
}
.plat[data-kind="moving"] {
  border: 2px solid #4d2e13;
  background: linear-gradient(180deg, #f0be6e 0%, #d4963f 45%, #a36624 100%);
}
.plat[data-kind="stone"] {
  border: 2px solid #2e3447;
  background: linear-gradient(180deg, #98a4c2 0px, #6e7894 8px, #50576e 8px, #3a4054 100%);
}

/* Springy Hay Bales */
.spring {
  position: absolute;
  display: none;
  border-radius: 7px;
  border: 2px solid #8a560f;
  background: linear-gradient(180deg, #fff099 0px, #ffd64f 6px, #f0b129 70%, #cf8714 100%);
  z-index: 3;
}
.spring-band {
  position: absolute;
  left: 0;
  right: 0;
  top: 42%;
  height: 4px;
  background: #c7472a;
}

/* Spike Hazards */
.hazard {
  position: absolute;
  display: none;
  overflow: hidden;
  z-index: 3;
}
.spike {
  position: absolute;
  bottom: -6px;
  width: 14px;
  height: 14px;
  background: linear-gradient(135deg, #ff5e5e 0%, #b81f2f 70%, #61121c 100%);
  border: 1px solid #ffd4d4;
  transform: rotate(45deg);
}
.spike.sp1 { left: 1px; }
.spike.sp2 { left: 8px; }
.spike.sp3 { left: 15px; }

/* Collectibles */
.collectible {
  position: absolute;
  display: none;
  width: 18px;
  height: 22px;
  border-radius: 46% 46% 52% 52%;
  border: 2px solid #b86f09;
  background: radial-gradient(circle at 35% 32%, #fff8b8 0%, #ffd93b 58%, #e59812 100%);
  z-index: 4;
}
.c-leaf {
  position: absolute;
  bottom: -2px;
  left: 2px;
  width: 11px;
  height: 7px;
  border-radius: 0 0 8px 8px;
  background: #48b03c;
  border: 1px solid #2b6e24;
}
.collectible[data-kind="berry"] {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid #7d1532;
  background: radial-gradient(circle at 35% 30%, #ffbfd0 0%, #ff3e6c 55%, #b81842 100%);
}
.collectible[data-kind="berry"] .c-leaf {
  top: -4px;
  bottom: auto;
  left: 4px;
  width: 10px;
  height: 6px;
  border-radius: 6px;
  background: #52c445;
}

/* Patrolling Barn Beetles */
.enemy {
  position: absolute;
  display: none;
  width: 30px;
  height: 24px;
  border-radius: 52% 52% 38% 38%;
  border: 2px solid #2e1330;
  background: radial-gradient(circle at 38% 30%, #b464cf 0%, #73298c 65%, #48155c 100%);
  z-index: 4;
}
.e-spot {
  position: absolute;
  top: 4px;
  left: 11px;
  width: 7px;
  height: 5px;
  border-radius: 50%;
  background: #f5b3ff;
  opacity: 0.7;
}
.e-eye {
  position: absolute;
  top: 9px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #ffffff;
  border: 1px solid #200a24;
}
.e-eye.e-l { left: 5px; }
.e-eye.e-r { right: 5px; }
.e-leg {
  position: absolute;
  bottom: -4px;
  width: 5px;
  height: 6px;
  border-radius: 2px;
  background: #2b102e;
}
.e-leg.l1 { left: 6px; }
.e-leg.l2 { right: 6px; }

/* Golden Coop Nest */
.nest {
  position: absolute;
  width: 54px;
  height: 42px;
  z-index: 3;
}
.nest-egg {
  position: absolute;
  left: 15px;
  top: 6px;
  width: 24px;
  height: 30px;
  border-radius: 50% 50% 45% 45%;
  border: 2px solid #b57b10;
  background: radial-gradient(circle at 35% 30%, #fffde6 0%, #ffe26b 60%, #e09f1f 100%);
}
.nest-rim {
  position: absolute;
  left: 2px;
  bottom: 10px;
  width: 50px;
  height: 14px;
  border-radius: 10px;
  border: 2px solid #5c3715;
  background: linear-gradient(180deg, #cf9144 0%, #8f5622 100%);
}
.nest-base {
  position: absolute;
  left: 6px;
  bottom: 0;
  width: 42px;
  height: 14px;
  border-radius: 0 0 16px 16px;
  border: 2px solid #5c3715;
  border-top: 0;
  background: #734419;
}
.nest-marker {
  position: absolute;
  left: 18px;
  top: -18px;
  width: 18px;
  text-align: center;
  font-size: 13px;
  font-weight: bold;
  color: #fff27a;
  text-shadow: 0 2px 3px #00000088;
}

/* Particles */
.particle {
  position: absolute;
  display: none;
  border-radius: 50%;
  pointer-events: none;
  z-index: 6;
}

/* Player shadow */
.player-shadow {
  position: absolute;
  height: 7px;
  border-radius: 50%;
  background: #00000044;
  z-index: 4;
}

/* Pip the Little Yellow Chicken */
.chicken {
  position: absolute;
  width: 34px;
  height: 34px;
  transform-origin: 50% 90%;
  z-index: 5;
}
.c-body {
  position: absolute;
  left: 3px;
  top: 6px;
  width: 28px;
  height: 24px;
  border-radius: 54% 52% 46% 46%;
  border: 2px solid #9c6209;
  background: radial-gradient(circle at 38% 30%, #fff49c 0%, #ffd83d 58%, #f2ae1d 100%);
  box-shadow: inset 0 -3px 0 #d98e14;
  overflow: hidden;
}
.c-belly {
  position: absolute;
  right: 1px;
  bottom: -4px;
  width: 16px;
  height: 15px;
  border-radius: 50%;
  background: #fff4b8;
  opacity: 0.72;
}
.c-tail {
  position: absolute;
  left: -1px;
  top: 12px;
  width: 9px;
  height: 9px;
  border-radius: 6px 2px 6px 6px;
  background: #f5ba22;
  border: 2px solid #9c6209;
  transform: rotate(-18deg);
}
.c-comb {
  position: absolute;
  left: 11px;
  top: 1px;
  width: 9px;
  height: 8px;
  border-radius: 50%;
  background: #ee3c3c;
  border: 1px solid #8a1919;
}
.c-comb-b {
  position: absolute;
  left: 17px;
  top: 2px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #ff5454;
  border: 1px solid #8a1919;
}
.c-beak {
  position: absolute;
  right: 0px;
  top: 13px;
  width: 9px;
  height: 7px;
  border-radius: 2px 6px 6px 2px;
  background: linear-gradient(180deg, #ff9924 0%, #e0610b 100%);
  border: 1px solid #803105;
}
.c-wattle {
  position: absolute;
  right: 4px;
  top: 19px;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #e63939;
  border: 1px solid #8a1919;
}
.c-eye {
  position: absolute;
  right: 8px;
  top: 11px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #1c1816;
}
.c-glint {
  position: absolute;
  right: 1px;
  top: 1px;
  width: 2px;
  height: 2px;
  border-radius: 50%;
  background: #ffffff;
}
.c-wing {
  position: absolute;
  left: 6px;
  top: 15px;
  width: 13px;
  height: 9px;
  border-radius: 50% 40% 60% 50%;
  border: 1px solid #9c6209;
  background: linear-gradient(180deg, #ffe76e 0%, #eda015 100%);
  transform-origin: 20% 25%;
}
.c-leg {
  position: absolute;
  bottom: 0px;
  width: 5px;
  height: 6px;
  border-radius: 2px;
  background: #e86c10;
  border: 1px solid #7a3103;
}
.c-leg.leg-l { left: 10px; }
.c-leg.leg-r { left: 19px; }

/* Floating toast */
.toast {
  position: absolute;
  display: none;
  min-width: 64px;
  text-align: center;
  font-size: 13px;
  font-weight: bold;
  color: #fff6a8;
  text-shadow: 0 2px 3px #000000bb;
  z-index: 8;
}

/* Overlays */
.overlay {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #0f1b17aa;
  z-index: 20;
  padding: 16px;
}
.overlay[data-mode="hidden"] {
  display: none;
}

.overlay-card {
  width: 440px;
  max-width: 100%;
  background: linear-gradient(160deg, #2b4237 0%, #1d2d26 100%);
  border: 2px solid #f0cb5e;
  border-radius: 16px;
  padding: 20px 22px;
  text-align: center;
  box-shadow: 0 16px 36px #00000077;
}

.overlay-chick {
  position: relative;
  width: 46px;
  height: 38px;
  margin: 0 auto 8px;
  border-radius: 54% 52% 46% 46%;
  border: 2px solid #9c6209;
  background: radial-gradient(circle at 38% 30%, #fff49c 0%, #ffd83d 58%, #f2ae1d 100%);
}
.oc-comb {
  position: absolute;
  left: 16px;
  top: -7px;
  width: 12px;
  height: 9px;
  border-radius: 50%;
  background: #ee3c3c;
  border: 1px solid #8a1919;
}
.oc-beak {
  position: absolute;
  right: -7px;
  top: 12px;
  width: 11px;
  height: 8px;
  border-radius: 2px 6px 6px 2px;
  background: #f07b16;
  border: 1px solid #803105;
}
.oc-eye {
  position: absolute;
  right: 9px;
  top: 10px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #1c1816;
}
.oc-wing {
  position: absolute;
  left: 8px;
  top: 16px;
  width: 16px;
  height: 11px;
  border-radius: 50%;
  background: #f0a818;
  border: 1px solid #9c6209;
}

.overlay-kicker {
  margin: 0;
  font-size: 10px;
  font-weight: bold;
  letter-spacing: 1.5px;
  color: #f3c65f;
}
.overlay-title {
  margin: 4px 0 8px;
  font-size: 28px;
  line-height: 1.08;
  color: #fff3b0;
}
.overlay-body {
  margin: 0 0 8px;
  font-size: 13px;
  color: #d7e5da;
}
.overlay-stats {
  margin: 0 0 14px;
  font-size: 11px;
  color: #9ec0aa;
}

.overlay-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.cta-btn {
  padding: 10px 26px;
  border-radius: 10px;
  border: 2px solid #9c6209;
  background: linear-gradient(180deg, #ffe56e 0%, #f5b623 100%);
  color: #2b1d05;
  font-weight: bold;
  font-size: 14px;
  letter-spacing: 0.6px;
  box-shadow: 0 4px 0 #9c6209;
}
.cta-btn:hover {
  background: linear-gradient(180deg, #fff099 0%, #ffca40 100%);
}

.ghost-btn {
  display: none;
  padding: 10px 18px;
  border-radius: 10px;
  border: 2px solid #597b67;
  background: #273b32;
  color: #e6f2e8;
  font-weight: bold;
  font-size: 13px;
}
.ghost-btn:hover {
  border-color: #f0cb5e;
}

/* Controls bar */
.controls-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 4px;
  flex-wrap: nowrap;
}
.dpad {
  display: flex;
  gap: 6px;
}
.hint-strip {
  font-size: 11px;
  color: #b7ceb8;
  text-align: center;
}
.pad-btn {
  min-width: 64px;
  height: 36px;
  border-radius: 9px;
  border: 2px solid #587866;
  background: linear-gradient(180deg, #355043 0%, #24382f 100%);
  color: #fff4c4;
  font-size: 15px;
  font-weight: bold;
}
.pad-btn[data-active="true"] {
  background: linear-gradient(180deg, #ffd859 0%, #e09b1a 100%);
  color: #291a04;
  border-color: #8f5807;
}
.jump-btn {
  min-width: 110px;
  font-size: 13px;
  letter-spacing: 0.6px;
  background: linear-gradient(180deg, #f2b935 0%, #c98612 100%);
  border-color: #855206;
  color: #291902;
}
.jump-btn[data-active="true"] {
  background: linear-gradient(180deg, #fff091 0%, #ffd23f 100%);
}

@media (max-width: 790px) {
  .viewport-wrap {
    overflow: hidden;
  }
}

@media (max-width: 640px) {
  body {
    padding: 4px;
  }
  .shell {
    padding: 6px;
  }
  .topbar {
    flex-wrap: wrap;
  }
  .hint-strip {
    display: none;
  }
  .pad-btn {
    min-width: 60px;
    height: 44px;
  }
  .jump-btn {
    min-width: 108px;
  }
}

/* Scale the playfield as a unit; HUD and touch controls remain readable. */
.viewport-wrap { overflow: hidden; }
.topbar .brand { flex-shrink: 1; }
.hud { max-width: 100%; }
.controls-bar { flex-wrap: wrap; }
.pad-btn { touch-action: none; }
`,
  lua: `-- Sunny Cluck: original 2D platformer built strictly for Aurora WebRenderer (Lua 5.3/5.4 portable subset).
local STORAGE_KEY = "aurora-sunny-cluck-v1"
local WORLD_W = 760
local WORLD_H = 400
local PLAYER_W = 28
local PLAYER_H = 30
local SPRITE_W = 34
local SPRITE_H = 34
local MAX_PLATS = 10
local MAX_CORN = 8
local MAX_HAZARDS = 5
local MAX_SPRINGS = 2
local MAX_ENEMIES = 3
local MAX_PARTS = 6
local MAX_STARS = 6

local TICK_MS = 33
local GRAVITY = 0.72
local MAX_FALL = 11.5
local MOVE_SPEED = 4.6
local GROUND_ACCEL = 0.95
local AIR_ACCEL = 0.62
local GROUND_FRIC = 0.78
local AIR_FRIC = 0.94
local JUMP_VY = -11.6
local FLUTTER_VY = -9.0
local SPRING_VY = -15.4
local STOMP_VY = -9.6
local COYOTE_TICKS = 4
local JUMP_BUF_TICKS = 4
local MAX_LIVES = 3

-- Cached DOM elements and previous attributes to minimize Aurora redraw work.
local nodes = {}
local lastText = {}
local lastStyle = {}
local lastAttr = {}

local function getNode(id)
  local n = nodes[id]
  if n == nil then
    n = document:getElementById(id)
    nodes[id] = n
  end
  return n
end

local function setText(id, val)
  local s = tostring(val)
  if lastText[id] == s then return end
  local n = getNode(id)
  if not n then return end
  n.textContent = s
  lastText[id] = s
end

local function setStyle(id, css)
  if lastStyle[id] == css then return end
  local n = getNode(id)
  if not n then return end
  n:setAttribute("style", css)
  lastStyle[id] = css
end

local function setAttr(id, name, val)
  local k = id .. "::" .. name
  local s = tostring(val)
  if lastAttr[k] == s then return end
  local n = getNode(id)
  if not n then return end
  n:setAttribute(name, s)
  lastAttr[k] = s
end

local function fmt(n)
  return tostring(math.floor(n + 0.5))
end

local function clamp(v, lo, hi)
  if v < lo then return lo end
  if v > hi then return hi end
  return v
end

-- Level definitions (all jumps verified against single jump peak ~93px, gap ~145px, spring ~164px).
local LEVELS = {
  {
    name = "Morning Meadow",
    checkpoint = { platform = 2, x = 213 },
    theme = "meadow",
    spawnX = 36,
    spawnY = 310,
    nestX = 692,
    nestY = 302,
    platforms = {
      { x = 0,   y = 344, w = 165, h = 56, kind = "grass" },
      { x = 205, y = 316, w = 120, h = 24, kind = "wood" },
      { x = 365, y = 286, w = 145, h = 24, kind = "grass" },
      { x = 548, y = 250, w = 110, h = 24, kind = "wood" },
      { x = 590, y = 344, w = 170, h = 56, kind = "grass" },
      { x = 310, y = 210, w = 110, h = 22, kind = "wood" },
    },
    springs = {},
    hazards = {
      { x = 252, y = 300, w = 28, h = 16 },
    },
    enemies = {
      { x = 376, y = 262, minX = 372, maxX = 478, speed = 1.4, dir = 1 },
    },
    items = {
      { x = 122, y = 308, kind = "corn" },
      { x = 218, y = 280, kind = "corn" },
      { x = 428, y = 248, kind = "corn" },
      { x = 596, y = 212, kind = "corn" },
      { x = 638, y = 306, kind = "corn" },
      { x = 356, y = 170, kind = "berry" },
    },
  },
  {
    name = "Windmill Orchard",
    checkpoint = { platform = 2, x = 180 },
    theme = "orchard",
    spawnX = 28,
    spawnY = 310,
    nestX = 694,
    nestY = 156,
    platforms = {
      { x = 0,   y = 344, w = 130, h = 56, kind = "grass" },
      { x = 170, y = 318, w = 110, h = 24, kind = "grass" },
      { x = 320, y = 178, w = 110, h = 22, kind = "wood" },
      { x = 505, y = 224, w = 96,  h = 20, kind = "moving", axis = "x", range = 40, speed = 0.048 },
      { x = 635, y = 198, w = 125, h = 24, kind = "grass" },
      { x = 320, y = 336, w = 145, h = 24, kind = "wood" },
      { x = 505, y = 344, w = 120, h = 56, kind = "grass" },
    },
    springs = {
      { x = 232, y = 296, w = 40, h = 22 },
      { x = 560, y = 322, w = 40, h = 22 },
    },
    hazards = {
      { x = 422, y = 320, w = 28, h = 16 },
      { x = 514, y = 328, w = 28, h = 16 },
    },
    enemies = {
      { x = 330, y = 154, minX = 324, maxX = 398, speed = 1.45, dir = 1 },
      { x = 334, y = 312, minX = 326, maxX = 390, speed = 1.6, dir = -1 },
    },
    items = {
      { x = 186, y = 282, kind = "corn" },
      { x = 244, y = 220, kind = "corn" },
      { x = 366, y = 140, kind = "corn" },
      { x = 542, y = 184, kind = "corn" },
      { x = 362, y = 298, kind = "corn" },
      { x = 656, y = 160, kind = "corn" },
      { x = 570, y = 260, kind = "berry" },
    },
  },
  {
    name = "Pumpkin Patch",
    checkpoint = { platform = 2, x = 162 },
    theme = "autumn",
    spawnX = 24,
    spawnY = 310,
    nestX = 696,
    nestY = 104,
    platforms = {
      { x = 0,   y = 344, w = 120, h = 56, kind = "grass" },
      { x = 155, y = 314, w = 130, h = 24, kind = "grass" },
      { x = 322, y = 252, w = 92,  h = 22, kind = "moving", axis = "y", range = 58, speed = 0.045 },
      { x = 448, y = 200, w = 124, h = 24, kind = "grass" },
      { x = 592, y = 298, w = 168, h = 24, kind = "grass" },
      { x = 596, y = 146, w = 164, h = 24, kind = "wood" },
      { x = 166, y = 186, w = 120, h = 22, kind = "wood" },
      { x = 430, y = 340, w = 140, h = 22, kind = "wood" },
    },
    springs = {
      { x = 702, y = 276, w = 42, h = 22 },
    },
    hazards = {
      { x = 206, y = 298, w = 28, h = 16 },
      { x = 606, y = 282, w = 28, h = 16 },
      { x = 486, y = 324, w = 28, h = 16 },
    },
    enemies = {
      { x = 460, y = 176, minX = 452, maxX = 540, speed = 1.85, dir = 1 },
      { x = 610, y = 122, minX = 602, maxX = 664, speed = 1.65, dir = 1 },
    },
    items = {
      { x = 170, y = 276, kind = "corn" },
      { x = 252, y = 276, kind = "corn" },
      { x = 358, y = 158, kind = "corn" },
      { x = 500, y = 162, kind = "corn" },
      { x = 656, y = 258, kind = "corn" },
      { x = 452, y = 302, kind = "corn" },
      { x = 216, y = 146, kind = "berry" },
    },
  },
  {
    name = "Starry Barnhouse",
    checkpoint = { platform = 4, x = 428 },
    theme = "twilight",
    spawnX = 20,
    spawnY = 310,
    nestX = 696,
    nestY = 92,
    platforms = {
      { x = 0,   y = 344, w = 110, h = 56, kind = "stone" },
      { x = 146, y = 278, w = 92,  h = 22, kind = "moving", axis = "y", range = 46, speed = 0.052 },
      { x = 272, y = 232, w = 128, h = 22, kind = "stone" },
      { x = 424, y = 294, w = 110, h = 22, kind = "wood" },
      { x = 574, y = 208, w = 80,  h = 20, kind = "moving", axis = "x", range = 22, speed = 0.055 },
      { x = 644, y = 134, w = 116, h = 24, kind = "stone" },
      { x = 250, y = 352, w = 150, h = 22, kind = "stone" },
      { x = 438, y = 154, w = 112, h = 22, kind = "wood" },
      { x = 564, y = 344, w = 110, h = 24, kind = "stone" },
    },
    springs = {
      { x = 626, y = 322, w = 38, h = 22 },
    },
    hazards = {
      { x = 468, y = 278, w = 28, h = 16 },
      { x = 582, y = 328, w = 28, h = 16 },
    },
    enemies = {
      { x = 284, y = 208, minX = 276, maxX = 368, speed = 1.95, dir = 1 },
      { x = 266, y = 328, minX = 256, maxX = 366, speed = 2.05, dir = -1 },
      { x = 446, y = 130, minX = 442, maxX = 516, speed = 1.75, dir = 1 },
    },
    items = {
      { x = 182, y = 196, kind = "corn" },
      { x = 326, y = 194, kind = "corn" },
      { x = 466, y = 232, kind = "corn" },
      { x = 604, y = 172, kind = "corn" },
      { x = 314, y = 316, kind = "corn" },
      { x = 580, y = 302, kind = "corn" },
      { x = 664, y = 98,  kind = "corn" },
      { x = 488, y = 114, kind = "berry" },
    },
  },
}

-- Runtime state
local mode = "title" -- "title", "playing", "levelclear", "gameover", "win"
local levelIndex = 1
local renderLevelDirty = true
local score = 0
local levelStartScore = 0
local bestScore = 0
local totalCornRun = 0
local levelStartCornRun = 0
local lives = MAX_LIVES
local tick = 0
local loopId = nil
local isNewBest = false

-- Active level entities
local plats = {}
local springs = {}
local hazards = {}
local enemies = {}
local items = {}
local levelCornTotal = 0
local levelCornGot = 0
local nestX, nestY = 692, 302
local checkpointActive = false

-- Player state
local player = {
  x = 36, y = 310, vx = 0, vy = 0,
  facing = 1, onGround = false, standingPlat = nil,
  coyote = 0, jumpBuf = 0, canFlutter = true,
  invuln = 0, squashX = 1, squashY = 1,
  wingPhase = 0, stridePhase = 0, blinkTimer = 45,
}

-- Input state tracked by source family so touch/mouse/keyboard never stick or double-fire.
local inputs = {
  kLeft = false, kRight = false, kJump = false,
  pLeft = false, pRight = false, pJump = false,
  tLeft = false, tRight = false, tJump = false,
  mLeft = false, mRight = false, mJump = false,
}
local prevJumpHeld = false
local jumpRequested = false
local jumpGrace = 0
local leftGrace, rightGrace = 0, 0

local function leftHeld()
  return inputs.kLeft or inputs.pLeft or inputs.tLeft or inputs.mLeft or leftGrace > 0
end

local function rightHeld()
  return inputs.kRight or inputs.pRight or inputs.tRight or inputs.mRight or rightGrace > 0
end

local function jumpHeld()
  return inputs.kJump or inputs.pJump or inputs.tJump or inputs.mJump or jumpGrace > 0
end

local function clearPointerInputs()
  inputs.pLeft, inputs.pRight, inputs.pJump = false, false, false
  inputs.tLeft, inputs.tRight, inputs.tJump = false, false, false
  inputs.mLeft, inputs.mRight, inputs.mJump = false, false, false
  inputs.kLeft, inputs.kRight, inputs.kJump = false, false, false
  jumpGrace, leftGrace, rightGrace = 0, 0, 0
  jumpRequested, prevJumpHeld = false, false
end

-- Particles & floating toast
local particles = {}
for i = 1, MAX_PARTS do
  particles[i] = { active = false, x = 0, y = 0, vx = 0, vy = 0, life = 0, maxLife = 12, size = 6, color = "#fff" }
end
local toast = { text = "", x = 0, y = 0, life = 0 }

-- Persistent best score
local function loadBest()
  local ok, raw = pcall(function()
    return window.localStorage:getItem(STORAGE_KEY)
  end)
  if ok and type(raw) == "string" then
    local n = tonumber(raw:match("^(%d+)$"))
    if n and n >= 0 and n <= 9999999 then
      bestScore = math.floor(n)
    end
  end
end

local function saveBest()
  if score <= bestScore then return end
  bestScore = score
  isNewBest = true
  pcall(function()
    window.localStorage:setItem(STORAGE_KEY, tostring(bestScore))
  end)
end

-- Particles / toast helpers
local function spawnParticle(x, y, vx, vy, size, color, life)
  for i = 1, MAX_PARTS do
    local p = particles[i]
    if not p.active then
      p.active = true
      p.x, p.y = x, y
      p.vx, p.vy = vx, vy
      p.size = size
      p.color = color
      p.life = life
      p.maxLife = life
      return
    end
  end
end

local function spawnBurst(x, y, color, count, speed)
  for i = 1, count do
    local angle = (i - 1) * (6.28318 / count) + (tick % 5) * 0.25
    spawnParticle(x, y, math.cos(angle) * speed, math.sin(angle) * speed - 1.2, 6 + (i % 3), color, 14 + (i % 5))
  end
end

local function showToast(msg, x, y)
  toast.text = msg
  toast.x = clamp(x, 24, WORLD_W - 96)
  toast.y = clamp(y, 18, WORLD_H - 40)
  toast.life = 28
end

local function aabb(ax, ay, aw, ah, bx, by, bw, bh)
  return ax < bx + bw and ax + aw > bx and ay < by + bh and ay + ah > by
end

-- Overlay helpers
local function setOverlay(newMode, kicker, title, body, stats, primaryLabel, secondaryLabel)
  mode = newMode
  setAttr("stage", "data-state", newMode)
  if newMode == "playing" then
    setAttr("overlay", "data-mode", "hidden")
    return
  end
  setAttr("overlay", "data-mode", newMode)
  setText("overlay-kicker", kicker)
  setText("overlay-title", title)
  setText("overlay-body", body)
  setText("overlay-stats", stats)
  setText("overlay-primary", primaryLabel)
  if secondaryLabel then
    setText("overlay-secondary", secondaryLabel)
    setStyle("overlay-secondary", "display:inline-block")
  else
    setStyle("overlay-secondary", "display:none")
  end
end

local function updateHud()
  local lv = LEVELS[levelIndex]
  setText("level-name", "Level " .. levelIndex .. " · " .. lv.name)
  local h = ""
  for i = 1, MAX_LIVES do
    h = h .. (i <= lives and "♥" or "♡")
  end
  setText("hud-lives", h)
  setText("hud-corn", levelCornGot .. "/" .. levelCornTotal)
  setText("hud-score", score)
  setText("hud-best", bestScore)

end

-- Load & reset level
local function resetPlayerToSpawn()
  local lv = LEVELS[levelIndex]
  local checkpoint = lv.checkpoint
  player.x = checkpointActive and checkpoint.x or lv.spawnX
  player.y = checkpointActive and (lv.platforms[checkpoint.platform].y - PLAYER_H) or 314
  player.vx = 0
  player.vy = 0
  player.facing = 1
  player.onGround = true
  player.standingPlat = nil
  player.coyote = COYOTE_TICKS
  player.jumpBuf = 0
  player.canFlutter = true
  player.invuln = 0
  player.squashX = 1
  player.squashY = 1
  player.wingPhase = 0
  player.stridePhase = 0
end

local function loadLevel(idx, keepScore)
  renderLevelDirty = true
  levelIndex = clamp(idx, 1, #LEVELS)
  local lv = LEVELS[levelIndex]
  setAttr("stage", "data-theme", lv.theme)
  if not keepScore then
    score = 0
    totalCornRun = 0
    isNewBest = false
  end
  levelStartScore = score
  levelStartCornRun = totalCornRun
  lives = MAX_LIVES
  checkpointActive = false
  nestX, nestY = lv.nestX, lv.nestY

  plats = {}
  for i, p in ipairs(lv.platforms) do
    plats[i] = {
      x = p.x, y = p.y, w = p.w, h = p.h,
      baseX = p.x, baseY = p.y, dx = 0, dy = 0,
      kind = p.kind, axis = p.axis, range = p.range or 0,
      speed = p.speed or 0, phase = 0,
    }
  end

  springs = {}
  for i, s in ipairs(lv.springs) do
    springs[i] = { x = s.x, y = s.y, w = s.w, h = s.h, compress = 0 }
  end

  hazards = {}
  for i, h in ipairs(lv.hazards) do
    hazards[i] = { x = h.x, y = h.y, w = h.w, h = h.h }
  end

  enemies = {}
  for i, e in ipairs(lv.enemies) do
    enemies[i] = {
      x = e.x, y = e.y, w = 30, h = 24,
      minX = e.minX, maxX = e.maxX,
      speed = e.speed, dir = e.dir, alive = true,
    }
  end

  items = {}
  levelCornTotal = 0
  levelCornGot = 0
  for i, it in ipairs(lv.items) do
    items[i] = { x = it.x, y = it.y, kind = it.kind, collected = false }
    if it.kind == "corn" then
      levelCornTotal = levelCornTotal + 1
    end
  end

  for i = 1, MAX_PARTS do
    particles[i].active = false
  end
  toast.life = 0

  resetPlayerToSpawn()
  updateHud()
end

local function startNewRun()
  clearPointerInputs()
  loadLevel(1, false)
  setOverlay("playing")
  print("Sunny Cluck: New run started (Level 1)")
end

local function restartCurrentLevel()
  clearPointerInputs()
  score = levelStartScore
  totalCornRun = levelStartCornRun
  loadLevel(levelIndex, true)
  setOverlay("playing")
  print("Sunny Cluck: Restarted level " .. levelIndex)
end

local function nextLevel()
  clearPointerInputs()
  if levelIndex < #LEVELS then
    loadLevel(levelIndex + 1, true)
    setOverlay("playing")
    print("Sunny Cluck: Advanced to level " .. levelIndex)
  else
    startNewRun()
  end
end

local function triggerLevelClear()
  local bonus = 500
  local harvestBonus = 0
  if levelCornGot == levelCornTotal and levelCornTotal > 0 then
    harvestBonus = 300
  end
  score = score + bonus + harvestBonus
  saveBest()
  updateHud()
  spawnBurst(nestX + 27, nestY + 14, "#ffe766", 6, 3.6)

  if levelIndex >= #LEVELS then
    local badge = isNewBest and " · NEW BEST!" or ""
    setOverlay(
      "win",
      "ALL 4 STAGES CLEARED" .. badge,
      "Golden Victory!",
      "Pip reached the Grand Starry Nest and completed every stage of the barnyard!",
      "Score: " .. score .. " · Corn: " .. totalCornRun .. " · Best: " .. bestScore,
      "PLAY AGAIN",
      nil
    )
    print("Sunny Cluck: Victory! Score=" .. score)
  else
    local note = harvestBonus > 0 and " · Full Harvest +300!" or ""
    setOverlay(
      "levelclear",
      "STAGE " .. levelIndex .. " / " .. #LEVELS .. " COMPLETE",
      "Cluck Yeah!",
      LEVELS[levelIndex].name .. " cleared! Level bonus +500" .. note,
      "Corn: " .. levelCornGot .. "/" .. levelCornTotal .. " · Score: " .. score .. " · Best: " .. bestScore,
      "NEXT LEVEL",
      "REPLAY"
    )
    print("Sunny Cluck: Level " .. levelIndex .. " cleared! Score=" .. score)
  end
end

local function damagePlayer(reason)
  if player.invuln > 0 or mode ~= "playing" then return end
  lives = lives - 1
  spawnBurst(player.x + PLAYER_W * 0.5, player.y + PLAYER_H * 0.5, "#ff7878", 5, 3.2)
  if lives <= 0 then
    saveBest()
    updateHud()
    setOverlay(
      "gameover",
      "OUT OF LIVES · LEVEL " .. levelIndex .. "/" .. #LEVELS,
      "Ruffled Feathers!",
      "Pip ran out of hearts in " .. LEVELS[levelIndex].name .. ". Give it another flap!",
      "Score: " .. score .. " · Best: " .. bestScore .. " · Corn: " .. totalCornRun,
      "TRY AGAIN",
      "NEW RUN"
    )
    print("Sunny Cluck: Game Over (" .. reason .. ") Score=" .. score)
    return
  end
  showToast(reason == "fall" and "OOPS!" or "OUCH!", player.x - 10, math.max(36, player.y - 24))
  resetPlayerToSpawn()
  player.invuln = 40
  updateHud()
end

-- Physics step
local function stepSimulation()
  tick = tick + 1

  -- Animate particles even on clear/win overlay for lively celebration
  for i = 1, MAX_PARTS do
    local p = particles[i]
    if p.active then
      p.x = p.x + p.vx
      p.y = p.y + p.vy
      p.vy = p.vy + 0.16
      p.life = p.life - 1
      if p.life <= 0 then p.active = false end
    end
  end

  if toast.life > 0 then
    toast.y = toast.y - 0.65
    toast.life = toast.life - 1
  end

  if mode ~= "playing" then return end

  -- 1. Move platforms
  for i = 1, #plats do
    local p = plats[i]
    local oldX, oldY = p.x, p.y
    if p.kind == "moving" then
      p.phase = p.phase + p.speed
      if p.axis == "x" then
        p.x = p.baseX + math.sin(p.phase) * p.range
      elseif p.axis == "y" then
        p.y = p.baseY + math.sin(p.phase) * p.range
      end
    end
    p.dx = p.x - oldX
    p.dy = p.y - oldY
  end

  -- Carry player if standing on a moving platform
  if player.standingPlat then
    player.x = player.x + player.standingPlat.dx
    player.y = player.y + player.standingPlat.dy
  end

  -- 2. Springs decay
  for i = 1, #springs do
    if springs[i].compress > 0 then
      springs[i].compress = springs[i].compress - 1
    end
  end

  -- 3. Read inputs
  local moveDir = 0
  if leftHeld() then moveDir = moveDir - 1 end
  if rightHeld() then moveDir = moveDir + 1 end
  local jHeld = jumpHeld()
  local jPressed = jumpRequested or (jHeld and not prevJumpHeld)
  jumpRequested = false
  prevJumpHeld = jHeld
  jumpGrace = math.max(0, jumpGrace - 1)
  leftGrace = math.max(0, leftGrace - 1)
  rightGrace = math.max(0, rightGrace - 1)

  if jPressed then
    player.jumpBuf = JUMP_BUF_TICKS
  elseif player.jumpBuf > 0 then
    player.jumpBuf = player.jumpBuf - 1
  end

  if player.onGround then
    player.coyote = COYOTE_TICKS
    player.canFlutter = true
  elseif player.coyote > 0 then
    player.coyote = player.coyote - 1
  end

  -- Horizontal velocity
  if moveDir ~= 0 then
    local accel = player.onGround and GROUND_ACCEL or AIR_ACCEL
    player.vx = clamp(player.vx + moveDir * accel, -MOVE_SPEED, MOVE_SPEED)
    player.facing = moveDir
  else
    local fric = player.onGround and GROUND_FRIC or AIR_FRIC
    player.vx = player.vx * fric
    if math.abs(player.vx) < 0.08 then player.vx = 0 end
  end

  -- Jump / Coyote jump / Mid-air chicken flutter
  if player.jumpBuf > 0 then
    if player.coyote > 0 then
      player.vy = JUMP_VY
      player.onGround = false
      player.standingPlat = nil
      player.coyote = 0
      player.jumpBuf = 0
      player.squashX, player.squashY = 0.8, 1.24
      spawnParticle(player.x + 14, player.y + PLAYER_H, -1.0, 0.2, 7, "#fff4d4", 11)
      spawnParticle(player.x + 14, player.y + PLAYER_H, 1.0, 0.2, 6, "#fff4d4", 11)
    elseif player.canFlutter then
      player.vy = FLUTTER_VY
      player.canFlutter = false
      player.jumpBuf = 0
      player.wingPhase = 6
      player.squashX, player.squashY = 1.15, 0.88
      spawnBurst(player.x + 14, player.y + 22, "#fff08c", 3, 1.9)
      showToast("FLAP!", player.x - 4, player.y - 16)
    end
  end

  -- Variable jump height when released early
  if not jHeld and player.vy < -4.2 then
    player.vy = player.vy * 0.86
  end

  -- Gravity
  player.vy = math.min(MAX_FALL, player.vy + GRAVITY)

  -- 4. Move X & resolve solid horizontal collisions
  player.x = clamp(player.x + player.vx, 0, WORLD_W - PLAYER_W)
  for i = 1, #plats do
    local p = plats[i]
    if aabb(player.x, player.y + 3, PLAYER_W, PLAYER_H - 6, p.x, p.y, p.w, p.h) then
      if player.vx > 0 then
        player.x = p.x - PLAYER_W
        player.vx = 0
      elseif player.vx < 0 then
        player.x = p.x + p.w
        player.vx = 0
      end
    end
  end

  -- 5. Move Y & resolve vertical collisions
  local wasGround = player.onGround
  local oldY = player.y
  player.y = player.y + player.vy
  player.onGround = false
  player.standingPlat = nil

  for i = 1, #plats do
    local p = plats[i]
    if aabb(player.x + 2, player.y, PLAYER_W - 4, PLAYER_H, p.x, p.y, p.w, p.h) then
      if player.vy >= 0 and oldY + PLAYER_H <= p.y + 14 then
        player.y = p.y - PLAYER_H
        if not wasGround and player.vy > 4.2 then
          player.squashX, player.squashY = 1.24, 0.78
          spawnParticle(player.x + 10, p.y - 2, -0.9, -0.4, 6, "#f7e8c3", 10)
          spawnParticle(player.x + 18, p.y - 2, 0.9, -0.4, 6, "#f7e8c3", 10)
        end
        player.vy = 0
        player.onGround = true
        player.standingPlat = p
      elseif player.vy < 0 and oldY >= p.y + p.h - 14 then
        player.y = p.y + p.h
        player.vy = 0.5
      end
    end
  end

  local checkpoint = LEVELS[levelIndex].checkpoint
  if not checkpointActive and player.standingPlat == plats[checkpoint.platform] and
      math.abs(player.x - checkpoint.x) <= 20 then
    checkpointActive = true
    showToast("CHECKPOINT!", checkpoint.x, player.y - 20)
    spawnBurst(checkpoint.x + 14, player.y + 10, "#b7f2ad", 3, 1.5)
  end

  -- 6. Springy hay bales
  for i = 1, #springs do
    local s = springs[i]
    if player.vy >= 0 and aabb(player.x + 2, player.y + 10, PLAYER_W - 4, PLAYER_H - 10, s.x, s.y, s.w, s.h) then
      player.y = s.y - PLAYER_H
      player.vy = SPRING_VY
      player.onGround = false
      player.standingPlat = nil
      player.canFlutter = true
      player.squashX, player.squashY = 0.74, 1.32
      s.compress = 7
      spawnBurst(s.x + s.w * 0.5, s.y + 2, "#ffe675", 4, 2.6)
      showToast("BOING!", s.x - 2, s.y - 18)
    end
  end

  -- 7. Pitfall check
  if player.y > WORLD_H + 34 then
    damagePlayer("fall")
    return
  end

  -- 8. Hazards (fair inset hitbox)
  for i = 1, #hazards do
    local h = hazards[i]
    if aabb(player.x + 4, player.y + 4, PLAYER_W - 8, PLAYER_H - 6, h.x + 4, h.y + 5, h.w - 8, h.h - 5) then
      damagePlayer("spike")
      return
    end
  end

  -- 9. Patrolling barn beetles
  for i = 1, #enemies do
    local e = enemies[i]
    if e.alive then
      e.x = e.x + e.speed * e.dir
      if e.x <= e.minX then
        e.x = e.minX
        e.dir = 1
      elseif e.x >= e.maxX then
        e.x = e.maxX
        e.dir = -1
      end
      if aabb(player.x + 3, player.y + 2, PLAYER_W - 6, PLAYER_H - 2, e.x + 2, e.y + 2, e.w - 4, e.h - 2) then
        if player.vy > 0 and oldY + PLAYER_H <= e.y + 13 then
          e.alive = false
          player.vy = STOMP_VY
          player.canFlutter = true
          player.squashX, player.squashY = 1.2, 0.82
          score = score + 150
          spawnBurst(e.x + 15, e.y + 10, "#e28bff", 5, 3.0)
          showToast("STOMP! +150", e.x - 16, e.y - 18)
          updateHud()
        else
          damagePlayer("beetle")
          return
        end
      end
    end
  end

  -- 10. Collectibles
  for i = 1, #items do
    local it = items[i]
    if not it.collected and aabb(player.x, player.y, PLAYER_W, PLAYER_H, it.x - 2, it.y - 2, 22, 24) then
      it.collected = true
      if it.kind == "berry" then
        score = score + 250
        if lives < MAX_LIVES then
          lives = lives + 1
          showToast("+1 HEART!", it.x - 18, it.y - 18)
        else
          showToast("BERRY +250", it.x - 18, it.y - 18)
        end
        spawnBurst(it.x + 9, it.y + 9, "#ff6e91", 5, 2.8)
      else
        levelCornGot = levelCornGot + 1
        totalCornRun = totalCornRun + 1
        score = score + 100
        showToast("+100", it.x - 8, it.y - 14)
        spawnBurst(it.x + 9, it.y + 9, "#ffe45e", 4, 2.3)
      end
      updateHud()
    end
  end

  -- 11. Goal nest
  if aabb(player.x + 2, player.y + 2, PLAYER_W - 4, PLAYER_H - 2, nestX + 6, nestY + 6, 42, 34) then
    triggerLevelClear()
    return
  end

  -- 12. Visual pose easing
  player.squashX = player.squashX + (1 - player.squashX) * 0.28
  player.squashY = player.squashY + (1 - player.squashY) * 0.28
  if player.invuln > 0 then player.invuln = player.invuln - 1 end
  if player.wingPhase > 0 then player.wingPhase = player.wingPhase - 1 end
  if player.onGround and math.abs(player.vx) > 0.3 then
    player.stridePhase = player.stridePhase + 0.55
  else
    player.stridePhase = 0
  end
  player.blinkTimer = player.blinkTimer - 1
  if player.blinkTimer < -3 then
    player.blinkTimer = 55 + (tick % 30)
  end
end

-- Rendering (pure CSS updates from Lua state)
local function renderScene()
  local theme = LEVELS[levelIndex].theme
  local checkpoint = LEVELS[levelIndex].checkpoint
  if renderLevelDirty then
    setStyle("checkpoint", "left:" .. fmt(checkpoint.x + 2) .. "px;top:" ..
      fmt(plats[checkpoint.platform].y - 38) .. "px")
  end
  setAttr("checkpoint","data-active",checkpointActive and "true" or "false")
  local flutter = player.onGround and "Jump, then tap again" or
    (player.canFlutter and "Flutter ready · tap JUMP again" or "Flutter used · land to refill")
  setText("status-line", "Level " .. levelIndex .. "/" .. #LEVELS ..
    (checkpointActive and " · Checkpoint set · " or " · Reach flag · ") .. flutter)


  -- Drifting clouds & twilight stars
  local c1x = ((90 + tick * 0.28) % (WORLD_W + 120)) - 100
  local c2x = ((370 + tick * 0.18) % (WORLD_W + 120)) - 100
  local c3x = ((600 + tick * 0.35) % (WORLD_W + 120)) - 100
  setStyle("cloud-1", "left:" .. fmt(c1x) .. "px;top:44px")
  setStyle("cloud-2", "left:" .. fmt(c2x) .. "px;top:82px")
  setStyle("cloud-3", "left:" .. fmt(c3x) .. "px;top:48px")

  for i = 1, MAX_STARS do
    if theme == "twilight" then
      local op = 0.55 + 0.45 * math.sin(tick * 0.08 + i * 1.4)
      setStyle("star-" .. i, "opacity:" .. string.format("%.2f", op))
    elseif renderLevelDirty then
      setStyle("star-" .. i, "opacity:0")
    end
  end

  -- Platforms
  for i = 1, MAX_PLATS do
    local p = plats[i]
    local id = "plat-" .. i
    if p and (renderLevelDirty or p.kind == "moving") then
      if renderLevelDirty then setAttr(id, "data-kind", p.kind) end
      setStyle(id, "display:block;left:" .. fmt(p.x) .. "px;top:" .. fmt(p.y) .. "px;width:" .. fmt(p.w) .. "px;height:" .. fmt(p.h) .. "px")
    elseif not p and renderLevelDirty then
      setStyle(id, "display:none")
    end
  end

  -- Springs
  for i = 1, MAX_SPRINGS do
    local s = springs[i]
    local id = "spring-" .. i
    if s then
      local sy = s.compress > 0 and 5 or 0
      if renderLevelDirty or s.renderCompression ~= sy then
        local sh = s.h - sy
        setStyle(id, "display:block;left:" .. fmt(s.x) .. "px;top:" .. fmt(s.y + sy) .. "px;width:" .. fmt(s.w) .. "px;height:" .. fmt(sh) .. "px")
        s.renderCompression = sy
      end
    elseif renderLevelDirty then
      setStyle(id, "display:none")
    end
  end

  if renderLevelDirty then
    -- Hazards
    for i = 1, MAX_HAZARDS do
      local h = hazards[i]
      local id = "haz-" .. i
      if h then
        setStyle(id, "display:block;left:" .. fmt(h.x) .. "px;top:" .. fmt(h.y) .. "px;width:" .. fmt(h.w) .. "px;height:" .. fmt(h.h) .. "px")
      else
        setStyle(id, "display:none")
      end
    end

  end

  -- Collectibles
  for i = 1, MAX_CORN do
    local it = items[i]
    local id = "corn-" .. i
    if it and not it.collected then
      local bob = math.sin(tick * 0.14 + i * 0.9) * 3.5
      if renderLevelDirty then setAttr(id, "data-kind", it.kind) end
      setStyle(id, "display:block;left:" .. fmt(it.x) .. "px;top:" .. fmt(it.y + bob) .. "px")
    else
      setStyle(id, "display:none")
    end
  end

  -- Enemies
  for i = 1, MAX_ENEMIES do
    local e = enemies[i]
    local id = "enemy-" .. i
    if e and e.alive then
      local wobble = math.sin(tick * 0.25 + i) * 1.4
      setStyle(id, "display:block;left:" .. fmt(e.x) .. "px;top:" .. fmt(e.y + wobble) .. "px;transform:scaleX(" .. e.dir .. ")")
    else
      setStyle(id, "display:none")
    end
  end

  -- Goal nest
  if renderLevelDirty then
    setStyle("nest", "left:" .. fmt(nestX) .. "px;top:" .. fmt(nestY) .. "px")
  end
  local eggBob = math.sin(tick * 0.1) * 2
  setStyle("nest-egg", "top:" .. fmt(6 + eggBob) .. "px")
  setStyle("nest-marker", "top:" .. fmt(-18 + math.sin(tick * 0.18) * 3) .. "px")

  -- Particles
  for i = 1, MAX_PARTS do
    local p = particles[i]
    local id = "part-" .. i
    if p.active then
      local op = clamp(p.life / p.maxLife, 0, 1)
      setStyle(id, "display:block;left:" .. fmt(p.x - p.size * 0.5) .. "px;top:" .. fmt(p.y - p.size * 0.5) .. "px;width:" .. fmt(p.size) .. "px;height:" .. fmt(p.size) .. "px;background:" .. p.color .. ";opacity:" .. string.format("%.2f", op))
    else
      setStyle(id, "display:none")
    end
  end

  -- Ground shadow directly below player
  local shadowY = nil
  local pxCenter = player.x + PLAYER_W * 0.5
  for i = 1, #plats do
    local p = plats[i]
    if pxCenter >= p.x and pxCenter <= p.x + p.w and p.y >= player.y + PLAYER_H - 4 then
      if shadowY == nil or p.y < shadowY then
        shadowY = p.y
      end
    end
  end
  if shadowY ~= nil then
    local dist = clamp(shadowY - (player.y + PLAYER_H), 0, 150)
    local sw = 28 - dist * 0.11
    local sop = clamp(0.45 - dist * 0.0024, 0.1, 0.45)
    setStyle("player-shadow", "display:block;left:" .. fmt(pxCenter - sw * 0.5) .. "px;top:" .. fmt(shadowY - 3) .. "px;width:" .. fmt(sw) .. "px;opacity:" .. string.format("%.2f", sop))
  else
    setStyle("player-shadow", "display:none")
  end

  -- Player sprite + animated wing/legs/blink
  local drawX = player.x - (SPRITE_W - PLAYER_W) * 0.5
  local drawY = player.y - (SPRITE_H - PLAYER_H)
  local op = 1
  if player.invuln > 0 and (math.floor(player.invuln / 3) % 2 == 1) then
    op = 0.35
  end
  local sx = player.facing * player.squashX
  local sy = player.squashY
  setStyle("player", "left:" .. fmt(drawX) .. "px;top:" .. fmt(drawY) .. "px;opacity:" .. string.format("%.2f", op) .. ";transform:scaleX(" .. string.format("%.2f", sx) .. ") scaleY(" .. string.format("%.2f", sy) .. ")")

  local wingDeg = 0
  if not player.onGround then
    wingDeg = (player.wingPhase > 0) and (math.sin(tick * 1.4) * 42) or -28
  elseif math.abs(player.vx) > 0.4 then
    wingDeg = math.sin(player.stridePhase * 1.2) * 14
  else
    wingDeg = math.sin(tick * 0.1) * 5
  end
  setStyle("p-wing", "transform:rotate(" .. fmt(wingDeg) .. "deg)")

  local lOff, rOff = 0, 0
  if not player.onGround then
    lOff, rOff = -2, -3
  elseif math.abs(player.vx) > 0.3 then
    lOff = math.sin(player.stridePhase) * 3
    rOff = -lOff
  end
  setStyle("p-leg-l", "bottom:" .. fmt(math.max(0, lOff)) .. "px")
  setStyle("p-leg-r", "bottom:" .. fmt(math.max(0, rOff)) .. "px")

  if player.blinkTimer < 0 then
    setStyle("p-eye", "height:2px;top:13px")
  else
    setStyle("p-eye", "height:6px;top:11px")
  end

  -- Floating toast
  if toast.life > 0 then
    local top = clamp(toast.life / 12, 0, 1)
    setText("toast", toast.text)
    setStyle("toast", "display:block;left:" .. fmt(toast.x) .. "px;top:" .. fmt(toast.y) .. "px;opacity:" .. string.format("%.2f", top))
  else
    setStyle("toast", "display:none")
  end

  -- Touch button highlight state
  setAttr("btn-left", "data-active", leftHeld() and "true" or "false")
  setAttr("btn-right", "data-active", rightHeld() and "true" or "false")
  setAttr("btn-jump", "data-active", jumpHeld() and "true" or "false")
  renderLevelDirty = false
end

local lastWidth = nil
local function fitWorld()
  local width = window.innerWidth
  if width == lastWidth then return end
  lastWidth = width
  local scale = clamp((width - 34) / 764, 0.2, 1)
  setStyle("viewport-wrap", "width:" .. fmt(764 * scale) .. "px;height:" .. fmt(404 * scale) .. "px;margin:0 auto")
  setStyle("stage", "transform:scale(" .. string.format("%.4f", scale) .. ")")
end

local function onTick()
  fitWorld()
  stepSimulation()
  renderScene()
end

-- Event bindings
local function handleOverlayPrimary()
  if mode == "title" or mode == "win" then
    startNewRun()
  elseif mode == "levelclear" then
    nextLevel()
  elseif mode == "gameover" then
    restartCurrentLevel()
  end
end

local function handleOverlaySecondary()
  if mode == "levelclear" then
    restartCurrentLevel()
  elseif mode == "gameover" then
    startNewRun()
  end
end

local recentPress = {}
local function requestControl(which)
  if mode ~= "playing" then return end
  if which == "Jump" then
    jumpRequested = true
    jumpGrace = 5
  elseif which == "Left" then
    leftGrace = 4
  elseif which == "Right" then
    rightGrace = 4
  end
end

local function bindHoldButton(id, which)
  local btn = getNode(id)
  local touchKey, mouseKey = "t" .. which, "m" .. which
  btn:addEventListener("touchstart", function(ev)
    ev:preventDefault()
    recentPress[which] = tick
    inputs[touchKey] = true
    requestControl(which)
  end)
  for _, name in ipairs({ "touchend", "touchcancel" }) do
    btn:addEventListener(name, function()
      inputs[touchKey] = false
    end)
  end
  btn:addEventListener("mousedown", function()
    recentPress[which] = tick
    inputs[mouseKey] = true
    requestControl(which)
  end)
  btn:addEventListener("mouseup", function()
    inputs[mouseKey] = false
  end)
  btn:addEventListener("click", function()
    if tick - (recentPress[which] or -100) > 3 then requestControl(which) end
  end)
end

local function setKeyboardState(ev, isDown)
  local key = ev and ev.key or ""
  local code = ev and ev.code or ""

  if key == "ArrowLeft" or code == "ArrowLeft" or key == "a" or key == "A" or code == "KeyA" then
    inputs.kLeft = isDown
    if ev and ev.preventDefault then ev:preventDefault() end
  elseif key == "ArrowRight" or code == "ArrowRight" or key == "d" or key == "D" or code == "KeyD" then
    inputs.kRight = isDown
    if ev and ev.preventDefault then ev:preventDefault() end
  elseif key == "ArrowUp" or code == "ArrowUp" or key == "w" or key == "W" or code == "KeyW" or key == " " or code == "Space" or key == "z" or key == "Z" or code == "KeyZ" then
    if isDown and not inputs.kJump then requestControl("Jump") end
    inputs.kJump = isDown
    if ev and ev.preventDefault then ev:preventDefault() end
    if isDown and mode ~= "playing" and not (ev and ev["repeat"]) then
      if key == " " or code == "Space" then
        handleOverlayPrimary()
      end
    end
  elseif isDown and not (ev and ev["repeat"]) then
    if key == "r" or key == "R" or code == "KeyR" then
      if mode == "playing" or mode == "gameover" or mode == "levelclear" then
        restartCurrentLevel()
      elseif mode == "win" then
        startNewRun()
      end
    elseif key == "Enter" or code == "Enter" then
      if mode ~= "playing" then
        handleOverlayPrimary()
      end
    end
  end
end

-- Attach controls
bindHoldButton("btn-left", "Left")
bindHoldButton("btn-right", "Right")
bindHoldButton("btn-jump", "Jump")

-- Mouse release elsewhere must not cancel a second finger on another control.
document:addEventListener("mouseup", function()
  inputs.mLeft, inputs.mRight, inputs.mJump = false, false, false
end)
window:addEventListener("blur", clearPointerInputs)

document:addEventListener("keydown", function(ev)
  setKeyboardState(ev, true)
end)

document:addEventListener("keyup", function(ev)
  setKeyboardState(ev, false)
end)

local btnRestart = getNode("btn-restart")
if btnRestart then
  btnRestart:addEventListener("click", function()
    if mode == "title" or mode == "win" then
      startNewRun()
    else
      restartCurrentLevel()
    end
  end)
end

local btnPrimary = getNode("overlay-primary")
if btnPrimary then
  btnPrimary:addEventListener("click", handleOverlayPrimary)
end

local btnSecondary = getNode("overlay-secondary")
if btnSecondary then
  btnSecondary:addEventListener("click", handleOverlaySecondary)
end

-- Initialize
loadBest()
loadLevel(1, false)
setOverlay(
  "title",
  "4 BARNYARD STAGES",
  "Sunny Cluck",
  "Guide Pip the little yellow chicken through meadows, orchards, pumpkin patches, and starry rooftops. Gather corn, bounce on hay bales, stomp beetles, and reach the Golden Nest!",
  "Arrows / A D to move · hold JUMP higher; release and tap again mid-air · land to refill · reach the checkpoint flag · Best: " .. bestScore,
  "PLAY",
  nil
)
fitWorld()
renderScene()
loopId = setInterval(onTick, TICK_MS)
print("Sunny Cluck initialized in Lua! Best score: " .. bestScore)
`
};
