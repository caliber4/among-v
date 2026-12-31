import './styles.css';
import { GameController } from './gameController';

function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root') as HTMLElement | null;
  if (!canvas || !uiRoot) {
    throw new Error('Among V root elements missing.');
  }
  const controller = new GameController(canvas, uiRoot);

  // Clean HMR disposal so repeated dev reloads never stack listeners or RAF loops
  const hot = (import.meta as unknown as { hot?: { dispose: (fn: () => void) => void } }).hot;
  if (hot) {
    hot.dispose(() => controller.dispose());
  }

  // Register offline-caching Service Worker in production builds only
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // Ignore registration errors in restricted webviews
      });
    });
  }
}

bootstrap();
