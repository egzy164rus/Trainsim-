import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { Game } from './game';

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('Application root not found');

const game = new Game(root);
if (import.meta.env.DEV || location.search.includes('debug')) {
  (window as unknown as { __GAME__: Game }).__GAME__ = game;
}
void game.init();

registerSW({
  immediate: true,
  onOfflineReady() {
    console.info('Игра готова к офлайн-запуску');
  },
});
