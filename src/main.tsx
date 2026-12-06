import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// NOTE: StrictMode is intentionally omitted. Its dev-only double mount/unmount
// churns the imperative WebGLOverlayView (async onAdd + glTF load), which can
// leave the 3D car overlay in a broken state.
ReactDOM.createRoot(document.getElementById('root')!).render(<App />);

// Register the PWA service worker in production builds.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
