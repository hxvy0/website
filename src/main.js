import './assets/main.css';

import { createApp } from 'vue';
import App from './App.vue';

import { library } from '@fortawesome/fontawesome-svg-core';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { faStar, faCodeBranch, faCode, faHeart, faLaptopCode, faMusic, faCompactDisc } from '@fortawesome/free-solid-svg-icons';
import { faGithub, faLinkedin, faDiscord, faSpotify, faMastodon, faInstagram, faLastfm, faXTwitter, faYoutube } from '@fortawesome/free-brands-svg-icons';

library.add(
  faGithub, 
  faLinkedin, 
  faDiscord, 
  faSpotify, 
  faMastodon, 
  faInstagram, 
  faLastfm,
  faXTwitter,
  faYoutube,
  faStar, 
  faCodeBranch, 
  faCode,
  faHeart,
  faLaptopCode,
  faMusic,
  faCompactDisc
);

const app = createApp(App);
app.component('font-awesome-icon', FontAwesomeIcon);
app.mount('#app');

const startupLoader = document.getElementById('site-loader');
const startupElapsed = performance.now() - (window.__siteLoaderStartedAt ?? performance.now());
window.setTimeout(() => {
  document.body.classList.remove('app-booting');
  startupLoader?.classList.add('is-leaving');
  window.setTimeout(() => startupLoader?.remove(), 150);
}, Math.max(0, 1000 - startupElapsed));
