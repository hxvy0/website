<script setup>
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { lanyardData } from '@/services/lanyardService';

const discord = computed(() => lanyardData.discordUser);
const presence = computed(() => lanyardData.discordStatus || 'offline');
const spotify = computed(() => lanyardData.spotify);
const activities = computed(() => lanyardData.activities || []);
const game = computed(() => activities.value.find(activity => activity.type === 0));
const mapViewport = ref(null);
const mapFlightLayer = ref(null);
const mapAircraft = ref(null);
const mapLayerStyle = ref({});
const mapZoom = 11;
const mapColumns = 5;
const mapRows = 4;
const mapScale = 2 ** mapZoom;
const istanbulTilePoint = {
  x: (28.9784 + 180) / 360 * mapScale,
  y: (1 - Math.asinh(Math.tan(41.0082 * Math.PI / 180)) / Math.PI) / 2 * mapScale,
};
const mapStartX = Math.floor(istanbulTilePoint.x) - 2;
const mapStartY = Math.floor(istanbulTilePoint.y) - 1;
const locationMapTiles = Array.from({ length: mapColumns * mapRows }, (_, index) => ({
  x: mapStartX + index % mapColumns,
  y: mapStartY + Math.floor(index / mapColumns),
}));
let mapResizeObserver;
let mapFlightScheduleTimer;
let mapFlightFinishTimer;
let mapFlightCleanupTimer;
let mapFlightDashTimers = [];
let mapFlightDashRemovalTimers = new Set();
let activeMapFlight = null;
let activeMapFlightPath = null;
let activeMapMotion = null;
const svgNamespace = 'http://www.w3.org/2000/svg';
const randomBetween = (min, max) => min + Math.random() * (max - min);

const updateMapPosition = () => {
  if (!mapViewport.value) return;
  const { width, height } = mapViewport.value.getBoundingClientRect();
  if (!width || !height) return;
  if (activeMapFlight && (Math.abs(activeMapFlight.width - width) > 1 || Math.abs(activeMapFlight.height - height) > 1)) {
    clearMapFlight();
    scheduleMapFlight(900);
  }
  mapFlightLayer.value?.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const tileSize = Math.max(height * 0.7, width / 4.3);
  mapLayerStyle.value = {
    width: `${mapColumns * tileSize}px`,
    height: `${mapRows * tileSize}px`,
    left: `${width / 2 - (istanbulTilePoint.x - mapStartX) * tileSize}px`,
    top: `${height / 2 - (istanbulTilePoint.y - mapStartY) * tileSize}px`,
  };
};

const makeFlightRoute = (width, height) => {
  const padding = Math.max(16, Math.min(width, height) * 0.13);
  const edgePoint = (edge) => {
    if (edge === 0) return { x: randomBetween(width * 0.1, width * 0.9), y: -padding };
    if (edge === 1) return { x: width + padding, y: randomBetween(height * 0.1, height * 0.9) };
    if (edge === 2) return { x: randomBetween(width * 0.1, width * 0.9), y: height + padding };
    return { x: -padding, y: randomBetween(height * 0.1, height * 0.9) };
  };
  const startEdge = Math.floor(Math.random() * 4);
  let endEdge = Math.floor(Math.random() * 3);
  if (endEdge >= startEdge) endEdge += 1;
  const start = edgePoint(startEdge);
  const end = edgePoint(endEdge);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy) || 1;
  const bend = randomBetween(-0.32, 0.32) * Math.min(width, height);
  const control = {
    x: (start.x + end.x) / 2 - (dy / length) * bend,
    y: (start.y + end.y) / 2 + (dx / length) * bend,
  };
  return {
    d: `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`,
  };
};

const clearMapFlightDashTimers = () => {
  mapFlightDashTimers.forEach(timer => window.clearTimeout(timer));
  mapFlightDashTimers = [];
};

const clearMapFlight = ({ clearDashes = true } = {}) => {
  window.clearTimeout(mapFlightScheduleTimer);
  window.clearTimeout(mapFlightFinishTimer);
  window.clearTimeout(mapFlightCleanupTimer);
  clearMapFlightDashTimers();
  if (activeMapMotion) {
    activeMapMotion.removeEventListener('endEvent', finishMapFlight);
    activeMapMotion.remove();
    activeMapMotion = null;
  }
  mapAircraft.value?.querySelectorAll('.map-flight-motion').forEach(motion => motion.remove());
  mapFlightLayer.value?.querySelectorAll('.map-flight-geometry').forEach(path => path.remove());
  activeMapFlightPath = null;
  activeMapFlight = null;
  if (mapAircraft.value) mapAircraft.value.style.opacity = '0';
  if (clearDashes && mapFlightLayer.value) {
    mapFlightDashRemovalTimers.forEach(timer => window.clearTimeout(timer));
    mapFlightDashRemovalTimers.clear();
    mapFlightLayer.value.querySelectorAll('.map-flight-dash').forEach(dash => dash.remove());
  }
};

const addFlightDash = (path, distance, totalLength) => {
  if (!mapFlightLayer.value || !totalLength) return;
  const point = path.getPointAtLength(Math.min(totalLength, distance));
  const behind = path.getPointAtLength(Math.max(0, distance - 12));
  const dash = document.createElementNS(svgNamespace, 'path');
  dash.setAttribute('class', 'map-flight-dash');
  dash.setAttribute('d', `M ${behind.x} ${behind.y} L ${point.x} ${point.y}`);
  mapFlightLayer.value.insertBefore(dash, mapAircraft.value);
  if (typeof dash.animate === 'function') {
    dash.animate([{ opacity: 0.68 }, { opacity: 0 }], {
      duration: 850,
      easing: 'ease-out',
      fill: 'forwards',
    });
  } else {
    window.requestAnimationFrame(() => { dash.style.opacity = '0'; });
  }
  const removalTimer = window.setTimeout(() => {
    dash.remove();
    mapFlightDashRemovalTimers.delete(removalTimer);
  }, 900);
  mapFlightDashRemovalTimers.add(removalTimer);
};

function finishMapFlight() {
  if (!activeMapFlight) return;
  clearMapFlightDashTimers();
  window.clearTimeout(mapFlightFinishTimer);
  mapAircraft.value && (mapAircraft.value.style.opacity = '0');
  const finishedMotion = activeMapMotion;
  const finishedPath = activeMapFlightPath;
  if (activeMapMotion) {
    activeMapMotion.removeEventListener('endEvent', finishMapFlight);
    activeMapMotion = null;
  }
  activeMapFlightPath = null;
  activeMapFlight = null;
  mapFlightCleanupTimer = window.setTimeout(() => {
    finishedMotion?.remove();
    finishedPath?.remove();
  }, 180);
  scheduleMapFlight(randomBetween(7000, 14000));
}

const startMapFlight = () => {
  if (!mapFlightLayer.value || !mapAircraft.value || !mapViewport.value) return;
  const { width, height } = mapViewport.value.getBoundingClientRect();
  if (!width || !height) {
    scheduleMapFlight(randomBetween(1800, 4200));
    return;
  }
  mapFlightLayer.value.setAttribute('viewBox', `0 0 ${width} ${height}`);
  const route = makeFlightRoute(width, height);
  const geometry = document.createElementNS(svgNamespace, 'path');
  geometry.setAttribute('class', 'map-flight-geometry');
  geometry.setAttribute('d', route.d);
  mapFlightLayer.value.appendChild(geometry);
  const totalLength = geometry.getTotalLength();
  const duration = Math.min(6800, Math.max(3900, totalLength / 78));
  const motion = document.createElementNS(svgNamespace, 'animateMotion');
  motion.setAttribute('path', route.d);
  motion.setAttribute('dur', `${duration}ms`);
  motion.setAttribute('begin', 'indefinite');
  motion.setAttribute('rotate', 'auto');
  motion.setAttribute('calcMode', 'paced');
  motion.setAttribute('fill', 'freeze');
  motion.setAttribute('class', 'map-flight-motion');
  motion.addEventListener('endEvent', finishMapFlight);
  mapAircraft.value.style.opacity = '1';
  mapAircraft.value.appendChild(motion);
  activeMapFlight = { geometry, duration, width, height };
  activeMapFlightPath = geometry;
  activeMapMotion = motion;
  motion.beginElement();

  const dashCount = Math.max(12, Math.ceil(duration / 260));
  for (let index = 1; index <= dashCount; index += 1) {
    const progress = index / (dashCount + 1);
    const timer = window.setTimeout(() => {
      addFlightDash(geometry, totalLength * progress, totalLength);
    }, duration * progress);
    mapFlightDashTimers.push(timer);
  }
  mapFlightFinishTimer = window.setTimeout(finishMapFlight, duration + 180);
};

function scheduleMapFlight(delay) {
  window.clearTimeout(mapFlightScheduleTimer);
  mapFlightScheduleTimer = window.setTimeout(startMapFlight, delay);
}
const avatarUrl = computed(() => discord.value?.avatar
  ? `https://cdn.discordapp.com/avatars/${discord.value.id}/${discord.value.avatar}.${discord.value.avatar.startsWith('a_') ? 'gif' : 'png'}?size=128`
  : '');
const initialTheme = localStorage.getItem('hxvy0-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
const themeState = ref(initialTheme);
document.documentElement.dataset.theme = initialTheme;
const applyTheme = (mode) => {
  document.documentElement.dataset.theme = mode;
  themeState.value = mode;
};
const setTheme = (mode) => {
  localStorage.setItem('hxvy0-theme', mode);
  applyTheme(mode);
};
let mediaQuery;
const syncSystemTheme = (event) => {
  if (!localStorage.getItem('hxvy0-theme')) applyTheme(event.matches ? 'dark' : 'light');
};
onMounted(() => {
  mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  mediaQuery.addEventListener?.('change', syncSystemTheme);
  updateMapPosition();
  if (window.ResizeObserver && mapViewport.value) {
    mapResizeObserver = new ResizeObserver(updateMapPosition);
    mapResizeObserver.observe(mapViewport.value);
  } else {
    window.addEventListener('resize', updateMapPosition);
  }
  scheduleMapFlight(randomBetween(1200, 2800));
});
onBeforeUnmount(() => {
  mediaQuery?.removeEventListener?.('change', syncSystemTheme);
  mapResizeObserver?.disconnect();
  window.removeEventListener('resize', updateMapPosition);
  clearMapFlight();
});
</script>

<template>
  <main class="portfolio-shell">
    <section class="portfolio">
      <aside class="profile">
        <img class="avatar" src="/memoji.png" alt="hxvy0 profile photo" />
        <h1>hxvy0</h1>
        <p class="bio">Vibe coder with a passion for building things nobody asked for. When I’m not coding, you can find me playing Counter-Strike on my GNU/Linux Laptop or exploring new audio gear as an audiophile.</p>
        <div class="profile-meta"><span>© 2026 hxvy0</span><a href="mailto:contact@hxvy0.space">GET IN TOUCH <span>↗</span></a></div>
        <div class="theme-switch" :class="`theme-${themeState}`" role="group" aria-label="Color theme">
          <span class="theme-slider" aria-hidden="true"></span>
          <button :class="{ active: themeState === 'light' }" @click="setTheme('light')" :aria-pressed="themeState === 'light'" aria-label="Light mode"><span class="theme-icon" aria-hidden="true"><svg class="theme-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/></svg></span><span>Light</span></button>
          <button :class="{ active: themeState === 'dark' }" @click="setTheme('dark')" :aria-pressed="themeState === 'dark'" aria-label="Dark mode"><span class="theme-icon" aria-hidden="true"><svg class="theme-moon" viewBox="0 0 24 24"><path d="M20.2 15.1A8.35 8.35 0 0 1 8.9 3.8 8.5 8.5 0 1 0 20.2 15.1Z"/></svg></span><span>Dark</span></button>
        </div>
      </aside>

      <section class="right-side" aria-label="Links and projects">
        <div class="section-heading"><h2>Where to find me <img class="down-arrow-emoji" src="/down-arrow.png" alt="" /></h2></div>
        <div class="bento">
          <article class="tile social x-tile spotify-tile"><div class="tile-icon spotify-icon"><font-awesome-icon :icon="['fab', 'spotify']" /></div><h3>Spotify</h3><p>My Music on Spotify</p><a href="https://open.spotify.com/artist/36PoC18KjemsgxVaTRLBsE" target="_blank" rel="noreferrer" class="action blue">Stream</a></article>
          <article class="tile social youtube-tile"><div class="tile-icon yt-icon"><font-awesome-icon :icon="['fab', 'youtube']" /></div><h3>@hxvy0</h3><p>My Music on Youtube</p><a href="https://www.youtube.com/@hxvy0" target="_blank" rel="noreferrer" class="action red">Subscribe</a></article>
          <a href="https://github.com/hxvy0" target="_blank" rel="noreferrer" class="tile project-tile github-activity" aria-label="Open hxvy0 on GitHub"><div class="activity-dots" aria-hidden="true"></div><div class="private-message"><font-awesome-icon class="github-logo" :icon="['fab', 'github']" /><span class="lock-icon"></span><strong>@hxvy0's activity is private</strong></div></a>
          <article class="tile photo-tile presence-card" :class="`presence-${presence}`">
            <div class="presence-glow"></div>
            <div class="presence-head"><img v-if="avatarUrl" :src="avatarUrl" alt="" class="discord-avatar"/><div v-else class="discord-avatar avatar-fallback">h</div><div class="presence-person"><span class="presence-label"><i></i>{{ presence.replace('_', ' ') }}</span><h3>{{ discord?.global_name || discord?.username || 'Discord status' }}</h3><p>{{ discord?.username ? `@${discord.username}` : 'Connecting to Lanyard…' }}</p></div><font-awesome-icon class="discord-mark" :icon="['fab','discord']"/></div>
            <div v-if="spotify" class="presence-activity"><img v-if="spotify.album_art_url" :src="spotify.album_art_url" alt="Album cover" class="album-art"/><div class="activity-copy"><small>LISTENING TO SPOTIFY</small><strong>{{ spotify.song }}</strong><span>{{ spotify.artist }}</span></div><font-awesome-icon :icon="['fab','spotify']" class="spotify-mark"/></div>
            <div v-else-if="game" class="presence-activity"><div class="activity-game">⌘</div><div class="activity-copy"><small>PLAYING A GAME</small><strong>{{ game.name }}</strong><span>{{ game.details || game.state || 'In game' }}</span></div></div>
            <div v-else class="presence-activity presence-fallback"><font-awesome-icon :icon="['fab','discord']"/><div class="activity-copy"><small>DISCORD PRESENCE</small><strong>{{ lanyardData.isConnected ? 'Ready for a chat' : 'Status temporarily unavailable' }}</strong><span>{{ lanyardData.isConnected ? 'No active activity right now.' : 'Showing your profile when available.' }}</span></div></div>
          </article>
          <article class="tile location-tile" aria-label="Map showing Istanbul, the Bosphorus, the Golden Horn, the Black Sea and the Sea of Marmara">
            <svg class="map-filter-defs" aria-hidden="true" focusable="false">
              <filter id="istanbul-map-light" color-interpolation-filters="sRGB">
                <feColorMatrix type="saturate" values="0" />
                <feComponentTransfer>
                  <feFuncR type="table" tableValues="0.20 0.28 0.38 0.48 0.56 0.60 0.61 0.62 0.64 0.82 0.96" />
                  <feFuncG type="table" tableValues="0.28 0.35 0.44 0.55 0.64 0.69 0.72 0.76 0.81 0.88 0.95" />
                  <feFuncB type="table" tableValues="0.40 0.48 0.56 0.65 0.73 0.79 0.84 0.89 0.92 0.89 0.84" />
                </feComponentTransfer>
              </filter>
            </svg>
            <div class="map-viewport" ref="mapViewport" aria-hidden="true">
              <div class="map-tile-layer" :style="mapLayerStyle">
                <img
                  v-for="tile in locationMapTiles"
                  :key="`${tile.x}-${tile.y}`"
                  class="map-tile"
                  :src="`https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${mapZoom}/${tile.y}/${tile.x}`"
                  alt=""
                  draggable="false"
                />
              </div>
            </div>
            <svg ref="mapFlightLayer" class="map-flight-layer" aria-hidden="true" focusable="false" preserveAspectRatio="none">
              <g ref="mapAircraft" class="map-aircraft" opacity="0">
                <svg x="-10" y="-9" width="20" height="18" viewBox="0 0 576 512" aria-hidden="true">
                  <path d="M482.3 192c34.2 0 93.7 29 93.7 64c0 36-59.5 64-93.7 64l-116.6 0L265.2 495.9c-5.7 10-16.3 16.1-27.8 16.1l-56.2 0c-10.6 0-18.3-10.2-15.4-20.4l49-171.6L112 320 68.8 377.6c-3 4-7.8 6.4-12.8 6.4l-42 0c-7.8 0-14-6.3-14-14c0-1.3 .2-2.6 .5-3.9L32 256 .5 145.9c-.4-1.3-.5-2.6-.5-3.9c0-7.8 6.3-14 14-14l42 0c5 0 9.8 2.4 12.8 6.4L112 192l102.9 0-49-171.6C162.9 10.2 170.6 0 181.2 0l56.2 0c11.5 0 22.1 6.2 27.8 16.1L365.7 192l116.6 0z" />
                </svg>
              </g>
            </svg>
            <div class="location-label"><span>I live in...</span></div>
            <span class="location-pin" aria-hidden="true"></span>
            <span class="location-place">Istanbul</span>
            <a class="map-attribution" href="https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer" target="_blank" rel="noreferrer" aria-label="Map tiles by Esri and contributors">Map data © Esri &amp; contributors</a>
          </article>
          <a href="https://instagram.com/hxvyy0" target="_blank" rel="noreferrer" class="tile instagram-tile"><div class="tile-icon insta-icon"><font-awesome-icon :icon="['fab', 'instagram']" /></div><h3>@hxvyy0</h3><p>2000+ Followers</p><span class="action social-button">Follow</span></a>
          <a href="https://www.last.fm/user/enesxzy" target="_blank" rel="noreferrer" class="tile linkedin-tile lastfm-tile"><div class="tile-icon lastfm-icon"><font-awesome-icon :icon="['fab', 'lastfm']" /></div><h3>What I’m listening to</h3><p>Tracks, artists & listening history.</p><span class="action social-button">Last.fm</span></a>
        </div>
      </section>
    </section>
  </main>
</template>
